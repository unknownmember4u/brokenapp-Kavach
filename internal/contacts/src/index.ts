import { randomBytes } from "node:crypto";
import type { AuditService } from "@kavach/audit";
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  RateLimitDomainError,
  ValidationDomainError,
  hashSecret,
  normalizeCode,
  type AuthenticatedActor
} from "@kavach/auth";
import {
  generateUuidV7,
  type PermissionScope,
  type TrustedContactSummary
} from "@kavach/shared-types";

export const MODULE_ID = "internal/contacts" as const;

export interface ModuleDescriptor {
  readonly id: typeof MODULE_ID;
  readonly description: string;
  readonly phaseStatus: "implemented";
}

export const descriptor: ModuleDescriptor = {
  id: MODULE_ID,
  description: "Trusted contact invitations, dual-acceptance pairing, and revocation module",
  phaseStatus: "implemented"
};

const PAIRING_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

export interface PairingInvitationRecord {
  id: string;
  primaryUserId: string;
  secretHash: string;
  shortCodeHash: string;
  relationship: string;
  permissionScope: PermissionScope;
  attempts: number;
  maxAttempts: number;
  expiresAt: string;
  consumedAt: string | null;
  contactUserId: string | null;
  contactAcceptedAt: string | null;
  primaryConfirmedAt: string | null;
  trustedContactId: string | null;
  createdAt: string;
}

export interface CreateInvitationInput {
  relationship: string;
  permissionScope: PermissionScope;
  expiresInMinutes?: number;
}

export interface CreateInvitationResult {
  id: string;
  primaryUserId: string;
  relationship: string;
  permissionScope: PermissionScope;
  qrPayload: string;
  manualCode: string;
  expiresAt: string;
  maxAttempts: number;
  status: "pending";
}

export interface ContactRevocationHook {
  onContactRevoked(event: {
    contactId: string;
    primaryUserId: string;
    contactUserId: string | null;
  }): Promise<void>;
}

export type InvitationAcceptAttemptResult =
  | { kind: "not_found" }
  | { kind: "expired" }
  | { kind: "already_consumed" }
  | { kind: "attempts_exceeded"; attempts: number; maxAttempts: number }
  | { kind: "invalid_code"; attempts: number; maxAttempts: number }
  | { kind: "accepted"; contact: TrustedContactSummary };

export interface ContactsRepository {
  findActiveByPrimaryUser(primaryUserId: string): Promise<TrustedContactSummary | null>;
  findRelationship(
    primaryUserId: string,
    contactUserId: string
  ): Promise<TrustedContactSummary | null>;
  findById(contactId: string): Promise<TrustedContactSummary | null>;
  listForUser(userId: string): Promise<TrustedContactSummary[]>;
  createInvitation(invitation: PairingInvitationRecord): Promise<void>;
  findInvitationById(invitationId: string): Promise<PairingInvitationRecord | null>;
  tryAcceptInvitation(params: {
    invitationId: string;
    contactUserId: string;
    presentedSecretHash: string;
    presentedShortCodeHash: string;
    newContactId: string;
    nowIso: string;
  }): Promise<InvitationAcceptAttemptResult>;
  confirmPendingContact(params: {
    contactId: string;
    primaryUserId: string;
    accept: boolean;
    nowIso: string;
  }): Promise<TrustedContactSummary | null>;
  revokeContact(contactId: string, revokedAt: string): Promise<TrustedContactSummary | null>;
}

/**
 * Generates an unambiguous 8-character manual pairing code (XXXX-XXXX) and 256-bit QR secret.
 */
export function generatePairingCredentials(): {
  secret: string;
  manualCode: string;
  secretHash: string;
  shortCodeHash: string;
} {
  const secret = randomBytes(32).toString("base64url");
  const codeBytes = randomBytes(8);
  let rawCode = "";
  for (let i = 0; i < 8; i += 1) {
    const idx = (codeBytes[i] ?? 0) % PAIRING_CODE_ALPHABET.length;
    rawCode += PAIRING_CODE_ALPHABET[idx];
  }
  const manualCode = `${rawCode.slice(0, 4)}-${rawCode.slice(4, 8)}`;

  return {
    secret,
    manualCode,
    secretHash: hashSecret(secret),
    shortCodeHash: hashSecret(normalizeCode(manualCode))
  };
}

/**
 * Extracts either a QR secret (`kavach://pair?id=...&secret=...`) or raw code string.
 */
