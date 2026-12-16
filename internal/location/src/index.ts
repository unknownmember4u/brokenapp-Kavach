import type { AuditService } from "@kavach/audit";
import {
  AuthorizationError,
  NotFoundError,
  type AuthenticatedActor,
  type AuthorizationGuard,
  type DeviceStatusLookup
} from "@kavach/auth";
import {
  isValidUuidV7,
  type BatchLocationItemResult,
  type BatchLocationIngestResponse,
  type LocationRecord,
  type PaginationMeta
} from "@kavach/shared-types";

export const MODULE_ID = "internal/location" as const;

export interface ModuleDescriptor {
  readonly id: typeof MODULE_ID;
  readonly description: string;
  readonly phaseStatus: "implemented";
}

export const descriptor: ModuleDescriptor = {
  id: MODULE_ID,
  description: "Location ingestion, duplicate detection, staleness metadata, and bounded history",
  phaseStatus: "implemented"
};

export interface PersistedLocationRecord extends LocationRecord {
  receivedAt: string;
  userId: string;
}

export interface LocationResponseItem extends LocationRecord {
  receivedAt: string;
  isStale: boolean;
}

export interface LocationHistoryPage {
  items: LocationResponseItem[];
  pagination: PaginationMeta;
}

export interface LocationEventHook {
  onLocationUpdated(subjectUserId: string, latest: LocationResponseItem): Promise<void>;
}

export interface PrimarySubjectResolver {
  findPrimaryUserForContact(contactUserId: string): Promise<string | null>;
}

export interface LocationRepository {
  insertBatchIdempotent(
    records: Array<LocationRecord & { receivedAt: string }>
  ): Promise<Array<{ id: string; inserted: boolean }>>;
  findLatestByUser(userId: string, cutoffIso: string): Promise<PersistedLocationRecord | null>;
  findHistoryByUser(params: {
    userId: string;
    cutoffIso: string;
    cursor?: string;
    limit: number;
  }): Promise<{ items: PersistedLocationRecord[]; nextCursor: string | null; hasMore: boolean }>;
  pruneOlderThan(cutoffIso: string): Promise<number>;
}

export interface LocationServiceOptions {
  staleThresholdMs?: number;
  retentionHours?: number;
  audit?: AuditService;
  eventHook?: LocationEventHook;
}

function validateLocationCandidate(
  record: LocationRecord,
  actor: AuthenticatedActor,
  deviceStatusMap: Map<string, { userId: string; status: string } | null>,
  nowMs: number
): { valid: true } | { valid: false; message: string } {
  if (!isValidUuidV7(record.id)) {
    return { valid: false, message: "Invalid UUIDv7 location id" };
  }

  if (actor.deviceId && record.deviceId !== actor.deviceId) {
    return { valid: false, message: "Record deviceId does not match authenticated device session" };
  }

  const deviceInfo = deviceStatusMap.get(record.deviceId);
  if (!deviceInfo || deviceInfo.userId !== actor.userId || deviceInfo.status !== "active") {
    return { valid: false, message: "Target device is not active for authenticated user" };
  }

  if (!Number.isFinite(record.latitude) || record.latitude < -90 || record.latitude > 90) {
    return { valid: false, message: "Latitude out of range" };
  }
  if (!Number.isFinite(record.longitude) || record.longitude < -180 || record.longitude > 180) {
    return { valid: false, message: "Longitude out of range" };
  }
  if (!Number.isFinite(record.accuracy) || record.accuracy < 0 || record.accuracy > 10_000) {
    return { valid: false, message: "Accuracy out of bounds" };
  }
  if (
    !Number.isInteger(record.batteryLevel) ||
    record.batteryLevel < 0 ||
    record.batteryLevel > 100
  ) {
    return { valid: false, message: "Battery level out of bounds" };
  }

  const recordedMs = Date.parse(record.recordedAt);
  if (!Number.isFinite(recordedMs)) {
    return { valid: false, message: "Invalid recordedAt timestamp" };
  }
  // Reject wildly future-dated fixes (> 24h) while tolerating moderate client clock skew.
  if (recordedMs > nowMs + 24 * 60 * 60_000) {
    return { valid: false, message: "recordedAt timestamp is too far in the future" };
  }

  return { valid: true };
}

/**
 * Coordinates idempotent batch location ingestion, central-policy authorized reads,
 * honest staleness computation, and bounded retention pruning.
 */
export class LocationService {
  private readonly staleThresholdMs: number;
  private readonly retentionHours: number;

  constructor(
    private readonly repository: LocationRepository,
    private readonly authGuard: AuthorizationGuard,
    private readonly deviceLookup: DeviceStatusLookup,
    private readonly subjectResolver: PrimarySubjectResolver,
    private readonly options: LocationServiceOptions = {}
  ) {
    this.staleThresholdMs = options.staleThresholdMs ?? 120_000;
    this.retentionHours = options.retentionHours ?? 72;
  }

