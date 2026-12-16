import type {
  DestinationSearchResult,
  RouteMode,
  RoutingEstimate,
  RoutingProviderStatus
} from "@kavach/shared-types";

export const MODULE_ID = "internal/routing" as const;

export interface ModuleDescriptor {
  readonly id: typeof MODULE_ID;
  readonly description: string;
  readonly phaseStatus: "implemented";
}

export const descriptor: ModuleDescriptor = {
  id: MODULE_ID,
  description:
    "RoutingProvider abstraction, offline straight-line ETA estimator, and rate-limited cached Nominatim geocoder",
  phaseStatus: "implemented"
};

export interface RoutingEstimateInput {
  originLatitude: number;
  originLongitude: number;
  destinationLatitude: number;
  destinationLongitude: number;
  mode?: RouteMode;
  now?: Date;
}

export interface RoutingProvider {
  readonly providerId: string;
  readonly trafficAware: boolean;
  estimate(input: RoutingEstimateInput): Promise<RoutingEstimate>;
  status(now?: Date): Promise<RoutingProviderStatus>;
}

const EARTH_RADIUS_M = 6_371_000;

export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_M * c;
}

/**
 * Offline straight-line approximation RoutingProvider (PRD Section 4.5, ADR-0008).
 * Applies a 1.25x urban winding factor and explicitly sets etaIsOffline = true and confidence = "approximate".
 */
export class OfflineDistanceRoutingProvider implements RoutingProvider {
  public readonly providerId = "offline_straight_line_approx";
  public readonly trafficAware = false;
  private readonly windingFactor: number;

  public constructor(windingFactor = 1.25) {
    this.windingFactor = windingFactor;
  }

  public async estimate(input: RoutingEstimateInput): Promise<RoutingEstimate> {
    const now = input.now ?? new Date();
    const straightMeters = haversineDistanceMeters(
      input.originLatitude,
      input.originLongitude,
      input.destinationLatitude,
      input.destinationLongitude
    );
    const distanceMeters = Math.round(straightMeters * this.windingFactor);
    const speedMps = input.mode === "walking" ? 1.35 : input.mode === "transit" ? 5.5 : 8.33;
    const rawSeconds = Math.round(distanceMeters / speedMps);
    const durationSeconds = distanceMeters > 10 ? Math.max(60, rawSeconds) : 0;
    const eta = new Date(now.getTime() + durationSeconds * 1000);

    return {
      durationSeconds,
      distanceMeters,
      estimatedArrival: eta.toISOString(),
      routingSource: this.providerId,
      etaIsOffline: true,
      confidence: "approximate",
      calculatedAt: now.toISOString()
    };
  }

  public async status(now = new Date()): Promise<RoutingProviderStatus> {
    return {
      provider: this.providerId,
      available: true,
      trafficAware: false,
      checkedAt: now.toISOString()
    };
  }
}

export interface GeocodeCacheEntry {
  provider: string;
  attribution: string;
  results: DestinationSearchResult[];
  expiresAtMs: number;
}

export interface GeocodeCacheStore {
  get(queryKey: string, nowMs: number): Promise<GeocodeCacheEntry | null>;
  set(queryKey: string, entry: GeocodeCacheEntry): Promise<void>;
}

export class MemoryGeocodeCacheStore implements GeocodeCacheStore {
  private readonly entries = new Map<string, GeocodeCacheEntry>();

  public async get(queryKey: string, nowMs: number): Promise<GeocodeCacheEntry | null> {
    const found = this.entries.get(queryKey);
    if (!found) return null;
    if (found.expiresAtMs <= nowMs) {
      this.entries.delete(queryKey);
      return null;
    }
    return found;
  }

  public async set(queryKey: string, entry: GeocodeCacheEntry): Promise<void> {
    this.entries.set(queryKey, entry);
  }
}

export interface GeocodeSearchRequest {
  query: string;
  nearLat?: number;
  nearLng?: number;
  limit?: number;
}

export interface GeocodeSearchResponse {
  query: string;
  provider: string;
  attribution: string;
  cached: boolean;
  results: DestinationSearchResult[];
}

