import type { ServerResponse } from "node:http";
import type { AccessScope, AuthenticatedActor, AuthorizationGuard } from "@kavach/auth";
import type { LocationResponseItem } from "@kavach/location";
import type {
  DeviceHealthSnapshot,
  JourneySummary,
  PresenceSnapshot,
  SseEventType
} from "@kavach/shared-types";

export interface EmergencySseEventRecord {
  id: string;
  status: string;
  testMode: boolean;
  updatedAt: string;
}

interface BufferedSseEvent {
  seq: number;
  event: SseEventType;
  requiredScope: AccessScope | null;
  data: unknown;
}

interface QueuedClientFrame {
  seq: number;
  event: string;
  data: unknown;
  critical: boolean;
}

export interface SseClient {
  id: string;
  actor: AuthenticatedActor;
  subjectUserId: string;
  res: ServerResponse;
  heartbeatTimer: ReturnType<typeof setInterval>;
  backpressured: boolean;
  pendingQueue: QueuedClientFrame[];
  droppedFrames: number;
}

/**
 * In-process SSE stream registry enforcing:
 * - `canView` authorization on connect, replay, and broadcast
 * - Bounded per-subject ring buffer for `Last-Event-ID` resume
 * - Backpressure drain queue with non-critical location/heartbeat shedding
 * - Immediate stream termination upon contact, session, or device revocation
 */
export class SseHub {
  private readonly clients = new Map<string, SseClient>();
  private readonly historyBySubject = new Map<string, BufferedSseEvent[]>();
  private eventSeq = 0;

  constructor(
    private readonly authGuard: AuthorizationGuard,
    private readonly maxHistoryPerSubject = 100,
    private readonly maxClientQueueSize = 32
  ) {}

  register(
    client: Omit<SseClient, "heartbeatTimer" | "backpressured" | "pendingQueue" | "droppedFrames">,
    heartbeatIntervalMs = 25_000
  ): SseClient {
    const heartbeatTimer = setInterval(() => {
      void this.handleHeartbeatTick(client.id);
    }, heartbeatIntervalMs);

    const registered: SseClient = {
      ...client,
      heartbeatTimer,
      backpressured: false,
      pendingQueue: [],
      droppedFrames: 0
    };
    this.clients.set(client.id, registered);

    client.res.on("drain", () => {
      this.flushClientQueue(registered);
    });
    client.res.on("close", () => {
      this.unregister(client.id);
    });

    return registered;
  }

  async replayMissedEvents(client: SseClient, lastEventId: number): Promise<number> {
    if (!Number.isFinite(lastEventId) || lastEventId < 0) return 0;
    const history = this.historyBySubject.get(client.subjectUserId);
    if (!history || history.length === 0) return 0;

    let replayed = 0;
    for (const item of history) {
      if (item.seq <= lastEventId) continue;
      if (item.requiredScope) {
        const allowed = await this.authGuard.canActorView(
          client.actor,
          client.subjectUserId,
          item.requiredScope
        );
        if (!allowed) continue;
      }
      this.enqueueOrWrite(client, {
        seq: item.seq,
        event: item.event,
        data: item.data,
        critical: item.event === "emergency.updated"
      });
      replayed += 1;
    }
    return replayed;
  }

  unregister(clientId: string): void {
    const existing = this.clients.get(clientId);
    if (!existing) return;
    clearInterval(existing.heartbeatTimer);
    existing.pendingQueue.length = 0;
    this.clients.delete(clientId);
  }

  getActiveClientCount(): number {
    return this.clients.size;
  }

  getClientStats(clientId: string): { pending: number; droppedFrames: number } | null {
    const client = this.clients.get(clientId);
    if (!client) return null;
    return { pending: client.pendingQueue.length, droppedFrames: client.droppedFrames };
  }

  async publishLocation(subjectUserId: string, location: LocationResponseItem): Promise<void> {
    const seq = this.recordHistory(subjectUserId, "location.updated", "liveLocation", location);
    await this.broadcast(subjectUserId, "liveLocation", {
      seq,
      event: "location.updated",
      data: location,
      critical: false
    });
  }

  async publishHealth(subjectUserId: string, snapshot: DeviceHealthSnapshot): Promise<void> {
    const seq = this.recordHistory(subjectUserId, "health.updated", "deviceHealth", snapshot);
    await this.broadcast(subjectUserId, "deviceHealth", {
      seq,
      event: "health.updated",
      data: snapshot,
      critical: false
    });
  }

  async publishPresence(subjectUserId: string, presence: PresenceSnapshot): Promise<void> {
    const seq = this.recordHistory(subjectUserId, "presence.updated", "liveLocation", presence);
    await this.broadcast(subjectUserId, "liveLocation", {
      seq,
      event: "presence.updated",
      data: presence,
      critical: false
    });
  }

  async publishJourneyPlaceholder(
    subjectUserId: string,
    payload: { journeyId: string | null; status: string; note: string }
  ): Promise<void> {
    const seq = this.recordHistory(subjectUserId, "journey.updated", "journeyStatus", payload);
    await this.broadcast(subjectUserId, "journeyStatus", {
      seq,
      event: "journey.updated",
      data: payload,
      critical: false
    });
  }

  async publishJourneyUpdated(subjectUserId: string, journey: JourneySummary): Promise<void> {
    const seq = this.recordHistory(subjectUserId, "journey.updated", "journeyStatus", journey);
    await this.broadcast(subjectUserId, "journeyStatus", {
      seq,
      event: "journey.updated",
      data: journey,
      critical: false
    });
  }

