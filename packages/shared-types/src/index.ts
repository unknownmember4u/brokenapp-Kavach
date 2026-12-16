export type UserRole = "primary" | "trusted_contact";

export type LocationQualityState =
  "ACQUIRING" | "HIGH_CONFIDENCE" | "ACCEPTABLE" | "LOW_CONFIDENCE" | "STALE" | "UNAVAILABLE";

export type AccuracyClassification = "excellent" | "good" | "moderate" | "low" | "poor";

export type MovementState = "stationary" | "walking" | "vehicle" | "unknown";

export type NetworkStatus =
  | "online_wifi"
  | "online_cellular"
  | "offline"
  | "captive_portal"
  | "online_backend_unreachable"
  | "unknown";

export type JourneyState =
  | "draft"
  | "active"
  | "in_progress"
  | "delayed"
  | "arrived"
  | "cancelled"
  | "expired"
  | "interrupted";

export type EmergencyEventType =
  "sos" | "delay_escalation" | "battery_critical" | "sensor_unavailable";

export type EmergencyStatus = "active" | "acknowledged" | "cancelled" | "resolved";

export type NotificationChannel = "sms" | "web_push" | "sse";

export type DeliveryStatus =
  "created" | "queued" | "sending" | "sent" | "delivered" | "failed" | "acknowledged";

export type ApiErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFLICT"
  | "IDEMPOTENCY_CONFLICT"
  | "RATE_LIMITED"
  | "SERVICE_UNAVAILABLE"
  | "INTERNAL_ERROR";

export interface PermissionScope {
  liveLocation: boolean;
  journeyStatus: boolean;
  emergencyAlerts: boolean;
  deviceHealth: boolean;
}

export interface LocationRecord {
  id: string;
  deviceId: string;
  clientSeq: number;
  latitude: number;
  longitude: number;
  accuracy: number;
  altitude: number | null;
  speed: number | null;
  bearing: number | null;
  provider: string;
  isMock: boolean;
  batteryLevel: number;
  networkStatus: NetworkStatus;
  recordedAt: string;
  receivedAt?: string;
}

export interface BatchLocationItemResult {
  id: string;
  clientSeq: number;
  status: "accepted" | "duplicate" | "rejected";
  errorCode?: ApiErrorCode;
  message?: string;
}

export interface BatchLocationIngestResponse {
  acceptedCount: number;
  duplicateCount: number;
  rejectedCount: number;
  serverTimeMs: number;
  results: BatchLocationItemResult[];
}

export interface PaginationMeta {
  limit: number;
  nextCursor: string | null;
  hasMore: boolean;
}

export type RouteMode = "walking" | "driving" | "transit";
export type DestinationCategory = "home" | "college" | "work" | "custom";

