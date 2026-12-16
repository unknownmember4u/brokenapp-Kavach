import type { ServerResponse } from "node:http";
import { gzipSync } from "node:zlib";
import { generateUuidV7 } from "@kavach/shared-types";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { createMemoryRepositoryBundle, MemoryStore } from "../storage/memory-store.js";

const PROVISIONING_SECRET = "kavach-one-time-provision-secret-2026";
const PRIMARY_PASS = "primary-strong-passphrase-1234";
const CONTACT_PASS = "contact-strong-passphrase-1234";

async function provisionFixture(app: FastifyInstance) {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/auth/provision",
    payload: {
      provisioningSecret: PROVISIONING_SECRET,
      primaryUser: {
        displayName: "Asha",
        phoneNumber: "+919876543210",
        password: PRIMARY_PASS,
        role: "primary"
      },
      trustedContact: {
        displayName: "Vikram",
        phoneNumber: "+919876543211",
        password: CONTACT_PASS,
        role: "trusted_contact"
      }
    }
  });
  expect(res.statusCode).toBe(200);
  return res.json() as {
    primaryUserId: string;
    trustedContactUserId: string;
    primaryRecoveryCodes: string[];
    trustedContactRecoveryCodes: string[];
    provisioningLocked: true;
    provisionedAt: string;
  };
}

async function loginAndRegisterDevice(
  app: FastifyInstance,
  phoneNumber: string,
  password: string,
  deviceName: string,
  platform: "android" | "web"
) {
  const loginRes = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { phoneNumber, password }
  });
  expect(loginRes.statusCode).toBe(200);
  const initialTokens = loginRes.json() as {
    accessToken: string;
    refreshToken: string;
    userId: string;
    role: "primary" | "trusted_contact";
    deviceId: string | null;
  };

  const regRes = await app.inject({
    method: "POST",
    url: "/api/v1/devices/register",
    headers: { Authorization: `Bearer ${initialTokens.accessToken}` },
    payload: { deviceName, platform }
  });
  expect(regRes.statusCode).toBe(200);
  const device = regRes.json() as { id: string };

  const boundLogin = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { phoneNumber, password, deviceId: device.id }
  });
  expect(boundLogin.statusCode).toBe(200);
  const tokens = boundLogin.json() as {
    accessToken: string;
    refreshToken: string;
    userId: string;
    role: "primary" | "trusted_contact";
    deviceId: string;
  };

  return { deviceId: device.id, ...tokens };
}

