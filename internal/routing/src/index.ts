import type {
  DestinationSearchResult,
  EtaConfidence,
  RouteCoordinate,
  RouteMode,
  RoutingEstimate,
  RoutingProviderDetail,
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
  bypassCache?: boolean;
  now?: Date;
}

export interface RoutingProvider {
  readonly providerId: string;
  readonly trafficAware: boolean;
  estimate(input: RoutingEstimateInput): Promise<RoutingEstimate>;
  status(now?: Date): Promise<RoutingProviderStatus>;
}

/**
 * Decodes Google/OSRM (precision 5) or Valhalla (precision 6) encoded polyline into [lng, lat] coordinates.
 */
export function decodePolyline(encoded: string, precision = 6): RouteCoordinate[] {
  const factor = Math.pow(10, precision);
  const coordinates: RouteCoordinate[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      if (index >= encoded.length) break;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const dLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    coordinates.push([lng / factor, lat / factor]);
  }
  return coordinates;
}

export function encodePolyline(coordinates: readonly RouteCoordinate[], precision = 6): string {
  const factor = Math.pow(10, precision);
  const encodeValue = (num: number): string => {
    let v = num < 0 ? ~(num << 1) : num << 1;
    let out = "";
    while (v >= 0x20) {
      out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    out += String.fromCharCode(v + 63);
    return out;
  };
  let prevLat = 0;
  let prevLng = 0;
  let encoded = "";
  for (const [lng, lat] of coordinates) {
    const iLat = Math.round(lat * factor);
    const iLng = Math.round(lng * factor);
    encoded += encodeValue(iLat - prevLat) + encodeValue(iLng - prevLng);
    prevLat = iLat;
    prevLng = iLng;
  }
  return encoded;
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
 * Offline straight-line approximation RoutingProvider (PRD Section 4.5, ADR-0008, ADR-0016).
 * Applies a 1.25x urban winding factor and explicitly sets etaIsOffline = true, trafficAware = false, and confidence = "low".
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
      routingMode: "offline",
      etaIsOffline: true,
      isCached: false,
      trafficAware: false,
      confidence: "low",
      calculatedAt: now.toISOString(),
      geometry: [
        [input.originLongitude, input.originLatitude],
        [input.destinationLongitude, input.destinationLatitude]
      ]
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

export interface RouteCacheEntry {
  cacheKey: string;
  originLat: number;
  originLng: number;
  destLat: number;
  destLng: number;
  mode: RouteMode;
  routingSource: string;
  durationSeconds: number;
  distanceMeters: number;
  trafficAware: boolean;
  confidence: EtaConfidence;
  geometry: RouteCoordinate[];
  cachedAtMs: number;
  expiresAtMs: number;
}

export interface RouteCacheStore {
  get(cacheKey: string, nowMs: number): Promise<RouteCacheEntry | null>;
  set(entry: RouteCacheEntry): Promise<void>;
}

export class MemoryRouteCacheStore implements RouteCacheStore {
  private readonly entries = new Map<string, RouteCacheEntry>();

  public async get(cacheKey: string, nowMs: number): Promise<RouteCacheEntry | null> {
    const found = this.entries.get(cacheKey);
    if (!found) return null;
    if (found.expiresAtMs <= nowMs) {
      this.entries.delete(cacheKey);
      return null;
    }
    return { ...found, geometry: found.geometry.map((p) => [p[0], p[1]]) };
  }

  public async set(entry: RouteCacheEntry): Promise<void> {
    this.entries.set(entry.cacheKey, {
      ...entry,
      geometry: entry.geometry.map((p) => [p[0], p[1]])
    });
  }
}

export function normalizeRouteCacheKey(input: RoutingEstimateInput): string {
  const mode = input.mode ?? "driving";
  return `${mode}:${input.originLatitude.toFixed(3)},${input.originLongitude.toFixed(3)}->${input.destinationLatitude.toFixed(3)},${input.destinationLongitude.toFixed(3)}`;
}

export class CachedRoutingProvider implements RoutingProvider {
  public readonly providerId = "cached_route";
  public readonly trafficAware = false;

  public constructor(
    private readonly store: RouteCacheStore,
    private readonly nowMs: () => number = () => Date.now()
  ) {}

  public async estimate(input: RoutingEstimateInput): Promise<RoutingEstimate> {
    const now = input.now ?? new Date(this.nowMs());
    const key = normalizeRouteCacheKey(input);
    const cached = await this.store.get(key, now.getTime());
    if (!cached) {
      throw new RoutingProviderUnavailableError("No cached route available");
    }
    const eta = new Date(now.getTime() + cached.durationSeconds * 1000);
    return {
      durationSeconds: cached.durationSeconds,
      distanceMeters: cached.distanceMeters,
      estimatedArrival: eta.toISOString(),
      routingSource: `${this.providerId}:${cached.routingSource}`,
      routingMode: "cached",
      etaIsOffline: true,
      isCached: true,
      // Cached routes must never be presented as live traffic-aware ETA
      trafficAware: false,
      confidence: "medium",
      calculatedAt: now.toISOString(),
      geometry: cached.geometry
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

export class RoutingProviderUnavailableError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "RoutingProviderUnavailableError";
  }
}

export type HttpPostOrGetFetch = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: unknown;
  }
) => Promise<FetchResponse>;

interface ValhallaTripResponse {
  trip?: {
    summary?: { length?: number; time?: number };
    legs?: Array<{ shape?: string; summary?: { length?: number; time?: number } }>;
  };
}

/**
 * Self-hosted Valhalla HTTP /route adapter (ADR-0016).
 * Free-flow OSM road-graph speeds only — always sets trafficAware = false.
 */
export class ValhallaRoutingProvider implements RoutingProvider {
  public readonly providerId = "valhalla_self_hosted";
  public readonly trafficAware = false;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: HttpPostOrGetFetch;

  public constructor(options: {
    baseUrl: string;
    timeoutMs?: number;
    fetchImpl?: HttpPostOrGetFetch;
  }) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? 2500;
    const g = globalThis as unknown as GlobalRuntimeBindings;
    this.fetchImpl =
      options.fetchImpl ??
      ((input, init) => {
        if (typeof g.fetch !== "function") {
          throw new RoutingProviderUnavailableError("Fetch runtime unavailable");
        }
        return g.fetch(input, init);
      });
  }

  public async estimate(input: RoutingEstimateInput): Promise<RoutingEstimate> {
    const now = input.now ?? new Date();
    const costing =
      input.mode === "walking" ? "pedestrian" : input.mode === "transit" ? "bus" : "auto";
    const g = globalThis as unknown as GlobalRuntimeBindings;
    const controller = typeof g.AbortController === "function" ? new g.AbortController() : null;
    const timer =
      controller && typeof g.setTimeout === "function"
        ? g.setTimeout(() => controller.abort(), this.timeoutMs)
        : null;

    try {
      const res = await this.fetchImpl(`${this.baseUrl}/route`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          locations: [
            { lat: input.originLatitude, lon: input.originLongitude },
            { lat: input.destinationLatitude, lon: input.destinationLongitude }
          ],
          costing,
          directions_options: { units: "kilometers" }
        }),
        ...(controller ? { signal: controller.signal } : {})
      });
      if (!res.ok) {
        throw new RoutingProviderUnavailableError(`Valhalla returned HTTP ${res.status}`);
      }
      const data = (await res.json()) as ValhallaTripResponse;
      const summaryTime = data.trip?.summary?.time;
      const summaryLengthKm = data.trip?.summary?.length;
      if (
        typeof summaryTime !== "number" ||
        !Number.isFinite(summaryTime) ||
        typeof summaryLengthKm !== "number" ||
        !Number.isFinite(summaryLengthKm)
      ) {
        throw new RoutingProviderUnavailableError("Malformed Valhalla trip summary");
      }
      const durationSeconds = Math.max(0, Math.round(summaryTime));
      const distanceMeters = Math.max(0, Math.round(summaryLengthKm * 1000));
      const geometry: RouteCoordinate[] = [];
      for (const leg of data.trip?.legs ?? []) {
        if (typeof leg.shape === "string" && leg.shape.length > 0) {
          geometry.push(...decodePolyline(leg.shape, 6));
        }
      }
      if (geometry.length < 2) {
        geometry.push(
          [input.originLongitude, input.originLatitude],
          [input.destinationLongitude, input.destinationLatitude]
        );
      }
      const eta = new Date(now.getTime() + durationSeconds * 1000);
      return {
        durationSeconds,
        distanceMeters,
        estimatedArrival: eta.toISOString(),
        routingSource: this.providerId,
        routingMode: "online",
        etaIsOffline: false,
        isCached: false,
        trafficAware: false,
        confidence: "medium",
        calculatedAt: now.toISOString(),
        geometry
      };
    } catch (err) {
      if (err instanceof RoutingProviderUnavailableError) throw err;
      throw new RoutingProviderUnavailableError(
        err instanceof Error ? err.message : "Valhalla routing failed"
      );
    } finally {
      if (timer !== null && typeof g.clearTimeout === "function") {
        g.clearTimeout(timer);
      }
    }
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

