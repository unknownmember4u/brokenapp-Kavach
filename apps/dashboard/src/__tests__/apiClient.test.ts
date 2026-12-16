import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { formatLocationSummary, KavachDashboardClient, parsePairingInput } from "../apiClient.js";

describe("@kavach/dashboard client & PWA privacy policy", () => {
  it("parses both kavach:// QR URIs and explicit manual pairing codes", () => {
    expect(parsePairingInput("kavach://pair?id=inv-123&secret=super-secret-token")).toEqual({
      invitationId: "inv-123",
      invitationCode: "super-secret-token"
    });

    expect(parsePairingInput("ABCD-EFGH", "inv-456")).toEqual({
      invitationId: "inv-456",
      invitationCode: "ABCD-EFGH"
    });

    expect(() => parsePairingInput("ABCD-EFGH", "")).toThrow();
  });

  it("handles login, device registration, token refresh on 401, and logout", async () => {
    let refreshCalled = 0;
    let locationAttempts = 0;

    const fakeFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/api/v1/auth/login")) {
        return new Response(
          JSON.stringify({
            accessToken: "acc-1",
            refreshToken: "ref-1",
            expiresInSeconds: 900,
            serverTimeMs: Date.now(),
            userId: "u-contact",
            role: "trusted_contact",
            deviceId: null
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/devices/register")) {
        return new Response(
          JSON.stringify({
            id: "dev-web-1",
            userId: "u-contact",
            deviceName: "KAVACH Web Dashboard",
            platform: "web",
            status: "active",
            lastSeenAt: new Date().toISOString(),
            serverTimeMs: Date.now()
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/locations/latest")) {
        locationAttempts += 1;
        const auth = (init?.headers as Record<string, string>)["Authorization"];
        if (auth === "Bearer acc-1") {
          return new Response(JSON.stringify({ error: { code: "UNAUTHORIZED" } }), { status: 401 });
        }
        return new Response(
          JSON.stringify({
            id: "loc-1",
            deviceId: "dev-android-1",
            clientSeq: 1,
            latitude: 28.6139,
            longitude: 77.209,
            accuracy: 6.2,
            altitude: null,
            speed: null,
            bearing: null,
            provider: "fused",
            isMock: false,
            batteryLevel: 85,
            networkStatus: "online_wifi",
            recordedAt: new Date().toISOString(),
            receivedAt: new Date().toISOString(),
            isStale: false
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/auth/refresh")) {
        refreshCalled += 1;
        return new Response(
          JSON.stringify({
            accessToken: "acc-2",
            refreshToken: "ref-2",
            expiresInSeconds: 900,
            serverTimeMs: Date.now(),
            userId: "u-contact",
            role: "trusted_contact",
            deviceId: "dev-web-1"
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/auth/logout")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    });

    const client = new KavachDashboardClient("", fakeFetch, null);
    const session = await client.login("+919876543211", "strong-passphrase-123");
    expect(session.deviceId).toBe("dev-web-1");

    const latest = await client.getLatestLocation();
    expect(locationAttempts).toBe(2);
    expect(refreshCalled).toBe(1);
    expect(formatLocationSummary(latest).coordsText).toContain("28.613900");

    await client.logout();
    expect(client.getSession()).toBeNull();
  });

  it("configures Workbox with NetworkOnly for /api/ routes so location data is never cached", () => {
    const viteCfg = readFileSync(path.resolve(import.meta.dirname, "../../vite.config.ts"), "utf8");
    expect(viteCfg).toContain('handler: "NetworkOnly"');
    expect(viteCfg).toContain("/\\/api\\/.*/i");
    expect(viteCfg).toContain("navigateFallbackDenylist");
  });
});
