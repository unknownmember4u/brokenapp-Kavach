import type { PermissionScope, TrustedContactSummary, UserRole } from "@kavach/shared-types";

export const MODULE_ID = "internal/auth" as const;

export interface AuthenticatedActor {
  userId: string;
  role: UserRole;
  deviceId: string | null;
}

export type AccessScope = keyof PermissionScope;

export class AuthorizationError extends Error {
  public readonly code = "FORBIDDEN" as const;
  public readonly statusCode = 403 as const;

  constructor(message: string) {
    super(message);
    this.name = "AuthorizationError";
  }
}

/**
 * Single central policy function enforcing Architecture Rule #8:
 * No read endpoint may return a primary user's data without verifying
 * either self-ownership or an active, non-revoked trusted-contact relationship
 * with the required permission scope.
 */
export function assertTrustedContactAccess(
  actor: AuthenticatedActor,
  targetPrimaryUserId: string,
  requiredScope: AccessScope,
  relationship: TrustedContactSummary | null
): void {
  if (actor.userId === targetPrimaryUserId && actor.role === "primary") {
    return;
  }

  if (!relationship) {
    throw new AuthorizationError("No trusted-contact relationship exists for target user");
  }

  if (
    relationship.primaryUserId !== targetPrimaryUserId ||
    relationship.contactUserId !== actor.userId
  ) {
    throw new AuthorizationError("Actor is not authorized for target user");
  }

  if (relationship.status !== "active" || relationship.revokedAt !== null) {
    throw new AuthorizationError("Trusted-contact relationship is not active");
  }

  if (!relationship.permissionScope[requiredScope]) {
    throw new AuthorizationError(`Missing required permission scope: ${requiredScope}`);
  }
}
