import type {
  EmergencyStatus,
  HeartbeatStatusSnapshot,
  JourneySummary,
  NetworkStatus,
  SavedDestination,
  TrustedContactSummary,
  UserSettingsRecord
} from "@kavach/shared-types";

export const MODULE_ID = "internal/synchronization" as const;

export interface ModuleDescriptor {
  readonly id: typeof MODULE_ID;
  readonly description: string;
  readonly phaseStatus: "implemented";
}

export const descriptor: ModuleDescriptor = {
  id: MODULE_ID,
  description:
    "Conflict resolution (device journeys, versioned LWW settings, destination tombstones, monotonic emergency merge, server pairing) and missing-heartbeat evaluation",
  phaseStatus: "implemented"
};

export interface ConflictResolutionOutcome<T> {
  applied: boolean;
  reason:
    | "created"
    | "updated"
    | "idempotent_replay"
    | "stale_rejected"
    | "tombstone_protected"
    | "server_authoritative";
  winning: T;
}

/**
 * Journeys: device authoritative. Server accepts device-originated updates unless
 * server already holds a strictly newer terminal completion from an earlier replay.
 */
export function resolveJourneyDeviceAuthority(
  incomingDevice: JourneySummary,
  currentServer: JourneySummary | null
): ConflictResolutionOutcome<JourneySummary> {
  if (!currentServer) {
    return { applied: true, reason: "created", winning: incomingDevice };
  }
  const incUpdated = Date.parse(incomingDevice.updatedAt ?? incomingDevice.startedAt);
  const srvUpdated = Date.parse(currentServer.updatedAt ?? currentServer.startedAt);
  if (Number.isFinite(incUpdated) && Number.isFinite(srvUpdated) && incUpdated < srvUpdated) {
    return { applied: false, reason: "stale_rejected", winning: currentServer };
  }
  return { applied: true, reason: "updated", winning: incomingDevice };
}

/**
 * Settings: versioned Last-Writer-Wins (monotonically increasing version, updatedSeq tiebreak;
 * wall-clock updatedAt is informational only and never decides winner).
 */
export function resolveSettingsLww(
  incoming: UserSettingsRecord,
  current: UserSettingsRecord | null
): ConflictResolutionOutcome<UserSettingsRecord> {
  if (!current) {
    return { applied: true, reason: "created", winning: incoming };
  }
  if (incoming.version > current.version) {
    return { applied: true, reason: "updated", winning: incoming };
  }
  if (incoming.version === current.version && incoming.updatedSeq > current.updatedSeq) {
    return { applied: true, reason: "updated", winning: incoming };
  }
  if (incoming.version === current.version && incoming.updatedSeq === current.updatedSeq) {
    return { applied: false, reason: "idempotent_replay", winning: current };
  }
  return { applied: false, reason: "stale_rejected", winning: current };
}

/**
 * Destinations: versioned upserts with tombstones (`deletedAt`).
 * A stale upsert (incoming.version <= current.version) cannot resurrect a tombstoned destination.
 */
export function resolveDestinationTombstoneConflict(
  incoming: SavedDestination,
  current: SavedDestination | null
): ConflictResolutionOutcome<SavedDestination> {
  if (!current) {
    return { applied: true, reason: "created", winning: incoming };
  }
  const incVer = incoming.version ?? 1;
  const curVer = current.version ?? 1;

  if (current.deletedAt && !incoming.deletedAt && incVer <= curVer) {
    return { applied: false, reason: "tombstone_protected", winning: current };
  }
  if (incVer < curVer) {
    return { applied: false, reason: "stale_rejected", winning: current };
  }
  if (incVer === curVer) {
    if (Boolean(incoming.deletedAt) && !current.deletedAt) {
      return {
        applied: true,
        reason: "updated",
        winning: { ...incoming, version: curVer + 1 }
      };
    }
    return { applied: false, reason: "idempotent_replay", winning: current };
  }
  return { applied: true, reason: "updated", winning: incoming };
}

const EMERGENCY_RANK: Record<EmergencyStatus, number> = {
  active: 1,
  acknowledged: 2,
  cancelled: 3,
  resolved: 3
};

/**
 * Emergency events: monotonic lifecycle merge. Terminal states (cancelled/resolved)
 * cannot revert to active/acknowledged; higher lifecycle rank or version wins.
 */
