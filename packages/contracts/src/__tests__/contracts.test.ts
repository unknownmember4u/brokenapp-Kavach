import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { API_BASE_PATH, API_ENDPOINTS, buildOpenApiSpec } from "../index.js";

const PRD_SECTION_9_ENDPOINTS: ReadonlyArray<[string, string]> = [
  ["POST", "/api/v1/auth/provision"],
  ["POST", "/api/v1/auth/login"],
  ["POST", "/api/v1/auth/refresh"],
  ["POST", "/api/v1/auth/logout"],
  ["POST", "/api/v1/devices/register"],
  ["GET", "/api/v1/devices/current"],
  ["POST", "/api/v1/devices/heartbeat"],
  ["DELETE", "/api/v1/devices/{id}"],
  ["POST", "/api/v1/contacts/invitations"],
  ["POST", "/api/v1/contacts/invitations/{id}/accept"],
  ["GET", "/api/v1/contacts"],
  ["DELETE", "/api/v1/contacts/{id}"],
  ["POST", "/api/v1/locations"],
  ["GET", "/api/v1/locations/latest"],
  ["GET", "/api/v1/locations/history"],
  ["POST", "/api/v1/journeys"],
  ["GET", "/api/v1/journeys/active"],
  ["PATCH", "/api/v1/journeys/{id}"],
  ["POST", "/api/v1/journeys/{id}/complete"],
  ["POST", "/api/v1/journeys/{id}/cancel"],
  ["POST", "/api/v1/journeys/{id}/acknowledge"],
  ["POST", "/api/v1/routing/estimate"],
  ["POST", "/api/v1/routing/recalculate"],
  ["GET", "/api/v1/routing/providers/status"],
  ["POST", "/api/v1/emergency/events"],
  ["GET", "/api/v1/emergency/events"],
  ["GET", "/api/v1/emergency/events/{id}"],
  ["POST", "/api/v1/emergency/events/{id}/acknowledge"],
  ["POST", "/api/v1/emergency/events/{id}/cancel"],
  ["POST", "/api/v1/emergency/events/{id}/resolve"],
  ["PATCH", "/api/v1/emergency/events/{id}/channels"],
  ["POST", "/api/v1/health/heartbeat"],
  ["GET", "/api/v1/health/latest"],
  ["GET", "/api/v1/push/vapid-public-key"],
  ["POST", "/api/v1/push/subscriptions"],
  ["DELETE", "/api/v1/push/subscriptions"],
  ["POST", "/api/v1/notification-events"],
  ["GET", "/api/v1/notification-events"],
  ["GET", "/api/v1/notification-events/acknowledgements"],
  ["POST", "/api/v1/notification-events/acknowledge"]
];

describe("@kavach/contracts", () => {
  it("defines unique endpoint IDs under /api/v1", () => {
    const ids = new Set(API_ENDPOINTS.map((e) => e.id));
    expect(ids.size).toBe(API_ENDPOINTS.length);
    for (const endpoint of API_ENDPOINTS) {
      expect(endpoint.path.startsWith(`${API_BASE_PATH}/`)).toBe(true);
    }
  });

  it("enforces auth and trusted-contact checks on all location and SSE read endpoints", () => {
    const locationReads = API_ENDPOINTS.filter(
      (e) =>
        e.path.startsWith("/api/v1/locations") ||
        e.path === "/api/v1/stream" ||
        e.path === "/api/v1/health/latest"
    );

    for (const endpoint of locationReads) {
      expect(endpoint.requiresAuth).toBe(true);
      if (endpoint.method === "GET") {
        expect(endpoint.requiresTrustedContactCheck).toBe(true);
      }
    }
  });

  it("covers every PRD section 9 endpoint in OpenAPI 3.1.0 spec", () => {
    const raw = readFileSync(path.resolve(import.meta.dirname, "../../openapi.json"), "utf8");
    const spec = JSON.parse(raw) as {
      openapi: string;
      paths: Record<string, Record<string, unknown>>;
    };

    expect(spec.openapi).toBe("3.1.0");
    for (const [method, oasPath] of PRD_SECTION_9_ENDPOINTS) {
      expect(spec.paths[oasPath]?.[method.toLowerCase()]).toBeDefined();
    }
  });

  it("has zero drift between Zod schemas and checked-in OpenAPI 3.1.0 spec", () => {
    const raw = readFileSync(path.resolve(import.meta.dirname, "../../openapi.json"), "utf8");
    const diskSpec = JSON.parse(raw) as Record<string, unknown>;
    const generatedSpec = buildOpenApiSpec();

    expect(diskSpec).toEqual(generatedSpec);
  });

  it("defines batch location ingestion with per-item sequence, recordedAt, and per-item result reporting", () => {
    const spec = buildOpenApiSpec() as {
      components: {
        schemas: {
          LocationRecordInput: { properties: Record<string, unknown>; required: string[] };
          LocationBatchIngestResponse: { properties: Record<string, unknown>; required: string[] };
          BatchLocationItemResult: { properties: Record<string, unknown>; required: string[] };
        };
      };
    };

    expect(spec.components.schemas.LocationRecordInput.required).toContain("clientSeq");
    expect(spec.components.schemas.LocationRecordInput.required).toContain("recordedAt");
    expect(spec.components.schemas.LocationBatchIngestResponse.required).toContain("results");
    expect(spec.components.schemas.BatchLocationItemResult.required).toContain("clientSeq");
    expect(spec.components.schemas.BatchLocationItemResult.required).toContain("status");
  });
});
