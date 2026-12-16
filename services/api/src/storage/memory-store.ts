import type { AuditPage } from "@kavach/audit";
import type {
  CompleteProvisioningInput,
  ProvisioningStateRecord,
  SessionRecord,
  SigningKeyRecord,
  StoredUserRecord
} from "@kavach/auth";
import type { InvitationAcceptAttemptResult, PairingInvitationRecord } from "@kavach/contacts";
import type { DevicePlatform, DeviceRecord } from "@kavach/devices";
import { isEmergencyChannelTransitionAllowed, type EmergencyEventRecord } from "@kavach/emergency";
import { isActiveJourneyState, type JourneyEventRecord } from "@kavach/journeys";
import type { PersistedLocationRecord } from "@kavach/location";
import type { GeocodeCacheEntry, RouteCacheEntry } from "@kavach/routing";
import { resolveSettingsLww, type ConflictResolutionOutcome } from "@kavach/synchronization";
import { generateUuidV7 } from "@kavach/shared-types";
import type {
  AuditEventRecord,
  DeviceHealthSnapshot,
  EtaConfidence,
  JourneyState,
  JourneySummary,
  LocationRecord,
  RouteCoordinate,
  SavedDestination,
  TrustedContactSummary,
  UserSettingsRecord
} from "@kavach/shared-types";
import type {
  NotificationHistoryRecord,
  RepositoryBundle,
  StoredIdempotencyRecord,
  WebPushSubscriptionRecord
} from "./types.js";

/**
 * Concurrency-safe in-memory store mirroring PostgreSQL constraints
 * (single active trusted contact, single active primary Android device,
 * atomic single-use pairing acceptance, refresh family revocation, and UUIDv7 idempotency).
 */
export class MemoryStore {
  private provisioningState: ProvisioningStateRecord = {
    isLocked: false,
    primaryUserId: null,
    trustedContactUserId: null,
    completedAt: null
  };

  private readonly users = new Map<string, StoredUserRecord>();
  private readonly usersByPhone = new Map<string, string>();
  private readonly recoveryCodes = new Map<
    string,
    { id: string; userId: string; codeHash: string; usedAt: string | null }
  >();
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly sessionIdByTokenHash = new Map<string, string>();
  private readonly devices = new Map<string, DeviceRecord>();
  private readonly invitations = new Map<string, PairingInvitationRecord>();
  private readonly contacts = new Map<string, TrustedContactSummary>();
  private readonly locations = new Map<string, PersistedLocationRecord>();
  private readonly healthSnapshots = new Map<string, DeviceHealthSnapshot>();
  private readonly auditEvents: AuditEventRecord[] = [];
  private readonly signingKeys = new Map<string, SigningKeyRecord>();
  private readonly journeys = new Map<string, JourneySummary>();
  private readonly journeyEvents: JourneyEventRecord[] = [];
  private readonly savedDestinations = new Map<string, SavedDestination>();
  private readonly userSettings = new Map<string, UserSettingsRecord>();
  private readonly heartbeatAlerts: Array<{
    id: string;
    userId: string;
    lastHeartbeatAt: string | null;
    elapsedMs: number;
    thresholdMs: number;
    alertedAt: string;
  }> = [];
  private readonly geocodeCache = new Map<string, GeocodeCacheEntry>();
  private readonly routeCache = new Map<string, RouteCacheEntry>();
  private readonly idempotencyRecords = new Map<
    string,
    StoredIdempotencyRecord & { expiresAtMs: number }
  >();

  async close(): Promise<void> {
    // No external resources to close
  }

  // --- Audit ---
  async append(event: AuditEventRecord): Promise<void> {
    this.auditEvents.push(event);
  }

  async listForActor(actorId: string, cursor?: string, limit = 50): Promise<AuditPage> {
    const sorted = this.auditEvents
      .filter((e) => e.actorId === actorId)
      .sort((a, b) => {
        const dt = Date.parse(b.timestamp) - Date.parse(a.timestamp);
        return dt !== 0 ? dt : b.id.localeCompare(a.id);
      });

    let startIdx = 0;
    if (cursor) {
      const idx = sorted.findIndex((e) => e.id === cursor);
      if (idx >= 0) {
        startIdx = idx + 1;
      }
    }

    const slice = sorted.slice(startIdx, startIdx + limit);
    const hasMore = startIdx + slice.length < sorted.length;
    const nextCursor = hasMore ? (slice[slice.length - 1]?.id ?? null) : null;
    return {
      items: slice,
      pagination: { limit, nextCursor, hasMore }
    };
  }

  // --- Provisioning & Auth ---
  async getProvisioningState(): Promise<ProvisioningStateRecord> {
    return { ...this.provisioningState };
  }

  async completeProvisioning(input: CompleteProvisioningInput): Promise<void> {
    if (this.provisioningState.isLocked) {
      throw new Error("Provisioning already locked");
    }
    this.users.set(input.primaryUser.id, input.primaryUser);
    this.usersByPhone.set(input.primaryUser.phoneNumber, input.primaryUser.id);
    this.users.set(input.trustedContactUser.id, input.trustedContactUser);
    this.usersByPhone.set(input.trustedContactUser.phoneNumber, input.trustedContactUser.id);

    for (const rc of input.primaryRecoveryCodeHashes) {
      this.recoveryCodes.set(rc.id, {
        id: rc.id,
        userId: input.primaryUser.id,
        codeHash: rc.codeHash,
        usedAt: null
      });
    }
    for (const rc of input.trustedContactRecoveryCodeHashes) {
      this.recoveryCodes.set(rc.id, {
        id: rc.id,
        userId: input.trustedContactUser.id,
        codeHash: rc.codeHash,
        usedAt: null
      });
    }

    this.provisioningState = {
      isLocked: true,
      primaryUserId: input.primaryUser.id,
      trustedContactUserId: input.trustedContactUser.id,
      completedAt: input.completedAt
    };
  }