interface CommercialRoutingResponse {
  routes?: Array<{
    summary?: {
      lengthInMeters?: number;
      travelTimeInSeconds?: number;
      trafficDelayInSeconds?: number;
    };
    legs?: Array<{
      points?: Array<{ latitude: number; longitude: number }>;
    }>;
  }>;
}

/**
 * Optional backend-only commercial traffic-aware routing adapter (TomTom-compatible JSON).
 * Secret API key lives strictly in backend config and is never sent to mobile clients.
 */
export class CommercialTrafficRoutingProvider implements RoutingProvider {
  public readonly providerId = "commercial_traffic_api";
  public readonly trafficAware = true;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: HttpPostOrGetFetch;

  public constructor(options: {
    baseUrl: string;
    apiKey: string;
    timeoutMs?: number;
    fetchImpl?: HttpPostOrGetFetch;
  }) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.apiKey = options.apiKey;
    this.timeoutMs = options.timeoutMs ?? 2500;
    const g = globalThis as unknown as GlobalRuntimeBindings;
    this.fetchImpl =
      options.fetchImpl ??
      ((input, init) => {
        if (typeof g.fetch !== "function") {
          throw new RoutingProviderUnavailableError("Fetch runtime unavailable");
        }
        return g.fetch(input, init);
      });
  }

  public async estimate(input: RoutingEstimateInput): Promise<RoutingEstimate> {
    const now = input.now ?? new Date();
    const travelMode =
      input.mode === "walking" ? "pedestrian" : input.mode === "transit" ? "bus" : "car";
    const coords = `${input.originLatitude},${input.originLongitude}:${input.destinationLatitude},${input.destinationLongitude}`;
    const url = `${this.baseUrl}/routing/1/calculateRoute/${coords}/json?traffic=true&travelMode=${travelMode}&key=${encodeURIComponent(this.apiKey)}`;

    const g = globalThis as unknown as GlobalRuntimeBindings;
    const controller = typeof g.AbortController === "function" ? new g.AbortController() : null;
    const timer =
      controller && typeof g.setTimeout === "function"
        ? g.setTimeout(() => controller.abort(), this.timeoutMs)
        : null;

    try {
      const res = await this.fetchImpl(url, {
        method: "GET",
        headers: { Accept: "application/json" },
        ...(controller ? { signal: controller.signal } : {})
      });
      if (!res.ok) {
        throw new RoutingProviderUnavailableError(`Commercial routing returned HTTP ${res.status}`);
      }
      const data = (await res.json()) as CommercialRoutingResponse;
      const route = data.routes?.[0];
      const travelTimeS = route?.summary?.travelTimeInSeconds;
      const lengthM = route?.summary?.lengthInMeters;
      if (
        typeof travelTimeS !== "number" ||
        !Number.isFinite(travelTimeS) ||
        typeof lengthM !== "number" ||
        !Number.isFinite(lengthM)
      ) {
        throw new RoutingProviderUnavailableError("Malformed commercial routing response");
      }

      // Honest check: mark trafficAware true ONLY if traffic delay field is present in summary
      const hasLiveTrafficData = typeof route?.summary?.trafficDelayInSeconds === "number";
      const geometry: RouteCoordinate[] = [];
      for (const leg of route?.legs ?? []) {
        for (const p of leg.points ?? []) {
          if (Number.isFinite(p.latitude) && Number.isFinite(p.longitude)) {
            geometry.push([p.longitude, p.latitude]);
          }
        }
      }
      if (geometry.length < 2) {
        geometry.push(
          [input.originLongitude, input.originLatitude],
          [input.destinationLongitude, input.destinationLatitude]
        );
      }
      const durationSeconds = Math.max(0, Math.round(travelTimeS));
      const eta = new Date(now.getTime() + durationSeconds * 1000);
      return {
        durationSeconds,
        distanceMeters: Math.max(0, Math.round(lengthM)),
        estimatedArrival: eta.toISOString(),
        routingSource: this.providerId,
        routingMode: "online",
        etaIsOffline: false,
        isCached: false,
        trafficAware: hasLiveTrafficData,
        confidence: hasLiveTrafficData ? "high" : "medium",
        calculatedAt: now.toISOString(),
        geometry
      };
    } catch (err) {
      if (err instanceof RoutingProviderUnavailableError) throw err;
      throw new RoutingProviderUnavailableError(
        err instanceof Error ? err.message : "Commercial routing failed"
      );
    } finally {
      if (timer !== null && typeof g.clearTimeout === "function") {
        g.clearTimeout(timer);
      }
    }
  }

  public async status(now = new Date()): Promise<RoutingProviderStatus> {
    return {
      provider: this.providerId,
      available: Boolean(this.apiKey),
      trafficAware: true,
      checkedAt: now.toISOString()
    };
  }
}

