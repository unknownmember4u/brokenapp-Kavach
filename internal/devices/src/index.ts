import type { AuditService } from "@kavach/audit";
import {
  AuthenticationError,
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationDomainError,
  type AuthenticatedActor,
  type AuthRepository,
  type AuthService,
  type AuthTokenPairResult,
  type SessionRevocationHook
} from "@kavach/auth";
import { generateUuidV7 } from "@kavach/shared-types";

export const MODULE_ID = "internal/devices" as const;

export interface ModuleDescriptor {
  readonly id: typeof MODULE_ID;
  readonly description: string;
  readonly phaseStatus: "implemented";
}

export const descriptor: ModuleDescriptor = {
  id: MODULE_ID,
  description: "Device registration, heartbeat, revocation, and replacement domain module",
  phaseStatus: "implemented"
};

export type DevicePlatform = "android" | "web";
export type DeviceStatus = "active" | "revoked" | "replaced";

export interface DeviceRecord {
  id: string;
  userId: string;
  deviceName: string;
  platform: DevicePlatform;
  pushToken: string | null;
  devicePublicKey: string | null;
  registeredAt: string;
  lastSeenAt: string;
  status: DeviceStatus;
  replacedByDeviceId: string | null;
  revokedAt: string | null;
}

export interface DeviceMetadataResult {
  id: string;
  userId: string;
  deviceName: string;
  platform: DevicePlatform;
  status: DeviceStatus;
  lastSeenAt: string;
  serverTimeMs: number;
}

export interface RegisterDeviceInput {
  deviceName: string;
  platform: DevicePlatform;
  pushToken?: string | null;
  devicePublicKey?: string | null;
}

export interface ReplaceDeviceInput {
  password: string;
  recoveryCode?: string;
  approvalCode?: string;
  newDeviceName: string;
  platform: DevicePlatform;
  pushToken?: string | null;
  devicePublicKey?: string | null;
}

export interface DeviceApprovalVerifier {
  verifyApprovalCode(userId: string, approvalCode: string): Promise<boolean>;
}

export interface DeviceRepository {
  findById(deviceId: string): Promise<DeviceRecord | null>;
  findActiveByUserAndPlatform(
    userId: string,
    platform: DevicePlatform
  ): Promise<DeviceRecord | null>;
  createDevice(device: DeviceRecord): Promise<void>;
  bindSessionDevice(sessionId: string, deviceId: string): Promise<void>;
  updateHeartbeat(deviceId: string, lastSeenAt: string): Promise<void>;
  revokeDevice(deviceId: string, revokedAt: string): Promise<void>;
  replaceActiveDevices(params: {
    userId: string;
    platform: DevicePlatform;
    newDevice: DeviceRecord;
    revokedAt: string;
  }): Promise<{ replacedDeviceId: string | null }>;
}

/**
 * Manages device lifecycle: registration, heartbeats, current-device clock sync,
 * immediate revocation, and verified device replacement.
 */
export class DeviceService {
  constructor(
    private readonly repository: DeviceRepository,
    private readonly authRepository: AuthRepository,
    private readonly authService: AuthService,
    private readonly options: {
      audit?: AuditService;
      revocationHook?: SessionRevocationHook;
      approvalVerifier?: DeviceApprovalVerifier;
    } = {}
  ) {}