export class GeocoderUnavailableError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "GeocoderUnavailableError";
  }
}

export type FetchResponse = {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
};

export type FetchImpl = (
  input: string,
  init?: { headers?: Record<string, string>; signal?: unknown }
) => Promise<FetchResponse>;

interface GlobalRuntimeBindings {
  fetch?: FetchImpl;
  setTimeout?: (cb: () => void, ms: number) => unknown;
  clearTimeout?: (id: unknown) => void;
  AbortController?: new () => { signal: unknown; abort(): void };
}

export interface NominatimGeocoderOptions {
  baseUrl?: string;
  userAgent?: string;
  cache?: GeocodeCacheStore;
  cacheTtlMs?: number;
  minRequestIntervalMs?: number;
  timeoutMs?: number;
  nowMs?: () => number;
  sleepMs?: (ms: number) => Promise<void>;
  fetchImpl?: FetchImpl;
}

interface NominatimRawItem {
  place_id?: string | number;
  name?: string;
  display_name?: string;
  lat?: string;
  lon?: string;
  type?: string;
  class?: string;
}

export const NOMINATIM_ATTRIBUTION = "© OpenStreetMap contributors (Nominatim)";

export function normalizeGeocodeQueryKey(req: GeocodeSearchRequest): string {
  const q = req.query.trim().toLowerCase().replace(/\s+/g, " ");
  const limit = Math.min(10, Math.max(1, req.limit ?? 5));
  const latBucket = typeof req.nearLat === "number" ? req.nearLat.toFixed(2) : "none";
  const lngBucket = typeof req.nearLng === "number" ? req.nearLng.toFixed(2) : "none";
  return `${q}|${limit}|${latBucket}|${lngBucket}`;
}

/**
 * Backend Nominatim geocoding proxy (ADR-0015).
 * Enforces cache-first lookup, <= 1 req/sec outbound rate limit serialization, and custom User-Agent.
 */
export class NominatimGeocodingProvider {
  public readonly providerId = "nominatim";
  private readonly baseUrl: string;
  private readonly userAgent: string;
  private readonly cache: GeocodeCacheStore;
  private readonly cacheTtlMs: number;
  private readonly minRequestIntervalMs: number;
  private readonly timeoutMs: number;
  private readonly nowMs: () => number;
  private readonly sleepMs: (ms: number) => Promise<void>;
  private readonly fetchImpl: NonNullable<NominatimGeocoderOptions["fetchImpl"]>;

  private lastOutboundAtMs = Number.NEGATIVE_INFINITY;
  private queue: Promise<void> = Promise.resolve();

  public constructor(options: NominatimGeocoderOptions = {}) {
    this.baseUrl = (options.baseUrl ?? "https://nominatim.openstreetmap.org").replace(/\/+$/, "");
    this.userAgent = options.userAgent ?? "KAVACH-Safety-Backend/1.0 (self-hosted)";
    this.cache = options.cache ?? new MemoryGeocodeCacheStore();
    this.cacheTtlMs = options.cacheTtlMs ?? 24 * 60 * 60 * 1000;
    this.minRequestIntervalMs = options.minRequestIntervalMs ?? 1000;
    this.timeoutMs = options.timeoutMs ?? 5000;
    this.nowMs = options.nowMs ?? (() => Date.now());
    const g = globalThis as unknown as GlobalRuntimeBindings;
    this.sleepMs =
      options.sleepMs ??
      ((ms: number) =>
        new Promise((resolve) => {
          if (typeof g.setTimeout === "function") {
            g.setTimeout(resolve, ms);
          } else {
            resolve();
          }
        }));
    this.fetchImpl =
      options.fetchImpl ??
      ((input, init) => {
        if (typeof g.fetch !== "function") {
          throw new GeocoderUnavailableError("Fetch runtime unavailable");
        }
        return g.fetch(input, init);
      });
  }