export function extractInvitationCode(rawInput: string): {
  rawSecret: string;
  normalizedManualCode: string;
} {
  const trimmed = rawInput.trim();
  if (trimmed.startsWith("kavach://")) {
    try {
      const parsed = new URL(trimmed);
      const secretParam = parsed.searchParams.get("secret");
      if (secretParam) {
        return {
          rawSecret: secretParam.trim(),
          normalizedManualCode: normalizeCode(secretParam)
        };
      }
    } catch {
      // Fall through to treating as literal code
    }
  }

  return {
    rawSecret: trimmed,
    normalizedManualCode: normalizeCode(trimmed)
  };
}

/**
 * Coordinates QR & manual-code trusted contact pairing with expiry, single-use,
 * attempt caps, explicit dual-party acceptance, scoped permissions, and immediate revocation.
 */
export class ContactsService {
  constructor(
    private readonly repository: ContactsRepository,
    private readonly options: {
      audit?: AuditService;
      revocationHook?: ContactRevocationHook;
    } = {}
  ) {}

  async createInvitation(
    actor: AuthenticatedActor,
    input: CreateInvitationInput
  ): Promise<CreateInvitationResult> {
    if (actor.role !== "primary") {
      throw new AuthorizationError("Only the primary user can create pairing invitations");
    }

    const existingActive = await this.repository.findActiveByPrimaryUser(actor.userId);
    if (existingActive) {
      throw new ConflictError(
        "An active trusted contact already exists; revoke existing contact before pairing a new one"
      );
    }

    const nowMs = Date.now();
    const expiresInMinutes = input.expiresInMinutes ?? 60;
    const expiresAt = new Date(nowMs + expiresInMinutes * 60_000).toISOString();
    const id = generateUuidV7(nowMs);
    const creds = generatePairingCredentials();
    const maxAttempts = 5;

    const record: PairingInvitationRecord = {
      id,
      primaryUserId: actor.userId,
      secretHash: creds.secretHash,
      shortCodeHash: creds.shortCodeHash,
      relationship: input.relationship,
      permissionScope: input.permissionScope,
      attempts: 0,
      maxAttempts,
      expiresAt,
      consumedAt: null,
      contactUserId: null,
      contactAcceptedAt: null,
      primaryConfirmedAt: null,
      trustedContactId: null,
      createdAt: new Date(nowMs).toISOString()
    };

    await this.repository.createInvitation(record);

    await this.options.audit?.record({
      actorId: actor.userId,
      action: "contact.invited",
      resourceType: "pairing_invitation",
      resourceId: id,
      metadata: {
        relationship: input.relationship,
        permissionScope: input.permissionScope,
        expiresAt
      }
    });

    const qrPayload = `kavach://pair?id=${encodeURIComponent(id)}&secret=${encodeURIComponent(creds.secret)}`;
    return {
      id,
      primaryUserId: actor.userId,
      relationship: input.relationship,
      permissionScope: input.permissionScope,
      qrPayload,
      manualCode: creds.manualCode,
      expiresAt,
      maxAttempts,
      status: "pending"
    };
  }

  /**
   * Trusted contact accepts the invitation via QR secret or short manual code.
   * Leaves the trusted_contacts row in `pending` status until the primary user explicitly confirms.
   */
  async acceptInvitation(
    actor: AuthenticatedActor,
    invitationId: string,
    invitationCode: string
  ): Promise<TrustedContactSummary> {
    if (actor.role !== "trusted_contact") {
      throw new AuthorizationError(
        "Only a trusted contact account can accept a pairing invitation"
      );
    }

    const { rawSecret, normalizedManualCode } = extractInvitationCode(invitationCode);
    const nowIso = new Date().toISOString();
    const result = await this.repository.tryAcceptInvitation({
      invitationId,
      contactUserId: actor.userId,
      presentedSecretHash: hashSecret(rawSecret),
      presentedShortCodeHash: hashSecret(normalizedManualCode),
      newContactId: generateUuidV7(),
      nowIso
    });

    switch (result.kind) {
      case "not_found":
        throw new NotFoundError("Pairing invitation not found");
      case "expired":
        await this.options.audit?.record({
          actorId: actor.userId,
          action: "contact.accept_failed",
          resourceType: "pairing_invitation",
          resourceId: invitationId,
          metadata: { reason: "expired" }
        });
        throw new ValidationDomainError("Pairing invitation has expired");
      case "already_consumed":
        await this.options.audit?.record({
          actorId: actor.userId,
          action: "contact.accept_failed",
          resourceType: "pairing_invitation",
          resourceId: invitationId,
          metadata: { reason: "already_consumed" }
        });
        throw new ConflictError("Pairing invitation has already been used");
      case "attempts_exceeded":
        await this.options.audit?.record({
          actorId: actor.userId,
          action: "contact.accept_failed",
          resourceType: "pairing_invitation",
          resourceId: invitationId,
          metadata: { reason: "attempts_exceeded", attempts: result.attempts }
        });
        throw new RateLimitDomainError("Maximum pairing verification attempts exceeded");
      case "invalid_code":
        await this.options.audit?.record({
          actorId: actor.userId,
          action: "contact.accept_failed",
          resourceType: "pairing_invitation",
          resourceId: invitationId,
          metadata: { reason: "invalid_code", attempts: result.attempts }
        });
        throw new AuthorizationError("Invalid pairing code");
      case "accepted":
        await this.options.audit?.record({
          actorId: actor.userId,
          action: "contact.accepted_pending_confirmation",
          resourceType: "trusted_contact",
          resourceId: result.contact.id,
          metadata: { invitationId, primaryUserId: result.contact.primaryUserId }
        });
        return result.contact;
    }
  }

