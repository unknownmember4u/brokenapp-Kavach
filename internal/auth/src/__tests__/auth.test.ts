import type { TrustedContactSummary } from "@kavach/shared-types";
import { describe, expect, it } from "vitest";
import {
  AuthorizationError,
  AuthenticationError,
  JwtKeyManager,
  assertTrustedContactAccess,
  canView,
  hashPassword,
  verifyPassword,
  type AuthenticatedActor
} from "../index.js";

describe("@kavach/auth central authorization policy & crypto", () => {
  const primaryUserId = "01941234-0000-7000-8000-000000000001";
  const contactUserId = "01941234-0000-7000-8000-000000000002";
  const strangerUserId = "01941234-0000-7000-8000-000000000099";

  const activeRelationship: TrustedContactSummary = {
    id: "01941234-0000-7000-8000-000000000010",
    primaryUserId,
    contactUserId,
    relationship: "family",
    permissionScope: {
      liveLocation: true,
      journeyStatus: true,
      emergencyAlerts: true,
      deviceHealth: false
    },
    status: "active",
    acceptedAt: "2026-12-16T00:00:00.000Z",
    revokedAt: null
  };

  it("allows the primary user to read their own data via canView", () => {
    const primary: AuthenticatedActor = { userId: primaryUserId, role: "primary", deviceId: "d1" };
    expect(canView(primary, primaryUserId, "liveLocation", null)).toBe(true);
    expect(() =>
      assertTrustedContactAccess(primary, primaryUserId, "liveLocation", null)
    ).not.toThrow();
  });

  it("allows an active trusted contact with matching scope", () => {
    const contact: AuthenticatedActor = {
      userId: contactUserId,
      role: "trusted_contact",
      deviceId: "d2"
    };
    expect(canView(contact, primaryUserId, "liveLocation", activeRelationship)).toBe(true);
    expect(() =>
      assertTrustedContactAccess(contact, primaryUserId, "liveLocation", activeRelationship)
    ).not.toThrow();
  });

  it("rejects access when relationship is missing, revoked, pending, or out of scope", () => {
    const contact: AuthenticatedActor = {
      userId: contactUserId,
      role: "trusted_contact",
      deviceId: "d2"
    };
    const stranger: AuthenticatedActor = {
      userId: strangerUserId,
      role: "trusted_contact",
      deviceId: "d3"
    };

    expect(canView(contact, primaryUserId, "liveLocation", null)).toBe(false);
    expect(canView(stranger, primaryUserId, "liveLocation", activeRelationship)).toBe(false);
    expect(canView(contact, primaryUserId, "deviceHealth", activeRelationship)).toBe(false);
    expect(
      canView(contact, primaryUserId, "liveLocation", {
        ...activeRelationship,
        status: "pending",
        acceptedAt: null
      })
    ).toBe(false);

    expect(() => assertTrustedContactAccess(contact, primaryUserId, "liveLocation", null)).toThrow(
      AuthorizationError
    );
    expect(() =>
      assertTrustedContactAccess(stranger, primaryUserId, "liveLocation", activeRelationship)
    ).toThrow(AuthorizationError);
    expect(() =>
      assertTrustedContactAccess(contact, primaryUserId, "deviceHealth", activeRelationship)
    ).toThrow(AuthorizationError);
    expect(() =>
      assertTrustedContactAccess(contact, primaryUserId, "liveLocation", {
        ...activeRelationship,
        status: "revoked",
        revokedAt: "2026-12-16T01:00:00.000Z"
      })
    ).toThrow(AuthorizationError);
  });

  it("hashes and verifies passwords with Argon2id baseline parameters", async () => {
    const encoded = await hashPassword("correct-horse-battery-staple");
    expect(encoded.startsWith("$argon2id$v=19$m=19456,t=2,p=1$")).toBe(true);
    expect(await verifyPassword(encoded, "correct-horse-battery-staple")).toBe(true);
    expect(await verifyPassword(encoded, "wrong-password")).toBe(false);
  });

  it("signs Ed25519 JWTs and supports asymmetric key rotation", () => {
    const keys = new JwtKeyManager({ activeKid: "key-v1" });
    const now = Date.now();
    const tokenV1 = keys.signAccessToken({
      userId: primaryUserId,
      role: "primary",
      deviceId: "dev-1",
      sessionId: "sess-1",
      ttlSeconds: 900,
      nowMs: now
    });

    const verified1 = keys.verifyAccessToken(tokenV1, now);
    expect(verified1.sub).toBe(primaryUserId);

    // Rotate key; previously signed token remains valid until exp while new tokens use key-v2
    const rotated = keys.rotateKey("key-v2");
    expect(rotated.kid).toBe("key-v2");
    expect(rotated.isActive).toBe(true);
    expect(keys.verifyAccessToken(tokenV1, now).sub).toBe(primaryUserId);

    const tokenV2 = keys.signAccessToken({
      userId: contactUserId,
      role: "trusted_contact",
      deviceId: "dev-2",
      sessionId: "sess-2",
      ttlSeconds: 900,
      nowMs: now
    });
    expect(keys.verifyAccessToken(tokenV2, now).sub).toBe(contactUserId);

    // Expired or tampered tokens fail
    expect(() => keys.verifyAccessToken(tokenV2, now + 901_000)).toThrow(AuthenticationError);
    expect(() => keys.verifyAccessToken(`${tokenV2}tamper`, now)).toThrow(AuthenticationError);
  });
});
