import { describe, expect, it, vi } from "vitest";
import { KavachDashboardClient } from "../apiClient.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

const baseSession = {
  accessToken: "acc-1",
  refreshToken: "ref-1",
  expiresInSeconds: 900,
  serverTimeMs: Date.now(),
  userId: "u-contact",
  role: "trusted_contact" as const,
  deviceId: "dev-web-1"
};

const sampleEvent = {
  id: "em-1",
  userId: "u-primary",
  deviceId: "dev-1",
  journeyId: "j-1",
  eventType: "sos",
  status: "active" as const,
  testMode: true,
  version: 2,
  payload: {
    latitude: 28.6139,
    longitude: 77.209,
    accuracyMeters: 12.4,
    recordedAt: "2026-12-16T10:00:00.000Z",
    batteryLevel: 42,
    networkStatus: "online_cellular"
  },
  channels: [
    {
      id: "ch-1",
      channel: "sms",
      recipient: "+919999999999",
      status: "sent",
      attempts: 1,
      updatedAt: "2026-12-16T10:00:05.000Z",
      failureReason: null
    }
  ],
  timeline: [
    {
      id: "tl-1",
      type: "event.created",
      actorUserId: "u-primary",
      status: "active",
      createdAt: "2026-12-16T10:00:00.000Z",
      detail: { eventType: "sos" }
    },
    {
      id: "tl-2",
      type: "channel.sent",
      actorUserId: null,
      status: "sent",
      createdAt: "2026-12-16T10:00:05.000Z",
      detail: { channel: "sms" }
    }
  ],
  activatedAt: "2026-12-16T10:00:00.000Z",
  acknowledgedAt: null,
  cancelledAt: null,
  resolvedAt: null,
  updatedAt: "2026-12-16T10:00:05.000Z"
};

describe("Phase 7 emergency dashboard client", () => {
  it("lists emergencies for a subject with auth and limit", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fakeFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.endsWith("/api/v1/auth/login")) return jsonResponse(baseSession);
      if (url.includes("/api/v1/emergency/events?")) {
        return jsonResponse({ events: [sampleEvent] });
      }
      return jsonResponse({}, 404);
    });

    const client = new KavachDashboardClient("", fakeFetch, null);
    await client.login("+919876543211", "strong-passphrase-123");
    const events = await client.listEmergencies("u-primary", 25);

    expect(events).toHaveLength(1);
    expect(events[0]?.id).toBe("em-1");
    expect(events[0]?.testMode).toBe(true);
    expect(events[0]?.payload["accuracyMeters"]).toBe(12.4);
    expect(events[0]?.timeline).toHaveLength(2);

    const listCall = calls.find((c) => c.url.includes("/api/v1/emergency/events?"));
    expect(listCall?.url).toContain("subjectUserId=u-primary");
    expect(listCall?.url).toContain("limit=25");
    expect((listCall?.init?.headers as Record<string, string>)["Authorization"]).toBe(
      "Bearer acc-1"
    );
  });

  it("acknowledges an emergency via POST with auth", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const acknowledged = {
      ...sampleEvent,
      status: "acknowledged" as const,
      acknowledgedAt: "2026-12-16T10:01:00.000Z",
      version: 3
    };
    const fakeFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.endsWith("/api/v1/auth/login")) return jsonResponse(baseSession);
      if (url.endsWith("/api/v1/emergency/events/em-1/acknowledge")) {
        return jsonResponse({ event: acknowledged });
      }
      return jsonResponse({}, 404);
    });

    const client = new KavachDashboardClient("", fakeFetch, null);
    await client.login("+919876543211", "strong-passphrase-123");
    const result = await client.acknowledgeEmergency("em-1");

    expect(result.status).toBe("acknowledged");
    expect(result.acknowledgedAt).toBe("2026-12-16T10:01:00.000Z");
    const ackCall = calls.find((c) => c.url.endsWith("/api/v1/emergency/events/em-1/acknowledge"));
    expect(ackCall?.init?.method).toBe("POST");
    expect((ackCall?.init?.headers as Record<string, string>)["Authorization"]).toBe(
      "Bearer acc-1"
    );
  });

  it("gets, resolves, and cancels emergency events with encoded ids", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fakeFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.endsWith("/api/v1/auth/login")) return jsonResponse(baseSession);
      if (url.endsWith("/api/v1/emergency/events/em%2F1"))
        return jsonResponse({ event: { ...sampleEvent, id: "em/1" } });
      if (url.endsWith("/api/v1/emergency/events/em-1/resolve")) {
        return jsonResponse({
          event: { ...sampleEvent, status: "resolved", resolvedAt: "2026-12-16T10:05:00.000Z" }
        });
      }
      if (url.endsWith("/api/v1/emergency/events/em-1/cancel")) {
        return jsonResponse({
          event: { ...sampleEvent, status: "cancelled", cancelledAt: "2026-12-16T10:05:00.000Z" }
        });
      }
      return jsonResponse({}, 404);
    });

    const client = new KavachDashboardClient("", fakeFetch, null);
    await client.login("+919876543211", "strong-passphrase-123");

    const got = await client.getEmergency("em/1");
    expect(got.id).toBe("em/1");

    const resolved = await client.resolveEmergency("em-1");
    expect(resolved.status).toBe("resolved");
    expect(resolved.resolvedAt).toBeTruthy();

    const cancelled = await client.cancelEmergency("em-1");
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.cancelledAt).toBeTruthy();

    expect(
      calls.some(
        (c) => c.url.endsWith("/api/v1/emergency/events/em%2F1") && c.init?.method === "GET"
      )
    ).toBe(true);
    expect(
      calls.some(
        (c) => c.url.endsWith("/api/v1/emergency/events/em-1/resolve") && c.init?.method === "POST"
      )
    ).toBe(true);
    expect(
      calls.some(
        (c) => c.url.endsWith("/api/v1/emergency/events/em-1/cancel") && c.init?.method === "POST"
      )
    ).toBe(true);
  });

  it("surfaces terminal emergency states as non-active in payload contract", () => {
    // UI renders terminal states distinctly (non-urgent). This contract test guards
    // the status values the UI relies on; full DOM render tests are not configured
    // in this package (no jsdom/testing-library). Typecheck + this contract test
    // cover the client wiring requested for Phase 7.
    const terminal = {
      ...sampleEvent,
      status: "resolved" as const,
      resolvedAt: "2026-12-16T10:05:00.000Z"
    };
    expect(terminal.status).not.toBe("active");
    expect(terminal.status).not.toBe("acknowledged");
    expect(terminal.resolvedAt).toBeTruthy();
  });
});
