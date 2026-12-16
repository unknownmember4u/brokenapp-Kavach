import type { AuditService } from "@kavach/audit";
import { generateUuidV7, type UserProfile, type UserRole } from "@kavach/shared-types";
import {
  constantTimeEqual,
  generateOpaqueRefreshToken,
  generateRecoveryCodes,
  hashPassword,
  hashSecret,
  normalizeCode,
  verifyPassword
} from "./crypto.js";
import {
  AuthenticationError,
  ConflictError,
  ProvisioningLockedError,
  ValidationDomainError
} from "./errors.js";
import type { JwtKeyManager } from "./jwt.js";
import type { AuthenticatedActor } from "./policy.js";

export interface StoredUserRecord extends UserProfile {
  passwordHash: string;
}

export interface SessionRecord {
  id: string;
  userId: string;
  deviceId: string | null;
  familyId: string;
  tokenHash: string;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
}

export interface ProvisioningStateRecord {
  isLocked: boolean;
  primaryUserId: string | null;
  trustedContactUserId: string | null;
  completedAt: string | null;
}

export interface CompleteProvisioningInput {
  primaryUser: StoredUserRecord;
  trustedContactUser: StoredUserRecord;
  primaryRecoveryCodeHashes: Array<{ id: string; codeHash: string }>;
  trustedContactRecoveryCodeHashes: Array<{ id: string; codeHash: string }>;
  completedAt: string;
}

export interface DeviceStatusLookup {
  findDeviceOwnership(deviceId: string): Promise<{
    id: string;
    userId: string;
    status: "active" | "revoked" | "replaced";
  } | null>;
}

export interface SessionRevocationHook {
  onSessionsRevoked(event: {
    userId?: string;
    deviceId?: string | null;
    familyId?: string;
    sessionId?: string;
  }): Promise<void>;
}

export interface AuthRepository {
  getProvisioningState(): Promise<ProvisioningStateRecord>;
  completeProvisioning(input: CompleteProvisioningInput): Promise<void>;
  findUserByPhone(phoneNumber: string): Promise<StoredUserRecord | null>;
  findUserById(userId: string): Promise<StoredUserRecord | null>;
  createSession(session: SessionRecord): Promise<void>;
  findSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null>;
  findSessionById(sessionId: string): Promise<SessionRecord | null>;
  rotateSession(params: {
    oldSessionId: string;
    revokedAt: string;
    newSession: SessionRecord;
  }): Promise<boolean>;
  revokeSessionFamily(familyId: string, revokedAt: string): Promise<void>;
  revokeSessionsForDevice(deviceId: string, revokedAt: string): Promise<void>;
  revokeSessionsForUser(userId: string, revokedAt: string): Promise<void>;
  consumeRecoveryCode(userId: string, codeHash: string, usedAt: string): Promise<boolean>;
}

export interface ProvisionCeremonyInput {
  provisioningSecret: string;
  primaryUser: {
    displayName: string;
    phoneNumber: string;
    password: string;
  };
  trustedContact: {
    displayName: string;
    phoneNumber: string;
    password: string;
  };
}

export interface ProvisionCeremonyResult {
  primaryUserId: string;
  trustedContactUserId: string;
  primaryRecoveryCodes: string[];
  trustedContactRecoveryCodes: string[];
  provisioningLocked: true;
  provisionedAt: string;
}

export interface LoginInput {
  phoneNumber: string;
  password: string;
  deviceId?: string;
}

export interface AuthTokenPairResult {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
  serverTimeMs: number;
  userId: string;
  role: UserRole;
  deviceId: string | null;
}

export interface RefreshInput {
  refreshToken: string;
  deviceId: string;
}

export interface AuthServiceOptions {
  accessTokenTtlSeconds?: number;
  refreshTokenTtlSeconds?: number;
  provisioningSecretHash?: string;
  deviceLookup?: DeviceStatusLookup;
  audit?: AuditService;
  revocationHook?: SessionRevocationHook;
}

// Precomputed dummy Argon2id hash (non-secret constant) to equalize login timing on unknown phone numbers.
const DUMMY_ARGON2_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

/**
 * Coordinates one-time provisioning, Argon2id authentication, Ed25519 access JWTs,
 * opaque refresh token rotation with reuse detection, session revocation, and recovery codes.
 */
export class AuthService {
  private readonly accessTtlSeconds: number;
  private readonly refreshTtlSeconds: number;
  private readonly provisioningSecretHash: string | null;

  constructor(
    private readonly repository: AuthRepository,
    private readonly jwtKeys: JwtKeyManager,
    private readonly options: AuthServiceOptions = {}
  ) {
    this.accessTtlSeconds = options.accessTokenTtlSeconds ?? 900;
    this.refreshTtlSeconds = options.refreshTokenTtlSeconds ?? 30 * 24 * 60 * 60;
    this.provisioningSecretHash = options.provisioningSecretHash ?? null;
  }

