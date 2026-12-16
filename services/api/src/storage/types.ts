import type { AuditRepository } from "@kavach/audit";
import type {
  AuthRepository,
  DeviceStatusLookup,
  RelationshipLookup,
  SigningKeyRecord
} from "@kavach/auth";
import type { ContactsRepository } from "@kavach/contacts";
import type { EmergencyRepository } from "@kavach/emergency";
import type { DeviceRepository } from "@kavach/devices";
import type { DeviceHealthRepository, HealthSubjectResolver } from "@kavach/health";
import type { DestinationRepository, JourneyRepository } from "@kavach/journeys";
import type { LocationRepository, PrimarySubjectResolver } from "@kavach/location";
import type { GeocodeCacheStore, RouteCacheStore } from "@kavach/routing";
import type { UserSettingsRecord } from "@kavach/shared-types";
import type { ConflictResolutionOutcome } from "@kavach/synchronization";

export interface SigningKeyRepository {
  saveSigningKey(record: SigningKeyRecord): Promise<void>;
  retireOtherSigningKeys(activeKid: string, retiredAt: string): Promise<void>;
  listSigningKeys(): Promise<SigningKeyRecord[]>;
}

export interface StoredIdempotencyRecord {
  requestHash: string;
  responseStatus: number;
  responseBody: unknown;
}

export interface IdempotencyRepository {
  get(
    userId: string,
    method: string,
    path: string,
    idempotencyKey: string
  ): Promise<StoredIdempotencyRecord | null>;
  save(params: {
    userId: string;
    method: string;
    path: string;
    idempotencyKey: string;
    requestHash: string;
    responseStatus: number;
    responseBody: unknown;
    expiresAt: string;
  }): Promise<void>;
}

/**
 * Unified backend repository bundle implemented by PostgreSQL + Redis
 * and by the in-memory hermetic test store.
 */
export type NotificationDeliveryStatus = "queued" | "sending" | "sent" | "failed" | "acknowledged";

export interface WebPushSubscriptionRecord {
  id: string;
  userId: string;
  deviceId: string | null;
  endpoint: string;
  p256dhKey: string;
  authKey: string;
  createdAt: string;
}

export interface NotificationHistoryRecord {
  id: string;
  eventKey: string;
  primaryUserId: string;
  contactUserId: string | null;
  journeyId: string | null;
  eventType: string;
  payload: Record<string, unknown>;
  status: NotificationDeliveryStatus;
  attempts: number;
  nextAttemptAt: string;
  lastAttemptAt: string | null;
  sentAt: string | null;
  acknowledgedAt: string | null;
  failureReason: string | null;
  createdAt: string;
}

export interface NotificationRepository {
  upsertPushSubscription(subscription: WebPushSubscriptionRecord): Promise<void>;
  revokePushSubscription(userId: string, endpoint: string): Promise<void>;
  listPushSubscriptions(userId: string): Promise<WebPushSubscriptionRecord[]>;
  createNotification(
    event: Omit<
      NotificationHistoryRecord,
      "attempts" | "lastAttemptAt" | "sentAt" | "acknowledgedAt" | "failureReason"
    >
  ): Promise<{ record: NotificationHistoryRecord; inserted: boolean }>;
  markNotificationAttempt(params: {
    id: string;
    status: NotificationDeliveryStatus;
    attempts: number;
    attemptedAt: string;
    nextAttemptAt: string;
    failureReason?: string | null;
  }): Promise<void>;
  listNotifications(primaryUserId: string, limit: number): Promise<NotificationHistoryRecord[]>;
  listPendingNotifications(nowIso: string, limit: number): Promise<NotificationHistoryRecord[]>;
  acknowledgeContact(
    primaryUserId: string,
    contactUserId: string,
    journeyId: string,
    nowIso: string
  ): Promise<void>;
  hasContactAcknowledged(primaryUserId: string, journeyId: string): Promise<boolean>;
}

export interface UserSettingsRepository {
  getByUser(userId: string): Promise<UserSettingsRecord | null>;
  upsertLww(incoming: UserSettingsRecord): Promise<{
    record: UserSettingsRecord;
    outcome: ConflictResolutionOutcome<UserSettingsRecord>;
  }>;
}

export interface HeartbeatMonitorRepository {
  listActivePrimaryUsers(): Promise<
    Array<{ userId: string; activeSharing: boolean; lastHeartbeatAt: string | null }>
  >;
  getSubjectHeartbeatInfo(
    userId: string,
    activeWindowMs?: number
  ): Promise<{
    activeSharing: boolean;
    lastHeartbeatAt: string | null;
  }>;
  hasRecentHeartbeatAlert(userId: string, sinceIso: string): Promise<boolean>;
  recordHeartbeatAlert(params: {
    id: string;
    userId: string;
    lastHeartbeatAt: string | null;
    elapsedMs: number;
    thresholdMs: number;
    alertedAt: string;
  }): Promise<void>;
  pruneRetention(params: {
    locationCutoffIso: string;
    heartbeatCutoffIso: string;
  }): Promise<{ locationsDeleted: number; alertsDeleted: number }>;
}

export interface RepositoryBundle {
  emergencyRepo: EmergencyRepository;
  notificationRepo: NotificationRepository;
  auditRepo: AuditRepository;
  authRepo: AuthRepository;
  deviceRepo: DeviceRepository;
  contactsRepo: ContactsRepository;
  locationRepo: LocationRepository;
  healthRepo: DeviceHealthRepository;
  journeyRepo: JourneyRepository;
  destinationRepo: DestinationRepository;
  userSettingsRepo: UserSettingsRepository;
  heartbeatMonitorRepo: HeartbeatMonitorRepository;
  geocodeCacheRepo: GeocodeCacheStore;
  routeCacheRepo: RouteCacheStore;
  idempotencyRepo: IdempotencyRepository;
  deviceLookup: DeviceStatusLookup;
  relationshipLookup: RelationshipLookup;
  subjectResolver: PrimarySubjectResolver & HealthSubjectResolver;
  signingKeyRepo: SigningKeyRepository;
  invalidateRelationshipCache?(primaryUserId: string, contactUserId: string): Promise<void>;
  markSessionsRevokedCache?(event: {
    sessionId?: string;
    familyId?: string;
    deviceId?: string | null;
    userId?: string;
  }): Promise<void>;
  close(): Promise<void>;
}
