import { AuthorizationError, ConflictError, NotFoundError } from "@kavach/auth";
import { generateUuidV7 } from "@kavach/shared-types";

export const MODULE_ID = "internal/emergency" as const;

export interface ModuleDescriptor {
  readonly id: typeof MODULE_ID;
  readonly description: string;
  readonly phaseStatus: "implemented";
}

export const descriptor: ModuleDescriptor = {
  id: MODULE_ID,
  description: "Idempotent emergency SOS lifecycle, channel status, and resolution",
  phaseStatus: "implemented"
};

export type EmergencyLifecycleStatus = "active" | "acknowledged" | "cancelled" | "resolved";
export type EmergencyChannelStatus =
  "created" | "queued" | "sending" | "sent" | "delivered" | "failed" | "acknowledged";
export type EmergencyEventType =
  "sos" | "delay_escalation" | "battery_critical" | "sensor_unavailable";

export interface EmergencyChannelState {
  id: string;
  channel: "sms" | "web_push" | "sse";
  recipient: string;
  status: EmergencyChannelStatus;
  attempts: number;
  updatedAt: string;
  failureReason: string | null;
}

export interface EmergencyTimelineEntry {
  id: string;
  type: string;
  actorUserId: string | null;
  status: EmergencyLifecycleStatus | EmergencyChannelStatus;
  createdAt: string;
  detail: Record<string, unknown>;
}

export interface EmergencyEventRecord {
  id: string;
  userId: string;
  deviceId: string;
  journeyId: string | null;
  eventType: EmergencyEventType;
  status: EmergencyLifecycleStatus;
  testMode: boolean;
  version: number;
  payload: Record<string, unknown>;
  channels: EmergencyChannelState[];
  timeline: EmergencyTimelineEntry[];
  activatedAt: string;
  acknowledgedAt: string | null;
  cancelledAt: string | null;
  resolvedAt: string | null;
  updatedAt: string;
}

export interface EmergencyCreateInput {
  id: string;
  deviceId: string;
  journeyId: string | null;
  eventType: EmergencyEventType;
  testMode: boolean;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface EmergencyActor {
  userId: string;
  role: "primary" | "trusted_contact";
}

export interface EmergencyAuthorization {
  requireCanView(
    actor: EmergencyActor,
    subjectUserId: string,
    scope: "emergencyAlerts",
    resourceType?: string
  ): Promise<void>;
}

export interface EmergencyDeviceLookup {
  findDeviceOwnership(deviceId: string): Promise<{
    id: string;
    userId: string;
    status: "active" | "revoked" | "replaced";
  } | null>;
}

export interface EmergencyRepository {
  createEmergency(
    input: EmergencyEventRecord
  ): Promise<{ event: EmergencyEventRecord; inserted: boolean }>;
  getEmergency(id: string): Promise<EmergencyEventRecord | null>;
  listEmergencies(primaryUserId: string, limit: number): Promise<EmergencyEventRecord[]>;
  transitionEmergency(params: {
    id: string;
    expectedVersion: number;
    status: "cancelled" | "resolved";
    actorUserId: string;
    createdAt: string;
  }): Promise<EmergencyEventRecord | null>;
  acknowledgeEmergency(params: {
    id: string;
    actorUserId: string;
    createdAt: string;
  }): Promise<EmergencyEventRecord | null>;
  updateEmergencyChannel(params: {
    id: string;
    channel: EmergencyChannelState["channel"];
    recipient: string;
    status: EmergencyChannelStatus;
    attempts: number;
    updatedAt: string;
    failureReason?: string | null;
  }): Promise<void>;
}

function isTerminal(status: EmergencyLifecycleStatus): boolean {
  return status === "cancelled" || status === "resolved";
}

/**
 * Every public operation passes through the same trusted-contact policy used by location,
 * health, and stream reads. There is no emergency-only authorization shortcut.
 */
export class EmergencyService {
  constructor(
    private readonly repository: EmergencyRepository,
    private readonly authorization: EmergencyAuthorization,
    private readonly deviceLookup?: EmergencyDeviceLookup
  ) {}

  async create(
    actor: EmergencyActor,
    input: EmergencyCreateInput
  ): Promise<{
    event: EmergencyEventRecord;
    inserted: boolean;
  }> {
    if (actor.role !== "primary") {
      throw new AuthorizationError("Only the primary user can create an emergency event");
    }
    if (this.deviceLookup) {
      const device = await this.deviceLookup.findDeviceOwnership(input.deviceId);
      if (!device || device.userId !== actor.userId || device.status !== "active") {
        throw new AuthorizationError("Emergency device is not active for this primary user");
      }
    }
    const createdAt = new Date(input.createdAt).toISOString();
    const initial: EmergencyEventRecord = {
      id: input.id,
      userId: actor.userId,
      deviceId: input.deviceId,
      journeyId: input.journeyId ?? null,
      eventType: input.eventType,
      status: "active",
      testMode: input.testMode,
      version: 1,
      payload: input.payload,
      channels: [],
      timeline: [
        {
          id: generateUuidV7(Date.parse(createdAt)),
          type: input.testMode ? "test_sos_created" : "emergency_created",
          actorUserId: actor.userId,
          status: "active",
          createdAt,
          detail: { testMode: input.testMode }
        }
      ],
      activatedAt: createdAt,
      acknowledgedAt: null,
      cancelledAt: null,
      resolvedAt: null,
      updatedAt: createdAt
    };
    return this.repository.createEmergency(initial);
  }