  /**
   * One-time server provisioning creating the primary user, trusted contact account,
   * and single-use recovery codes, then permanently shutting down provisioning.
   */
  async provision(input: ProvisionCeremonyInput): Promise<ProvisionCeremonyResult> {
    const state = await this.repository.getProvisioningState();
    if (state.isLocked) {
      await this.options.audit?.record({
        actorId: null,
        action: "auth.provision_rejected",
        resourceType: "provisioning",
        resourceId: "singleton",
        metadata: { reason: "already_locked" }
      });
      throw new ProvisioningLockedError();
    }

    if (!this.provisioningSecretHash) {
      throw new ProvisioningLockedError("Provisioning secret is not configured");
    }

    const presentedHash = hashSecret(input.provisioningSecret.trim());
    if (!constantTimeEqual(presentedHash, this.provisioningSecretHash)) {
      await this.options.audit?.record({
        actorId: null,
        action: "auth.provision_failed",
        resourceType: "provisioning",
        resourceId: "singleton",
        metadata: { reason: "invalid_secret" }
      });
      throw new AuthenticationError("Invalid provisioning secret");
    }

    if (input.primaryUser.phoneNumber === input.trustedContact.phoneNumber) {
      throw new ValidationDomainError(
        "Primary user and trusted contact must have distinct phone numbers"
      );
    }

    const nowIso = new Date().toISOString();
    const primaryUserId = generateUuidV7();
    const trustedContactUserId = generateUuidV7();

    const [primaryPasswordHash, contactPasswordHash] = await Promise.all([
      hashPassword(input.primaryUser.password),
      hashPassword(input.trustedContact.password)
    ]);

    const primaryRecoveryCodes = generateRecoveryCodes(8);
    const trustedContactRecoveryCodes = generateRecoveryCodes(8);

    await this.repository.completeProvisioning({
      primaryUser: {
        id: primaryUserId,
        displayName: input.primaryUser.displayName,
        phoneNumber: input.primaryUser.phoneNumber,
        passwordHash: primaryPasswordHash,
        role: "primary",
        status: "active",
        createdAt: nowIso
      },
      trustedContactUser: {
        id: trustedContactUserId,
        displayName: input.trustedContact.displayName,
        phoneNumber: input.trustedContact.phoneNumber,
        passwordHash: contactPasswordHash,
        role: "trusted_contact",
        status: "active",
        createdAt: nowIso
      },
      primaryRecoveryCodeHashes: primaryRecoveryCodes.map((code) => ({
        id: generateUuidV7(),
        codeHash: hashSecret(normalizeCode(code))
      })),
      trustedContactRecoveryCodeHashes: trustedContactRecoveryCodes.map((code) => ({
        id: generateUuidV7(),
        codeHash: hashSecret(normalizeCode(code))
      })),
      completedAt: nowIso
    });

    await this.options.audit?.record({
      actorId: primaryUserId,
      action: "auth.provision",
      resourceType: "provisioning",
      resourceId: "singleton",
      metadata: {
        primaryUserId,
        trustedContactUserId,
        provisioningLocked: true
      }
    });

    return {
      primaryUserId,
      trustedContactUserId,
      primaryRecoveryCodes,
      trustedContactRecoveryCodes,
      provisioningLocked: true,
      provisionedAt: nowIso
    };
  }

  async login(input: LoginInput): Promise<AuthTokenPairResult> {
    const user = await this.repository.findUserByPhone(input.phoneNumber);
    if (!user) {
      await verifyPassword(DUMMY_ARGON2_HASH, input.password);
      await this.options.audit?.record({
        actorId: null,
        action: "auth.login_failed",
        resourceType: "user",
        resourceId: "unknown",
        metadata: { reason: "invalid_credentials" }
      });
      throw new AuthenticationError("Invalid credentials");
    }

    const valid = await verifyPassword(user.passwordHash, input.password);
    if (!valid || user.status !== "active") {
      await this.options.audit?.record({
        actorId: user.id,
        action: "auth.login_failed",
        resourceType: "user",
        resourceId: user.id,
        metadata: { reason: user.status !== "active" ? "account_disabled" : "invalid_password" }
      });
      throw new AuthenticationError("Invalid credentials");
    }

    const deviceId = input.deviceId ?? null;
    if (deviceId && this.options.deviceLookup) {
      const device = await this.options.deviceLookup.findDeviceOwnership(deviceId);
      if (!device || device.userId !== user.id || device.status !== "active") {
        throw new AuthenticationError("Device is not active for this account");
      }
    }

    const pair = await this.issueSessionTokens(user.id, user.role, deviceId);
    await this.options.audit?.record({
      actorId: user.id,
      action: "auth.login",
      resourceType: "session",
      resourceId: pair.sessionId,
      metadata: { role: user.role, deviceId }
    });
    return pair.tokens;
  }