export interface RoutingCoordinatorOptions {
  commercialTraffic?: RoutingProvider | null;
  selfHostedValhalla?: RoutingProvider | null;
  routeCache?: RouteCacheStore;
  offlineFallback?: OfflineDistanceRoutingProvider;
  cacheTtlMs?: number;
  nowMs?: () => number;
}

/**
 * Coordinates backend routing across Commercial Traffic -> Self-Hosted Valhalla -> Route Cache -> Offline Distance Fallback.
 */
export class RoutingCoordinator implements RoutingProvider {
  public readonly providerId = "routing_coordinator";
  public readonly trafficAware: boolean;
  private readonly cacheStore: RouteCacheStore;
  private readonly cachedProvider: CachedRoutingProvider;
  private readonly offlineProvider: OfflineDistanceRoutingProvider;
  private readonly cacheTtlMs: number;
  private readonly nowMs: () => number;

  public constructor(private readonly options: RoutingCoordinatorOptions = {}) {
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.cacheStore = options.routeCache ?? new MemoryRouteCacheStore();
    this.cachedProvider = new CachedRoutingProvider(this.cacheStore, this.nowMs);
    this.offlineProvider = options.offlineFallback ?? new OfflineDistanceRoutingProvider();
    this.cacheTtlMs = options.cacheTtlMs ?? 6 * 60 * 60 * 1000;
    this.trafficAware = Boolean(options.commercialTraffic);
  }

