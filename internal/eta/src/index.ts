import type {
  EtaConfidence,
  LocationQualityState,
  RouteCoordinate,
  RouteMode,
  RoutingMode
} from "@kavach/shared-types";

export const MODULE_ID = "internal/eta" as const;

export interface ModuleDescriptor {
  readonly id: typeof MODULE_ID;
  readonly description: string;
  readonly phaseStatus: "implemented";
}

export const descriptor: ModuleDescriptor = {
  id: MODULE_ID,
  description:
    "Route geometry projection, ETA stabilization hysteresis, confidence rules, recalculation policy, and replay trip evaluation",
  phaseStatus: "implemented"
};

const EARTH_RADIUS_M = 6_371_000;

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_M * c;
}

export interface RouteProjection {
  snappedLongitude: number;
  snappedLatitude: number;
  distanceToRouteMeters: number;
  traveledMeters: number;
  remainingMeters: number;
  totalRouteMeters: number;
  nearestSegmentIndex: number;
  routeProgress: number;
}

/**
 * Projects a lat/lng fix onto an ordered [lng, lat] route polyline and enforces
 * monotonic forward progress when minSegmentIndex is supplied.
 */
export function projectFixOntoRoute(
  latitude: number,
  longitude: number,
  route: readonly RouteCoordinate[],
  minSegmentIndex = 0
): RouteProjection {
  if (route.length === 0) {
    return {
      snappedLongitude: longitude,
      snappedLatitude: latitude,
      distanceToRouteMeters: 0,
      traveledMeters: 0,
      remainingMeters: 0,
      totalRouteMeters: 0,
      nearestSegmentIndex: 0,
      routeProgress: 0
    };
  }

  if (route.length === 1) {
    const pt = route[0];
    if (!pt) {
      return {
        snappedLongitude: longitude,
        snappedLatitude: latitude,
        distanceToRouteMeters: 0,
        traveledMeters: 0,
        remainingMeters: 0,
        totalRouteMeters: 0,
        nearestSegmentIndex: 0,
        routeProgress: 0
      };
    }
    const dist = haversineMeters(latitude, longitude, pt[1], pt[0]);
    return {
      snappedLongitude: pt[0],
      snappedLatitude: pt[1],
      distanceToRouteMeters: dist,
      traveledMeters: 0,
      remainingMeters: dist,
      totalRouteMeters: dist,
      nearestSegmentIndex: 0,
      routeProgress: 0
    };
  }

  const cumulative: number[] = [0];
  let totalRouteMeters = 0;
  for (let i = 0; i < route.length - 1; i++) {
    const a = route[i];
    const b = route[i + 1];
    if (!a || !b) continue;
    totalRouteMeters += haversineMeters(a[1], a[0], b[1], b[0]);
    cumulative.push(totalRouteMeters);
  }

  const startIdx = Math.max(0, Math.min(minSegmentIndex, route.length - 2));
  const cosLat = Math.cos((latitude * Math.PI) / 180);

  let bestSeg = startIdx;
  let bestDistM = Number.POSITIVE_INFINITY;
  let bestLng = longitude;
  let bestLat = latitude;
  let bestT = 0;

  for (let i = startIdx; i < route.length - 1; i++) {
    const a = route[i];
    const b = route[i + 1];
    if (!a || !b) continue;
    const ax = (a[0] - longitude) * cosLat;
    const ay = a[1] - latitude;
    const bx = (b[0] - longitude) * cosLat;
    const by = b[1] - latitude;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-18 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq)) : 0;
    const projLng = a[0] + t * (b[0] - a[0]);
    const projLat = a[1] + t * (b[1] - a[1]);
    const dM = haversineMeters(latitude, longitude, projLat, projLng);
    if (dM < bestDistM) {
      bestDistM = dM;
      bestSeg = i;
      bestLng = projLng;
      bestLat = projLat;
      bestT = t;
    }
  }

  const segStartCum = cumulative[bestSeg] ?? 0;
  const segEndCum = cumulative[bestSeg + 1] ?? totalRouteMeters;
  const traveledMeters = segStartCum + bestT * (segEndCum - segStartCum);
  const remainingMeters = Math.max(0, totalRouteMeters - traveledMeters);
  const routeProgress =
    totalRouteMeters > 0 ? Math.max(0, Math.min(1, traveledMeters / totalRouteMeters)) : 0;

  return {
    snappedLongitude: bestLng,
    snappedLatitude: bestLat,
    distanceToRouteMeters: bestDistM,
    traveledMeters,
    remainingMeters,
    totalRouteMeters,
    nearestSegmentIndex: bestSeg,
    routeProgress
  };
}

