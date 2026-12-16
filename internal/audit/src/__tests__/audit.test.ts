import { describe, expect, it } from "vitest";
import { AuditService, redactAuditMetadata } from "../index.js";

describe("@kavach/audit redaction & service", () => {
  it("redacts passwords, tokens, secrets, phone numbers, and coordinates recursively", async () => {
    const events: unknown[] = [];
    const service = new AuditService({
      async append(event) {
        events.push(event);
      },
      async listForActor() {
        return { items: [], pagination: { limit: 50, nextCursor: null, hasMore: false } };
      }
    });

    const recorded = await service.record({
      actorId: "01941234-0000-7000-8000-000000000001",
      action: "auth.login",
      resourceType: "session",
      resourceId: "s-1",
      metadata: {
        password: "secret",
        refreshToken: "tok-refresh",
        nested: {
          latitude: 28.6139,
          longitude: 77.209,
          phoneNumber: "+919876543210",
          safeField: "ok"
        }
      }
    });

    expect(recorded.metadata["password"]).toBe("[REDACTED]");
    expect(recorded.metadata["refreshToken"]).toBe("[REDACTED]");
    const nested = recorded.metadata["nested"] as Record<string, unknown>;
    expect(nested["latitude"]).toBe("[REDACTED]");
    expect(nested["longitude"]).toBe("[REDACTED]");
    expect(nested["phoneNumber"]).toBe("[REDACTED]");
    expect(nested["safeField"]).toBe("ok");
    expect(events).toHaveLength(1);
  });

  it("caps deep recursion safely", () => {
    const deep = redactAuditMetadata({ a: { b: { c: { d: { e: { f: { g: "val" } } } } } } }, 0);
    expect(JSON.stringify(deep)).toContain("truncated");
  });
});
