import { generateUuidV7 } from "@kavach/shared-types";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { createMemoryRepositoryBundle, MemoryStore } from "../storage/memory-store.js";

describe("KAVACH Phase 8 offline sync reliability, conflicts, and overdue heartbeat APIs", () => {
  const provisioningSecret = "phase8-provision-secret-123456";
  let app: FastifyInstance | null = null;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = null;
    }
  });

  async function setupProvisionedApp() {
    const store = new MemoryStore();
    const repositories = createMemoryRepositoryBundle(store);
    app = await buildApp({
      logger: false,
      provisioningSecret,
      repositories
    });

    const provRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/provision",
      payload: {
        provisioningSecret,
        primaryUser: {
          displayName: "Asha",
          phoneNumber: "+919876543210",
          password: "primary-strong-password-1",
          role: "primary"
        },
        trustedContact: {
          displayName: "Meera",
          phoneNumber: "+919876543211",
          password: "contact-strong-password-1",
          role: "trusted_contact"
        }
      }
    });
    const prov = provRes.json() as { primaryUserId: string; trustedContactUserId: string };

    const primaryLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { phoneNumber: "+919876543210", password: "primary-strong-password-1" }
    });
    const primaryToken = (primaryLogin.json() as { accessToken: string }).accessToken;

    const devRes = await app.inject({
      method: "POST",
      url: "/api/v1/devices/register",
      headers: { Authorization: `Bearer ${primaryToken}` },
      payload: {
        deviceName: "Narzo 10A",
        platform: "android",
        osVersion: "10",
        appVersion: "0.2.0"
      }
    });
    const deviceId = (devRes.json() as { id: string }).id;

    const contactLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { phoneNumber: "+919876543211", password: "contact-strong-password-1" }
    });
    const contactToken = (contactLogin.json() as { accessToken: string }).accessToken;

    const invite = await app.inject({
      method: "POST",
      url: "/api/v1/contacts/invitations",
      headers: { Authorization: `Bearer ${primaryToken}` },
      payload: {
        relationship: "sister",
        permissionScope: {
          liveLocation: true,
          journeyStatus: true,
          emergencyAlerts: true,
          deviceHealth: true
        }
      }
    });
    const invBody = invite.json() as { id: string; manualCode: string };

    const accept = await app.inject({
      method: "POST",
      url: `/api/v1/contacts/invitations/${invBody.id}/accept`,
      headers: { Authorization: `Bearer ${contactToken}` },
      payload: { invitationCode: invBody.manualCode }
    });
    const contactRecord = accept.json() as { id: string };

    await app.inject({
      method: "POST",
      url: `/api/v1/contacts/${contactRecord.id}/confirm`,
      headers: { Authorization: `Bearer ${primaryToken}` },
      payload: { accept: true }
    });

    return {
      store,
      repositories,
      app,
      primaryUserId: prov.primaryUserId,
      primaryToken,
      contactToken,
      deviceId
    };
  }

  it("enforces versioned LWW on settings and rejects stale overwrites with 409", async () => {
    const ctx = await setupProvisionedApp();

    const updateV2 = await ctx.app.inject({
      method: "PUT",
      url: "/api/v1/settings",
      headers: { Authorization: `Bearer ${ctx.primaryToken}`, "Idempotency-Key": generateUuidV7() },
      payload: {
        preferredRouteMode: "transit",
        defaultGeofenceRadiusM: 200,
        missingHeartbeatThresholdMs: 120_000,
        lowLightMap: true,
        version: 2,
        updatedSeq: 1
      }
    });
    expect(updateV2.statusCode).toBe(200);
    expect(
      (updateV2.json() as { version: number; missingHeartbeatThresholdMs: number }).version
    ).toBe(2);

    const staleV1 = await ctx.app.inject({
      method: "PUT",
      url: "/api/v1/settings",
      headers: { Authorization: `Bearer ${ctx.primaryToken}`, "Idempotency-Key": generateUuidV7() },
      payload: {
        preferredRouteMode: "walking",
        defaultGeofenceRadiusM: 100,
        missingHeartbeatThresholdMs: 300_000,
        lowLightMap: false,
        version: 1,
        updatedSeq: 50
      }
    });
    expect(staleV1.statusCode).toBe(409);

    const getRes = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/settings",
      headers: { Authorization: `Bearer ${ctx.primaryToken}` }
    });
    expect(getRes.statusCode).toBe(200);
    expect((getRes.json() as { lowLightMap: boolean }).lowLightMap).toBe(true);
  });

  it("soft-deletes destinations with tombstones and blocks stale resurrection", async () => {
    const ctx = await setupProvisionedApp();
    const destId = generateUuidV7();

    const created = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/destinations",
      headers: { Authorization: `Bearer ${ctx.primaryToken}`, "Idempotency-Key": generateUuidV7() },
      payload: {
        id: destId,
        name: "Campus",
        address: "Hauz Khas",
        latitude: 28.545,
        longitude: 77.1926,
        geofenceRadiusM: 150,
        preferredRouteMode: "transit",
        category: "college",
        isDefault: true,
        version: 1
      }
    });
    expect(created.statusCode).toBe(200);

    const deleted = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/destinations/${destId}`,
      headers: { Authorization: `Bearer ${ctx.primaryToken}` }
    });
    expect(deleted.statusCode).toBe(200);

    const listAfterDelete = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/destinations",
      headers: { Authorization: `Bearer ${ctx.primaryToken}` }
    });
    expect((listAfterDelete.json() as { destinations: unknown[] }).destinations).toHaveLength(0);

    // Stale client replay at version 1 must be rejected (409) instead of resurrecting deleted item
    const staleUpsert = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/destinations",
      headers: { Authorization: `Bearer ${ctx.primaryToken}`, "Idempotency-Key": generateUuidV7() },
      payload: {
        id: destId,
        name: "Campus Zombie",
        address: null,
        latitude: 28.545,
        longitude: 77.1926,
        geofenceRadiusM: 150,
        preferredRouteMode: "transit",
        category: "college",
        isDefault: true,
        version: 1
      }
    });
    expect(staleUpsert.statusCode).toBe(409);
  });

  it("accepts batch locations idempotently with zero server duplicates and accurate duplicate counters", async () => {
    const ctx = await setupProvisionedApp();
    const locId = generateUuidV7();
    const body = {
      records: [
        {
          id: locId,
          deviceId: ctx.deviceId,
          clientSeq: 1,
          latitude: 28.6139,
          longitude: 77.209,
          accuracy: 8.5,
          altitude: null,
          speed: 3.2,
          bearing: 90,
          provider: "fused",
          isMock: false,
          batteryLevel: 76,
          networkStatus: "online_wifi",
          recordedAt: new Date(Date.now() - 2_000).toISOString()
        }
      ]
    };

    const first = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/locations",
      headers: { Authorization: `Bearer ${ctx.primaryToken}` },
      payload: body
    });
    expect(first.statusCode).toBe(200);
    expect((first.json() as { acceptedCount: number; duplicateCount: number }).acceptedCount).toBe(
      1
    );
    expect((first.json() as { acceptedCount: number; duplicateCount: number }).duplicateCount).toBe(
      0
    );

    const replay = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/locations",
      headers: { Authorization: `Bearer ${ctx.primaryToken}` },
      payload: body
    });
    expect(replay.statusCode).toBe(200);
    const replayJson = replay.json() as { acceptedCount: number; duplicateCount: number };
    expect(replayJson.acceptedCount).toBe(0);
    expect(replayJson.duplicateCount).toBe(1);
  });

  it("detects overdue missing heartbeats and notifies trusted contacts honestly without speculating cause", async () => {
    const ctx = await setupProvisionedApp();

    // Configure 60s missing heartbeat threshold
    await ctx.app.inject({
      method: "PUT",
      url: "/api/v1/settings",
      headers: { Authorization: `Bearer ${ctx.primaryToken}` },
      payload: {
        preferredRouteMode: "driving",
        defaultGeofenceRadiusM: 150,
        missingHeartbeatThresholdMs: 60_000,
        lowLightMap: false,
        version: 2,
        updatedSeq: 1
      }
    });

    // Start an active journey so sharing is active
    const journeyId = generateUuidV7();
    const startJourney = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/journeys",
      headers: { Authorization: `Bearer ${ctx.primaryToken}`, "Idempotency-Key": generateUuidV7() },
      payload: {
        id: journeyId,
        destinationId: null,
        destinationName: "Home",
        destinationLatitude: 28.6139,
        destinationLongitude: 77.209,
        geofenceRadiusM: 150,
        originLatitude: 28.545,
        originLongitude: 77.1926,
        initialEta: new Date(Date.now() + 900_000).toISOString(),
        routingSource: "valhalla",
        etaIsOffline: false
      }
    });
    expect(startJourney.statusCode).toBe(200);

    // Record a stale heartbeat from 3 minutes ago
    const oldTs = Date.now() - 180_000;
    await ctx.app.inject({
      method: "POST",
      url: "/api/v1/health/heartbeat",
      headers: { Authorization: `Bearer ${ctx.primaryToken}` },
      payload: {
        id: generateUuidV7(oldTs),
        deviceId: ctx.deviceId,
        batteryLevel: 54,
        chargingStatus: false,
        gpsStatus: "enabled",
        networkStatus: "online_cellular",
        permissionStatus: {
          fineLocation: true,
          backgroundLocation: true,
          notifications: true,
          sms: true
        },
        recordedAt: new Date(oldTs).toISOString()
      }
    });

    const statusRes = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/health/heartbeat-status?subjectUserId=${ctx.primaryUserId}`,
      headers: { Authorization: `Bearer ${ctx.contactToken}` }
    });
    expect(statusRes.statusCode).toBe(200);
    const hb = statusRes.json() as { overdue: boolean; activeSharing: boolean; statusNote: string };
    expect(hb.activeSharing).toBe(true);
    expect(hb.overdue).toBe(true);
    expect(hb.statusNote).toContain("cause is unknown");

    // Trigger monitor check -> generates trusted contact notification
    const alerts = await ctx.app.kavach.heartbeatMonitor.checkDueAlerts();
    expect(alerts).toBe(1);

    const notifRes = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/notification-events?subjectUserId=${ctx.primaryUserId}`,
      headers: { Authorization: `Bearer ${ctx.contactToken}` }
    });
    expect(notifRes.statusCode).toBe(200);
    const notifs = (notifRes.json() as { notifications: Array<{ eventType: string }> })
      .notifications;
    expect(notifs.some((n) => n.eventType === "health.heartbeat_overdue")).toBe(true);
  });
});