  public async estimate(input: RoutingEstimateInput): Promise<RoutingEstimate> {
    const now = input.now ?? new Date(this.nowMs());
    const onlineProviders: RoutingProvider[] = [];
    if (this.options.commercialTraffic) onlineProviders.push(this.options.commercialTraffic);
    if (this.options.selfHostedValhalla) onlineProviders.push(this.options.selfHostedValhalla);

    for (const provider of onlineProviders) {
      try {
        const result = await provider.estimate({ ...input, now });
        await this.cacheStore.set({
          cacheKey: normalizeRouteCacheKey(input),
          originLat: input.originLatitude,
          originLng: input.originLongitude,
          destLat: input.destinationLatitude,
          destLng: input.destinationLongitude,
          mode: input.mode ?? "driving",
          routingSource: result.routingSource,
          durationSeconds: result.durationSeconds,
          distanceMeters: result.distanceMeters,
          trafficAware: result.trafficAware,
          confidence: result.confidence,
          geometry: result.geometry,
          cachedAtMs: now.getTime(),
          expiresAtMs: now.getTime() + this.cacheTtlMs
        });
        return result;
      } catch {
        // Fall through to next provider in priority chain
      }
    }

    if (!input.bypassCache) {
      try {
        return await this.cachedProvider.estimate({ ...input, now });
      } catch {
        // Cache miss -> fall back cleanly to offline distance estimation
      }
    }

    return this.offlineProvider.estimate({ ...input, now });
  }

  public async status(now = new Date()): Promise<RoutingProviderStatus> {
    const providers: RoutingProviderDetail[] = [];
    if (this.options.commercialTraffic) {
      const s = await this.options.commercialTraffic.status(now);
      providers.push({
        id: s.provider,
        kind: "commercial_traffic",
        available: s.available,
        trafficAware: s.trafficAware
      });
    }
    if (this.options.selfHostedValhalla) {
      const s = await this.options.selfHostedValhalla.status(now);
      providers.push({
        id: s.provider,
        kind: "self_hosted",
        available: s.available,
        trafficAware: false
      });
    }
    providers.push({
      id: this.cachedProvider.providerId,
      kind: "cached",
      available: true,
      trafficAware: false
    });
    providers.push({
      id: this.offlineProvider.providerId,
      kind: "offline",
      available: true,
      trafficAware: false
    });

    const primary = providers[0];
    return {
      provider: primary ? primary.id : this.offlineProvider.providerId,
      available: true,
      trafficAware: Boolean(this.options.commercialTraffic && primary?.trafficAware),
      checkedAt: now.toISOString(),
      providers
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