export interface SavedDestination {
  id: string;
  userId: string;
  name: string;
  address: string | null;
  latitude: number;
  longitude: number;
  geofenceRadiusM: number;
  preferredRouteMode: RouteMode;
  category: DestinationCategory;
  isDefault: boolean;
  version?: number;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UserSettingsRecord {
  userId: string;
  preferredRouteMode: RouteMode;
  defaultGeofenceRadiusM: number;
  missingHeartbeatThresholdMs: number;
  lowLightMap: boolean;
  version: number;
  updatedSeq: number;
  updatedAt: string;
}

export interface HeartbeatStatusSnapshot {
  subjectUserId: string;
  activeSharing: boolean;
  lastHeartbeatAt: string | null;
  elapsedSinceHeartbeatMs: number | null;
  thresholdMs: number;
  overdue: boolean;
  statusNote: string;
}

export interface DestinationSearchResult {
  placeId: string;
  name: string;
  displayName: string;
  latitude: number;
  longitude: number;
  category: string | null;
  provider: string;
  attribution: string;
}

export type EtaConfidence = "high" | "medium" | "low";
export type RoutingMode = "online" | "cached" | "offline";
export type RouteCoordinate = [number, number];

export interface RoutingEstimate {
  durationSeconds: number;
  distanceMeters: number;
  estimatedArrival: string;
  routingSource: string;
  routingMode: RoutingMode;
  etaIsOffline: boolean;
  isCached: boolean;
  trafficAware: boolean;
  confidence: EtaConfidence;
  calculatedAt: string;
  geometry: RouteCoordinate[];
}

export interface RoutingProviderDetail {
  id: string;
  kind: "commercial_traffic" | "self_hosted" | "cached" | "offline";
  available: boolean;
  trafficAware: boolean;
}

export interface RoutingProviderStatus {
  provider: string;
  available: boolean;
  trafficAware: boolean;
  checkedAt: string;
  providers?: RoutingProviderDetail[];
}

export interface JourneySummary {
  id: string;
  userId: string;
  destinationId: string | null;
  destinationName: string;
  destinationLatitude: number;
  destinationLongitude: number;
  geofenceRadiusM: number;
  originLatitude: number;
  originLongitude: number;
  initialEta: string;
  currentEta: string;
  routingSource: string;
  etaIsOffline: boolean;
  state: JourneyState;
  startedAt: string;
  completedAt: string | null;
  preferredRouteMode?: RouteMode;
  updatedAt?: string;
  trafficAware?: boolean;
  confidence?: EtaConfidence;
  distanceRemainingM?: number | null;
  routeGeometry?: RouteCoordinate[] | null;
  etaCalculatedAt?: string | null;
}

export interface EmergencyEvent {
  id: string;
  userId: string;
  deviceId: string;
  journeyId: string | null;
  eventType: EmergencyEventType;
  locationRecordId: string | null;
  status: EmergencyStatus;
  activatedAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
}

export interface DeviceHealthSnapshot {
  id: string;
  deviceId: string;
  batteryLevel: number;
  chargingStatus: boolean;
  gpsStatus: "enabled" | "disabled" | "permission_denied";
  networkStatus: NetworkStatus;
  permissionStatus: {
    fineLocation: boolean;
    backgroundLocation: boolean;
    notifications: boolean;
    sms: boolean;
  };
  recordedAt: string;
}

export interface TrustedContactSummary {
  id: string;
  primaryUserId: string;
  contactUserId: string | null;
  relationship: string;
  permissionScope: PermissionScope;
  status: "pending" | "active" | "revoked";
  contactAcceptedAt?: string | null;
  primaryConfirmedAt?: string | null;
  acceptedAt: string | null;
  revokedAt: string | null;
}

export interface UserProfile {
  id: string;
  displayName: string;
  phoneNumber: string;
  role: UserRole;
  status: "active" | "disabled";
  createdAt: string;
}

export interface AuditEventRecord {
  id: string;
  actorId: string | null;
  action: string;
  resourceType: string;
  resourceId: string;
  timestamp: string;
  metadata: Record<string, unknown>;
}

export type SseEventType =
  | "location.updated"
  | "journey.updated"
  | "emergency.updated"
  | "notification.updated"
  | "health.updated"
  | "presence.updated"
  | "heartbeat";

export interface PresenceSnapshot {
  subjectUserId: string;
  status: "online" | "background_or_idle" | "offline";
  lastSeenAt: string;
  deviceId: string | null;
}

export * from "./display.js";

export interface ApiErrorEnvelope {
  error: {
    code: ApiErrorCode;
    message: string;
    requestId: string;
  };
}

const UUID_V7_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuidV7(value: string): boolean {
  return UUID_V7_REGEX.test(value);
}

interface WebCryptoLike {
  getRandomValues(array: Uint8Array): Uint8Array;
}

/**
 * Generates an RFC 9562 UUIDv7 using wall-clock milliseconds and CSPRNG random bytes.
 */
export function generateUuidV7(
  nowMs: number = Date.now(),
  randomSource?: (bytes: Uint8Array) => Uint8Array
): string {
  const bytes = new Uint8Array(16);
  if (randomSource) {
    randomSource(bytes);
  } else {
    const webCrypto = (globalThis as { crypto?: WebCryptoLike }).crypto;
    if (!webCrypto || typeof webCrypto.getRandomValues !== "function") {
      throw new Error("CSPRNG crypto.getRandomValues is unavailable in this runtime");
    }
    webCrypto.getRandomValues(bytes);
  }

  const timeBig = BigInt(Math.max(0, Math.floor(nowMs)));
  bytes[0] = Number((timeBig >> 40n) & 0xffn);
  bytes[1] = Number((timeBig >> 32n) & 0xffn);
  bytes[2] = Number((timeBig >> 24n) & 0xffn);
  bytes[3] = Number((timeBig >> 16n) & 0xffn);
  bytes[4] = Number((timeBig >> 8n) & 0xffn);
  bytes[5] = Number(timeBig & 0xffn);

  // Version 7
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  // Variant RFC 4122/9562 (10xx)
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Classifies horizontal accuracy in meters per PRD Section 4.2 display categories.
 */
export function classifyHorizontalAccuracy(accuracyMeters: number): AccuracyClassification {
  if (!Number.isFinite(accuracyMeters) || accuracyMeters < 0) {
    return "poor";
  }
  if (accuracyMeters <= 5) return "excellent";
  if (accuracyMeters <= 10) return "good";
  if (accuracyMeters <= 25) return "moderate";
  if (accuracyMeters <= 50) return "low";
  return "poor";
}
