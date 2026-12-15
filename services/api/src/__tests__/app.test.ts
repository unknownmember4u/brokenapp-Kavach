import { healthResponseSchema } from "@kavach/validation";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";

describe("@kavach/api", () => {
  let app: Awaited<ReturnType<typeof buildApp>> | null = null;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = null;
    }
  });

  it("responds to GET /api/v1/health with validated schema and security headers", async () => {
    app = await buildApp({ logger: false });
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/health"
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    const body = healthResponseSchema.parse(response.json());
    expect(body.status).toBe("ok");
    expect(body.service).toBe("kavach-api");
  });

  it("returns structured 404 envelope for unknown routes", async () => {
    app = await buildApp({ logger: false });
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/nonexistent"
    });

    expect(response.statusCode).toBe(404);
    const json = response.json() as { error: { code: string; requestId: string } };
    expect(json.error.code).toBe("NOT_FOUND");
    expect(typeof json.error.requestId).toBe("string");
  });
});