describe("KAVACH Phase 2 Backend, Auth, Pairing, Authorization & Ingestion", () => {
  let app: FastifyInstance | null = null;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = null;
    }
  });

  it("enforces one-time private provisioning and permanently shuts down after use", async () => {
    app = await buildApp({
      logger: false,
      provisioningSecret: PROVISIONING_SECRET
    });

    // Wrong provisioning secret is rejected
    const badSecret = await app.inject({
      method: "POST",
      url: "/api/v1/auth/provision",
      payload: {
        provisioningSecret: "wrong-secret-value-123456",
        primaryUser: {
          displayName: "Asha",
          phoneNumber: "+919876543210",
          password: PRIMARY_PASS,
          role: "primary"
        },
        trustedContact: {
          displayName: "Vikram",
          phoneNumber: "+919876543211",
          password: CONTACT_PASS,
          role: "trusted_contact"
        }
      }
    });
    expect(badSecret.statusCode).toBe(401);

    // Valid one-time ceremony succeeds and yields recovery codes
    const provisioned = await provisionFixture(app);
    expect(provisioned.provisioningLocked).toBe(true);
    expect(provisioned.primaryRecoveryCodes.length).toBeGreaterThanOrEqual(8);
    expect(provisioned.trustedContactRecoveryCodes.length).toBeGreaterThanOrEqual(8);

    // Subsequent provisioning attempt is permanently blocked
    const secondAttempt = await app.inject({
      method: "POST",
      url: "/api/v1/auth/provision",
      payload: {
        provisioningSecret: PROVISIONING_SECRET,
        primaryUser: {
          displayName: "Attacker",
          phoneNumber: "+919999999999",
          password: PRIMARY_PASS,
          role: "primary"
        },
        trustedContact: {
          displayName: "Attacker2",
          phoneNumber: "+919999999998",
          password: CONTACT_PASS,
          role: "trusted_contact"
        }
      }
    });
    expect(secondAttempt.statusCode).toBe(403);
  });

  it("rotates refresh tokens, detects reuse and revokes the entire session family, and supports logout", async () => {
    app = await buildApp({
      logger: false,
      provisioningSecret: PROVISIONING_SECRET
    });
    await provisionFixture(app);

    const session = await loginAndRegisterDevice(
      app,
      "+919876543210",
      PRIMARY_PASS,
      "Narzo 10A",
      "android"
    );

    // Key rotation keeps valid access tokens verifiable
    app.kavach.jwtKeys.rotateKey("rotated-key-2");
    const meRes = await app.inject({
      method: "GET",
      url: "/api/v1/users/me",
      headers: { Authorization: `Bearer ${session.accessToken}` }
    });
    expect(meRes.statusCode).toBe(200);
    expect((meRes.json() as { phoneNumber: string }).phoneNumber).toBe("+919876543210");

    // Device mismatch during refresh is rejected and revokes family
    const rotateOk = await app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      payload: { refreshToken: session.refreshToken, deviceId: session.deviceId }
    });
    expect(rotateOk.statusCode).toBe(200);
    const rotatedPair = rotateOk.json() as { accessToken: string; refreshToken: string };
    expect(rotatedPair.refreshToken).not.toBe(session.refreshToken);

    // Reusing the OLD refreshToken must fail AND revoke the newly issued token's family!
    const reuseAttempt = await app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      payload: { refreshToken: session.refreshToken, deviceId: session.deviceId }
    });
    expect(reuseAttempt.statusCode).toBe(401);

    const descendantRefresh = await app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      payload: { refreshToken: rotatedPair.refreshToken, deviceId: session.deviceId }
    });
    expect(descendantRefresh.statusCode).toBe(401);

    // Audit log captured auth.refresh_reuse_detected
    const freshLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { phoneNumber: "+919876543210", password: PRIMARY_PASS, deviceId: session.deviceId }
    });
    const freshAccess = (freshLogin.json() as { accessToken: string }).accessToken;
    const auditRes = await app.inject({
      method: "GET",
      url: "/api/v1/audit/events",
      headers: { Authorization: `Bearer ${freshAccess}` }
    });
    expect(auditRes.statusCode).toBe(200);
    const actions = (auditRes.json() as { items: Array<{ action: string }> }).items.map(
      (i) => i.action
    );
    expect(actions).toContain("auth.refresh_reuse_detected");

    // Logout immediately revokes session
    const logoutRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: { Authorization: `Bearer ${freshAccess}` },
      payload: {}
    });
    expect(logoutRes.statusCode).toBe(200);

    const afterLogout = await app.inject({
      method: "GET",
      url: "/api/v1/users/me",
      headers: { Authorization: `Bearer ${freshAccess}` }
    });
    expect(afterLogout.statusCode).toBe(401);
  });

  it("manages device registration, heartbeat, revocation, and verified device replacement", async () => {
    app = await buildApp({
      logger: false,
      provisioningSecret: PROVISIONING_SECRET
    });
    const provisioned = await provisionFixture(app);
    const primary = await loginAndRegisterDevice(
      app,
      "+919876543210",
      PRIMARY_PASS,
      "Narzo 10A",
      "android"
    );

    const cur = await app.inject({
      method: "GET",
      url: "/api/v1/devices/current",
      headers: { Authorization: `Bearer ${primary.accessToken}` }
    });
    expect(cur.statusCode).toBe(200);
    expect(typeof (cur.json() as { serverTimeMs: number }).serverTimeMs).toBe("number");

    const hb = await app.inject({
      method: "POST",
      url: "/api/v1/devices/heartbeat",
      headers: { Authorization: `Bearer ${primary.accessToken}` },
      payload: { deviceId: primary.deviceId, observedAt: new Date().toISOString() }
    });
    expect(hb.statusCode).toBe(200);

    // Duplicate Android registration blocked without /devices/replace
    const dupReg = await app.inject({
      method: "POST",
      url: "/api/v1/devices/register",
      headers: { Authorization: `Bearer ${primary.accessToken}` },
      payload: { deviceName: "Second Phone", platform: "android" }
    });
    expect(dupReg.statusCode).toBe(409);

    // Replacement fails without valid password + recovery code
    const badReplace = await app.inject({
      method: "POST",
      url: "/api/v1/devices/replace",
      headers: { Authorization: `Bearer ${primary.accessToken}` },
      payload: {
        password: PRIMARY_PASS,
        recoveryCode: "INVALID-CODE-9999",
        newDeviceName: "Replacement Phone",
        platform: "android"
      }
    });
    expect(badReplace.statusCode).toBe(401);

    // Replacement succeeds with password + single-use recovery code
    const recoveryCode = provisioned.primaryRecoveryCodes[0] ?? "";
    expect(recoveryCode).not.toBe("");
    const okReplace = await app.inject({
      method: "POST",
      url: "/api/v1/devices/replace",
      headers: { Authorization: `Bearer ${primary.accessToken}` },
      payload: {
        password: PRIMARY_PASS,
        recoveryCode,
        newDeviceName: "Replacement Phone",
        platform: "android"
      }
    });
    expect(okReplace.statusCode).toBe(200);
    const replaceBody = okReplace.json() as {
      device: { id: string };
      tokens: { accessToken: string };
      replacedDeviceId: string;
    };
    expect(replaceBody.replacedDeviceId).toBe(primary.deviceId);
    expect(replaceBody.device.id).not.toBe(primary.deviceId);

    // Old device token is immediately revoked
    const oldAccessCheck = await app.inject({
      method: "GET",
      url: "/api/v1/devices/current",
      headers: { Authorization: `Bearer ${primary.accessToken}` }
    });
    expect(oldAccessCheck.statusCode).toBe(401);

    // Reusing the same recovery code fails
    const reuseRecovery = await app.inject({
      method: "POST",
      url: "/api/v1/devices/replace",
      headers: { Authorization: `Bearer ${replaceBody.tokens.accessToken}` },
      payload: {
        password: PRIMARY_PASS,
        recoveryCode,
        newDeviceName: "Third Phone",
        platform: "android"
      }
    });
    expect(reuseRecovery.statusCode).toBe(401);

    // Explicit device revocation revokes its session immediately
    const delRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/devices/${replaceBody.device.id}`,
      headers: { Authorization: `Bearer ${replaceBody.tokens.accessToken}` }
    });
    expect(delRes.statusCode).toBe(200);
    const afterRevoke = await app.inject({
      method: "GET",
      url: "/api/v1/users/me",
      headers: { Authorization: `Bearer ${replaceBody.tokens.accessToken}` }
    });
    expect(afterRevoke.statusCode).toBe(401);
  });

  it("enforces pairing expiry, attempt caps, race-safe single-use, dual acceptance, scopes, and immediate revocation", async () => {
    const store = new MemoryStore();
    app = await buildApp({
      logger: false,
      provisioningSecret: PROVISIONING_SECRET,
      repositories: createMemoryRepositoryBundle(store),
      rateLimitMax: 500,
      authRateLimitMax: 500
    });
    const provisioned = await provisionFixture(app);
    const primary = await loginAndRegisterDevice(
      app,
      "+919876543210",
      PRIMARY_PASS,
      "Primary Phone",
      "android"
    );
    const contact = await loginAndRegisterDevice(
      app,
      "+919876543211",
      CONTACT_PASS,
      "Contact Web",
      "web"
    );

    // Primary creates invitation
    const inviteRes = await app.inject({
      method: "POST",
      url: "/api/v1/contacts/invitations",
      headers: { Authorization: `Bearer ${primary.accessToken}` },
      payload: {
        relationship: "Partner",
        permissionScope: {
          liveLocation: true,
          journeyStatus: true,
          emergencyAlerts: true,
          deviceHealth: false
        },
        expiresInMinutes: 30
      }
    });
    expect(inviteRes.statusCode).toBe(200);
    const invite = inviteRes.json() as {
      id: string;
      qrPayload: string;
      manualCode: string;
      maxAttempts: number;
    };

    // 5 failed attempts lock invitation
    for (let i = 0; i < 4; i += 1) {
      const bad = await app.inject({
        method: "POST",
        url: `/api/v1/contacts/invitations/${invite.id}/accept`,
        headers: { Authorization: `Bearer ${contact.accessToken}` },
        payload: { invitationCode: "WRONG-0000" }
      });
      expect(bad.statusCode).toBe(403);
    }
    const fifth = await app.inject({
      method: "POST",
      url: `/api/v1/contacts/invitations/${invite.id}/accept`,
      headers: { Authorization: `Bearer ${contact.accessToken}` },
      payload: { invitationCode: "WRONG-0000" }
    });
    expect(fifth.statusCode).toBe(429);

    // Even valid code fails after attempts exhausted
    const afterLock = await app.inject({
      method: "POST",
      url: `/api/v1/contacts/invitations/${invite.id}/accept`,
      headers: { Authorization: `Bearer ${contact.accessToken}` },
      payload: { invitationCode: invite.manualCode }
    });
    expect(afterLock.statusCode).toBe(429);

    // Expired invitation test
    const expiredInvRes = await app.inject({
      method: "POST",
      url: "/api/v1/contacts/invitations",
      headers: { Authorization: `Bearer ${primary.accessToken}` },
      payload: {
        relationship: "Partner",
        permissionScope: {
          liveLocation: true,
          journeyStatus: true,
          emergencyAlerts: true,
          deviceHealth: false
        },
        expiresInMinutes: 5
      }
    });
    const expiredInv = expiredInvRes.json() as { id: string; manualCode: string };
    // Force expiry directly in MemoryStore to test expired check deterministically
    const storedInv = await store.findInvitationById(expiredInv.id);
    expect(storedInv).not.toBeNull();
    if (!storedInv) throw new Error("Expected stored invitation");
    await store.createInvitation({
      ...storedInv,
      expiresAt: new Date(Date.now() - 10_000).toISOString()
    });
    const expAccept = await app.inject({
      method: "POST",
      url: `/api/v1/contacts/invitations/${expiredInv.id}/accept`,
      headers: { Authorization: `Bearer ${contact.accessToken}` },
      payload: { invitationCode: expiredInv.manualCode }
    });
    expect(expAccept.statusCode).toBe(400);

    // Fresh invitation + race condition: 5 concurrent accept calls -> only 1 succeeds!
    const freshInvRes = await app.inject({
      method: "POST",
      url: "/api/v1/contacts/invitations",
      headers: { Authorization: `Bearer ${primary.accessToken}` },
      payload: {
        relationship: "Partner",
        permissionScope: {
          liveLocation: true,
          journeyStatus: true,
          emergencyAlerts: true,
          deviceHealth: false
        },
        expiresInMinutes: 30
      }
    });
    const freshInv = freshInvRes.json() as { id: string; qrPayload: string; manualCode: string };

    const activeApp = app;
    const raceResults = await Promise.all(
      Array.from({ length: 5 }, () =>
        activeApp.inject({
          method: "POST",
          url: `/api/v1/contacts/invitations/${freshInv.id}/accept`,
          headers: { Authorization: `Bearer ${contact.accessToken}` },
          payload: { invitationCode: freshInv.qrPayload }
        })
      )
    );
    const okAccepts = raceResults.filter((r) => r.statusCode === 200);
    const conflictAccepts = raceResults.filter((r) => r.statusCode === 409);
    expect(okAccepts).toHaveLength(1);
    expect(conflictAccepts).toHaveLength(4);

    const firstAccept = okAccepts[0];
    if (!firstAccept) throw new Error("Expected one successful accept");
    const pendingContact = firstAccept.json() as { id: string; status: string };
    expect(pendingContact.status).toBe("pending");

    // Primary uploads a location fix while pairing is still PENDING
    const locId = generateUuidV7();
    const ingestRes = await app.inject({
      method: "POST",
      url: "/api/v1/locations",
      headers: { Authorization: `Bearer ${primary.accessToken}` },
      payload: {
        records: [
          {
            id: locId,
            deviceId: primary.deviceId,
            clientSeq: 1,
            latitude: 28.6139,
            longitude: 77.209,
            accuracy: 6.5,
            altitude: 215,
            speed: 1.5,
            bearing: 90,
            provider: "fused",
            isMock: false,
            batteryLevel: 85,
            networkStatus: "online_wifi",
            recordedAt: new Date().toISOString()
          }
        ]
      }
    });
    expect(ingestRes.statusCode).toBe(200);

    // Contact CANNOT read location before primary confirms (dual acceptance gate!)
    const preConfirmRead = await app.inject({
      method: "GET",
      url: `/api/v1/locations/latest?subjectUserId=${provisioned.primaryUserId}`,
      headers: { Authorization: `Bearer ${contact.accessToken}` }
    });
    expect(preConfirmRead.statusCode).toBe(403);

    // Contact CANNOT confirm their own pairing (IDOR / role check)
    const contactConfirmAttempt = await app.inject({
      method: "POST",
      url: `/api/v1/contacts/${pendingContact.id}/confirm`,
      headers: { Authorization: `Bearer ${contact.accessToken}` },
      payload: { accept: true }
    });
    expect(contactConfirmAttempt.statusCode).toBe(403);

    // Primary confirms pairing -> becomes active
    const primaryConfirm = await app.inject({
      method: "POST",
      url: `/api/v1/contacts/${pendingContact.id}/confirm`,
      headers: { Authorization: `Bearer ${primary.accessToken}` },
      payload: { accept: true }
    });
    expect(primaryConfirm.statusCode).toBe(200);
    expect((primaryConfirm.json() as { status: string }).status).toBe("active");

    // Now contact CAN read latest location
    const activeRead = await app.inject({
      method: "GET",
      url: `/api/v1/locations/latest?subjectUserId=${provisioned.primaryUserId}`,
      headers: { Authorization: `Bearer ${contact.accessToken}` }
    });
    expect(activeRead.statusCode).toBe(200);
    expect((activeRead.json() as { id: string }).id).toBe(locId);

    // Scope check: deviceHealth was false, so /health/latest is forbidden
    const healthForbidden = await app.inject({
      method: "GET",
      url: `/api/v1/health/latest?subjectUserId=${provisioned.primaryUserId}`,
      headers: { Authorization: `Bearer ${contact.accessToken}` }
    });
    expect(healthForbidden.statusCode).toBe(403);

    // Immediate revocation blocks reads and terminates active SSE streams
    let streamClosed = false;
    const fakeRes = {
      writableEnded: false,
      write: () => true,
      end: () => {
        streamClosed = true;
        fakeRes.writableEnded = true;
      },
      on: () => fakeRes
    };
    app.kavach.sseHub.register({
      id: "sse-test-1",
      actor: {
        userId: provisioned.trustedContactUserId,
        role: "trusted_contact",
        deviceId: contact.deviceId,
        sessionId: "sess-sse"
      },
      subjectUserId: provisioned.primaryUserId,
      res: fakeRes as unknown as ServerResponse
    });
    expect(app.kavach.sseHub.getActiveClientCount()).toBe(1);

    const revokeRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/contacts/${pendingContact.id}`,
      headers: { Authorization: `Bearer ${primary.accessToken}` }
    });
    expect(revokeRes.statusCode).toBe(200);
    expect(streamClosed).toBe(true);
    expect(app.kavach.sseHub.getActiveClientCount()).toBe(0);

    const afterRevokeRead = await app.inject({
      method: "GET",
      url: `/api/v1/locations/latest?subjectUserId=${provisioned.primaryUserId}`,
      headers: { Authorization: `Bearer ${contact.accessToken}` }
    });
    expect(afterRevokeRead.statusCode).toBe(403);
  });

  it("supports gzip batch location ingestion, partial validation, dedupe, paginated history, retention, and IDOR blocks", async () => {
    app = await buildApp({
      logger: false,
      provisioningSecret: PROVISIONING_SECRET,
      locationRetentionHours: 24,
      locationStaleThresholdMs: 60_000
    });
    const provisioned = await provisionFixture(app);
    const primary = await loginAndRegisterDevice(
      app,
      "+919876543210",
      PRIMARY_PASS,
      "Primary Phone",
      "android"
    );
    const contact = await loginAndRegisterDevice(
      app,
      "+919876543211",
      CONTACT_PASS,
      "Contact Web",
      "web"
    );

    const now = Date.now();
    const id1 = generateUuidV7(now - 300_000); // stale (> 60s)
    const id2 = generateUuidV7(now - 5_000); // live
    const idOldExpired = generateUuidV7(now - 48 * 3600_000); // outside 24h retention

    const batchJson = JSON.stringify({
      records: [
        {
          id: id1,
          deviceId: primary.deviceId,
          clientSeq: 1,
          latitude: 28.61,
          longitude: 77.2,
          accuracy: 8,
          provider: "fused",
          batteryLevel: 90,
          networkStatus: "online_cellular",
          recordedAt: new Date(now - 300_000).toISOString()
        },
        {
          id: id2,
          deviceId: primary.deviceId,
          clientSeq: 2,
          latitude: 28.62,
          longitude: 77.21,
          accuracy: 5,
          provider: "fused",
          batteryLevel: 89,
          networkStatus: "online_cellular",
          recordedAt: new Date(now - 5_000).toISOString()
        },
        {
          id: idOldExpired,
          deviceId: primary.deviceId,
          clientSeq: 3,
          latitude: 28.6,
          longitude: 77.19,
          accuracy: 10,
          provider: "gps",
          batteryLevel: 88,
          networkStatus: "online_cellular",
          recordedAt: new Date(now - 48 * 3600_000).toISOString()
        },
        {
          // Invalid coordinates -> per-item rejection without failing valid siblings
          id: generateUuidV7(now),
          deviceId: primary.deviceId,
          clientSeq: 4,
          latitude: 120.5,
          longitude: 77.2,
          accuracy: 5,
          provider: "fused",
          batteryLevel: 88,
          networkStatus: "online_cellular",
          recordedAt: new Date(now).toISOString()
        },
        {
          // Duplicate id1 in same batch
          id: id1,
          deviceId: primary.deviceId,
          clientSeq: 1,
          latitude: 28.61,
          longitude: 77.2,
          accuracy: 8,
          provider: "fused",
          batteryLevel: 90,
          networkStatus: "online_cellular",
          recordedAt: new Date(now - 300_000).toISOString()
        }
      ]
    });

    const gzipped = gzipSync(Buffer.from(batchJson, "utf8"));
    const ingest1 = await app.inject({
      method: "POST",
      url: "/api/v1/locations",
      headers: {
        Authorization: `Bearer ${primary.accessToken}`,
        "Content-Type": "application/json",
        "Content-Encoding": "gzip"
      },
      payload: gzipped
    });
    expect(ingest1.statusCode).toBe(200);
    const body1 = ingest1.json() as {
      acceptedCount: number;
      duplicateCount: number;
      rejectedCount: number;
      serverTimeMs: number;
    };
    expect(body1.acceptedCount).toBe(3);
    expect(body1.duplicateCount).toBe(1);
    expect(body1.rejectedCount).toBe(1);

    // Retry whole batch -> idempotent duplicate detection
    const ingest2 = await app.inject({
      method: "POST",
      url: "/api/v1/locations",
      headers: {
        Authorization: `Bearer ${primary.accessToken}`,
        "Content-Type": "application/json"
      },
      payload: {
        records: [
          {
            id: id2,
            deviceId: primary.deviceId,
            clientSeq: 2,
            latitude: 28.62,
            longitude: 77.21,
            accuracy: 5,
            provider: "fused",
            batteryLevel: 89,
            networkStatus: "online_cellular",
            recordedAt: new Date(now - 5_000).toISOString()
          }
        ]
      }
    });
    expect(ingest2.statusCode).toBe(200);
    expect((ingest2.json() as { duplicateCount: number }).duplicateCount).toBe(1);

    // Primary reads paginated history -> only 2 records within 24h retention window
    const page1 = await app.inject({
      method: "GET",
      url: "/api/v1/locations/history?limit=1",
      headers: { Authorization: `Bearer ${primary.accessToken}` }
    });
    expect(page1.statusCode).toBe(200);
    const p1 = page1.json() as {
      items: Array<{ id: string; isStale: boolean }>;
      pagination: { hasMore: boolean; nextCursor: string | null };
    };
    expect(p1.items).toHaveLength(1);
    expect(p1.items[0]?.id).toBe(id2);
    expect(p1.items[0]?.isStale).toBe(false);
    expect(p1.pagination.hasMore).toBe(true);
    if (!p1.pagination.nextCursor) throw new Error("Expected nextCursor");

    const page2 = await app.inject({
      method: "GET",
      url: `/api/v1/locations/history?limit=1&cursor=${encodeURIComponent(p1.pagination.nextCursor)}`,
      headers: { Authorization: `Bearer ${primary.accessToken}` }
    });
    expect(page2.statusCode).toBe(200);
    const p2 = page2.json() as {
      items: Array<{ id: string; isStale: boolean }>;
      pagination: { hasMore: boolean };
    };
    expect(p2.items).toHaveLength(1);
    expect(p2.items[0]?.id).toBe(id1);
    expect(p2.items[0]?.isStale).toBe(true);
    expect(p2.pagination.hasMore).toBe(false);

    // Retention pruning deletes only > 24h record
    const pruned = await app.kavach.locationService.pruneExpiredLocations(now);
    expect(pruned).toBe(1);

    // IDOR: unlinked contact cannot read primary's history or heartbeat primary's device
    const idorHistory = await app.inject({
      method: "GET",
      url: `/api/v1/locations/history?subjectUserId=${provisioned.primaryUserId}`,
      headers: { Authorization: `Bearer ${contact.accessToken}` }
    });
    expect(idorHistory.statusCode).toBe(403);

    const idorDeviceHb = await app.inject({
      method: "POST",
      url: "/api/v1/devices/heartbeat",
      headers: { Authorization: `Bearer ${contact.accessToken}` },
      payload: { deviceId: primary.deviceId, observedAt: new Date().toISOString() }
    });
    expect(idorDeviceHb.statusCode).toBe(403);
  });

  it("enforces rate limiting, CORS origin restrictions, payload limits, and malformed request rejection", async () => {
    app = await buildApp({
      logger: false,
      provisioningSecret: PROVISIONING_SECRET,
      corsOrigins: ["https://dashboard.kavach.local"],
      rateLimitMax: 5,
      authRateLimitMax: 3,
      bodyLimitBytes: 2048
    });

    // Allowed CORS origin
    const corsOk = await app.inject({
      method: "GET",
      url: "/api/v1/health",
      headers: { Origin: "https://dashboard.kavach.local" }
    });
    expect(corsOk.statusCode).toBe(200);
    expect(corsOk.headers["access-control-allow-origin"]).toBe("https://dashboard.kavach.local");

    // Disallowed CORS origin
    const corsBlocked = await app.inject({
      method: "GET",
      url: "/api/v1/health",
      headers: { Origin: "https://evil.example.com" }
    });
    expect(corsBlocked.headers["access-control-allow-origin"]).toBeUndefined();

    // Malformed payload rejected cleanly
    const malformed = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { phoneNumber: "not-e164", password: "" }
    });
    expect(malformed.statusCode).toBe(400);
    expect((malformed.json() as { error: { code: string } }).error.code).toBe("VALIDATION_ERROR");

    // Oversized gzip bomb / payload rejected with 413
    const huge = gzipSync(Buffer.from(JSON.stringify({ pad: "a".repeat(8192) }), "utf8"));
    const zipBomb = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        "Content-Type": "application/json",
        "Content-Encoding": "gzip"
      },
      payload: huge
    });
    expect(zipBomb.statusCode).toBe(413);

    // Rate limiting triggers 429
    let got429 = false;
    for (let i = 0; i < 6; i += 1) {
      const r = await app.inject({ method: "GET", url: "/api/v1/health" });
      if (r.statusCode === 429) {
        got429 = true;
        break;
      }
    }
    expect(got429).toBe(true);
  });

  it("streams live location updates over SSE and closes the stream immediately on contact revocation", async () => {
    app = await buildApp({
      logger: false,
      provisioningSecret: PROVISIONING_SECRET
    });
    const provisioned = await provisionFixture(app);
    const primary = await loginAndRegisterDevice(
      app,
      "+919876543210",
      PRIMARY_PASS,
      "Primary Phone",
      "android"
    );
    const contact = await loginAndRegisterDevice(
      app,
      "+919876543211",
      CONTACT_PASS,
      "Contact Web",
      "web"
    );

    // Pair and confirm both sides
    const inviteRes = await app.inject({
      method: "POST",
      url: "/api/v1/contacts/invitations",
      headers: { Authorization: `Bearer ${primary.accessToken}` },
      payload: {
        relationship: "Family",
        permissionScope: {
          liveLocation: true,
          journeyStatus: true,
          emergencyAlerts: true,
          deviceHealth: true
        }
      }
    });
    const invite = inviteRes.json() as { id: string; manualCode: string };
    const acceptRes = await app.inject({
      method: "POST",
      url: `/api/v1/contacts/invitations/${invite.id}/accept`,
      headers: { Authorization: `Bearer ${contact.accessToken}` },
      payload: { invitationCode: invite.manualCode }
    });
    const pendingContact = acceptRes.json() as { id: string };
    await app.inject({
      method: "POST",
      url: `/api/v1/contacts/${pendingContact.id}/confirm`,
      headers: { Authorization: `Bearer ${primary.accessToken}` },
      payload: { accept: true }
    });

    const address = await app.listen({ port: 0, host: "127.0.0.1" });
    const streamRes = await fetch(
      `${address}/api/v1/stream?subjectUserId=${provisioned.primaryUserId}`,
      {
        headers: { Authorization: `Bearer ${contact.accessToken}` }
      }
    );
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers.get("content-type")).toContain("text/event-stream");

    const reader = streamRes.body?.getReader();
    if (!reader) throw new Error("Expected SSE response stream");
    const decoder = new TextDecoder();

    // Read initial heartbeat frame
    const firstChunk = await reader.read();
    expect(decoder.decode(firstChunk.value)).toContain("event: heartbeat");

    // Ingest location -> SSE receives location.updated
    const locId = generateUuidV7();
    await fetch(`${address}/api/v1/locations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${primary.accessToken}`
      },
      body: JSON.stringify({
        records: [
          {
            id: locId,
            deviceId: primary.deviceId,
            clientSeq: 1,
            latitude: 28.6139,
            longitude: 77.209,
            accuracy: 6,
            provider: "fused",
            batteryLevel: 80,
            networkStatus: "online_wifi",
            recordedAt: new Date().toISOString()
          }
        ]
      })
    });

    const secondChunk = await reader.read();
    const secondText = decoder.decode(secondChunk.value);
    expect(secondText).toContain("event: location.updated");
    expect(secondText).toContain(locId);

    // Revoke contact -> stream emits revoked event and closes!
    await fetch(`${address}/api/v1/contacts/${pendingContact.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${primary.accessToken}` }
    });

    let streamText = "";
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      streamText += decoder.decode(next.value);
    }
    expect(streamText).toContain("event: revoked");
  });
});