/**
 * Display-only route snapping (PRD Section 4.5, CLAUDE.md Rule 5).
 * Only snaps UI marker when GPS quality is accepted, not mock, and within maxSnapDistanceM.
 * Raw fix inputs are never modified.
 */
export function snapFixForDisplayOnly(params: {
  latitude: number;
  longitude: number;
  qualityState: LocationQualityState;
  isMock: boolean;
  route: readonly RouteCoordinate[];
  minSegmentIndex?: number;
  maxSnapDistanceM?: number;
}): { longitude: number; latitude: number; snapped: boolean; distanceToRouteMeters: number } {
  const maxSnap = params.maxSnapDistanceM ?? 35;
  if (
    params.route.length < 2 ||
    params.isMock ||
    (params.qualityState !== "HIGH_CONFIDENCE" && params.qualityState !== "ACCEPTABLE")
  ) {
    return {
      longitude: params.longitude,
      latitude: params.latitude,
      snapped: false,
      distanceToRouteMeters: 0
    };
  }
  const projection = projectFixOntoRoute(
    params.latitude,
    params.longitude,
    params.route,
    params.minSegmentIndex ?? 0
  );
  if (projection.distanceToRouteMeters <= maxSnap) {
    return {
      longitude: projection.snappedLongitude,
      latitude: projection.snappedLatitude,
      snapped: true,
      distanceToRouteMeters: projection.distanceToRouteMeters
    };
  }
  return {
    longitude: params.longitude,
    latitude: params.latitude,
    snapped: false,
    distanceToRouteMeters: projection.distanceToRouteMeters
  };
}

export interface ConfidenceInput {
  routingMode: RoutingMode;
  qualityState: LocationQualityState;
  accuracyMeters: number;
  isMock: boolean;
  deviationMeters: number;
  etaAgeMs: number;
}

/**
 * Enforces HIGH / MEDIUM / LOW ETA confidence without overclaiming for offline or noisy GPS.
 */
export function classifyEtaConfidence(input: ConfidenceInput): EtaConfidence {
  if (
    input.isMock ||
    input.qualityState === "UNAVAILABLE" ||
    input.qualityState === "STALE" ||
    input.qualityState === "LOW_CONFIDENCE" ||
    !Number.isFinite(input.accuracyMeters) ||
    input.accuracyMeters > 100 ||
    input.deviationMeters > 150 ||
    input.routingMode === "offline"
  ) {
    return "low";
  }

  if (
    input.routingMode === "online" &&
    input.qualityState === "HIGH_CONFIDENCE" &&
    input.accuracyMeters <= 35 &&
    input.deviationMeters <= 50 &&
    input.etaAgeMs <= 180_000
  ) {
    return "high";
  }

  return "medium";
}

/**
 * Hysteresis + deadband stabilizer preventing ETA jumps caused by minor GPS noise.
 */
export class EtaStabilizer {
  private lastPublishedDurationS: number | null = null;
  private lastPublishedAtMs: number | null = null;
  private pendingDirection: -1 | 0 | 1 = 0;
  private pendingCount = 0;

