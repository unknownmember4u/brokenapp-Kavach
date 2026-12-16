import { describe, expect, it } from "vitest";
import {
  classifyConnectivityLabel,
  evaluateMissingHeartbeat,
  mergeEmergencyMonotonic,
  resolveDestinationTombstoneConflict,
  resolveJourneyDeviceAuthority,
  resolvePairingAuthority,
  resolveSettingsLww
} from "../index.js";

describe("@kavach/synchronization Phase 8 conflict resolution and missing-heartbeat policy", () => {
  it("enforces device-authoritative journey updates while rejecting older stale timestamps", () => {
    const serverJourney = {
      id: "01900000-0000-7000-8000-000000000001",
      userId: "01900000-0000-7000-8000-000000000010",
      destinationId: null,
      destinationName: "Home",
      destinationLatitude: 28.6139,
      destinationLongitude: 77.209,
      geofenceRadiusM: 150,
      originLatitude: 28.545,
      originLongitude: 77.1926,
      initialEta: "2026-12-16T10:30:00.000Z",
      currentEta: "2026-12-16T10:32:00.000Z",
      routingSource: "valhalla",
      etaIsOffline: false,
      state: "in_progress" as const,
      startedAt: "2026-12-16T10:00:00.000Z",
      completedAt: null,
      updatedAt: "2026-12-16T10:15:00.000Z"
    };

    const newerDevice = {
      ...serverJourney,
      state: "delayed" as const,
      currentEta: "2026-12-16T10:40:00.000Z",
      updatedAt: "2026-12-16T10:20:00.000Z"
    };
    const accepted = resolveJourneyDeviceAuthority(newerDevice, serverJourney);
    expect(accepted.applied).toBe(true);
    expect(accepted.winning.state).toBe("delayed");

    const staleReplay = {
      ...serverJourney,
      currentEta: "2026-12-16T10:28:00.000Z",
      updatedAt: "2026-12-16T10:05:00.000Z"
    };
    const rejected = resolveJourneyDeviceAuthority(staleReplay, newerDevice);
    expect(rejected.applied).toBe(false);
    expect(rejected.reason).toBe("stale_rejected");
  });

  it("enforces versioned Last-Writer-Wins for user settings (version and updatedSeq tie-break)", () => {
    const v1 = {
      userId: "01900000-0000-7000-8000-000000000010",
      preferredRouteMode: "driving" as const,
      defaultGeofenceRadiusM: 150,
      missingHeartbeatThresholdMs: 180_000,
      lowLightMap: false,
      version: 2,
      updatedSeq: 3,
      updatedAt: "2026-12-16T10:00:00.000Z"
    };

    const higherVersion = { ...v1, version: 3, updatedSeq: 1, lowLightMap: true };
    expect(resolveSettingsLww(higherVersion, v1)).toEqual({
      applied: true,
      reason: "updated",
      winning: higherVersion
    });

    const staleVersion = { ...v1, version: 1, updatedSeq: 99 };
    expect(resolveSettingsLww(staleVersion, v1).reason).toBe("stale_rejected");

    const sameVersionHigherSeq = { ...v1, updatedSeq: 4, missingHeartbeatThresholdMs: 120_000 };
    expect(resolveSettingsLww(sameVersionHigherSeq, v1).reason).toBe("updated");

    expect(resolveSettingsLww(v1, v1).reason).toBe("idempotent_replay");
  });

  it("protects tombstoned destinations from stale resurrection", () => {
    const active = {
      id: "01900000-0000-7000-8000-000000000020",
      userId: "01900000-0000-7000-8000-000000000010",
      name: "Work",
      address: "Connaught Place",
      latitude: 28.63,
      longitude: 77.21,
      geofenceRadiusM: 150,
      preferredRouteMode: "driving" as const,
      category: "work" as const,
      isDefault: true,
      version: 2,
      deletedAt: "2026-12-16T10:10:00.000Z",
      createdAt: "2026-12-16T09:00:00.000Z",
      updatedAt: "2026-12-16T10:10:00.000Z"
    };

    const staleResurrection = { ...active, version: 2, deletedAt: null, name: "Stale Work" };
    const protectedOutcome = resolveDestinationTombstoneConflict(staleResurrection, active);
    expect(protectedOutcome.applied).toBe(false);
    expect(protectedOutcome.reason).toBe("tombstone_protected");

    const intentionalRecreate = { ...active, version: 3, deletedAt: null, name: "New Work" };
    const recreated = resolveDestinationTombstoneConflict(intentionalRecreate, active);
    expect(recreated.applied).toBe(true);
    expect(recreated.winning.deletedAt).toBeNull();
  });

  it("merges emergency lifecycles monotonically without reverting terminal states", () => {
    const resolved = {
      status: "resolved" as const,
      version: 4,
      acknowledgedAt: "2026-12-16T10:02:00.000Z",
      cancelledAt: null,
      resolvedAt: "2026-12-16T10:08:00.000Z"
    };
    const lateActiveReplay = {
      status: "active" as const,
      version: 1,
      acknowledgedAt: null,
      cancelledAt: null,
      resolvedAt: null
    };
    const merged = mergeEmergencyMonotonic(lateActiveReplay, resolved);
    expect(merged.status).toBe("resolved");
    expect(merged.changed).toBe(false);
  });

  it("treats server pairing state as authoritative", () => {
    const serverList = [
      {
        id: "01900000-0000-7000-8000-000000000030",
        primaryUserId: "01900000-0000-7000-8000-000000000010",
        contactUserId: "01900000-0000-7000-8000-000000000011",
        contactPhoneMasked: "***3211",
        displayName: "Meera",
        status: "revoked" as const,
        permissionScope: {
          liveLocation: false,
          journeyStatus: false,
          emergencyAlerts: false,
          deviceHealth: false
        },
        createdAt: "2026-12-16T09:00:00.000Z",
        confirmedAt: "2026-12-16T09:01:00.000Z",
        revokedAt: "2026-12-16T10:00:00.000Z"
      }
    ];
    const outcome = resolvePairingAuthority(serverList, []);
    expect(outcome.reason).toBe("server_authoritative");
    expect(outcome.winning[0]?.status).toBe("revoked");
  });

  it("evaluates missing heartbeats honestly without speculating why reporting stopped", () => {
    const baseMs = Date.parse("2026-12-16T12:00:00.000Z");

    const inactive = evaluateMissingHeartbeat({
      subjectUserId: "01900000-0000-7000-8000-000000000010",
      activeSharing: false,
      lastHeartbeatAtIso: new Date(baseMs - 600_000).toISOString(),
      nowMs: baseMs,
      thresholdMs: 180_000
    });
    expect(inactive.overdue).toBe(false);

    const overdue = evaluateMissingHeartbeat({
      subjectUserId: "01900000-0000-7000-8000-000000000010",
      activeSharing: true,
      lastHeartbeatAtIso: new Date(baseMs - 240_000).toISOString(),
      nowMs: baseMs,
      thresholdMs: 180_000
    });
    expect(overdue.overdue).toBe(true);
    expect(overdue.statusNote).toContain("cause is unknown");
    expect(overdue.statusNote.toLowerCase()).not.toContain("powered off");
    expect(overdue.statusNote.toLowerCase()).not.toContain("battery dead");
  });

  it("classifies all 4 Phase 8 connectivity states clearly", () => {
    expect(classifyConnectivityLabel("offline").canReachBackend).toBe(false);
    expect(classifyConnectivityLabel("captive_portal").canReachBackend).toBe(false);
    expect(classifyConnectivityLabel("online_backend_unreachable").canReachBackend).toBe(false);
    expect(classifyConnectivityLabel("online_wifi").canReachBackend).toBe(true);
    expect(classifyConnectivityLabel("online_cellular").canReachBackend).toBe(true);
  });
});