  async ingestBatch(
    actor: AuthenticatedActor,
    records: LocationRecord[]
  ): Promise<BatchLocationIngestResponse> {
    if (actor.role !== "primary") {
      throw new AuthorizationError("Only primary user devices can upload location fixes");
    }

    const nowMs = Date.now();
    const receivedAt = new Date(nowMs).toISOString();

    const uniqueDeviceIds = Array.from(new Set(records.map((r) => r.deviceId)));
    const deviceStatusMap = new Map<string, { userId: string; status: string } | null>();
    for (const devId of uniqueDeviceIds) {
      const info = await this.deviceLookup.findDeviceOwnership(devId);
      deviceStatusMap.set(devId, info);
    }

    const validCandidates: Array<LocationRecord & { receivedAt: string }> = [];
    const seenBatchIds = new Set<string>();
    const results: BatchLocationItemResult[] = [];
    const candidateIndexById = new Map<string, number>();

    for (const record of records) {
      if (seenBatchIds.has(record.id)) {
        results.push({
          id: record.id,
          clientSeq: record.clientSeq,
          status: "duplicate"
        });
        continue;
      }
      seenBatchIds.add(record.id);

      const check = validateLocationCandidate(record, actor, deviceStatusMap, nowMs);
      if (!check.valid) {
        results.push({
          id: record.id,
          clientSeq: record.clientSeq,
          status: "rejected",
          errorCode: "VALIDATION_ERROR",
          message: check.message
        });
        continue;
      }

      const idx = results.length;
      results.push({
        id: record.id,
        clientSeq: record.clientSeq,
        status: "accepted"
      });
      candidateIndexById.set(record.id, idx);
      validCandidates.push({ ...record, receivedAt });
    }

    if (validCandidates.length > 0) {
      const insertOutcomes = await this.repository.insertBatchIdempotent(validCandidates);
      for (const outcome of insertOutcomes) {
        const resultIdx = candidateIndexById.get(outcome.id);
        if (resultIdx !== undefined && !outcome.inserted) {
          const existingResult = results[resultIdx];
          if (existingResult) {
            results[resultIdx] = {
              id: existingResult.id,
              clientSeq: existingResult.clientSeq,
              status: "duplicate"
            };
          }
        }
      }

      const newestAccepted = validCandidates
        .filter((c) => {
          const idx = candidateIndexById.get(c.id);
          return idx !== undefined && results[idx]?.status === "accepted";
        })
        .sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt))[0];

      if (newestAccepted) {
        const item = this.toResponseItem(newestAccepted, nowMs);
        await this.options.eventHook?.onLocationUpdated(actor.userId, item);
      }
    }

    let acceptedCount = 0;
    let duplicateCount = 0;
    let rejectedCount = 0;
    for (const r of results) {
      if (r.status === "accepted") acceptedCount += 1;
      else if (r.status === "duplicate") duplicateCount += 1;
      else rejectedCount += 1;
    }

    return {
      acceptedCount,
      duplicateCount,
      rejectedCount,
      serverTimeMs: nowMs,
      results
    };
  }

  async getLatest(
    actor: AuthenticatedActor,
    requestedSubjectUserId?: string
  ): Promise<LocationResponseItem> {
    const subjectUserId = await this.resolveSubjectUserId(actor, requestedSubjectUserId);
    await this.authGuard.requireCanView(actor, subjectUserId, "liveLocation", "location_latest");

    const nowMs = Date.now();
    const cutoffIso = new Date(nowMs - this.retentionHours * 3_600_000).toISOString();
    const record = await this.repository.findLatestByUser(subjectUserId, cutoffIso);
    if (!record) {
      throw new NotFoundError("No location record available within retention window");
    }

    return this.toResponseItem(record, nowMs);
  }

  async getHistory(
    actor: AuthenticatedActor,
    requestedSubjectUserId?: string,
    cursor?: string,
    limit = 50
  ): Promise<LocationHistoryPage> {
    const subjectUserId = await this.resolveSubjectUserId(actor, requestedSubjectUserId);
    await this.authGuard.requireCanView(actor, subjectUserId, "liveLocation", "location_history");

    const nowMs = Date.now();
    const cutoffIso = new Date(nowMs - this.retentionHours * 3_600_000).toISOString();
    const boundedLimit = Math.min(Math.max(1, Math.floor(limit)), 200);
    const page = await this.repository.findHistoryByUser({
      userId: subjectUserId,
      cutoffIso,
      cursor,
      limit: boundedLimit
    });

    return {
      items: page.items.map((item) => this.toResponseItem(item, nowMs)),
      pagination: {
        limit: boundedLimit,
        nextCursor: page.nextCursor,
        hasMore: page.hasMore
      }
    };
  }

  async pruneExpiredLocations(nowMs: number = Date.now()): Promise<number> {
    const cutoffIso = new Date(nowMs - this.retentionHours * 3_600_000).toISOString();
    return this.repository.pruneOlderThan(cutoffIso);
  }

  private async resolveSubjectUserId(
    actor: AuthenticatedActor,
    requestedSubjectUserId?: string
  ): Promise<string> {
    if (requestedSubjectUserId) {
      return requestedSubjectUserId;
    }
    if (actor.role === "primary") {
      return actor.userId;
    }
    const linkedPrimary = await this.subjectResolver.findPrimaryUserForContact(actor.userId);
    if (!linkedPrimary) {
      throw new AuthorizationError("No active trusted-contact relationship found");
    }
    return linkedPrimary;
  }

  private toResponseItem(
    record: LocationRecord & { receivedAt: string },
    nowMs: number
  ): LocationResponseItem {
    const recordedMs = Date.parse(record.recordedAt);
    const isStale = !Number.isFinite(recordedMs) || nowMs - recordedMs > this.staleThresholdMs;
    return {
      id: record.id,
      deviceId: record.deviceId,
      clientSeq: record.clientSeq,
      latitude: record.latitude,
      longitude: record.longitude,
      accuracy: record.accuracy,
      altitude: record.altitude,
      speed: record.speed,
      bearing: record.bearing,
      provider: record.provider,
      isMock: record.isMock,
      batteryLevel: record.batteryLevel,
      networkStatus: record.networkStatus,
      recordedAt: record.recordedAt,
      receivedAt: record.receivedAt,
      isStale
    };
  }
}

export * from "./replay.js";
