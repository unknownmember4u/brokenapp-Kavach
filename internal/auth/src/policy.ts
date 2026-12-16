import type { PermissionScope, TrustedContactSummary, UserRole } from "@kavach/shared-types";
import type { AuditService } from "@kavach/audit";
import { AuthorizationError } from "./errors.js";

export interface AuthenticatedActor {
  userId: string;
  role: UserRole;
  deviceId: string | null;
  sessionId?: string;
}

export type AccessScope = keyof PermissionScope;

export interface RelationshipLookup {
  findRelationship(
    primaryUserId: string,
    contactUserId: string
  ): Promise<TrustedContactSummary | null>;
}

/**
 * Central authorization policy function (Architecture Rule #8):
 * Returns true if and only if the actor is the primary owner of `subjectUserId`,
 * or has an active, non-revoked trusted-contact relationship granting `scope`.
 */
export function canView(
  actor: AuthenticatedActor,
  subjectUserId: string,
  scope: AccessScope,
  relationship: TrustedContactSummary | null
): boolean {
  if (actor.userId === subjectUserId && actor.role === "primary") {
    return true;
  }

  if (!relationship) {
    return false;
  }

  if (relationship.primaryUserId !== subjectUserId || relationship.contactUserId !== actor.userId) {
    return false;
  }

  if (relationship.status !== "active" || relationship.revokedAt !== null) {
    return false;
  }

  return relationship.permissionScope[scope] === true;
}

/**
 * Throws AuthorizationError when `canView` denies access.
 */
export function assertTrustedContactAccess(
  actor: AuthenticatedActor,
  targetPrimaryUserId: string,
  requiredScope: AccessScope,
  relationship: TrustedContactSummary | null
): void {
  if (!canView(actor, targetPrimaryUserId, requiredScope, relationship)) {
    throw new AuthorizationError(
      `Actor is not authorized to access ${requiredScope} for target user`
    );
  }
}

/**
 * Stateful guard used by all protected read routes to resolve relationships,
 * evaluate `canView(actor, subjectUserId, scope, relationship)`, and audit denials.
 */
export class AuthorizationGuard {
  constructor(
    private readonly lookup: RelationshipLookup,
    private readonly audit?: AuditService
  ) {}

  async canActorView(
    actor: AuthenticatedActor,
    subjectUserId: string,
    scope: AccessScope
  ): Promise<boolean> {
    if (actor.userId === subjectUserId && actor.role === "primary") {
      return true;
    }
    const relationship = await this.lookup.findRelationship(subjectUserId, actor.userId);
    return canView(actor, subjectUserId, scope, relationship);
  }

  async requireCanView(
    actor: AuthenticatedActor,
    subjectUserId: string,
    scope: AccessScope,
    resourceType = "protected_read"
  ): Promise<void> {
    const relationship =
      actor.userId === subjectUserId && actor.role === "primary"
        ? null
        : await this.lookup.findRelationship(subjectUserId, actor.userId);

    const allowed = canView(actor, subjectUserId, scope, relationship);
    if (!allowed) {
      await this.audit?.record({
        actorId: actor.userId,
        action: "access.denied",
        resourceType,
        resourceId: subjectUserId,
        metadata: {
          scope,
          actorRole: actor.role,
          relationshipStatus: relationship?.status ?? "none"
        }
      });
      throw new AuthorizationError(`Actor is not authorized to access ${scope} for target user`);
    }
  }
}
