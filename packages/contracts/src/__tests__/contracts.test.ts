import { describe, expect, it } from "vitest";
import { API_BASE_PATH, API_ENDPOINTS } from "../index.js";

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
});
