import {
  AuthorizationError,
  NotFoundError,
  type AuthenticatedActor,
  type AuthorizationGuard,
  type DeviceStatusLookup
} from "@kavach/auth";
import type { DeviceHealthSnapshot } from "@kavach/shared-types";

export const MODULE_ID = "internal/health" as const;

export interface ServiceLiveness {
  status: "ok";
  service: "kavach-api";
  timestamp: string;
}

export function buildServiceLiveness(now: Date = new Date()): ServiceLiveness {
  return {
    status: "ok",
    service: "kavach-api",
    timestamp: now.toISOString()
  };
}

export interface HealthEventHook {
  onHealthUpdated(subjectUserId: string, snapshot: DeviceHealthSnapshot): Promise<void>;
}

export interface HealthSubjectResolver {
  findPrimaryUserForContact(contactUserId: string): Promise<string | null>;
}

export interface DeviceHealthRepository {
  insertHeartbeatIdempotent(snapshot: DeviceHealthSnapshot): Promise<boolean>;
  findLatestByUser(userId: string): Promise<DeviceHealthSnapshot | null>;
}

/**
 * Coordinates primary device health ingestion and central-policy authorized reads.
 */
export class DeviceHealthService {
  constructor(
    private readonly repository: DeviceHealthRepository,
    private readonly authGuard: AuthorizationGuard,
    private readonly deviceLookup: DeviceStatusLookup,
    private readonly subjectResolver: HealthSubjectResolver,
    private readonly eventHook?: HealthEventHook
  ) {}

  async recordHeartbeat(actor: AuthenticatedActor, snapshot: DeviceHealthSnapshot): Promise<void> {
    if (actor.role !== "primary") {
      throw new AuthorizationError("Only primary devices may report device health");
    }
    if (actor.deviceId && actor.deviceId !== snapshot.deviceId) {
      throw new AuthorizationError("Health snapshot deviceId does not match authenticated session");
    }

    const device = await this.deviceLookup.findDeviceOwnership(snapshot.deviceId);
    if (!device || device.userId !== actor.userId || device.status !== "active") {
      throw new AuthorizationError("Target device is not active for authenticated user");
    }

    const inserted = await this.repository.insertHeartbeatIdempotent(snapshot);
    if (inserted) {
      await this.eventHook?.onHealthUpdated(actor.userId, snapshot);
    }
  }

  async getLatest(
    actor: AuthenticatedActor,
    requestedSubjectUserId?: string
  ): Promise<DeviceHealthSnapshot> {
    let subjectUserId = requestedSubjectUserId;
    if (!subjectUserId) {
      if (actor.role === "primary") {
        subjectUserId = actor.userId;
      } else {
        const linked = await this.subjectResolver.findPrimaryUserForContact(actor.userId);
        if (!linked) {
          throw new AuthorizationError("No active trusted-contact relationship found");
        }
        subjectUserId = linked;
      }
    }

    await this.authGuard.requireCanView(actor, subjectUserId, "deviceHealth", "device_health");

    const latest = await this.repository.findLatestByUser(subjectUserId);
    if (!latest) {
      throw new NotFoundError("No device health snapshot found");
    }
    return latest;
  }
}