  /**
   * Primary user explicitly confirms or rejects the pairing after the trusted contact accepted.
   * Only after both parties accept does status become `active`.
   */
  async confirmPairing(
    actor: AuthenticatedActor,
    contactId: string,
    accept: boolean
  ): Promise<TrustedContactSummary> {
    if (actor.role !== "primary") {
      throw new AuthorizationError("Only the primary user can confirm pairing");
    }

    const existing = await this.repository.findById(contactId);
    if (!existing) {
      throw new NotFoundError("Trusted contact pairing request not found");
    }
    if (existing.primaryUserId !== actor.userId) {
      await this.options.audit?.record({
        actorId: actor.userId,
        action: "access.denied",
        resourceType: "trusted_contact_confirm",
        resourceId: contactId,
        metadata: { reason: "not_primary_owner" }
      });
      throw new AuthorizationError("Cannot confirm pairing belonging to another user");
    }
    if (existing.status !== "pending") {
      throw new ConflictError(`Pairing is already ${existing.status}`);
    }
    if (!existing.contactUserId || !existing.contactAcceptedAt) {
      throw new ConflictError("Trusted contact has not accepted this invitation yet");
    }

    if (accept) {
      const currentActive = await this.repository.findActiveByPrimaryUser(actor.userId);
      if (currentActive && currentActive.id !== contactId) {
        throw new ConflictError("An active trusted contact already exists");
      }
    }

    const nowIso = new Date().toISOString();
    const updated = await this.repository.confirmPendingContact({
      contactId,
      primaryUserId: actor.userId,
      accept,
      nowIso
    });

    if (!updated) {
      throw new ConflictError("Unable to confirm pending pairing");
    }

    await this.options.audit?.record({
      actorId: actor.userId,
      action: accept ? "contact.accepted" : "contact.rejected",
      resourceType: "trusted_contact",
      resourceId: updated.id,
      metadata: { contactUserId: updated.contactUserId, status: updated.status }
    });

    return updated;
  }

  async listContacts(actor: AuthenticatedActor): Promise<TrustedContactSummary[]> {
    return this.repository.listForUser(actor.userId);
  }

  async revokeContact(actor: AuthenticatedActor, contactId: string): Promise<void> {
    const existing = await this.repository.findById(contactId);
    if (!existing) {
      throw new NotFoundError("Trusted contact relationship not found");
    }

    const isParticipant =
      existing.primaryUserId === actor.userId || existing.contactUserId === actor.userId;
    if (!isParticipant) {
      await this.options.audit?.record({
        actorId: actor.userId,
        action: "access.denied",
        resourceType: "trusted_contact_revoke",
        resourceId: contactId,
        metadata: { reason: "not_participant" }
      });
      throw new AuthorizationError("Not authorized to revoke this trusted contact relationship");
    }

    const nowIso = new Date().toISOString();
    const revoked = await this.repository.revokeContact(contactId, nowIso);
    if (revoked) {
      await this.options.revocationHook?.onContactRevoked({
        contactId: revoked.id,
        primaryUserId: revoked.primaryUserId,
        contactUserId: revoked.contactUserId
      });
    }

    await this.options.audit?.record({
      actorId: actor.userId,
      action: "contact.revoked",
      resourceType: "trusted_contact",
      resourceId: contactId,
      metadata: {
        primaryUserId: existing.primaryUserId,
        contactUserId: existing.contactUserId
      }
    });
  }
}