  public async search(request: GeocodeSearchRequest): Promise<GeocodeSearchResponse> {
    const trimmed = request.query.trim();
    const limit = Math.min(10, Math.max(1, request.limit ?? 5));
    const key = normalizeGeocodeQueryKey({ ...request, query: trimmed, limit });
    const now = this.nowMs();

    const cached = await this.cache.get(key, now);
    if (cached) {
      return {
        query: trimmed,
        provider: cached.provider,
        attribution: cached.attribution,
        cached: true,
        results: cached.results
      };
    }

    const results = await this.enqueueRateLimited(async () => {
      // Re-check cache after waiting on rate-limit lock in case same query completed while queued.
      const recheck = await this.cache.get(key, this.nowMs());
      if (recheck) {
        return { results: recheck.results, cachedAfterWait: true };
      }

      const elapsedSinceLast = this.nowMs() - this.lastOutboundAtMs;
      if (
        elapsedSinceLast < this.minRequestIntervalMs &&
        this.lastOutboundAtMs !== Number.NEGATIVE_INFINITY
      ) {
        await this.sleepMs(this.minRequestIntervalMs - elapsedSinceLast);
      }

      const params = [
        `q=${encodeURIComponent(trimmed)}`,
        "format=jsonv2",
        `limit=${limit}`,
        "addressdetails=1"
      ];
      if (typeof request.nearLat === "number" && typeof request.nearLng === "number") {
        const delta = 0.5;
        const viewbox = `${request.nearLng - delta},${request.nearLat + delta},${request.nearLng + delta},${request.nearLat - delta}`;
        params.push(`viewbox=${encodeURIComponent(viewbox)}`);
      }
      const searchUrl = `${this.baseUrl}/search?${params.join("&")}`;

      const g = globalThis as unknown as GlobalRuntimeBindings;
      const controller = typeof g.AbortController === "function" ? new g.AbortController() : null;
      const timer =
        controller && typeof g.setTimeout === "function"
          ? g.setTimeout(() => controller.abort(), this.timeoutMs)
          : null;
      this.lastOutboundAtMs = this.nowMs();
      try {
        const res = await this.fetchImpl(searchUrl, {
          headers: {
            "User-Agent": this.userAgent,
            Accept: "application/json"
          },
          ...(controller ? { signal: controller.signal } : {})
        });
        if (!res.ok) {
          throw new GeocoderUnavailableError(`Geocoding provider returned HTTP ${res.status}`);
        }
        const raw = (await res.json()) as unknown;
        if (!Array.isArray(raw)) {
          throw new GeocoderUnavailableError("Geocoding provider returned malformed JSON payload");
        }
        const parsed: DestinationSearchResult[] = [];
        for (const row of raw) {
          const item = row as NominatimRawItem;
          const lat = Number(item.lat);
          const lng = Number(item.lon);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
          const displayName =
            typeof item.display_name === "string" && item.display_name.trim().length > 0
              ? item.display_name.trim()
              : trimmed;
          const primaryName =
            typeof item.name === "string" && item.name.trim().length > 0
              ? item.name.trim()
              : displayName.split(",")[0]?.trim() || trimmed;
          parsed.push({
            placeId: String(item.place_id ?? `${lat.toFixed(5)},${lng.toFixed(5)}`),
            name: primaryName,
            displayName,
            latitude: lat,
            longitude: lng,
            category:
              typeof item.type === "string"
                ? item.type
                : typeof item.class === "string"
                  ? item.class
                  : null,
            provider: this.providerId,
            attribution: NOMINATIM_ATTRIBUTION
          });
        }
        await this.cache.set(key, {
          provider: this.providerId,
          attribution: NOMINATIM_ATTRIBUTION,
          results: parsed,
          expiresAtMs: this.nowMs() + this.cacheTtlMs
        });
        return { results: parsed, cachedAfterWait: false };
      } catch (err) {
        if (err instanceof GeocoderUnavailableError) throw err;
        throw new GeocoderUnavailableError(
          err instanceof Error ? err.message : "Geocoding request failed"
        );
      } finally {
        if (timer !== null && typeof g.clearTimeout === "function") {
          g.clearTimeout(timer);
        }
      }
    });

    return {
      query: trimmed,
      provider: this.providerId,
      attribution: NOMINATIM_ATTRIBUTION,
      cached: results.cachedAfterWait,
      results: results.results
    };
  }

  private enqueueRateLimited<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }
}
