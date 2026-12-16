import type { ServerResponse } from "node:http";
import { PassThrough } from "node:stream";
import { NominatimGeocodingProvider } from "@kavach/routing";
import { generateUuidV7 } from "@kavach/shared-types";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../app.js";
import { createMemoryRepositoryBundle, MemoryStore } from "../storage/memory-store.js";

describe("KAVACH Phase 4 destination, routing, and journey APIs", () => {
  const provisioningSecret = "phase4-provision-secret-123456";
  let app: FastifyInstance | null = null;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = null;
    }
  });

  async function setupProvisionedApp(fetchMock?: ReturnType<typeof vi.fn>) {
    const store = new MemoryStore();
    const repositories = createMemoryRepositoryBundle(store);
    const geocodingProvider = new NominatimGeocodingProvider({
      cache: repositories.geocodeCacheRepo,
      minRequestIntervalMs: 0,
      fetchImpl:
        fetchMock ??
        vi.fn(async () => ({
          ok: true,
          status: 200,
          json: async () => [
            {
              place_id: 901,
              name: "IIT Delhi",
              display_name: "IIT Delhi, Hauz Khas, New Delhi",
              lat: "28.5450",
              lon: "77.1926",
              type: "university"
            }
          ]
        }))
    });

    app = await buildApp({
      logger: false,
      provisioningSecret,
      repositories,
      geocodingProvider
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
    const provJson = prov.json() as { primaryUserId: string };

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
    const inviteJson = invite.json() as { id: string; manualCode: string };

    const accept = await app.inject({
      method: "POST",
      url: `/api/v1/contacts/invitations/${inviteJson.id}/accept`,
      headers: { Authorization: `Bearer ${contactToken}` },
      payload: { invitationCode: inviteJson.manualCode }
    });
    const acceptJson = accept.json() as { id: string };

    const confirm = await app.inject({
      method: "POST",
      url: `/api/v1/contacts/${acceptJson.id}/confirm`,
      headers: { Authorization: `Bearer ${primaryToken}` },
      payload: { accept: true }
    });
    const confirmJson = confirm.json() as { id: string };

    return {
      app,
      primaryToken,
      contactToken,
      primaryUserId: provJson.primaryUserId,
      contactId: confirmJson.id
    };
  }

  it("supports saved destinations CRUD and cached Nominatim destination search", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => [
        {
          place_id: 901,
          name: "IIT Delhi",
          display_name: "IIT Delhi, Hauz Khas, New Delhi",
          lat: "28.5450",
          lon: "77.1926",
          type: "university"
        }
      ]
    }));
    const ctx = await setupProvisionedApp(fetchMock);

    const saveRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/destinations",
      headers: { Authorization: `Bearer ${ctx.primaryToken}` },
      payload: {
        name: "College",
        address: "Hauz Khas, New Delhi",
        latitude: 28.545,
        longitude: 77.1926,
        geofenceRadiusM: 150,
        preferredRouteMode: "transit",
        category: "college",
        isDefault: true
      }
    });
    expect(saveRes.statusCode).toBe(200);
    const saved = saveRes.json() as { id: string; name: string; category: string };
    expect(saved.name).toBe("College");
    expect(saved.category).toBe("college");

    const listRes = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/destinations",
      headers: { Authorization: `Bearer ${ctx.primaryToken}` }
    });
    expect(listRes.statusCode).toBe(200);
    expect((listRes.json() as { destinations: unknown[] }).destinations).toHaveLength(1);

    const search1 = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/destinations/search?q=IIT%20Delhi",
      headers: { Authorization: `Bearer ${ctx.primaryToken}` }
    });
    expect(search1.statusCode).toBe(200);
    expect((search1.json() as { cached: boolean; results: unknown[] }).cached).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const search2 = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/destinations/search?q=IIT%20Delhi",
      headers: { Authorization: `Bearer ${ctx.primaryToken}` }
    });
    expect(search2.statusCode).toBe(200);
    expect((search2.json() as { cached: boolean }).cached).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const delRes = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/destinations/${saved.id}`,
      headers: { Authorization: `Bearer ${ctx.primaryToken}` }
    });
    expect(delRes.statusCode).toBe(200);
  });

  it("enforces journey state machine, idempotency, offline routing, trusted contact access, and SSE journey.updated events", async () => {
    const ctx = await setupProvisionedApp();

    // Offline routing estimate
    const estRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/routing/estimate",
      headers: { Authorization: `Bearer ${ctx.primaryToken}` },
      payload: {
        originLatitude: 28.6139,
        originLongitude: 77.209,
        destinationLatitude: 28.6304,
        destinationLongitude: 77.2177,
        mode: "driving"
      }
    });
    expect(estRes.statusCode).toBe(200);
    const est = estRes.json() as {
      routingSource: string;
      etaIsOffline: boolean;
      estimatedArrival: string;
    };
    expect(est.routingSource).toBe("offline_straight_line_approx");
    expect(est.etaIsOffline).toBe(true);

    // Register trusted contact SSE stream client
    const sseBuffer: string[] = [];
    const fakeStream = new PassThrough();
    fakeStream.on("data", (chunk: Buffer) => {
      sseBuffer.push(chunk.toString("utf8"));
    });
    const fakeRes = fakeStream as unknown as ServerResponse;
    fakeRes.writeHead = (() => fakeRes) as unknown as ServerResponse["writeHead"];
    const client = ctx.app.kavach.sseHub.register({
      id: "sse-phase4-1",
      actor: {
        userId: "contact-user",
        sessionId: "sess-1",
        deviceId: null,
        role: "trusted_contact",
        jti: "jti-1",
        expiresAt: Math.floor(Date.now() / 1000) + 600
      },
      subjectUserId: ctx.primaryUserId,
      res: fakeRes
    });
    // Override actor.userId via active check using trusted contact from invite: let's also read active via HTTP!
    ctx.app.kavach.sseHub.unregister(client.id);

    const activeContact = await ctx.app.kavach.repositories.contactsRepo.findActiveByPrimaryUser(
      ctx.primaryUserId
    );
    const contactUserId = activeContact?.contactUserId;
    if (!contactUserId) {
      throw new Error("Expected active contactUserId");
    }
    const streamClient = ctx.app.kavach.sseHub.register({
      id: "sse-phase4-auth",
      actor: {
        userId: contactUserId,
        sessionId: "sess-2",
        deviceId: null,
        role: "trusted_contact",
        jti: "jti-2",
        expiresAt: Math.floor(Date.now() / 1000) + 600
      },
      subjectUserId: ctx.primaryUserId,
      res: fakeRes
    });

    // Start journey (no departure time input) with Idempotency-Key
    const journeyId = generateUuidV7();
    const idempotencyKey = generateUuidV7();
    const createPayload = {
      id: journeyId,
      destinationId: null,
      destinationName: "Home",
      destinationLatitude: 28.6304,
      destinationLongitude: 77.2177,
      geofenceRadiusM: 150,
      originLatitude: 28.6139,
      originLongitude: 77.209,
      initialEta: est.estimatedArrival,
      routingSource: est.routingSource,
      etaIsOffline: est.etaIsOffline
    };

    const create1 = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/journeys",
      headers: {
        Authorization: `Bearer ${ctx.primaryToken}`,
        "Idempotency-Key": idempotencyKey
      },
      payload: createPayload
    });
    expect(create1.statusCode).toBe(200);
    expect((create1.json() as { state: string }).state).toBe("active");

    // Idempotent replay with same key & payload returns 200 without duplicate journey
    const createReplay = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/journeys",
      headers: {
        Authorization: `Bearer ${ctx.primaryToken}`,
        "Idempotency-Key": idempotencyKey
      },
      payload: createPayload
    });
    expect(createReplay.statusCode).toBe(200);

    // Different payload on same Idempotency-Key triggers 409 IDEMPOTENCY_CONFLICT
    const createConflictKey = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/journeys",
      headers: {
        Authorization: `Bearer ${ctx.primaryToken}`,
        "Idempotency-Key": idempotencyKey
      },
      payload: { ...createPayload, destinationName: "Work" }
    });
    expect(createConflictKey.statusCode).toBe(409);

    // Duplicate concurrent active journey with new ID triggers 409 CONFLICT
    const duplicateActive = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/journeys",
      headers: { Authorization: `Bearer ${ctx.primaryToken}` },
      payload: { ...createPayload, id: generateUuidV7() }
    });
    expect(duplicateActive.statusCode).toBe(409);

    // Trusted contact reads active journey
    const activeByContact = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/journeys/active",
      headers: { Authorization: `Bearer ${ctx.contactToken}` }
    });
    expect(activeByContact.statusCode).toBe(200);
    expect((activeByContact.json() as { id: string }).id).toBe(journeyId);

    // Device patches state: active -> in_progress -> delayed
    const patch1 = await ctx.app.inject({
      method: "PATCH",
      url: `/api/v1/journeys/${journeyId}`,
      headers: { Authorization: `Bearer ${ctx.primaryToken}` },
      payload: { state: "in_progress" }
    });
    expect(patch1.statusCode).toBe(200);
    expect((patch1.json() as { state: string }).state).toBe("in_progress");

    const patchDelayed = await ctx.app.inject({
      method: "PATCH",
      url: `/api/v1/journeys/${journeyId}`,
      headers: { Authorization: `Bearer ${ctx.primaryToken}` },
      payload: { state: "delayed" }
    });
    expect(patchDelayed.statusCode).toBe(200);
    expect((patchDelayed.json() as { state: string }).state).toBe("delayed");

    // Extend ETA recovers delayed -> in_progress
    const ackExtend = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/journeys/${journeyId}/acknowledge`,
      headers: { Authorization: `Bearer ${ctx.primaryToken}` },
      payload: { action: "extend_eta", extendMinutes: 20 }
    });
    expect(ackExtend.statusCode).toBe(200);
    expect((ackExtend.json() as { state: string }).state).toBe("in_progress");

    // Idempotent completion -> arrived
    const complete1 = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/journeys/${journeyId}/complete`,
      headers: { Authorization: `Bearer ${ctx.primaryToken}` }
    });
    expect(complete1.statusCode).toBe(200);
    expect((complete1.json() as { state: string }).state).toBe("arrived");

    const complete2 = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/journeys/${journeyId}/complete`,
      headers: { Authorization: `Bearer ${ctx.primaryToken}` }
    });
    expect(complete2.statusCode).toBe(200);

    // Invalid transition out of terminal 'arrived' rejected
    const invalidFromArrived = await ctx.app.inject({
      method: "PATCH",
      url: `/api/v1/journeys/${journeyId}`,
      headers: { Authorization: `Bearer ${ctx.primaryToken}` },
      payload: { state: "in_progress" }
    });
    expect(invalidFromArrived.statusCode).toBe(409);

    const joinedSse = sseBuffer.join("");
    expect(joinedSse).toContain("event: journey.updated");
    expect(joinedSse).toContain('"state":"arrived"');

    // Revoking contact denies further active journey reads
    await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/contacts/${ctx.contactId}`,
      headers: { Authorization: `Bearer ${ctx.primaryToken}` }
    });
    const afterRevoke = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/journeys/active",
      headers: { Authorization: `Bearer ${ctx.contactToken}` }
    });
    expect(afterRevoke.statusCode).toBe(403);

    ctx.app.kavach.sseHub.unregister(streamClient.id);
  });
});
