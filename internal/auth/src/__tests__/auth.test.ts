import type { TrustedContactSummary } from "@kavach/shared-types";
import { describe, expect, it } from "vitest";
import {
  AuthorizationError,
  assertTrustedContactAccess,
  type AuthenticatedActor
} from "../index.js";

describe("@kavach/auth central authorization policy", () => {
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

  it("allows the primary user to read their own data", () => {
    const primary: AuthenticatedActor = { userId: primaryUserId, role: "primary", deviceId: "d1" };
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
});