  public stabilize(
    rawDurationSeconds: number,
    nowMs: number,
    forceImmediate = false
  ): { durationSeconds: number; jumpedSuppressed: boolean } {
    const clean = Math.max(0, Math.round(rawDurationSeconds));
    if (this.lastPublishedDurationS === null || this.lastPublishedAtMs === null || forceImmediate) {
      this.lastPublishedDurationS = clean;
      this.lastPublishedAtMs = nowMs;
      this.pendingDirection = 0;
      this.pendingCount = 0;
      return { durationSeconds: clean, jumpedSuppressed: false };
    }

    const elapsedSincePublishS = Math.max(0, (nowMs - this.lastPublishedAtMs) / 1000);
    const expectedCurrentS = Math.max(0, this.lastPublishedDurationS - elapsedSincePublishS);
    const diff = clean - expectedCurrentS;
    const deadbandS = Math.max(90, expectedCurrentS * 0.1);

    if (Math.abs(diff) <= deadbandS) {
      // Decay smoothly with elapsed wall time while ignoring GPS noise spikes
      const smooth = Math.round(expectedCurrentS);
      this.lastPublishedDurationS = smooth;
      this.lastPublishedAtMs = nowMs;
      this.pendingDirection = 0;
      this.pendingCount = 0;
      return {
        durationSeconds: smooth,
        jumpedSuppressed: Math.abs(clean - expectedCurrentS) >= 15
      };
    }

    const dir: -1 | 1 = diff > 0 ? 1 : -1;
    if (this.pendingDirection === dir) {
      this.pendingCount += 1;
    } else {
      this.pendingDirection = dir;
      this.pendingCount = 1;
    }

    if (this.pendingCount >= 2) {
      this.lastPublishedDurationS = clean;
      this.lastPublishedAtMs = nowMs;
      this.pendingDirection = 0;
      this.pendingCount = 0;
      return { durationSeconds: clean, jumpedSuppressed: false };
    }

    const held = Math.round(expectedCurrentS);
    this.lastPublishedDurationS = held;
    this.lastPublishedAtMs = nowMs;
    return { durationSeconds: held, jumpedSuppressed: true };
  }

  public reset(): void {
    this.lastPublishedDurationS = null;
    this.lastPublishedAtMs = null;
    this.pendingDirection = 0;
    this.pendingCount = 0;
  }
}

export interface RecalculationCheckInput {
  latitude: number;
  longitude: number;
  deviationMeters: number;
  nowElapsedMs: number;
  nowWallMs: number;
  currentEtaWallMs: number;
  isOnline: boolean;
  trafficChanged: boolean;
}

export interface RecalculationDecision {
  shouldRecalculate: boolean;
  allowOnlineRequest: boolean;
  reason: string | null;
}

export class RecalculationPolicy {
  private lastCalcElapsedMs: number | null = null;
  private lastOnlineReqElapsedMs: number | null = null;
  private lastCalcLat: number | null = null;
  private lastCalcLng: number | null = null;
  private wasOnline = false;
  private consecutiveDeviationCount = 0;
  private onlineRequestCount = 0;

  public constructor(
    private readonly maxOnlineRequestsPerJourney = 60,
    private readonly minOnlineIntervalMs = 30_000,
    private readonly moveThresholdM = 150,
    private readonly deviationThresholdM = 100,
    private readonly staleIntervalMs = 180_000
  ) {}

  public evaluate(input: RecalculationCheckInput): RecalculationDecision {
    const movedSinceLast =
      this.lastCalcLat !== null && this.lastCalcLng !== null
        ? haversineMeters(this.lastCalcLat, this.lastCalcLng, input.latitude, input.longitude)
        : Number.POSITIVE_INFINITY;

    if (input.deviationMeters > this.deviationThresholdM) {
      this.consecutiveDeviationCount += 1;
    } else {
      this.consecutiveDeviationCount = 0;
    }

    const reconnected = !this.wasOnline && input.isOnline;
    const isStale =
      this.lastCalcElapsedMs === null ||
      input.nowElapsedMs - this.lastCalcElapsedMs >= this.staleIntervalMs;
    const isDelayed = input.nowWallMs > input.currentEtaWallMs;
    const movedSignificantly = movedSinceLast >= this.moveThresholdM;
    const deviated = this.consecutiveDeviationCount >= 2;

    let reason: string | null = null;
    if (this.lastCalcElapsedMs === null) {
      reason = "initial";
    } else if (deviated) {
      reason = "route_deviation";
    } else if (reconnected) {
      reason = "connectivity_restored";
    } else if (input.trafficChanged) {
      reason = "traffic_changed";
    } else if (isDelayed) {
      reason = "eta_delayed";
    } else if (isStale) {
      reason = "eta_stale";
    } else if (movedSignificantly) {
      reason = "significant_movement";
    }

    const rateLimitElapsed =
      this.lastOnlineReqElapsedMs === null ||
      input.nowElapsedMs - this.lastOnlineReqElapsedMs >= this.minOnlineIntervalMs;
    const withinCap = this.onlineRequestCount < this.maxOnlineRequestsPerJourney;
    const allowOnlineRequest =
      Boolean(reason) &&
      input.isOnline &&
      (rateLimitElapsed || deviated || reconnected) &&
      withinCap;

    return {
      shouldRecalculate: reason !== null,
      allowOnlineRequest,
      reason
    };
  }

