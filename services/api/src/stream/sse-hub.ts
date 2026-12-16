import type { ServerResponse } from "node:http";
import type { AuthenticatedActor, AuthorizationGuard } from "@kavach/auth";
import type { DeviceHealthSnapshot, SseEventType } from "@kavach/shared-types";
import type { LocationResponseItem } from "@kavach/location";

export interface SseClient {
  id: string;
  actor: AuthenticatedActor;
  subjectUserId: string;
  res: ServerResponse;
  heartbeatTimer: ReturnType<typeof setInterval>;
}

/**
 * In-process SSE stream registry enforcing `canView` authorization on connect and broadcast,
 * and immediately terminating streams upon trusted-contact, session, or device revocation.
 */
export class SseHub {
  private readonly clients = new Map<string, SseClient>();
  private eventSeq = 0;

  constructor(private readonly authGuard: AuthorizationGuard) {}

  register(client: Omit<SseClient, "heartbeatTimer">, heartbeatIntervalMs = 25_000): SseClient {
    const heartbeatTimer = setInterval(() => {
      this.writeFrame(client.res, "heartbeat", { serverTimeMs: Date.now() });
    }, heartbeatIntervalMs);

    const registered: SseClient = { ...client, heartbeatTimer };
    this.clients.set(client.id, registered);

    client.res.on("close", () => {
      this.unregister(client.id);
    });

    return registered;
  }

  unregister(clientId: string): void {
    const existing = this.clients.get(clientId);
    if (!existing) return;
    clearInterval(existing.heartbeatTimer);
    this.clients.delete(clientId);
  }

  getActiveClientCount(): number {
    return this.clients.size;
  }

  async publishLocation(subjectUserId: string, location: LocationResponseItem): Promise<void> {
    for (const client of Array.from(this.clients.values())) {
      if (client.subjectUserId !== subjectUserId) continue;
      const allowed = await this.authGuard.canActorView(
        client.actor,
        subjectUserId,
        "liveLocation"
      );
      if (!allowed) {
        this.terminateClient(client, "access.revoked");
        continue;
      }
      this.writeFrame(client.res, "location.updated", location);
    }
  }

  async publishHealth(subjectUserId: string, snapshot: DeviceHealthSnapshot): Promise<void> {
    for (const client of Array.from(this.clients.values())) {
      if (client.subjectUserId !== subjectUserId) continue;
      const allowed = await this.authGuard.canActorView(
        client.actor,
        subjectUserId,
        "deviceHealth"
      );
      if (!allowed) {
        this.terminateClient(client, "access.revoked");
        continue;
      }
      this.writeFrame(client.res, "health.updated", snapshot);
    }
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

  private terminateClient(client: SseClient, reason: string): void {
    this.unregister(client.id);
    if (!client.res.writableEnded) {
      this.writeRawEvent(client.res, "revoked", { reason, timestamp: new Date().toISOString() });
      client.res.end();
    }
  }

  private writeFrame(res: ServerResponse, event: SseEventType, data: unknown): void {
    this.writeRawEvent(res, event, data);
  }

  private writeRawEvent(res: ServerResponse, event: string, data: unknown): void {
    if (res.writableEnded) return;
    this.eventSeq += 1;
    res.write(`id: ${this.eventSeq}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }
}
