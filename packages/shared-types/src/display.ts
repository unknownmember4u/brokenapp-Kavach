import { classifyHorizontalAccuracy, type AccuracyClassification } from "./index.js";

export type LocationDisplayStatus = "LIVE" | "DELAYED" | "STALE" | "UNAVAILABLE";

export interface DisplayStatusInput {
  ageMs: number | null;
  accuracyMeters: number | null;
  isPermissionGranted?: boolean;
  isGpsAvailable?: boolean;
  isMock?: boolean;
  delayedThresholdMs?: number;
  staleThresholdMs?: number;
}

export interface HonestDisplayStatus {
  status: LocationDisplayStatus;
  isLive: boolean;
  accuracyClass: AccuracyClassification;
  label: string;
  warningText: string | null;
}

export const DEFAULT_DELAYED_THRESHOLD_MS = 20_000;
export const DEFAULT_STALE_THRESHOLD_MS = 120_000;

/**
 * Classifies location freshness & reliability honestly for both mobile and dashboard UI.
 * Never classifies aged, denied, or unavailable fixes as LIVE.
 */
export function classifyLocationDisplayStatus(input: DisplayStatusInput): HonestDisplayStatus {
  const permissionOk = input.isPermissionGranted ?? true;
  const gpsOk = input.isGpsAvailable ?? true;
  const delayedThreshold = input.delayedThresholdMs ?? DEFAULT_DELAYED_THRESHOLD_MS;
  const staleThreshold = input.staleThresholdMs ?? DEFAULT_STALE_THRESHOLD_MS;

  if (
    !permissionOk ||
    !gpsOk ||
    input.ageMs === null ||
    input.accuracyMeters === null ||
    !Number.isFinite(input.ageMs) ||
    !Number.isFinite(input.accuracyMeters)
  ) {
    return {
      status: "UNAVAILABLE",
      isLive: false,
      accuracyClass: "poor",
      label: "UNAVAILABLE · Awaiting valid location fix",
      warningText: !permissionOk
        ? "Location permission denied"
        : !gpsOk
          ? "GPS sensor disabled"
          : "No recent fix available"
    };
  }

  const boundedAgeMs = Math.max(0, input.ageMs);
  const ageSec = Math.round(boundedAgeMs / 1000);
  const accRounded = Math.round(input.accuracyMeters);
  const accuracyClass = classifyHorizontalAccuracy(input.accuracyMeters);

  const warnings: string[] = [];
  if (input.isMock) {
    warnings.push("Mock location reported by device");
  }
  if (input.accuracyMeters > 50) {
    warnings.push(`Low GPS precision (±${accRounded} m)`);
  }

  if (boundedAgeMs > staleThreshold) {
    warnings.unshift(`Last fix is ${ageSec}s old`);
    return {
      status: "STALE",
      isLive: false,
      accuracyClass,
      label: `STALE (${ageSec}s old) · ±${accRounded}m`,
      warningText: warnings.join(" · ")
    };
  }

  if (boundedAgeMs > delayedThreshold) {
    return {
      status: "DELAYED",
      isLive: false,
      accuracyClass,
      label: `DELAYED (${ageSec}s ago) · ±${accRounded}m`,
      warningText: warnings.length > 0 ? warnings.join(" · ") : `Update delayed (${ageSec}s)`
    };
  }

  return {
    status: "LIVE",
    isLive: true,
    accuracyClass,
    label: `LIVE · ±${accRounded}m (${accuracyClass})`,
    warningText: warnings.length > 0 ? warnings.join(" · ") : null
  };
}

export interface RawDisplayPoint {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  bearingDegrees: number | null;
  observedAtMs: number;
}

export interface SmoothedDisplayPoint {
  latitude: number;
  longitude: number;
  bearingDegrees: number | null;
  accuracyMeters: number;
  isSmoothed: boolean;
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const r = 6_371_000;
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
}

/**
 * Display-only location smoother (Addendum A.4).
 * Never mutates stored raw fixes; scales smoothing gain by reported horizontal accuracy
 * and resets on stale gaps or large spatial jumps.
 */
export class DisplayLocationSmoother {
  private lastPoint: SmoothedDisplayPoint | null = null;
  private lastObservedAtMs: number | null = null;

  constructor(
    private readonly maxGapMs = 30_000,
    private readonly jumpResetMeters = 500
  ) {}