  public recordCalculated(params: {
    latitude: number;
    longitude: number;
    nowElapsedMs: number;
    isOnline: boolean;
    usedOnlineProvider: boolean;
  }): void {
    this.lastCalcElapsedMs = params.nowElapsedMs;
    this.lastCalcLat = params.latitude;
    this.lastCalcLng = params.longitude;
    this.wasOnline = params.isOnline;
    if (params.usedOnlineProvider) {
      this.lastOnlineReqElapsedMs = params.nowElapsedMs;
      this.onlineRequestCount += 1;
      this.consecutiveDeviationCount = 0;
    }
  }

  public getOnlineRequestCount(): number {
    return this.onlineRequestCount;
  }
}

export interface TripEvalFix {
  latitude: number;
  longitude: number;
  accuracy: number;
  speed: number | null;
  recordedAt: string;
  isMock?: boolean;
  isOnline?: boolean;
}

export interface TripEvaluationSample {
  recordedAt: string;
  predictedArrival: string;
  actualArrival: string;
  errorSeconds: number;
  absErrorSeconds: number;
  remainingMeters: number;
  confidence: EtaConfidence;
  routingMode: RoutingMode;
  recalculated: boolean;
}

export interface TripEvaluationReport {
  waypointCount: number;
  actualArrival: string;
  maeSeconds: number;
  rmseSeconds: number;
  p95ErrorSeconds: number;
  maxErrorSeconds: number;
  recalculationCount: number;
  onlineRequests: number;
  offlineFallbackCount: number;
  suppressedNoiseJumps: number;
  confidenceCounts: Record<EtaConfidence, number>;
  samples: TripEvaluationSample[];
}