  async publishNotification(
    subjectUserId: string,
    payload: Record<string, unknown>
  ): Promise<void> {
    const seq = this.recordHistory(
      subjectUserId,
      "notification.updated",
      "emergencyAlerts",
      payload
    );
    await this.broadcast(subjectUserId, "emergencyAlerts", {
      seq,
      event: "notification.updated",
      data: payload,
      critical: true
    });
  }

  async publishEmergency(subjectUserId: string, event: EmergencySseEventRecord): Promise<void> {
    const payload = {
      emergencyId: event.id,
      status: event.status,
      testMode: event.testMode,
      updatedAt: event.updatedAt
    };
    const seq = this.recordHistory(subjectUserId, "emergency.updated", "emergencyAlerts", payload);
    await this.broadcast(subjectUserId, "emergencyAlerts", {
      seq,
      event: "emergency.updated",
      data: payload,
      critical: true
    });
  }

  async publishEmergencyPlaceholder(
    subjectUserId: string,
    payload: { emergencyId: string | null; status: string; note: string }
  ): Promise<void> {
    const seq = this.recordHistory(subjectUserId, "emergency.updated", "emergencyAlerts", payload);
    await this.broadcast(subjectUserId, "emergencyAlerts", {
      seq,
      event: "emergency.updated",
      data: payload,
      critical: true
    });
  }

  closeForRevokedContact(primaryUserId: string, contactUserId: string | null): void {
    for (const client of Array.from(this.clients.values())) {
      if (
        client.subjectUserId === primaryUserId &&
        (contactUserId === null || client.actor.userId === contactUserId)
      ) {
        this.terminateClient(client, "contact.revoked");
      }
    }
  }

  closeForRevokedSessions(event: {
    userId?: string;
    deviceId?: string | null;
    sessionId?: string;
  }): void {
    for (const client of Array.from(this.clients.values())) {
      const matchesSession = event.sessionId && client.actor.sessionId === event.sessionId;
      const matchesDevice = event.deviceId && client.actor.deviceId === event.deviceId;
      const matchesUser =
        event.userId && !event.deviceId && !event.sessionId && client.actor.userId === event.userId;

      if (matchesSession || matchesDevice || matchesUser) {
        this.terminateClient(client, "session.revoked");
      }
    }
  }

  closeAll(): void {
    for (const client of Array.from(this.clients.values())) {
      this.terminateClient(client, "server.shutdown");
    }
  }

  private async handleHeartbeatTick(clientId: string): Promise<void> {
    const client = this.clients.get(clientId);
    if (!client) return;
    const allowed = await this.authGuard.canActorView(
      client.actor,
      client.subjectUserId,
      "liveLocation"
    );
    if (!allowed) {
      this.terminateClient(client, "access.revoked");
      return;
    }
    this.eventSeq += 1;
    this.enqueueOrWrite(client, {
      seq: this.eventSeq,
      event: "heartbeat",
      data: { serverTimeMs: Date.now() },
      critical: false
    });
  }

  private recordHistory(
    subjectUserId: string,
    event: SseEventType,
    requiredScope: AccessScope | null,
    data: unknown
  ): number {
    this.eventSeq += 1;
    const seq = this.eventSeq;
    const list = this.historyBySubject.get(subjectUserId) ?? [];
    list.push({ seq, event, requiredScope, data });
    if (list.length > this.maxHistoryPerSubject) {
      list.splice(0, list.length - this.maxHistoryPerSubject);
    }
    this.historyBySubject.set(subjectUserId, list);
    return seq;
  }

  private async broadcast(
    subjectUserId: string,
    requiredScope: AccessScope,
    frame: QueuedClientFrame
  ): Promise<void> {
    for (const client of Array.from(this.clients.values())) {
      if (client.subjectUserId !== subjectUserId) continue;
      const allowed = await this.authGuard.canActorView(client.actor, subjectUserId, requiredScope);
      if (!allowed) {
        this.terminateClient(client, "access.revoked");
        continue;
      }
      this.enqueueOrWrite(client, frame);
    }
  }

  private enqueueOrWrite(client: SseClient, frame: QueuedClientFrame): void {
    if (client.res.writableEnded) return;
    if (client.backpressured || client.pendingQueue.length > 0) {
      if (client.pendingQueue.length >= this.maxClientQueueSize) {
        const droppableIndex = client.pendingQueue.findIndex((f) => !f.critical);
        if (droppableIndex >= 0) {
          client.pendingQueue.splice(droppableIndex, 1);
          client.droppedFrames += 1;
        } else if (!frame.critical) {
          client.droppedFrames += 1;
          return;
        }
      }
      client.pendingQueue.push(frame);
      return;
    }

    const ok = this.writeRawFrame(client.res, frame.seq, frame.event, frame.data);
    if (!ok) {
      client.backpressured = true;
    }
  }

  private flushClientQueue(client: SseClient): void {
    client.backpressured = false;
    while (client.pendingQueue.length > 0 && !client.res.writableEnded) {
      const next = client.pendingQueue.shift();
      if (!next) break;
      const ok = this.writeRawFrame(client.res, next.seq, next.event, next.data);
      if (!ok) {
        client.backpressured = true;
        break;
      }
    }
  }

  private terminateClient(client: SseClient, reason: string): void {
    this.unregister(client.id);
    if (!client.res.writableEnded) {
      this.eventSeq += 1;
      this.writeRawFrame(client.res, this.eventSeq, "revoked", {
        reason,
        timestamp: new Date().toISOString()
      });
      client.res.end();
    }
  }

  private writeRawFrame(res: ServerResponse, seq: number, event: string, data: unknown): boolean {
    if (res.writableEnded) return true;
    return res.write(`id: ${seq}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }
}
