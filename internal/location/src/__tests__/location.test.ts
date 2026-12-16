import { AuditService } from "@kavach/audit";
import { AuthorizationError, AuthorizationGuard } from "@kavach/auth";
import { generateUuidV7, type LocationRecord } from "@kavach/shared-types";
import { describe, expect, it } from "vitest";
import { LocationService, type PersistedLocationRecord } from "../index.js";

describe("@kavach/location service", () => {
  const primaryId = "01941234-0000-7000-8000-000000000001";
  const contactId = "01941234-0000-7000-8000-000000000002";
  const deviceId = "01941234-0000-7000-8000-000000000010";

  function makeService(allowContact: boolean) {
    const records = new Map<string, PersistedLocationRecord>();
    const audit = new AuditService({
      async append() {},
      async listForActor() {
        return { items: [], pagination: { limit: 50, nextCursor: null, hasMore: false } };
      }
    });
    const guard = new AuthorizationGuard(
      {
        async findRelationship() {
          if (!allowContact) return null;
          return {
            id: "01941234-0000-7000-8000-000000000020",
            primaryUserId: primaryId,
            contactUserId: contactId,
            relationship: "partner",
            permissionScope: {
              liveLocation: true,
              journeyStatus: true,
              emergencyAlerts: true,
              deviceHealth: true
            },
            status: "active",
            acceptedAt: new Date().toISOString(),
            revokedAt: null
          };
        }
      },
      audit
    );

    const service = new LocationService(
      {
        async insertBatchIdempotent(batch) {
          return batch.map((r) => {
            if (records.has(r.id)) return { id: r.id, inserted: false };
            records.set(r.id, { ...r, userId: primaryId });
            return { id: r.id, inserted: true };
          });
        },
        async findLatestByUser(_uid, cutoffIso) {
          const cutoff = Date.parse(cutoffIso);
          const list = Array.from(records.values())
            .filter((r) => Date.parse(r.recordedAt) >= cutoff)
            .sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt));
          return list[0] ?? null;
        },
        async findHistoryByUser({ cutoffIso, limit }) {
          const cutoff = Date.parse(cutoffIso);
          const list = Array.from(records.values())
            .filter((r) => Date.parse(r.recordedAt) >= cutoff)
            .slice(0, limit);
          return { items: list, nextCursor: null, hasMore: false };
        },
        async pruneOlderThan(cutoffIso) {
          const cutoff = Date.parse(cutoffIso);
          let removed = 0;
          for (const [id, r] of records.entries()) {
            if (Date.parse(r.recordedAt) < cutoff) {
              records.delete(id);
              removed += 1;
            }
          }
          return removed;
        }
      },
      guard,
      {
        async findDeviceOwnership(id) {
          return id === deviceId ? { id, userId: primaryId, status: "active" } : null;
        }
      },
      {
        async findPrimaryUserForContact() {
          return allowContact ? primaryId : null;
        }
      },
      { staleThresholdMs: 60_000, retentionHours: 24, audit }
    );

    return service;
  }

  it("ingests valid records, rejects mismatched deviceIds, and enforces central authorization", async () => {
    const service = makeService(false);
    const primaryActor = { userId: primaryId, role: "primary" as const, deviceId };
    const contactActor = { userId: contactId, role: "trusted_contact" as const, deviceId: "web-1" };

    const rec: LocationRecord = {
      id: generateUuidV7(),
      deviceId,
      clientSeq: 1,
      latitude: 28.6139,
      longitude: 77.209,
      accuracy: 5,
      altitude: null,
      speed: null,
      bearing: null,
      provider: "fused",
      isMock: false,
      batteryLevel: 90,
      networkStatus: "online_wifi",
      recordedAt: new Date().toISOString()
    };

    const res = await service.ingestBatch(primaryActor, [
      rec,
      { ...rec, id: generateUuidV7(), deviceId: "01941234-0000-7000-8000-000000000099" }
    ]);
    expect(res.acceptedCount).toBe(1);
    expect(res.rejectedCount).toBe(1);

    await expect(service.getLatest(contactActor, primaryId)).rejects.toThrow(AuthorizationError);
    const ownLatest = await service.getLatest(primaryActor);
    expect(ownLatest.id).toBe(rec.id);
    expect(ownLatest.isStale).toBe(false);
  });
});