  async findUserByPhone(phoneNumber: string): Promise<StoredUserRecord | null> {
    const id = this.usersByPhone.get(phoneNumber);
    return id ? (this.users.get(id) ?? null) : null;
  }

  async findUserById(userId: string): Promise<StoredUserRecord | null> {
    return this.users.get(userId) ?? null;
  }

  async createSession(session: SessionRecord): Promise<void> {
    this.sessions.set(session.id, { ...session });
    this.sessionIdByTokenHash.set(session.tokenHash, session.id);
  }

  async findSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null> {
    const id = this.sessionIdByTokenHash.get(tokenHash);
    const s = id ? this.sessions.get(id) : undefined;
    return s ? { ...s } : null;
  }

  async findSessionById(sessionId: string): Promise<SessionRecord | null> {
    const s = this.sessions.get(sessionId);
    return s ? { ...s } : null;
  }

  async rotateSession(params: {
    oldSessionId: string;
    revokedAt: string;
    newSession: SessionRecord;
  }): Promise<boolean> {
    const old = this.sessions.get(params.oldSessionId);
    if (!old || old.revokedAt !== null) {
      return false;
    }
    old.revokedAt = params.revokedAt;
    this.sessions.set(params.newSession.id, { ...params.newSession });
    this.sessionIdByTokenHash.set(params.newSession.tokenHash, params.newSession.id);
    return true;
  }

  async revokeSessionFamily(familyId: string, revokedAt: string): Promise<void> {
    for (const session of this.sessions.values()) {
      if (session.familyId === familyId && session.revokedAt === null) {
        session.revokedAt = revokedAt;
      }
    }
  }

  async revokeSessionsForDevice(deviceId: string, revokedAt: string): Promise<void> {
    for (const session of this.sessions.values()) {
      if (session.deviceId === deviceId && session.revokedAt === null) {
        session.revokedAt = revokedAt;
      }
    }
  }

  async revokeSessionsForUser(userId: string, revokedAt: string): Promise<void> {
    for (const session of this.sessions.values()) {
      if (session.userId === userId && session.revokedAt === null) {
        session.revokedAt = revokedAt;
      }
    }
  }

  async consumeRecoveryCode(userId: string, codeHash: string, usedAt: string): Promise<boolean> {
    for (const rc of this.recoveryCodes.values()) {
      if (rc.userId === userId && rc.codeHash === codeHash && rc.usedAt === null) {
        rc.usedAt = usedAt;
        return true;
      }
    }
    return false;
  }

  // --- Signing Keys ---
  async saveSigningKey(record: SigningKeyRecord): Promise<void> {
    this.signingKeys.set(record.kid, { ...record });
  }

  async retireOtherSigningKeys(activeKid: string, retiredAt: string): Promise<void> {
    for (const key of this.signingKeys.values()) {
      if (key.kid !== activeKid && key.isActive) {
        key.isActive = false;
        key.retiredAt = retiredAt;
      }
    }
  }

  async listSigningKeys(): Promise<SigningKeyRecord[]> {
    return Array.from(this.signingKeys.values()).map((k) => ({ ...k }));
  }

  // --- Devices ---
  async findDeviceById(deviceId: string): Promise<DeviceRecord | null> {
    const dev = this.devices.get(deviceId);
    return dev ? { ...dev } : null;
  }

  async findDeviceOwnership(deviceId: string): Promise<{
    id: string;
    userId: string;
    status: "active" | "revoked" | "replaced";
  } | null> {
    const dev = this.devices.get(deviceId);
    return dev ? { id: dev.id, userId: dev.userId, status: dev.status } : null;
  }

  async findActiveByUserAndPlatform(
    userId: string,
    platform: DevicePlatform
  ): Promise<DeviceRecord | null> {
    for (const dev of this.devices.values()) {
      if (dev.userId === userId && dev.platform === platform && dev.status === "active") {
        return { ...dev };
      }
    }
    return null;
  }

  async createDevice(device: DeviceRecord): Promise<void> {
    this.devices.set(device.id, { ...device });
  }

  async bindSessionDevice(sessionId: string, deviceId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (session && session.deviceId === null) {
      session.deviceId = deviceId;
    }
  }

  async updateHeartbeat(deviceId: string, lastSeenAt: string): Promise<void> {
    const dev = this.devices.get(deviceId);
    if (dev) {
      dev.lastSeenAt = lastSeenAt;
    }
  }

  async revokeDevice(deviceId: string, revokedAt: string): Promise<void> {
    const dev = this.devices.get(deviceId);
    if (dev) {
      dev.status = "revoked";
      dev.revokedAt = revokedAt;
    }
  }

  async replaceActiveDevices(params: {
    userId: string;
    platform: DevicePlatform;
    newDevice: DeviceRecord;
    revokedAt: string;
  }): Promise<{ replacedDeviceId: string | null }> {
    let replacedDeviceId: string | null = null;
    for (const dev of this.devices.values()) {
      if (
        dev.userId === params.userId &&
        dev.platform === params.platform &&
        dev.status === "active"
      ) {
        dev.status = "replaced";
        dev.replacedByDeviceId = params.newDevice.id;
        dev.revokedAt = params.revokedAt;
        replacedDeviceId = dev.id;
      }
    }
    this.devices.set(params.newDevice.id, { ...params.newDevice });
    return { replacedDeviceId };
  }

