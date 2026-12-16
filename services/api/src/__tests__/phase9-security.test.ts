import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { createMemoryRepositoryBundle, MemoryStore } from "../storage/memory-store.js";

describe("KAVACH Phase 9 security hardening verification", () => {
  const provisioningSecret = "phase9-provision-secret-123456";
  let app: FastifyInstance | null = null;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = null;
    }
  });

  async function setupApp(authRateLimitMax = 20) {
    const store = new MemoryStore();
    const repositories = createMemoryRepositoryBundle(store);
    app = await buildApp({
      logger: false,
      provisioningSecret,
      repositories,
      authRateLimitMax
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

    const contactLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { phoneNumber: "+919876543211", password: "contact-strong-password-1" }
    });
    const contactToken = (contactLogin.json() as { accessToken: string }).accessToken;

    return { app, primaryUserId: prov.primaryUserId, primaryToken, contactToken };
  }

  it("blocks trusted contacts from registering Android tracking devices (role enforcement)", async () => {
    const ctx = await setupApp();
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/devices/register",
      headers: { Authorization: `Bearer ${ctx.contactToken}` },
      payload: { deviceName: "Rogue Phone", platform: "android" }
    });
    expect(res.statusCode).toBe(403);
  });

  it("blocks SSRF push endpoints (http, localhost, RFC1918, metadata) and allows public https", async () => {
    const ctx = await setupApp();
    const blockedUrls = [
      "http://fcm.googleapis.com/fcm/send/abc",
      "https://localhost/push",
      "https://127.0.0.1/push",
      "https://169.254.169.254/latest/meta-data",
      "https://10.0.0.5/push"
    ];

    for (const endpoint of blockedUrls) {
      const res = await ctx.app.inject({
        method: "POST",
        url: "/api/v1/push/subscriptions",
        headers: { Authorization: `Bearer ${ctx.contactToken}` },
        payload: {
          endpoint,
          keys: {
            p256dh:
              "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8p8REfXRs",
            auth: "tBHItJI5svbpez7KI4CCXg"
          }
        }
      });
      expect(res.statusCode).toBe(400);
    }

    const okRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/push/subscriptions",
      headers: { Authorization: `Bearer ${ctx.contactToken}` },
      payload: {
        endpoint: "https://fcm.googleapis.com/fcm/send/valid-token-123",
        keys: {
          p256dh:
            "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8p8REfXRs",
          auth: "tBHItJI5svbpez7KI4CCXg"
        }
      }
    });
    expect(okRes.statusCode).toBe(201);
  });

  it("enforces rate limiting on sensitive device replacement endpoints", async () => {
    const ctx = await setupApp(2);
    for (let i = 0; i < 2; i += 1) {
      const attempt = await ctx.app.inject({
        method: "POST",
        url: "/api/v1/devices/replace",
        headers: { Authorization: `Bearer ${ctx.primaryToken}` },
        payload: {
          password: "wrong-password-attempt",
          recoveryCode: "ABCD-1234",
          newDeviceName: "New Phone",
          platform: "android"
        }
      });
      expect(attempt.statusCode).toBe(401);
    }

    const throttled = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/devices/replace",
      headers: { Authorization: `Bearer ${ctx.primaryToken}` },
      payload: {
        password: "wrong-password-attempt",
        recoveryCode: "ABCD-1234",
        newDeviceName: "New Phone",
        platform: "android"
      }
    });
    expect(throttled.statusCode).toBe(429);
  });

  it("rejects wildcard CORS configuration with credentials enabled", async () => {
    await expect(
      buildApp({
        logger: false,
        corsOrigins: ["*"],
        repositories: createMemoryRepositoryBundle()
      })
    ).rejects.toThrow("Wildcard CORS origin '*' is forbidden");
  });

  it("stops contact access immediately across protected endpoints upon revocation", async () => {
    const ctx = await setupApp();

    const inviteRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/contacts/invitations",
      headers: { Authorization: `Bearer ${ctx.primaryToken}` },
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
    const invite = inviteRes.json() as { id: string; manualCode: string };

    const acceptRes = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/contacts/invitations/${invite.id}/accept`,
      headers: { Authorization: `Bearer ${ctx.contactToken}` },
      payload: { invitationCode: invite.manualCode }
    });
    const contact = acceptRes.json() as { id: string };

    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/contacts/${contact.id}/confirm`,
      headers: { Authorization: `Bearer ${ctx.primaryToken}` },
      payload: { accept: true }
    });

    const allowedBefore = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/notification-events?subjectUserId=${ctx.primaryUserId}`,
      headers: { Authorization: `Bearer ${ctx.contactToken}` }
    });
    expect(allowedBefore.statusCode).toBe(200);

    const revokeRes = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/contacts/${contact.id}`,
      headers: { Authorization: `Bearer ${ctx.primaryToken}` }
    });
    expect(revokeRes.statusCode).toBe(200);

    const deniedAfter = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/notification-events?subjectUserId=${ctx.primaryUserId}`,
      headers: { Authorization: `Bearer ${ctx.contactToken}` }
    });
    expect(deniedAfter.statusCode).toBe(403);
  });
});