  update(raw: RawDisplayPoint, isStale = false): SmoothedDisplayPoint {
    // Never animate or smooth stale data
    if (isStale) {
      this.lastPoint = {
        latitude: raw.latitude,
        longitude: raw.longitude,
        bearingDegrees: raw.bearingDegrees,
        accuracyMeters: raw.accuracyMeters,
        isSmoothed: false
      };
      this.lastObservedAtMs = raw.observedAtMs;
      return { ...this.lastPoint };
    }

    if (!this.lastPoint || this.lastObservedAtMs === null) {
      this.lastPoint = {
        latitude: raw.latitude,
        longitude: raw.longitude,
        bearingDegrees: raw.bearingDegrees,
        accuracyMeters: raw.accuracyMeters,
        isSmoothed: false
      };
      this.lastObservedAtMs = raw.observedAtMs;
      return { ...this.lastPoint };
    }

    const dtMs = raw.observedAtMs - this.lastObservedAtMs;
    const distance = haversineDistanceMeters(
      this.lastPoint.latitude,
      this.lastPoint.longitude,
      raw.latitude,
      raw.longitude
    );

    if (dtMs < 0 || dtMs > this.maxGapMs || distance > this.jumpResetMeters) {
      this.lastPoint = {
        latitude: raw.latitude,
        longitude: raw.longitude,
        bearingDegrees: raw.bearingDegrees,
        accuracyMeters: raw.accuracyMeters,
        isSmoothed: false
      };
      this.lastObservedAtMs = raw.observedAtMs;
      return { ...this.lastPoint };
    }

    // Higher accuracy (smaller meters) -> higher alpha (trusts new point more)
    const safeAcc = Math.max(5, raw.accuracyMeters);
    const alpha = Math.min(0.85, Math.max(0.2, 10 / safeAcc));

    const smoothedLat = this.lastPoint.latitude + alpha * (raw.latitude - this.lastPoint.latitude);
    const smoothedLng =
      this.lastPoint.longitude + alpha * (raw.longitude - this.lastPoint.longitude);

    let smoothedBearing = raw.bearingDegrees;
    if (raw.bearingDegrees !== null && this.lastPoint.bearingDegrees !== null) {
      const diff = ((raw.bearingDegrees - this.lastPoint.bearingDegrees + 540) % 360) - 180;
      smoothedBearing = (this.lastPoint.bearingDegrees + alpha * diff + 360) % 360;
    }

    this.lastPoint = {
      latitude: smoothedLat,
      longitude: smoothedLng,
      bearingDegrees: smoothedBearing,
      accuracyMeters: raw.accuracyMeters,
      isSmoothed: true
    };
    this.lastObservedAtMs = raw.observedAtMs;
    return { ...this.lastPoint };
  }

  reset(): void {
    this.lastPoint = null;
    this.lastObservedAtMs = null;
  }
}

export interface GeoJsonPolygonFeature {
  type: "Feature";
  geometry: {
    type: "Polygon";
    coordinates: [Array<[number, number]>];
  };
  properties: {
    accuracyMeters: number;
  };
}

/**
 * Generates a geodesic accuracy circle polygon around (longitude, latitude) in meters.
 */
export function createAccuracyCircleGeoJson(
  longitude: number,
  latitude: number,
  accuracyMeters: number,
  steps = 32
): GeoJsonPolygonFeature {
  const radius = Math.max(1, Number.isFinite(accuracyMeters) ? accuracyMeters : 1);
  const latRad = toRadians(latitude);
  const metersPerDegLat = 111_320;
  const metersPerDegLon = Math.max(1e-5, 111_320 * Math.cos(latRad));

  const ring: Array<[number, number]> = [];
  for (let i = 0; i <= steps; i += 1) {
    const angle = (i / steps) * 2 * Math.PI;
    const dx = Math.cos(angle) * radius;
    const dy = Math.sin(angle) * radius;
    ring.push([longitude + dx / metersPerDegLon, latitude + dy / metersPerDegLat]);
  }

  return {
    type: "Feature",
    geometry: {
      type: "Polygon",
      coordinates: [ring]
    },
    properties: {
      accuracyMeters: radius
    }
  };
}

/**
 * Display-only route snapping for map rendering (CLAUDE.md Rule 5 / PRD Section 4.5).
 * Never mutates stored raw GPS fixes; snaps only when displayStatus is LIVE, not mock,
 * and within maxSnapDistanceMeters of route geometry.
 */
export function snapCoordinateToRouteForDisplay(params: {
  longitude: number;
  latitude: number;
  displayStatus: LocationDisplayStatus;
  isMock: boolean;
  route: ReadonlyArray<[number, number]>;
  maxSnapDistanceMeters?: number;
}): { longitude: number; latitude: number; snapped: boolean } {
  const maxSnap = params.maxSnapDistanceMeters ?? 35;
  if (params.displayStatus !== "LIVE" || params.isMock || params.route.length < 2) {
    return { longitude: params.longitude, latitude: params.latitude, snapped: false };
  }

  const cosLat = Math.cos(toRadians(params.latitude));
  let bestDist = Number.POSITIVE_INFINITY;
  let bestLng = params.longitude;
  let bestLat = params.latitude;

  for (let i = 0; i < params.route.length - 1; i++) {
    const a = params.route[i];
    const b = params.route[i + 1];
    if (!a || !b) continue;
    const ax = (a[0] - params.longitude) * cosLat;
    const ay = a[1] - params.latitude;
    const bx = (b[0] - params.longitude) * cosLat;
    const by = b[1] - params.latitude;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-18 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq)) : 0;
    const projLng = a[0] + t * (b[0] - a[0]);
    const projLat = a[1] + t * (b[1] - a[1]);
    const dM = haversineDistanceMeters(params.latitude, params.longitude, projLat, projLng);
    if (dM < bestDist) {
      bestDist = dM;
      bestLng = projLng;
      bestLat = projLat;
    }
  }

  if (bestDist <= maxSnap) {
    return { longitude: bestLng, latitude: bestLat, snapped: true };
  }
  return { longitude: params.longitude, latitude: params.latitude, snapped: false };
}