  // --- Contacts ---
  async findActiveByPrimaryUser(primaryUserId: string): Promise<TrustedContactSummary | null> {
    for (const c of this.contacts.values()) {
      if (c.primaryUserId === primaryUserId && c.status === "active" && c.revokedAt === null) {
        return { ...c, permissionScope: { ...c.permissionScope } };
      }
    }
    return null;
  }

  async findRelationship(
    primaryUserId: string,
    contactUserId: string
  ): Promise<TrustedContactSummary | null> {
    const matches = Array.from(this.contacts.values()).filter(
      (c) => c.primaryUserId === primaryUserId && c.contactUserId === contactUserId
    );
    const active = matches.find((c) => c.status === "active" && c.revokedAt === null);
    if (active) {
      return { ...active, permissionScope: { ...active.permissionScope } };
    }
    const latest = matches[matches.length - 1];
    return latest ? { ...latest, permissionScope: { ...latest.permissionScope } } : null;
  }

  async findPrimaryUserForContact(contactUserId: string): Promise<string | null> {
    for (const c of this.contacts.values()) {
      if (c.contactUserId === contactUserId && c.status === "active" && c.revokedAt === null) {
        return c.primaryUserId;
      }
    }
    return null;
  }

  // Note: DeviceRepository and ContactsRepository both name `findById`,
  // so we expose contact-specific helpers via a separate wrapper if needed.
  // In JS single class implementation we separate DeviceRepoAdapter & ContactsRepoAdapter below.
  async listForUser(userId: string): Promise<TrustedContactSummary[]> {
    return Array.from(this.contacts.values())
      .filter((c) => c.primaryUserId === userId || c.contactUserId === userId)
      .map((c) => ({ ...c, permissionScope: { ...c.permissionScope } }));
  }

  async createInvitation(invitation: PairingInvitationRecord): Promise<void> {
    this.invitations.set(invitation.id, {
      ...invitation,
      permissionScope: { ...invitation.permissionScope }
    });
  }

  async findInvitationById(invitationId: string): Promise<PairingInvitationRecord | null> {
    const inv = this.invitations.get(invitationId);
    return inv ? { ...inv, permissionScope: { ...inv.permissionScope } } : null;
  }

  async tryAcceptInvitation(params: {
    invitationId: string;
    contactUserId: string;
    presentedSecretHash: string;
    presentedShortCodeHash: string;
    newContactId: string;
    nowIso: string;
  }): Promise<InvitationAcceptAttemptResult> {
    const inv = this.invitations.get(params.invitationId);
    if (!inv) {
      return { kind: "not_found" };
    }
    if (inv.consumedAt !== null) {
      return { kind: "already_consumed" };
    }
    if (Date.parse(inv.expiresAt) <= Date.parse(params.nowIso)) {
      return { kind: "expired" };
    }
    if (inv.attempts >= inv.maxAttempts) {
      return { kind: "attempts_exceeded", attempts: inv.attempts, maxAttempts: inv.maxAttempts };
    }

    const codeMatches =
      params.presentedSecretHash === inv.secretHash ||
      params.presentedShortCodeHash === inv.shortCodeHash;

    if (!codeMatches) {
      inv.attempts += 1;
      if (inv.attempts >= inv.maxAttempts) {
        return { kind: "attempts_exceeded", attempts: inv.attempts, maxAttempts: inv.maxAttempts };
      }
      return { kind: "invalid_code", attempts: inv.attempts, maxAttempts: inv.maxAttempts };
    }

    inv.consumedAt = params.nowIso;
    inv.contactUserId = params.contactUserId;
    inv.contactAcceptedAt = params.nowIso;
    inv.trustedContactId = params.newContactId;

    const contact: TrustedContactSummary = {
      id: params.newContactId,
      primaryUserId: inv.primaryUserId,
      contactUserId: params.contactUserId,
      relationship: inv.relationship,
      permissionScope: { ...inv.permissionScope },
      status: "pending",
      contactAcceptedAt: params.nowIso,
      primaryConfirmedAt: null,
      acceptedAt: null,
      revokedAt: null
    };
    this.contacts.set(contact.id, contact);
    return {
      kind: "accepted",
      contact: { ...contact, permissionScope: { ...contact.permissionScope } }
    };
  }

  async confirmPendingContact(params: {
    contactId: string;
    primaryUserId: string;
    accept: boolean;
    nowIso: string;
  }): Promise<TrustedContactSummary | null> {
    const contact = this.contacts.get(params.contactId);
    if (
      !contact ||
      contact.primaryUserId !== params.primaryUserId ||
      contact.status !== "pending"
    ) {
      return null;
    }

    if (params.accept) {
      const existingActive = await this.findActiveByPrimaryUser(params.primaryUserId);
      if (existingActive && existingActive.id !== contact.id) {
        return null;
      }
      contact.status = "active";
      contact.primaryConfirmedAt = params.nowIso;
      contact.acceptedAt = params.nowIso;
    } else {
      contact.status = "revoked";
      contact.revokedAt = params.nowIso;
    }

    for (const inv of this.invitations.values()) {
      if (inv.trustedContactId === contact.id) {
        inv.primaryConfirmedAt = params.nowIso;
      }
    }

    return { ...contact, permissionScope: { ...contact.permissionScope } };
  }

