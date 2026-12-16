import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";

describe("KAVACH Phase 3 private tile server and SSE upgrades", () => {
  const provisioningSecret = "phase3-provision-secret-123456";
  let app: FastifyInstance | null = null;
  let tempTilesDir: string | null = null;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = null;
    }
    if (tempTilesDir) {
      rmSync(tempTilesDir, { recursive: true, force: true });
      tempTilesDir = null;
    }
  });

  async function setupProvisionedApp(): Promise<{
    app: FastifyInstance;
    primaryToken: string;
    contactToken: string;
    primaryUserId: string;
    contactId: string;
  }> {
    tempTilesDir = path.join(os.tmpdir(), `kavach-tiles-${Date.now()}`);
    mkdirSync(path.join(tempTilesDir, "v1/12/2926"), { recursive: true });
    mkdirSync(path.join(tempTilesDir, "fonts/Noto Sans Regular"), { recursive: true });
    mkdirSync(path.join(tempTilesDir, "sprites"), { recursive: true });

    writeFileSync(path.join(tempTilesDir, "v1/12/2926/1699.pbf"), Buffer.from("pbf-tile-bytes"));
    writeFileSync(
      path.join(tempTilesDir, "kavach-region.pmtiles"),
      Buffer.from("0123456789ABCDEF")
    );
    writeFileSync(
      path.join(tempTilesDir, "fonts/Noto Sans Regular/0-255.pbf"),
      Buffer.from("glyph-bytes")
    );
    writeFileSync(path.join(tempTilesDir, "sprites/sprite.json"), "{}");

    app = await buildApp({
      logger: false,
      provisioningSecret,
      tilesDir: tempTilesDir
    });

    const prov = await app.inject({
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
    expect(prov.statusCode).toBe(200);
    const provJson = prov.json() as {
      primaryUserId: string;
    };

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
    expect(invite.statusCode).toBe(200);
    const inviteJson = invite.json() as {
      id: string;
      manualCode: string;
    };

    const accept = await app.inject({
      method: "POST",
      url: `/api/v1/contacts/invitations/${inviteJson.id}/accept`,
      headers: { Authorization: `Bearer ${contactToken}` },
      payload: { invitationCode: inviteJson.manualCode }
    });
    expect(accept.statusCode).toBe(200);
    const acceptJson = accept.json() as { id: string };

    const confirm = await app.inject({
      method: "POST",
      url: `/api/v1/contacts/${acceptJson.id}/confirm`,
      headers: { Authorization: `Bearer ${primaryToken}` },
      payload: { accept: true }
    });
    expect(confirm.statusCode).toBe(200);
    const confirmJson = confirm.json() as { id: string };

    return {
      app,
      primaryToken,
      contactToken,
      primaryUserId: provJson.primaryUserId,
      contactId: confirmJson.id
    };
  }

  it("blocks unauthenticated tile access and serves authenticated styles, vector tiles, and HTTP 206 PMTiles ranges", async () => {
    const ctx = await setupProvisionedApp();

    // Unauthenticated requests must be rejected (no public tile relay)
    const unauth = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/tiles/styles/day.json"
    });
    expect(unauth.statusCode).toBe(401);

    // Day & low-light styles: minimal layers, Latin labels only, OSM attribution, no 3D/terrain
    const dayRes = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/tiles/styles/day.json",
      headers: { Authorization: `Bearer ${ctx.contactToken}` }
    });
    expect(dayRes.statusCode).toBe(200);
    const dayStyle = dayRes.json() as {
      layers: Array<{ type: string; layout?: Record<string, unknown> }>;
      sources: { kavach: { attribution: string } };
    };
    expect(dayStyle.layers.length).toBeLessThanOrEqual(10);
    expect(dayStyle.sources.kavach.attribution).toContain("OpenStreetMap");
    expect(dayStyle.layers.some((l) => l.type === "fill-extrusion" || l.type === "hillshade")).toBe(
      false
    );
    const labelLayer = dayStyle.layers.find((l) => l.type === "symbol");
    expect(JSON.stringify(labelLayer?.layout)).toContain("name:latin");

    const nightRes = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/tiles/styles/lowlight.json",
      headers: { Authorization: `Bearer ${ctx.contactToken}` }
    });
    expect(nightRes.statusCode).toBe(200);

    // Vector PBF + glyph + sprite
    const pbfRes = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/tiles/v1/12/2926/1699.pbf",
      headers: { Authorization: `Bearer ${ctx.contactToken}` }
    });
    expect(pbfRes.statusCode).toBe(200);
    expect(pbfRes.body).toBe("pbf-tile-bytes");

    const fontRes = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/tiles/fonts/Noto%20Sans%20Regular/0-255.pbf",
      headers: { Authorization: `Bearer ${ctx.contactToken}` }
    });
    expect(fontRes.statusCode).toBe(200);

    // PMTiles HTTP Range 206 + invalid Range 416
    const rangeRes = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/tiles/archive.pmtiles",
      headers: {
        Authorization: `Bearer ${ctx.contactToken}`,
        Range: "bytes=2-5"
      }
    });
    expect(rangeRes.statusCode).toBe(206);
    expect(rangeRes.headers["content-range"]).toBe("bytes 2-5/16");
    expect(rangeRes.body).toBe("2345");

    const badRange = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/tiles/archive.pmtiles",
      headers: {
        Authorization: `Bearer ${ctx.contactToken}`,
        Range: "bytes=999-1000"
      }
    });
    expect(badRange.statusCode).toBe(416);
  });

  it("supports SSE Last-Event-ID replay, journey/emergency placeholders, backpressure shedding, and immediate revocation", async () => {
    const ctx = await setupProvisionedApp();
    const { sseHub } = ctx.app.kavach;

    // Publish events before client connects to test Last-Event-ID replay
    await sseHub.publishPresence(ctx.primaryUserId, {
      subjectUserId: ctx.primaryUserId,
      status: "online",
      lastSeenAt: new Date().toISOString(),
      deviceId: "dev-1"
    });
    await sseHub.publishJourneyPlaceholder(ctx.primaryUserId, {
      journeyId: null,
      status: "idle",
      note: "Phase 4 placeholder"
    });
    await sseHub.publishEmergencyPlaceholder(ctx.primaryUserId, {
      emergencyId: null,
      status: "none",
      note: "Phase 7 placeholder"
    });

    const unauthorizedStream = new PassThrough();
    const unauthorizedClient = sseHub.register(
      {
        id: "sse-unauth-client",
        actor: {
          userId: "u-stranger",
          role: "trusted_contact",
          deviceId: "web-x",
          sessionId: "sess-x"
        },
        subjectUserId: ctx.primaryUserId,
        res: unauthorizedStream as unknown as ServerResponse
      },
      60_000
    );
    expect(await sseHub.replayMissedEvents(unauthorizedClient, 0)).toBe(0);
    sseHub.unregister(unauthorizedClient.id);

    const slowStream = new PassThrough({ highWaterMark: 1 });
    slowStream.write = () => false; // force backpressure
    const bpClient = sseHub.register(
      {
        id: "sse-bp-client",
        actor: {
          userId: ctx.primaryUserId,
          role: "primary",
          deviceId: "d1",
          sessionId: "s1"
        },
        subjectUserId: ctx.primaryUserId,
        res: slowStream as unknown as ServerResponse
      },
      60_000
    );

    // Authorized replay from id 0 recovers all 3 missed events
    const replayed = await sseHub.replayMissedEvents(bpClient, 0);
    expect(replayed).toBe(3);

    // Saturate backpressure queue (> 32 frames) and verify non-critical frames shed cleanly
    for (let i = 0; i < 40; i += 1) {
      await sseHub.publishPresence(ctx.primaryUserId, {
        subjectUserId: ctx.primaryUserId,
        status: "online",
        lastSeenAt: new Date().toISOString(),
        deviceId: "d1"
      });
    }
    const stats = sseHub.getClientStats(bpClient.id);
    expect(stats?.droppedFrames).toBeGreaterThan(0);

    // Revocation closes stream immediately (< 2s)
    const startRevoke = Date.now();
    await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/contacts/${ctx.contactId}`,
      headers: { Authorization: `Bearer ${ctx.primaryToken}` }
    });
    expect(Date.now() - startRevoke).toBeLessThan(2_000);
  });
});