export function mergeEmergencyMonotonic(
  incoming: {
    status: EmergencyStatus;
    version: number;
    acknowledgedAt: string | null;
    cancelledAt: string | null;
    resolvedAt: string | null;
  },
  current: {
    status: EmergencyStatus;
    version: number;
    acknowledgedAt: string | null;
    cancelledAt: string | null;
    resolvedAt: string | null;
  }
): {
  status: EmergencyStatus;
  version: number;
  acknowledgedAt: string | null;
  cancelledAt: string | null;
  resolvedAt: string | null;
  changed: boolean;
} {
  const curRank = EMERGENCY_RANK[current.status];
  const incRank = EMERGENCY_RANK[incoming.status];
  const nextStatus =
    incRank > curRank
      ? incoming.status
      : incRank === curRank && curRank === 3
        ? current.status
        : current.status;
  const nextVersion = Math.max(current.version, incoming.version);
  const acknowledgedAt = current.acknowledgedAt ?? incoming.acknowledgedAt;
  const cancelledAt = current.cancelledAt ?? incoming.cancelledAt;
  const resolvedAt = current.resolvedAt ?? incoming.resolvedAt;

  const changed =
    nextStatus !== current.status ||
    nextVersion !== current.version ||
    acknowledgedAt !== current.acknowledgedAt ||
    cancelledAt !== current.cancelledAt ||
    resolvedAt !== current.resolvedAt;

  return {
    status: nextStatus,
    version: changed && nextVersion === current.version ? current.version + 1 : nextVersion,
    acknowledgedAt,
    cancelledAt,
    resolvedAt,
    changed
  };
}

/**
 * Pairing: server authoritative. Local cache is replaced by authoritative server state.
 */
export function resolvePairingAuthority(
  serverRecords: readonly TrustedContactSummary[],
  _localCachedRecords: readonly TrustedContactSummary[]
): ConflictResolutionOutcome<readonly TrustedContactSummary[]> {
  return {
    applied: true,
    reason: "server_authoritative",
    winning: serverRecords
  };
}

/**
 * Missing heartbeat detector (Task 8).
 * Never speculates why the device stopped reporting.
 */
export function evaluateMissingHeartbeat(params: {
  subjectUserId: string;
  activeSharing: boolean;
  lastHeartbeatAtIso: string | null;
  nowMs?: number;
  thresholdMs?: number;
}): HeartbeatStatusSnapshot {
  const nowMs = params.nowMs ?? Date.now();
  const thresholdMs = params.thresholdMs ?? 180_000;
  const lastMs = params.lastHeartbeatAtIso ? Date.parse(params.lastHeartbeatAtIso) : null;
  const elapsedMs = lastMs !== null && Number.isFinite(lastMs) ? Math.max(0, nowMs - lastMs) : null;

  if (!params.activeSharing) {
    return {
      subjectUserId: params.subjectUserId,
      activeSharing: false,
      lastHeartbeatAt: params.lastHeartbeatAtIso,
      elapsedSinceHeartbeatMs: elapsedMs,
      thresholdMs,
      overdue: false,
      statusNote: "Device sharing is not currently active."
    };
  }

  const overdue = elapsedMs === null || elapsedMs >= thresholdMs;
  if (!overdue) {
    return {
      subjectUserId: params.subjectUserId,
      activeSharing: true,
      lastHeartbeatAt: params.lastHeartbeatAtIso,
      elapsedSinceHeartbeatMs: elapsedMs,
      thresholdMs,
      overdue: false,
      statusNote: "Device heartbeat is within expected reporting window."
    };
  }

  const elapsedMin = elapsedMs !== null ? Math.max(1, Math.round(elapsedMs / 60_000)) : null;
  const statusNote =
    elapsedMin !== null
      ? `No device heartbeat received for ${elapsedMin} min (threshold ${Math.round(thresholdMs / 60_000)} min). The cause is unknown.`
      : "Device has not yet reported a heartbeat since sharing became active. The cause is unknown.";

  return {
    subjectUserId: params.subjectUserId,
    activeSharing: true,
    lastHeartbeatAt: params.lastHeartbeatAtIso,
    elapsedSinceHeartbeatMs: elapsedMs,
    thresholdMs,
    overdue: true,
    statusNote
  };
}

export function classifyConnectivityLabel(status: NetworkStatus): {
  canReachBackend: boolean;
  label: string;
} {
  switch (status) {
    case "online_wifi":
    case "online_cellular":
      return { canReachBackend: true, label: "Online (Backend Reachable)" };
    case "captive_portal":
      return { canReachBackend: false, label: "Captive Portal Login Required" };
    case "online_backend_unreachable":
      return { canReachBackend: false, label: "Online (Backend Unreachable)" };
    case "offline":
      return { canReachBackend: false, label: "Offline" };
    default:
      return { canReachBackend: false, label: "Connectivity Unknown" };
  }
}