  async revokeContact(contactId: string, revokedAt: string): Promise<TrustedContactSummary | null> {
    const contact = this.contacts.get(contactId);
    if (!contact) {
      return null;
    }
    contact.status = "revoked";
    contact.revokedAt = revokedAt;
    return { ...contact, permissionScope: { ...contact.permissionScope } };
  }

  async findContactById(contactId: string): Promise<TrustedContactSummary | null> {
    const contact = this.contacts.get(contactId);
    return contact ? { ...contact, permissionScope: { ...contact.permissionScope } } : null;
  }

  // --- Locations ---
  async insertBatchIdempotent(
    records: Array<LocationRecord & { receivedAt: string }>
  ): Promise<Array<{ id: string; inserted: boolean }>> {
    const outcomes: Array<{ id: string; inserted: boolean }> = [];
    for (const rec of records) {
      if (this.locations.has(rec.id)) {
        outcomes.push({ id: rec.id, inserted: false });
        continue;
      }
      const dev = this.devices.get(rec.deviceId);
      if (!dev) {
        outcomes.push({ id: rec.id, inserted: false });
        continue;
      }
      this.locations.set(rec.id, {
        ...rec,
        userId: dev.userId
      });
      outcomes.push({ id: rec.id, inserted: true });
    }
    return outcomes;
  }

  async findLatestByUser(
    userId: string,
    cutoffIso: string
  ): Promise<PersistedLocationRecord | null> {
    const cutoffMs = Date.parse(cutoffIso);
    const matching = Array.from(this.locations.values())
      .filter((loc) => loc.userId === userId && Date.parse(loc.recordedAt) >= cutoffMs)
      .sort((a, b) => {
        const dt = Date.parse(b.recordedAt) - Date.parse(a.recordedAt);
        return dt !== 0 ? dt : b.id.localeCompare(a.id);
      });
    return matching[0] ? { ...matching[0] } : null;
  }

  async findHistoryByUser(params: {
    userId: string;
    cutoffIso: string;
    cursor?: string;
    limit: number;
  }): Promise<{ items: PersistedLocationRecord[]; nextCursor: string | null; hasMore: boolean }> {
    const cutoffMs = Date.parse(params.cutoffIso);
    const sorted = Array.from(this.locations.values())
      .filter((loc) => loc.userId === params.userId && Date.parse(loc.recordedAt) >= cutoffMs)
      .sort((a, b) => {
        const dt = Date.parse(b.recordedAt) - Date.parse(a.recordedAt);
        return dt !== 0 ? dt : b.id.localeCompare(a.id);
      });

    let startIdx = 0;
    if (params.cursor) {
      const idx = sorted.findIndex((item) => item.id === params.cursor);
      if (idx >= 0) {
        startIdx = idx + 1;
      }
    }

    const slice = sorted.slice(startIdx, startIdx + params.limit);
    const hasMore = startIdx + slice.length < sorted.length;
    const nextCursor = hasMore ? (slice[slice.length - 1]?.id ?? null) : null;
    return { items: slice.map((item) => ({ ...item })), nextCursor, hasMore };
  }

  async pruneOlderThan(cutoffIso: string): Promise<number> {
    const cutoffMs = Date.parse(cutoffIso);
    let deleted = 0;
    for (const [id, loc] of this.locations.entries()) {
      if (Date.parse(loc.recordedAt) < cutoffMs) {
        this.locations.delete(id);
        deleted += 1;
      }
    }
    return deleted;
  }

  // --- Device Health ---
  async insertHeartbeatIdempotent(snapshot: DeviceHealthSnapshot): Promise<boolean> {
    if (this.healthSnapshots.has(snapshot.id)) {
      return false;
    }
    this.healthSnapshots.set(snapshot.id, {
      ...snapshot,
      permissionStatus: { ...snapshot.permissionStatus }
    });
    return true;
  }