export function evaluateRecordedTripEta(params: {
  fixes: readonly TripEvalFix[];
  destinationLatitude: number;
  destinationLongitude: number;
  routeGeometry?: readonly RouteCoordinate[];
  mode?: RouteMode;
}): TripEvaluationReport {
  const {
    fixes,
    destinationLatitude,
    destinationLongitude,
    routeGeometry,
    mode = "driving"
  } = params;
  if (fixes.length === 0) {
    throw new Error("Cannot evaluate ETA on an empty trip");
  }

  const lastFix = fixes[fixes.length - 1];
  const startFix = fixes[0];
  if (!lastFix || !startFix) {
    throw new Error("Cannot evaluate ETA on an empty trip");
  }
  const actualArrivalMs = Date.parse(lastFix.recordedAt);
  const fallbackProfileSpeedMps = mode === "walking" ? 1.35 : mode === "transit" ? 5.5 : 8.33;
  const route =
    routeGeometry && routeGeometry.length >= 2
      ? routeGeometry
      : ([
          [startFix.longitude, startFix.latitude],
          [destinationLongitude, destinationLatitude]
        ] as RouteCoordinate[]);

  const stabilizer = new EtaStabilizer();
  const policy = new RecalculationPolicy();
  let minSegmentIdx = 0;
  let observedEwmaSpeed: number | null = null;
  let observedSpeedSamples = 0;
  let recalculationCount = 0;
  let offlineFallbackCount = 0;
  let suppressedNoiseJumps = 0;
  let currentEtaMs = Date.parse(startFix.recordedAt) + 60_000;
  const startTimeMs = Date.parse(startFix.recordedAt);
  const confidenceCounts: Record<EtaConfidence, number> = { high: 0, medium: 0, low: 0 };
  const samples: TripEvaluationSample[] = [];

  for (let i = 0; i < fixes.length; i++) {
    const fix = fixes[i];
    if (!fix) continue;
    const nowMs = Date.parse(fix.recordedAt);
    const nowElapsedMs = Math.max(0, nowMs - startTimeMs);
    const proj = projectFixOntoRoute(fix.latitude, fix.longitude, route, minSegmentIdx);
    minSegmentIdx = proj.nearestSegmentIndex;

    const qualityState: LocationQualityState =
      fix.accuracy <= 25 ? "HIGH_CONFIDENCE" : fix.accuracy <= 80 ? "ACCEPTABLE" : "LOW_CONFIDENCE";

    if (fix.speed !== null && Number.isFinite(fix.speed) && fix.speed >= 0.4 && fix.speed <= 45) {
      observedEwmaSpeed =
        observedEwmaSpeed === null ? fix.speed : 0.35 * fix.speed + 0.65 * observedEwmaSpeed;
      observedSpeedSamples += 1;
    }

    const blendedSpeedMps =
      observedEwmaSpeed !== null && observedSpeedSamples >= 4
        ? 0.55 * observedEwmaSpeed + 0.45 * fallbackProfileSpeedMps
        : fallbackProfileSpeedMps;

    const isOnline = fix.isOnline ?? false;
    const dec = policy.evaluate({
      latitude: fix.latitude,
      longitude: fix.longitude,
      deviationMeters: proj.distanceToRouteMeters,
      nowElapsedMs,
      nowWallMs: nowMs,
      currentEtaWallMs: currentEtaMs,
      isOnline,
      trafficChanged: false
    });

    const isLast = i === fixes.length - 1;
    const circuity = routeGeometry && routeGeometry.length >= 2 ? 1.0 : 1.25;
    const rawDurationS = isLast
      ? 0
      : Math.max(0, Math.round((proj.remainingMeters * circuity) / blendedSpeedMps));

    if (dec.shouldRecalculate) {
      recalculationCount += 1;
      policy.recordCalculated({
        latitude: fix.latitude,
        longitude: fix.longitude,
        nowElapsedMs,
        isOnline,
        usedOnlineProvider: dec.allowOnlineRequest
      });
    }

    const stab = stabilizer.stabilize(rawDurationS, nowMs, isLast || dec.reason === "initial");
    if (stab.jumpedSuppressed) {
      suppressedNoiseJumps += 1;
    }
    currentEtaMs = nowMs + stab.durationSeconds * 1000;

    const routingMode: RoutingMode = dec.allowOnlineRequest ? "online" : "offline";
    if (routingMode === "offline") {
      offlineFallbackCount += 1;
    }
    const confidence = classifyEtaConfidence({
      routingMode,
      qualityState,
      accuracyMeters: fix.accuracy,
      isMock: Boolean(fix.isMock),
      deviationMeters: proj.distanceToRouteMeters,
      etaAgeMs: 0
    });
    confidenceCounts[confidence] += 1;

    const errorSeconds = Math.round((currentEtaMs - actualArrivalMs) / 1000);
    samples.push({
      recordedAt: fix.recordedAt,
      predictedArrival: new Date(currentEtaMs).toISOString(),
      actualArrival: lastFix.recordedAt,
      errorSeconds,
      absErrorSeconds: Math.abs(errorSeconds),
      remainingMeters: Math.round(proj.remainingMeters),
      confidence,
      routingMode,
      recalculated: dec.shouldRecalculate
    });
  }

  const absErrors = samples.map((s) => s.absErrorSeconds).sort((a, b) => a - b);
  const maeSeconds = Math.round(
    absErrors.reduce((sum, v) => sum + v, 0) / Math.max(1, absErrors.length)
  );
  const rmseSeconds = Math.round(
    Math.sqrt(absErrors.reduce((sum, v) => sum + v * v, 0) / Math.max(1, absErrors.length))
  );
  const p95Idx = Math.min(absErrors.length - 1, Math.floor(absErrors.length * 0.95));
  const p95ErrorSeconds = absErrors[p95Idx] ?? 0;
  const maxErrorSeconds = absErrors[absErrors.length - 1] ?? 0;

  return {
    waypointCount: fixes.length,
    actualArrival: lastFix.recordedAt,
    maeSeconds,
    rmseSeconds,
    p95ErrorSeconds,
    maxErrorSeconds,
    recalculationCount,
    onlineRequests: policy.getOnlineRequestCount(),
    offlineFallbackCount,
    suppressedNoiseJumps,
    confidenceCounts,
    samples
  };
}
