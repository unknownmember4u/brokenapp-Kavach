import { generateUuidV7 } from "@kavach/shared-types";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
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
  return res.json() as { primaryUserId: string; trustedContactUserId: string };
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
  const initialTokens = loginRes.json() as { accessToken: string };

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

async function pairTrustedContact(
  app: FastifyInstance,
  primary: { accessToken: string },
  contact: { accessToken: string }
) {
  const inviteRes = await app.inject({
    method: "POST",
    url: "/api/v1/contacts/invitations",
    headers: { Authorization: `Bearer ${primary.accessToken}` },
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
  expect(inviteRes.statusCode).toBe(200);
  const invite = inviteRes.json() as { id: string; manualCode: string };

  const acceptRes = await app.inject({
    method: "POST",
    url: `/api/v1/contacts/invitations/${invite.id}/accept`,
    headers: { Authorization: `Bearer ${contact.accessToken}` },
    payload: { invitationCode: invite.manualCode }
  });
  expect(acceptRes.statusCode).toBe(200);
  const contactRecord = acceptRes.json() as { id: string };

  const confirmRes = await app.inject({
    method: "POST",
    url: `/api/v1/contacts/${contactRecord.id}/confirm`,
    headers: { Authorization: `Bearer ${primary.accessToken}` },
    payload: { accept: true }
  });
  expect(confirmRes.statusCode).toBe(200);
}

describe("KAVACH Phase 7 emergency backend", () => {
  let app: FastifyInstance | null = null;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = null;
    }
  });

  it("creates emergency idempotently, preserves testMode/payload, and propagates SSE", async () => {
    const store = new MemoryStore();
    const repositories = createMemoryRepositoryBundle(store);
    app = await buildApp({ logger: false, provisioningSecret: PROVISIONING_SECRET, repositories });
    await provisionFixture(app);
    const primary = await loginAndRegisterDevice(
      app,
      "+919876543210",
      PRIMARY_PASS,
      "Narzo 10A",
      "android"
    );

    const publishSpy = vi.spyOn(app.kavach.sseHub, "publishEmergency");
    const emergencyId = generateUuidV7();
    const body = {
      id: emergencyId,
      deviceId: primary.deviceId,
      eventType: "sos" as const,
      testMode: true,
      payload: { batteryPct: 12, note: "manual" },
      activatedAt: new Date().toISOString()
    };

    const first = await app.inject({
      method: "POST",
      url: "/api/v1/emergency/events",
      headers: { Authorization: `Bearer ${primary.accessToken}` },
      payload: body
    });
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({
      event: { id: emergencyId, status: "active", testMode: true },
      duplicate: false
    });

    const second = await app.inject({
      method: "POST",
      url: "/api/v1/emergency/events",
      headers: { Authorization: `Bearer ${primary.accessToken}` },
      payload: body
    });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({
      event: { id: emergencyId, status: "active" },
      duplicate: true
    });

    const listed = await app.inject({
      method: "GET",
      url: "/api/v1/emergency/events",
      headers: { Authorization: `Bearer ${primary.accessToken}` }
    });
    expect(listed.statusCode).toBe(200);
    const events = (
      listed.json() as {
        events: Array<{ id: string; testMode: boolean; payload: Record<string, unknown> }>;
      }
    ).events;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      id: emergencyId,
      testMode: true,
      payload: { batteryPct: 12, note: "manual" }
    });
    expect(publishSpy).toHaveBeenCalledTimes(2); // create + duplicate still emits current event (safe replay)
  });

  it("denies unauthorized trusted contact create and non-paired contact read", async () => {
    const store = new MemoryStore();
    const repositories = createMemoryRepositoryBundle(store);
    app = await buildApp({ logger: false, provisioningSecret: PROVISIONING_SECRET, repositories });
    await provisionFixture(app);
    const primary = await loginAndRegisterDevice(
      app,
      "+919876543210",
      PRIMARY_PASS,
      "Narzo 10A",
      "android"
    );
    const contact = await loginAndRegisterDevice(
      app,
      "+919876543211",
      CONTACT_PASS,
      "Contact Web",
      "web"
    );

    const createRes = await app.inject({
      method: "POST",
      url: "/api/v1/emergency/events",
      headers: { Authorization: `Bearer ${contact.accessToken}` },
      payload: {
        id: generateUuidV7(),
        deviceId: primary.deviceId,
        eventType: "sos",
        testMode: false,
        activatedAt: new Date().toISOString()
      }
    });
    expect(createRes.statusCode).toBe(403);

    // primary creates event
    const eventId = generateUuidV7();
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/emergency/events",
      headers: { Authorization: `Bearer ${primary.accessToken}` },
      payload: {
        id: eventId,
        deviceId: primary.deviceId,
        eventType: "sos",
        testMode: false,
        activatedAt: new Date().toISOString()
      }
    });
    expect(created.statusCode).toBe(201);

    // non-paired contact cannot read
    const readRes = await app.inject({
      method: "GET",
      url: `/api/v1/emergency/events?subjectUserId=${primary.userId}`,
      headers: { Authorization: `Bearer ${contact.accessToken}` }
    });
    expect(readRes.statusCode).toBe(403);
  });

  it("paired contact can acknowledge (idempotent) and stale acknowledge cannot revive cancelled/resolved", async () => {
    const store = new MemoryStore();
    const repositories = createMemoryRepositoryBundle(store);
    app = await buildApp({ logger: false, provisioningSecret: PROVISIONING_SECRET, repositories });
    await provisionFixture(app);
    const primary = await loginAndRegisterDevice(
      app,
      "+919876543210",
      PRIMARY_PASS,
      "Narzo 10A",
      "android"
    );
    const contact = await loginAndRegisterDevice(
      app,
      "+919876543211",
      CONTACT_PASS,
      "Contact Web",
      "web"
    );
    await pairTrustedContact(app, primary, contact);

    const publishSpy = vi.spyOn(app.kavach.sseHub, "publishEmergency");
    const eventId = generateUuidV7();
    await app.inject({
      method: "POST",
      url: "/api/v1/emergency/events",
      headers: { Authorization: `Bearer ${primary.accessToken}` },
      payload: {
        id: eventId,
        deviceId: primary.deviceId,
        eventType: "sos",
        testMode: false,
        activatedAt: new Date().toISOString()
      }
    });

    const ack1 = await app.inject({
      method: "POST",
      url: `/api/v1/emergency/events/${eventId}/acknowledge`,
      headers: { Authorization: `Bearer ${contact.accessToken}` }
    });
    expect(ack1.statusCode).toBe(200);
    const ack1Body = ack1.json() as { event: { status: string; acknowledgedAt: string | null } };
    expect(ack1Body.event.status).toBe("acknowledged");
    expect(ack1Body.event.acknowledgedAt).toBeTruthy();

    const ack2 = await app.inject({
      method: "POST",
      url: `/api/v1/emergency/events/${eventId}/acknowledge`,
      headers: { Authorization: `Bearer ${contact.accessToken}` }
    });
    expect(ack2.statusCode).toBe(200);
    expect((ack2.json() as { event: { acknowledgedAt: string | null } }).event.acknowledgedAt).toBe(
      ack1Body.event.acknowledgedAt
    );

    // cancel then stale acknowledge attempt should not revive
    const cancelRes = await app.inject({
      method: "POST",
      url: `/api/v1/emergency/events/${eventId}/cancel`,
      headers: { Authorization: `Bearer ${primary.accessToken}` },
      payload: { reason: "safe" }
    });
    expect(cancelRes.statusCode).toBe(200);
    expect((cancelRes.json() as { event: { status: string } }).event.status).toBe("cancelled");

    const ackAfterCancel = await app.inject({
      method: "POST",
      url: `/api/v1/emergency/events/${eventId}/acknowledge`,
      headers: { Authorization: `Bearer ${contact.accessToken}` }
    });
    expect(ackAfterCancel.statusCode).toBe(200);
    expect((ackAfterCancel.json() as { event: { status: string } }).event.status).toBe("cancelled");

    // resolve is terminal monotonic from cancelled too
    const resolveRes = await app.inject({
      method: "POST",
      url: `/api/v1/emergency/events/${eventId}/resolve`,
      headers: { Authorization: `Bearer ${primary.accessToken}` },
      payload: { reason: "resolved" }
    });
    expect(resolveRes.statusCode).toBe(200);
    expect((resolveRes.json() as { event: { status: string } }).event.status).toBe("cancelled");

    // publish called for create + ack1 + ack2 + cancel + ackAfterCancel + resolve (each route publishes)
    expect(publishSpy.mock.calls.length).toBeGreaterThanOrEqual(5);
  });

  it("enforces channel observed-only and monotonic updates; SSE only when changed", async () => {
    const store = new MemoryStore();
    const repositories = createMemoryRepositoryBundle(store);
    app = await buildApp({ logger: false, provisioningSecret: PROVISIONING_SECRET, repositories });
    await provisionFixture(app);
    const primary = await loginAndRegisterDevice(
      app,
      "+919876543210",
      PRIMARY_PASS,
      "Narzo 10A",
      "android"
    );
    const eventId = generateUuidV7();
    await app.inject({
      method: "POST",
      url: "/api/v1/emergency/events",
      headers: { Authorization: `Bearer ${primary.accessToken}` },
      payload: {
        id: eventId,
        deviceId: primary.deviceId,
        eventType: "sos",
        testMode: false,
        activatedAt: new Date().toISOString()
      }
    });

    const publishSpy = vi.spyOn(app.kavach.sseHub, "publishEmergency");
    publishSpy.mockClear();

    const bad = await app.inject({
      method: "PATCH",
      url: `/api/v1/emergency/events/${eventId}/channels`,
      headers: { Authorization: `Bearer ${primary.accessToken}` },
      payload: {
        channel: "sms",
        recipient: "+919876543211",
        status: "queued",
        attempts: 1,
        updatedAt: new Date().toISOString()
      }
    });
    expect(bad.statusCode).toBe(409);
    expect(publishSpy).toHaveBeenCalledTimes(0);

    const sent = await app.inject({
      method: "PATCH",
      url: `/api/v1/emergency/events/${eventId}/channels`,
      headers: { Authorization: `Bearer ${primary.accessToken}` },
      payload: {
        channel: "sms",
        recipient: "+919876543211",
        status: "sent",
        attempts: 1,
        updatedAt: new Date().toISOString()
      }
    });
    expect(sent.statusCode).toBe(200);
    expect(
      (sent.json() as { event: { channels: Array<{ status: string }> } }).event.channels[0]?.status
    ).toBe("sent");
    expect(publishSpy).toHaveBeenCalledTimes(1);

    // stale/older-style lower transition not allowed (sent -> delivered ok, delivered -> sent ignored by repo monotonic rule)
    const delivered = await app.inject({
      method: "PATCH",
      url: `/api/v1/emergency/events/${eventId}/channels`,
      headers: { Authorization: `Bearer ${primary.accessToken}` },
      payload: {
        channel: "sms",
        recipient: "+919876543211",
        status: "delivered",
        attempts: 2,
        updatedAt: new Date(Date.now() + 1000).toISOString()
      }
    });
    expect(delivered.statusCode).toBe(200);
    expect(
      (delivered.json() as { event: { channels: Array<{ status: string; attempts: number }> } })
        .event.channels[0]
    ).toMatchObject({ status: "delivered", attempts: 2 });
    expect(publishSpy).toHaveBeenCalledTimes(2);

    const stale = await app.inject({
      method: "PATCH",
      url: `/api/v1/emergency/events/${eventId}/channels`,
      headers: { Authorization: `Bearer ${primary.accessToken}` },
      payload: {
        channel: "sms",
        recipient: "+919876543211",
        status: "sent",
        attempts: 1,
        updatedAt: new Date(Date.now() + 2000).toISOString()
      }
    });
    expect(stale.statusCode).toBe(200);
    expect(
      (stale.json() as { event: { channels: Array<{ status: string; attempts: number }> } }).event
        .channels[0]
    ).toMatchObject({ status: "delivered", attempts: 2 });
    // no change => no SSE publish
    expect(publishSpy).toHaveBeenCalledTimes(2);
  });
});