  async findLatestByUserHealth(userId: string): Promise<DeviceHealthSnapshot | null> {
    const userDevices = new Set(
      Array.from(this.devices.values())
        .filter((d) => d.userId === userId)
        .map((d) => d.id)
    );
    const matching = Array.from(this.healthSnapshots.values())
      .filter((s) => userDevices.has(s.deviceId))
      .sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt));
    return matching[0] ? { ...matching[0] } : null;
  }

  // --- Journeys ---
  async findJourneyById(journeyId: string): Promise<JourneySummary | null> {
    const found = this.journeys.get(journeyId);
    return found ? { ...found } : null;
  }

  async findActiveJourneyByUser(userId: string): Promise<JourneySummary | null> {
    const active = Array.from(this.journeys.values())
      .filter((j) => j.userId === userId && isActiveJourneyState(j.state))
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
    return active[0] ? { ...active[0] } : null;
  }

  async createJourney(
    journey: JourneySummary,
    initialEvent: JourneyEventRecord
  ): Promise<JourneySummary> {
    this.journeys.set(journey.id, { ...journey });
    this.journeyEvents.push({ ...initialEvent, eventPayload: { ...initialEvent.eventPayload } });
    return { ...journey };
  }

  async updateJourney(
    journeyId: string,
    patch: {
      currentEta?: string;
      routingSource?: string;
      etaIsOffline?: boolean;
      state?: JourneyState;
      completedAt?: string | null;
      trafficAware?: boolean;
      confidence?: EtaConfidence;
      distanceRemainingM?: number | null;
      routeGeometry?: RouteCoordinate[] | null;
      etaCalculatedAt?: string | null;
      updatedAt: string;
    },
    event: JourneyEventRecord
  ): Promise<JourneySummary> {
    const existing = this.journeys.get(journeyId);
    if (!existing) {
      throw new Error(`Journey ${journeyId} not found`);
    }
    const updated: JourneySummary = {
      ...existing,
      ...(patch.currentEta !== undefined ? { currentEta: patch.currentEta } : {}),
      ...(patch.routingSource !== undefined ? { routingSource: patch.routingSource } : {}),
      ...(patch.etaIsOffline !== undefined ? { etaIsOffline: patch.etaIsOffline } : {}),
      ...(patch.trafficAware !== undefined ? { trafficAware: patch.trafficAware } : {}),
      ...(patch.confidence !== undefined ? { confidence: patch.confidence } : {}),
      ...(patch.distanceRemainingM !== undefined
        ? { distanceRemainingM: patch.distanceRemainingM }
        : {}),
      ...(patch.routeGeometry !== undefined ? { routeGeometry: patch.routeGeometry } : {}),
      ...(patch.etaCalculatedAt !== undefined ? { etaCalculatedAt: patch.etaCalculatedAt } : {}),
      ...(patch.state !== undefined ? { state: patch.state } : {}),
      ...(patch.completedAt !== undefined ? { completedAt: patch.completedAt } : {}),
      updatedAt: patch.updatedAt
    };
    this.journeys.set(journeyId, updated);
    this.journeyEvents.push({ ...event, eventPayload: { ...event.eventPayload } });
    return { ...updated };
  }

  // --- Destinations ---
  async listSavedDestinationsByUser(userId: string): Promise<SavedDestination[]> {
    return Array.from(this.savedDestinations.values())
      .filter((d) => d.userId === userId && !d.deletedAt)
      .sort((a, b) => {
        if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
        return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
      })
      .map((d) => ({ ...d }));
  }

  async findSavedDestinationById(
    userId: string,
    destinationId: string
  ): Promise<SavedDestination | null> {
    const existing = this.savedDestinations.get(destinationId);
    if (!existing || existing.userId !== userId) return null;
    return { ...existing };
  }

  async upsertSavedDestination(dest: SavedDestination): Promise<SavedDestination> {
    const prev = this.savedDestinations.get(dest.id);
    const saved: SavedDestination = {
      ...dest,
      version: dest.version ?? (prev ? (prev.version ?? 1) + 1 : 1),
      deletedAt: dest.deletedAt ?? null,
      createdAt: prev?.createdAt ?? dest.createdAt
    };
    this.savedDestinations.set(saved.id, saved);
    return { ...saved };
  }

  async softDeleteSavedDestination(
    userId: string,
    destinationId: string,
    deletedAt: string
  ): Promise<boolean> {
    const existing = this.savedDestinations.get(destinationId);
    if (!existing || existing.userId !== userId || existing.deletedAt) return false;
    this.savedDestinations.set(destinationId, {
      ...existing,
      version: (existing.version ?? 1) + 1,
      deletedAt,
      updatedAt: deletedAt
    });
    return true;
  }

  async deleteSavedDestination(userId: string, destinationId: string): Promise<boolean> {
    return this.softDeleteSavedDestination(userId, destinationId, new Date().toISOString());
  }

  // --- User Settings (Versioned LWW) ---
  async getUserSettings(userId: string): Promise<UserSettingsRecord | null> {
    const row = this.userSettings.get(userId);
    return row ? { ...row } : null;
  }

  async upsertUserSettingsLww(incoming: UserSettingsRecord): Promise<{
    record: UserSettingsRecord;
    outcome: ConflictResolutionOutcome<UserSettingsRecord>;
  }> {
    const current = this.userSettings.get(incoming.userId) ?? null;
    const outcome = resolveSettingsLww(incoming, current);
    if (outcome.applied) {
      this.userSettings.set(incoming.userId, { ...outcome.winning });
    }
    return { record: { ...outcome.winning }, outcome };
  }

  // --- Heartbeat Monitor & Retention ---
  async getSubjectHeartbeatInfo(
    userId: string,
    activeWindowMs = 30 * 60_000
  ): Promise<{ activeSharing: boolean; lastHeartbeatAt: string | null }> {
    const activeJourney = Array.from(this.journeys.values()).find(
      (j) => j.userId === userId && isActiveJourneyState(j.state)
    );
    const latestHealth =
      Array.from(this.healthSnapshots.values())
        .filter((h) => {
          const dev = this.devices.get(h.deviceId);
          return dev?.userId === userId;
        })
        .sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt))[0] ?? null;

    const latestLoc =
      Array.from(this.locations.values())
        .filter((l) => l.userId === userId)
        .sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt))[0] ?? null;

    const candidates = [latestHealth?.recordedAt ?? null, latestLoc?.receivedAt ?? null].filter(
      (x): x is string => x !== null
    );
    candidates.sort((a, b) => Date.parse(b) - Date.parse(a));
    const lastHeartbeatAt = candidates[0] ?? null;

    const nowMs = Date.now();
    const recentSignal =
      lastHeartbeatAt !== null && nowMs - Date.parse(lastHeartbeatAt) <= activeWindowMs;
    const activeSharing = Boolean(activeJourney || recentSignal);
    return { activeSharing, lastHeartbeatAt };
  }

  async listActivePrimaryUsers(): Promise<
    Array<{ userId: string; activeSharing: boolean; lastHeartbeatAt: string | null }>
  > {
    const userIds = new Set<string>();
    for (const user of this.users.values()) {
      if (user.role === "primary") userIds.add(user.id);
    }
    const results: Array<{
      userId: string;
      activeSharing: boolean;
      lastHeartbeatAt: string | null;
    }> = [];
    for (const userId of userIds) {
      const info = await this.getSubjectHeartbeatInfo(userId);
      if (info.activeSharing) {
        results.push({ userId, ...info });
      }
    }
    return results;
  }

  async hasRecentHeartbeatAlert(userId: string, sinceIso: string): Promise<boolean> {
    const sinceMs = Date.parse(sinceIso);
    return this.heartbeatAlerts.some(
      (alert) => alert.userId === userId && Date.parse(alert.alertedAt) >= sinceMs
    );
  }

  async recordHeartbeatAlert(params: {
    id: string;
    userId: string;
    lastHeartbeatAt: string | null;
    elapsedMs: number;
    thresholdMs: number;
    alertedAt: string;
  }): Promise<void> {
    this.heartbeatAlerts.push({ ...params });
  }

  async pruneHeartbeatRetention(params: {
    locationCutoffIso: string;
    heartbeatCutoffIso: string;
  }): Promise<{ locationsDeleted: number; alertsDeleted: number }> {
    const locCutoff = Date.parse(params.locationCutoffIso);
    let locationsDeleted = 0;
    for (const [id, loc] of this.locations) {
      if (Date.parse(loc.recordedAt) < locCutoff) {
        this.locations.delete(id);
        locationsDeleted += 1;
      }
    }
    const alertCutoff = Date.parse(params.heartbeatCutoffIso);
    let alertsDeleted = 0;
    for (let i = this.heartbeatAlerts.length - 1; i >= 0; i -= 1) {
      const item = this.heartbeatAlerts[i];
      if (item && Date.parse(item.alertedAt) < alertCutoff) {
        this.heartbeatAlerts.splice(i, 1);
        alertsDeleted += 1;
      }
    }
    return { locationsDeleted, alertsDeleted };
  }

  // --- Geocode Cache ---
  async getCachedGeocode(queryKey: string, nowMs: number): Promise<GeocodeCacheEntry | null> {
    const entry = this.geocodeCache.get(queryKey);
    if (!entry) return null;
    if (entry.expiresAtMs <= nowMs) {
      this.geocodeCache.delete(queryKey);
      return null;
    }
    return {
      ...entry,
      results: entry.results.map((r) => ({ ...r }))
    };
  }

  async setCachedGeocode(queryKey: string, entry: GeocodeCacheEntry): Promise<void> {
    this.geocodeCache.set(queryKey, {
      ...entry,
      results: entry.results.map((r) => ({ ...r }))
    });
  }

  // --- Route Cache ---
  async getCachedRoute(cacheKey: string, nowMs: number): Promise<RouteCacheEntry | null> {
    const found = this.routeCache.get(cacheKey);
    if (!found) return null;
    if (found.expiresAtMs <= nowMs) {
      this.routeCache.delete(cacheKey);
      return null;
    }
    return {
      ...found,
      geometry: found.geometry.map((p) => [p[0], p[1]])
    };
  }

  async setCachedRoute(entry: RouteCacheEntry): Promise<void> {
    this.routeCache.set(entry.cacheKey, {
      ...entry,
      geometry: entry.geometry.map((p) => [p[0], p[1]])
    });
  }

  // --- Idempotency Keys ---
  async getIdempotencyRecord(
    userId: string,
    method: string,
    path: string,
    idempotencyKey: string
  ): Promise<StoredIdempotencyRecord | null> {
    const composite = `${userId}|${method}|${path}|${idempotencyKey}`;
    const found = this.idempotencyRecords.get(composite);
    if (!found) return null;
    if (found.expiresAtMs <= Date.now()) {
      this.idempotencyRecords.delete(composite);
      return null;
    }
    return {
      requestHash: found.requestHash,
      responseStatus: found.responseStatus,
      responseBody: found.responseBody
    };
  }

  async saveIdempotencyRecord(params: {
    userId: string;
    method: string;
    path: string;
    idempotencyKey: string;
    requestHash: string;
    responseStatus: number;
    responseBody: unknown;
    expiresAt: string;
  }): Promise<void> {
    const composite = `${params.userId}|${params.method}|${params.path}|${params.idempotencyKey}`;
    this.idempotencyRecords.set(composite, {
      requestHash: params.requestHash,
      responseStatus: params.responseStatus,
      responseBody: params.responseBody,
      expiresAtMs: Date.parse(params.expiresAt)
    });
  }
}