  async list(
    actor: EmergencyActor,
    primaryUserId: string,
    limit = 50
  ): Promise<EmergencyEventRecord[]> {
    await this.authorization.requireCanView(
      actor,
      primaryUserId,
      "emergencyAlerts",
      "emergency_history"
    );
    return this.repository.listEmergencies(primaryUserId, Math.max(1, Math.min(100, limit)));
  }

  async get(actor: EmergencyActor, id: string): Promise<EmergencyEventRecord> {
    const event = await this.repository.getEmergency(id);
    if (!event) throw new NotFoundError("Emergency event was not found");
    await this.authorization.requireCanView(
      actor,
      event.userId,
      "emergencyAlerts",
      "emergency_event"
    );
    return event;
  }

  async acknowledge(actor: EmergencyActor, id: string): Promise<EmergencyEventRecord> {
    if (actor.role !== "trusted_contact") {
      throw new AuthorizationError("Only a trusted contact can acknowledge an emergency");
    }
    const event = await this.get(actor, id);
    if (event.acknowledgedAt) return event;
    const updated = await this.repository.acknowledgeEmergency({
      id,
      actorUserId: actor.userId,
      createdAt: new Date().toISOString()
    });
    return updated ?? event;
  }

  async cancel(actor: EmergencyActor, id: string): Promise<EmergencyEventRecord> {
    if (actor.role !== "primary") {
      throw new AuthorizationError("Only the primary user can cancel an emergency");
    }
    return this.transition(actor, id, "cancelled");
  }

  async resolve(actor: EmergencyActor, id: string): Promise<EmergencyEventRecord> {
    if (actor.role !== "primary") {
      throw new AuthorizationError("Only the primary user can resolve an emergency");
    }
    return this.transition(actor, id, "resolved");
  }

  async updateChannel(
    actor: EmergencyActor,
    params: Parameters<EmergencyRepository["updateEmergencyChannel"]>[0]
  ): Promise<EmergencyEventRecord> {
    const observedOnly: EmergencyChannelStatus[] = ["sent", "delivered", "failed", "acknowledged"];
    if (!observedOnly.includes(params.status)) {
      throw new ConflictError("Emergency channel status updates must be observed outcomes only");
    }
    const event = await this.get(actor, params.id);
    if (event.status === "cancelled" || event.status === "resolved") return event;
    await this.repository.updateEmergencyChannel(params);
    return (await this.repository.getEmergency(params.id)) ?? event;
  }

  private async transition(
    actor: EmergencyActor,
    id: string,
    target: "cancelled" | "resolved"
  ): Promise<EmergencyEventRecord> {
    const event = await this.get(actor, id);
    if (event.status === target || isTerminal(event.status)) return event;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const current = await this.repository.getEmergency(id);
      if (!current) throw new NotFoundError("Emergency event was not found");
      if (current.status === target || isTerminal(current.status)) return current;
      const updated = await this.repository.transitionEmergency({
        id,
        expectedVersion: current.version,
        status: target,
        actorUserId: actor.userId,
        createdAt: new Date().toISOString()
      });
      if (updated) return updated;
    }
    throw new ConflictError("Emergency event was updated concurrently; retry the transition");
  }
}

/** Lifecycle order is monotonic; terminal outcomes can never be overwritten by older sync. */
export function mergeEmergencyLifecycle(
  current: EmergencyLifecycleStatus,
  incoming: EmergencyLifecycleStatus
): EmergencyLifecycleStatus {
  if (current === "cancelled" || current === "resolved") return current;
  if (incoming === "cancelled" || incoming === "resolved") return incoming;
  if (current === "acknowledged" || incoming === "acknowledged") return "acknowledged";
  return "active";
}

export function isEmergencyChannelTransitionAllowed(
  current: EmergencyChannelStatus,
  incoming: EmergencyChannelStatus
): boolean {
  if (current === incoming) return true;
  if (current === "acknowledged") return false;
  if (incoming === "created" || incoming === "queued") return false;
  const rank: Record<EmergencyChannelStatus, number> = {
    created: 0,
    queued: 1,
    sending: 2,
    sent: 3,
    delivered: 4,
    failed: 4,
    acknowledged: 5
  };
  return rank[incoming] >= rank[current];
}

export function isEmergencyTerminal(status: EmergencyLifecycleStatus): boolean {
  return isTerminal(status);
}