  async registerDevice(
    actor: AuthenticatedActor,
    input: RegisterDeviceInput
  ): Promise<DeviceMetadataResult> {
    if (input.platform === "android" && actor.role !== "primary") {
      throw new AuthorizationError("Only primary accounts may register an Android tracking device");
    }
    if (input.platform === "android") {
      const existingActive = await this.repository.findActiveByUserAndPlatform(
        actor.userId,
        "android"
      );
      if (existingActive) {
        throw new ConflictError(
          "An active Android device is already registered; use device replacement"
        );
      }
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const device: DeviceRecord = {
      id: generateUuidV7(nowMs),
      userId: actor.userId,
      deviceName: input.deviceName,
      platform: input.platform,
      pushToken: input.pushToken ?? null,
      devicePublicKey: input.devicePublicKey ?? null,
      registeredAt: nowIso,
      lastSeenAt: nowIso,
      status: "active",
      replacedByDeviceId: null,
      revokedAt: null
    };

    await this.repository.createDevice(device);
    if (actor.sessionId && actor.deviceId === null) {
      await this.repository.bindSessionDevice(actor.sessionId, device.id);
    }

    await this.options.audit?.record({
      actorId: actor.userId,
      action: "device.registered",
      resourceType: "device",
      resourceId: device.id,
      metadata: { platform: device.platform }
    });

    return {
      id: device.id,
      userId: device.userId,
      deviceName: device.deviceName,
      platform: device.platform,
      status: device.status,
      lastSeenAt: device.lastSeenAt,
      serverTimeMs: nowMs
    };
  }

  async getCurrentDevice(actor: AuthenticatedActor): Promise<DeviceMetadataResult> {
    if (!actor.deviceId) {
      throw new NotFoundError("Current session is not bound to a registered device");
    }

    const device = await this.repository.findById(actor.deviceId);
    if (!device || device.userId !== actor.userId) {
      throw new NotFoundError("Registered device not found");
    }
    if (device.status !== "active") {
      throw new AuthorizationError("Device is no longer active");
    }

    return {
      id: device.id,
      userId: device.userId,
      deviceName: device.deviceName,
      platform: device.platform,
      status: device.status,
      lastSeenAt: device.lastSeenAt,
      serverTimeMs: Date.now()
    };
  }

  async recordHeartbeat(
    actor: AuthenticatedActor,
    deviceId: string,
    _observedAt: string
  ): Promise<void> {
    const device = await this.repository.findById(deviceId);
    if (!device) {
      throw new NotFoundError("Device not found");
    }
    if (device.userId !== actor.userId) {
      await this.options.audit?.record({
        actorId: actor.userId,
        action: "access.denied",
        resourceType: "device_heartbeat",
        resourceId: deviceId,
        metadata: { reason: "not_owner" }
      });
      throw new AuthorizationError("Cannot record heartbeat for another user's device");
    }
    if (device.status !== "active") {
      throw new AuthorizationError("Cannot record heartbeat for inactive device");
    }
    if (actor.deviceId && actor.deviceId !== deviceId) {
      throw new AuthorizationError("Session is bound to a different device");
    }

    await this.repository.updateHeartbeat(deviceId, new Date().toISOString());
  }

  async revokeDevice(actor: AuthenticatedActor, deviceId: string): Promise<void> {
    const device = await this.repository.findById(deviceId);
    if (!device) {
      throw new NotFoundError("Device not found");
    }
    if (device.userId !== actor.userId) {
      await this.options.audit?.record({
        actorId: actor.userId,
        action: "access.denied",
        resourceType: "device_revocation",
        resourceId: deviceId,
        metadata: { reason: "not_owner" }
      });
      throw new AuthorizationError("Cannot revoke another user's device");
    }

    const nowIso = new Date().toISOString();
    if (device.status === "active") {
      await this.repository.revokeDevice(deviceId, nowIso);
    }
    await this.authRepository.revokeSessionsForDevice(deviceId, nowIso);
    await this.options.revocationHook?.onSessionsRevoked({
      userId: actor.userId,
      deviceId
    });

    await this.options.audit?.record({
      actorId: actor.userId,
      action: "device.revoked",
      resourceType: "device",
      resourceId: deviceId,
      metadata: { platform: device.platform }
    });
  }

  /**
   * Replaces an active device only after verifying password authentication AND
   * either a single-use recovery code or an explicit approval step.
   */
  async replaceDevice(
    actor: AuthenticatedActor,
    input: ReplaceDeviceInput
  ): Promise<{
    device: DeviceMetadataResult;
    tokens: AuthTokenPairResult;
    replacedDeviceId: string | null;
  }> {
    if (input.platform === "android" && actor.role !== "primary") {
      throw new AuthorizationError("Only primary accounts may replace an Android tracking device");
    }
    if (!input.recoveryCode && !input.approvalCode) {
      throw new ValidationDomainError("Device replacement requires a recoveryCode or approvalCode");
    }

    let stepVerified = false;
    let verificationMethod = "none";

    if (input.recoveryCode) {
      stepVerified = await this.authService.verifyUserPasswordAndRecoveryCode(
        actor.userId,
        input.password,
        input.recoveryCode
      );
      verificationMethod = "recovery_code";
    } else if (input.approvalCode) {
      const passwordOk = await this.authService.verifyUserPassword(actor.userId, input.password);
      if (passwordOk && this.options.approvalVerifier) {
        stepVerified = await this.options.approvalVerifier.verifyApprovalCode(
          actor.userId,
          input.approvalCode
        );
      }
      verificationMethod = "approval_code";
    }

    if (!stepVerified) {
      await this.options.audit?.record({
        actorId: actor.userId,
        action: "device.replace_failed",
        resourceType: "device",
        resourceId: actor.deviceId ?? actor.userId,
        metadata: { verificationMethod }
      });
      throw new AuthenticationError(
        "Device replacement requires valid password and recovery or approval verification"
      );
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const newDevice: DeviceRecord = {
      id: generateUuidV7(nowMs),
      userId: actor.userId,
      deviceName: input.newDeviceName,
      platform: input.platform,
      pushToken: input.pushToken ?? null,
      devicePublicKey: input.devicePublicKey ?? null,
      registeredAt: nowIso,
      lastSeenAt: nowIso,
      status: "active",
      replacedByDeviceId: null,
      revokedAt: null
    };

    const { replacedDeviceId } = await this.repository.replaceActiveDevices({
      userId: actor.userId,
      platform: input.platform,
      newDevice,
      revokedAt: nowIso
    });

    if (replacedDeviceId) {
      await this.authRepository.revokeSessionsForDevice(replacedDeviceId, nowIso);
      await this.options.revocationHook?.onSessionsRevoked({
        userId: actor.userId,
        deviceId: replacedDeviceId
      });
    }

    const issued = await this.authService.issueSessionTokens(
      actor.userId,
      actor.role,
      newDevice.id
    );

    await this.options.audit?.record({
      actorId: actor.userId,
      action: "device.replaced",
      resourceType: "device",
      resourceId: newDevice.id,
      metadata: {
        replacedDeviceId,
        platform: newDevice.platform,
        verificationMethod
      }
    });

    return {
      device: {
        id: newDevice.id,
        userId: newDevice.userId,
        deviceName: newDevice.deviceName,
        platform: newDevice.platform,
        status: newDevice.status,
        lastSeenAt: newDevice.lastSeenAt,
        serverTimeMs: nowMs
      },
      tokens: issued.tokens,
      replacedDeviceId
    };
  }
}