  async issueSessionTokens(
    userId: string,
    role: UserRole,
    deviceId: string | null,
    existingFamilyId?: string
  ): Promise<{ sessionId: string; familyId: string; tokens: AuthTokenPairResult }> {
    const nowMs = Date.now();
    const sessionId = generateUuidV7(nowMs);
    const familyId = existingFamilyId ?? generateUuidV7(nowMs);
    const refreshToken = generateOpaqueRefreshToken();
    const expiresAt = new Date(nowMs + this.refreshTtlSeconds * 1000).toISOString();

    await this.repository.createSession({
      id: sessionId,
      userId,
      deviceId,
      familyId,
      tokenHash: hashSecret(refreshToken),
      expiresAt,
      revokedAt: null,
      createdAt: new Date(nowMs).toISOString()
    });

    const accessToken = this.jwtKeys.signAccessToken({
      userId,
      role,
      deviceId,
      sessionId,
      ttlSeconds: this.accessTtlSeconds,
      nowMs
    });

    return {
      sessionId,
      familyId,
      tokens: {
        accessToken,
        refreshToken,
        expiresInSeconds: this.accessTtlSeconds,
        serverTimeMs: nowMs,
        userId,
        role,
        deviceId
      }
    };
  }

  async refresh(input: RefreshInput): Promise<AuthTokenPairResult> {
    const tokenHash = hashSecret(input.refreshToken);
    const existing = await this.repository.findSessionByTokenHash(tokenHash);
    if (!existing) {
      throw new AuthenticationError("Invalid refresh token");
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    // Reuse detection: presenting an already-rotated/revoked refresh token revokes the entire family.
    if (existing.revokedAt !== null) {
      await this.repository.revokeSessionFamily(existing.familyId, nowIso);
      await this.options.revocationHook?.onSessionsRevoked({
        userId: existing.userId,
        familyId: existing.familyId,
        deviceId: existing.deviceId
      });
      await this.options.audit?.record({
        actorId: existing.userId,
        action: "auth.refresh_reuse_detected",
        resourceType: "session_family",
        resourceId: existing.familyId,
        metadata: { deviceId: existing.deviceId }
      });
      throw new AuthenticationError("Refresh token reuse detected; session family revoked");
    }

    if (Date.parse(existing.expiresAt) <= nowMs) {
      await this.repository.revokeSessionFamily(existing.familyId, nowIso);
      throw new AuthenticationError("Refresh token expired");
    }

    // Device-bound verification: refresh tokens bound to a device can only be refreshed by that device.
    if (existing.deviceId !== null && existing.deviceId !== input.deviceId) {
      await this.repository.revokeSessionFamily(existing.familyId, nowIso);
      await this.options.revocationHook?.onSessionsRevoked({
        userId: existing.userId,
        familyId: existing.familyId,
        deviceId: existing.deviceId
      });
      await this.options.audit?.record({
        actorId: existing.userId,
        action: "auth.refresh_device_mismatch",
        resourceType: "session_family",
        resourceId: existing.familyId,
        metadata: { expectedDeviceId: existing.deviceId, presentedDeviceId: input.deviceId }
      });
      throw new AuthenticationError("Refresh token device mismatch");
    }

    if (this.options.deviceLookup) {
      const device = await this.options.deviceLookup.findDeviceOwnership(input.deviceId);
      if (!device || device.userId !== existing.userId || device.status !== "active") {
        await this.repository.revokeSessionFamily(existing.familyId, nowIso);
        throw new AuthenticationError("Device is revoked or inactive");
      }
    }

    const user = await this.repository.findUserById(existing.userId);
    if (!user || user.status !== "active") {
      await this.repository.revokeSessionFamily(existing.familyId, nowIso);
      throw new AuthenticationError("Account is disabled");
    }

    const nextSessionId = generateUuidV7(nowMs);
    const nextRefreshToken = generateOpaqueRefreshToken();
    const nextSession: SessionRecord = {
      id: nextSessionId,
      userId: user.id,
      deviceId: input.deviceId,
      familyId: existing.familyId,
      tokenHash: hashSecret(nextRefreshToken),
      expiresAt: new Date(nowMs + this.refreshTtlSeconds * 1000).toISOString(),
      revokedAt: null,
      createdAt: nowIso
    };

    const rotated = await this.repository.rotateSession({
      oldSessionId: existing.id,
      revokedAt: nowIso,
      newSession: nextSession
    });

    if (!rotated) {
      // Concurrent rotation race: treat as reuse and revoke entire family.
      await this.repository.revokeSessionFamily(existing.familyId, nowIso);
      await this.options.revocationHook?.onSessionsRevoked({
        userId: existing.userId,
        familyId: existing.familyId,
        deviceId: existing.deviceId
      });
      await this.options.audit?.record({
        actorId: existing.userId,
        action: "auth.refresh_reuse_detected",
        resourceType: "session_family",
        resourceId: existing.familyId,
        metadata: { reason: "concurrent_rotation" }
      });
      throw new AuthenticationError("Refresh token reuse detected; session family revoked");
    }

    const accessToken = this.jwtKeys.signAccessToken({
      userId: user.id,
      role: user.role,
      deviceId: input.deviceId,
      sessionId: nextSessionId,
      ttlSeconds: this.accessTtlSeconds,
      nowMs
    });

    return {
      accessToken,
      refreshToken: nextRefreshToken,
      expiresInSeconds: this.accessTtlSeconds,
      serverTimeMs: nowMs,
      userId: user.id,
      role: user.role,
      deviceId: input.deviceId
    };
  }

  async logout(
    actor: AuthenticatedActor,
    options: { refreshToken?: string; allSessions?: boolean } = {}
  ): Promise<void> {
    const nowIso = new Date().toISOString();

    if (options.allSessions) {
      await this.repository.revokeSessionsForUser(actor.userId, nowIso);
      await this.options.revocationHook?.onSessionsRevoked({ userId: actor.userId });
    } else if (options.refreshToken) {
      const session = await this.repository.findSessionByTokenHash(
        hashSecret(options.refreshToken)
      );
      if (session && session.userId === actor.userId) {
        await this.repository.revokeSessionFamily(session.familyId, nowIso);
        await this.options.revocationHook?.onSessionsRevoked({
          userId: actor.userId,
          familyId: session.familyId,
          deviceId: session.deviceId
        });
      }
    } else if (actor.sessionId) {
      const session = await this.repository.findSessionById(actor.sessionId);
      if (session && session.userId === actor.userId) {
        await this.repository.revokeSessionFamily(session.familyId, nowIso);
        await this.options.revocationHook?.onSessionsRevoked({
          userId: actor.userId,
          familyId: session.familyId,
          deviceId: session.deviceId,
          sessionId: actor.sessionId
        });
      }
    }

    await this.options.audit?.record({
      actorId: actor.userId,
      action: "auth.logout",
      resourceType: "session",
      resourceId: actor.sessionId ?? actor.userId,
      metadata: { allSessions: Boolean(options.allSessions) }
    });
  }

  async verifyActorSession(token: string): Promise<AuthenticatedActor> {
    const claims = this.jwtKeys.verifyAccessToken(token);
    const session = await this.repository.findSessionById(claims.sessionId);
    if (!session || session.revokedAt !== null || session.userId !== claims.sub) {
      throw new AuthenticationError("Session has been revoked");
    }

    const user = await this.repository.findUserById(claims.sub);
    if (!user || user.status !== "active") {
      throw new AuthenticationError("User account is disabled");
    }

    if (claims.deviceId && this.options.deviceLookup) {
      const device = await this.options.deviceLookup.findDeviceOwnership(claims.deviceId);
      if (!device || device.userId !== claims.sub || device.status !== "active") {
        throw new AuthenticationError("Bound device has been revoked");
      }
    }

    return {
      userId: claims.sub,
      role: claims.role,
      deviceId: claims.deviceId,
      sessionId: claims.sessionId
    };
  }

  async verifyUserPasswordAndRecoveryCode(
    userId: string,
    password: string,
    recoveryCode: string
  ): Promise<boolean> {
    const user = await this.repository.findUserById(userId);
    if (!user || user.status !== "active") {
      return false;
    }
    const passwordOk = await verifyPassword(user.passwordHash, password);
    if (!passwordOk) {
      return false;
    }
    const normalized = normalizeCode(recoveryCode);
    if (normalized.length < 8) {
      return false;
    }
    return this.repository.consumeRecoveryCode(
      userId,
      hashSecret(normalized),
      new Date().toISOString()
    );
  }

  async verifyUserPassword(userId: string, password: string): Promise<boolean> {
    const user = await this.repository.findUserById(userId);
    if (!user || user.status !== "active") {
      return false;
    }
    return verifyPassword(user.passwordHash, password);
  }

  async getUserProfile(userId: string): Promise<UserProfile> {
    const user = await this.repository.findUserById(userId);
    if (!user) {
      throw new ConflictError("Authenticated user no longer exists");
    }
    return {
      id: user.id,
      displayName: user.displayName,
      phoneNumber: user.phoneNumber,
      role: user.role,
      status: user.status,
      createdAt: user.createdAt
    };
  }
}