/**
 * Creates a clean RepositoryBundle backed by MemoryStore.
 */
export function createMemoryRepositoryBundle(
  store: MemoryStore = new MemoryStore()
): RepositoryBundle {
  const emergencyRows = new Map<string, EmergencyEventRecord>();
  const cloneEmergency = (event: EmergencyEventRecord): EmergencyEventRecord => ({
    ...event,
    payload: { ...event.payload },
    channels: event.channels.map((channel) => ({ ...channel })),
    timeline: event.timeline.map((entry) => ({ ...entry, detail: { ...entry.detail } }))
  });
  const emergencyRepo: RepositoryBundle["emergencyRepo"] = {
    async createEmergency(input) {
      const existing = emergencyRows.get(input.id);
      if (existing) return { event: cloneEmergency(existing), inserted: false };
      const record = cloneEmergency(input);
      emergencyRows.set(record.id, record);
      return { event: cloneEmergency(record), inserted: true };
    },
    async getEmergency(id) {
      const event = emergencyRows.get(id);
      return event ? cloneEmergency(event) : null;
    },
    async listEmergencies(primaryUserId, limit) {
      return Array.from(emergencyRows.values())
        .filter((event) => event.userId === primaryUserId)
        .sort((a, b) => Date.parse(b.activatedAt) - Date.parse(a.activatedAt))
        .slice(0, limit)
        .map(cloneEmergency);
    },
    async transitionEmergency(params) {
      const current = emergencyRows.get(params.id);
      if (
        !current ||
        current.version !== params.expectedVersion ||
        current.status === "cancelled" ||
        current.status === "resolved"
      ) {
        return current ? cloneEmergency(current) : null;
      }
      const updated: EmergencyEventRecord = {
        ...current,
        status: params.status,
        version: current.version + 1,
        cancelledAt: params.status === "cancelled" ? params.createdAt : current.cancelledAt,
        resolvedAt: params.status === "resolved" ? params.createdAt : current.resolvedAt,
        updatedAt: params.createdAt,
        timeline: [
          ...current.timeline,
          {
            id: generateUuidV7(Date.parse(params.createdAt)),
            type: `emergency_${params.status}`,
            actorUserId: params.actorUserId,
            status: params.status,
            createdAt: params.createdAt,
            detail: {}
          }
        ]
      };
      emergencyRows.set(updated.id, updated);
      return cloneEmergency(updated);
    },
    async acknowledgeEmergency(params) {
      const current = emergencyRows.get(params.id);
      if (!current || current.acknowledgedAt) return current ? cloneEmergency(current) : null;
      if (current.status === "cancelled" || current.status === "resolved") {
        return cloneEmergency(current);
      }
      const updated: EmergencyEventRecord = {
        ...current,
        status: "acknowledged",
        acknowledgedAt: params.createdAt,
        updatedAt: params.createdAt,
        timeline: [
          ...current.timeline,
          {
            id: generateUuidV7(Date.parse(params.createdAt)),
            type: "contact_acknowledged",
            actorUserId: params.actorUserId,
            status: "acknowledged",
            createdAt: params.createdAt,
            detail: {}
          }
        ]
      };
      emergencyRows.set(updated.id, updated);
      return cloneEmergency(updated);
    },
    async updateEmergencyChannel(params) {
      const current = emergencyRows.get(params.id);
      if (!current || current.status === "cancelled" || current.status === "resolved") return;
      const existing = current.channels.find(
        (item) => item.channel === params.channel && item.recipient === params.recipient
      );
      if (existing && !isEmergencyChannelTransitionAllowed(existing.status, params.status)) return;
      const channel = {
        id: existing?.id ?? generateUuidV7(Date.parse(params.updatedAt)),
        channel: params.channel,
        recipient: params.recipient,
        status: existing
          ? isEmergencyChannelTransitionAllowed(existing.status, params.status)
            ? params.status
            : existing.status
          : params.status,
        attempts: Math.max(existing?.attempts ?? 0, params.attempts),
        updatedAt: params.updatedAt,
        failureReason: params.failureReason ?? null
      };
      const channels = existing
        ? current.channels.map((item) => (item.id === existing.id ? channel : item))
        : [...current.channels, channel];
      const updated: EmergencyEventRecord = {
        ...current,
        channels,
        updatedAt: params.updatedAt,
        timeline: [
          ...current.timeline,
          {
            id: generateUuidV7(Date.parse(params.updatedAt)),
            type: `channel.${params.channel}`,
            actorUserId: null,
            status: channel.status,
            createdAt: params.updatedAt,
            detail: { channel: params.channel, attempts: params.attempts }
          }
        ]
      };
      emergencyRows.set(updated.id, updated);
    }
  };

  const notificationRows = new Map<string, NotificationHistoryRecord>();
  const subscriptions = new Map<string, WebPushSubscriptionRecord>();
  const contactAcknowledgements = new Set<string>();
  const notificationRepo: RepositoryBundle["notificationRepo"] = {
    async upsertPushSubscription(subscription) {
      subscriptions.set(subscription.endpoint, { ...subscription });
    },
    async revokePushSubscription(userId, endpoint) {
      const existing = subscriptions.get(endpoint);
      if (existing?.userId === userId) subscriptions.delete(endpoint);
    },
    async listPushSubscriptions(userId) {
      return Array.from(subscriptions.values())
        .filter((item) => item.userId === userId)
        .map((item) => ({ ...item }));
    },
    async createNotification(event) {
      const existing = Array.from(notificationRows.values()).find(
        (item) => item.eventKey === event.eventKey
      );
      if (existing)
        return { record: { ...existing, payload: { ...existing.payload } }, inserted: false };
      const record: NotificationHistoryRecord = {
        ...event,
        payload: { ...event.payload },
        attempts: 0,
        lastAttemptAt: null,
        sentAt: null,
        acknowledgedAt: null,
        failureReason: null
      };
      notificationRows.set(record.id, record);
      return { record: { ...record, payload: { ...record.payload } }, inserted: true };
    },
    async markNotificationAttempt(params) {
      const existing = notificationRows.get(params.id);
      if (!existing) return;
      notificationRows.set(params.id, {
        ...existing,
        status: params.status,
        attempts: params.attempts,
        lastAttemptAt: params.attemptedAt,
        nextAttemptAt: params.nextAttemptAt,
        sentAt: params.status === "sent" ? params.attemptedAt : existing.sentAt,
        failureReason: params.failureReason ?? null
      });
    },
    async listNotifications(primaryUserId, limit) {
      return Array.from(notificationRows.values())
        .filter((item) => item.primaryUserId === primaryUserId)
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .slice(0, limit)
        .map((item) => ({ ...item, payload: { ...item.payload } }));
    },
    async listPendingNotifications(nowIso, limit) {
      return Array.from(notificationRows.values())
        .filter(
          (item) =>
            ((item.status === "queued" || item.status === "failed") &&
              Date.parse(item.nextAttemptAt) <= Date.parse(nowIso)) ||
            (item.status === "sending" &&
              item.lastAttemptAt !== null &&
              Date.parse(item.lastAttemptAt) <= Date.parse(nowIso) - 120_000)
        )
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
        .slice(0, limit)
        .map((item) => ({ ...item, payload: { ...item.payload } }));
    },
    async acknowledgeContact(primaryUserId, contactUserId, journeyId, nowIso) {
      contactAcknowledgements.add(`${primaryUserId}:${contactUserId}:${journeyId}`);
      for (const [id, item] of notificationRows) {
        if (
          item.primaryUserId === primaryUserId &&
          item.contactUserId === contactUserId &&
          item.journeyId === journeyId
        ) {
          notificationRows.set(id, { ...item, status: "acknowledged", acknowledgedAt: nowIso });
        }
      }
    },
    async hasContactAcknowledged(primaryUserId, journeyId) {
      return Array.from(contactAcknowledgements).some(
        (entry) => entry.startsWith(`${primaryUserId}:`) && entry.endsWith(`:${journeyId}`)
      );
    }
  };
  return {
    emergencyRepo,
    notificationRepo,
    auditRepo: store,
    authRepo: store,
    deviceRepo: {
      findById: (deviceId) => store.findDeviceById(deviceId),
      findActiveByUserAndPlatform: (userId, platform) =>
        store.findActiveByUserAndPlatform(userId, platform),
      createDevice: (device) => store.createDevice(device),
      bindSessionDevice: (sessionId, deviceId) => store.bindSessionDevice(sessionId, deviceId),
      updateHeartbeat: (deviceId, lastSeenAt) => store.updateHeartbeat(deviceId, lastSeenAt),
      revokeDevice: (deviceId, revokedAt) => store.revokeDevice(deviceId, revokedAt),
      replaceActiveDevices: (params) => store.replaceActiveDevices(params)
    },
    contactsRepo: {
      findActiveByPrimaryUser: (primaryUserId) => store.findActiveByPrimaryUser(primaryUserId),
      findRelationship: (primaryUserId, contactUserId) =>
        store.findRelationship(primaryUserId, contactUserId),
      findById: (contactId) => store.findContactById(contactId),
      listForUser: (userId) => store.listForUser(userId),
      createInvitation: (invitation) => store.createInvitation(invitation),
      findInvitationById: (invitationId) => store.findInvitationById(invitationId),
      tryAcceptInvitation: (params) => store.tryAcceptInvitation(params),
      confirmPendingContact: (params) => store.confirmPendingContact(params),
      revokeContact: (contactId, revokedAt) => store.revokeContact(contactId, revokedAt)
    },
    locationRepo: store,
    healthRepo: {
      insertHeartbeatIdempotent: (snapshot) => store.insertHeartbeatIdempotent(snapshot),
      findLatestByUser: (userId) => store.findLatestByUserHealth(userId)
    },
    journeyRepo: {
      findById: (journeyId) => store.findJourneyById(journeyId),
      findActiveByUser: (userId) => store.findActiveJourneyByUser(userId),
      createJourney: (journey, initialEvent) => store.createJourney(journey, initialEvent),
      updateJourney: (journeyId, patch, event) => store.updateJourney(journeyId, patch, event)
    },
    destinationRepo: {
      listByUser: (userId) => store.listSavedDestinationsByUser(userId),
      findById: (userId, destinationId) => store.findSavedDestinationById(userId, destinationId),
      upsert: (dest) => store.upsertSavedDestination(dest),
      softDeleteById: (userId, destinationId, deletedAt) =>
        store.softDeleteSavedDestination(userId, destinationId, deletedAt),
      deleteById: (userId, destinationId) => store.deleteSavedDestination(userId, destinationId)
    },
    userSettingsRepo: {
      getByUser: (userId) => store.getUserSettings(userId),
      upsertLww: (incoming) => store.upsertUserSettingsLww(incoming)
    },
    heartbeatMonitorRepo: {
      listActivePrimaryUsers: () => store.listActivePrimaryUsers(),
      getSubjectHeartbeatInfo: (userId, activeWindowMs) =>
        store.getSubjectHeartbeatInfo(userId, activeWindowMs),
      hasRecentHeartbeatAlert: (userId, sinceIso) =>
        store.hasRecentHeartbeatAlert(userId, sinceIso),
      recordHeartbeatAlert: (params) => store.recordHeartbeatAlert(params),
      pruneRetention: (params) => store.pruneHeartbeatRetention(params)
    },
    geocodeCacheRepo: {
      get: (queryKey, nowMs) => store.getCachedGeocode(queryKey, nowMs),
      set: (queryKey, entry) => store.setCachedGeocode(queryKey, entry)
    },
    routeCacheRepo: {
      get: (cacheKey, nowMs) => store.getCachedRoute(cacheKey, nowMs),
      set: (entry) => store.setCachedRoute(entry)
    },
    idempotencyRepo: {
      get: (userId, method, path, key) => store.getIdempotencyRecord(userId, method, path, key),
      save: (params) => store.saveIdempotencyRecord(params)
    },
    deviceLookup: store,
    relationshipLookup: store,
    subjectResolver: store,
    signingKeyRepo: store,
    close: () => store.close()
  };
}
