import webpush from "web-push";
import type { ContactsRepository } from "@kavach/contacts";
import type { NotificationRepository, NotificationHistoryRecord } from "../storage/types.js";
import type { SseHub } from "../stream/sse-hub.js";

export interface WebPushConfig {
  publicKey?: string;
  privateKey?: string;
  subject: string;
}

export class NotificationDeliveryService {
  private readonly configured: boolean;
  private running = false;

  constructor(
    private readonly repository: NotificationRepository,
    private readonly contacts: ContactsRepository,
    private readonly sseHub: Pick<SseHub, "publishNotification">,
    private readonly config: WebPushConfig
  ) {
    this.configured = Boolean(config.publicKey && config.privateKey);
    if (config.publicKey && config.privateKey) {
      webpush.setVapidDetails(config.subject, config.publicKey, config.privateKey);
    }
  }

  get vapidPublicKey(): string | null {
    return this.config.publicKey ?? null;
  }

  async createEvent(params: {
    id: string;
    eventKey: string;
    primaryUserId: string;
    journeyId: string | null;
    eventType: string;
    payload: Record<string, unknown>;
    createdAt: string;
  }): Promise<{ event: NotificationHistoryRecord; inserted: boolean }> {
    const contact = await this.contacts.findActiveByPrimaryUser(params.primaryUserId);
    const permitted = Boolean(contact?.contactUserId && contact.permissionScope.emergencyAlerts);
    const acknowledged =
      permitted && params.journeyId
        ? await this.repository.hasContactAcknowledged(params.primaryUserId, params.journeyId)
        : false;
    const initialStatus = acknowledged ? "acknowledged" : permitted ? "queued" : "failed";
    const result = await this.repository.createNotification({
      ...params,
      contactUserId: permitted ? (contact?.contactUserId ?? null) : null,
      status: initialStatus,
      nextAttemptAt: params.createdAt,
      createdAt: params.createdAt
    });
    if (result.inserted && !acknowledged && permitted) {
      await this.deliverOne(result.record);
    } else if (result.inserted && !permitted) {
      await this.repository.markNotificationAttempt({
        id: result.record.id,
        status: "failed",
        attempts: 0,
        attemptedAt: params.createdAt,
        nextAttemptAt: new Date(Date.parse(params.createdAt) + MAX_RETRY_WAIT_MS).toISOString(),
        failureReason: "no_active_authorized_trusted_contact"
      });
    }
    const current =
      (await this.repository.listNotifications(params.primaryUserId, 100)).find(
        (item) => item.id === result.record.id
      ) ?? result.record;
    await this.publish(params.primaryUserId, current);
    return { event: current, inserted: result.inserted };
  }

  async acknowledge(params: {
    actorUserId: string;
    primaryUserId: string;
    journeyId: string;
  }): Promise<void> {
    await this.repository.acknowledgeContact(
      params.primaryUserId,
      params.actorUserId,
      params.journeyId,
      new Date().toISOString()
    );
    const events = await this.repository.listNotifications(params.primaryUserId, 100);
    for (const event of events) {
      if (event.journeyId === params.journeyId) await this.publish(params.primaryUserId, event);
    }
  }

  async list(primaryUserId: string, limit = 50): Promise<NotificationHistoryRecord[]> {
    return this.repository.listNotifications(primaryUserId, Math.max(1, Math.min(100, limit)));
  }

  async retryDue(now = new Date()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const due = await this.repository.listPendingNotifications(now.toISOString(), 50);
      let processed = 0;
      for (const event of due) {
        if (event.attempts >= MAX_ATTEMPTS) {
          await this.repository.markNotificationAttempt({
            id: event.id,
            status: "failed",
            attempts: event.attempts,
            attemptedAt: now.toISOString(),
            nextAttemptAt: new Date(now.getTime() + MAX_RETRY_WAIT_MS).toISOString(),
            failureReason: event.failureReason ?? "retry_limit_reached"
          });
          continue;
        }
        await this.deliverOne(event, now);
        processed += 1;
      }
      return processed;
    } finally {
      this.running = false;
    }
  }

  private async deliverOne(event: NotificationHistoryRecord, now = new Date()): Promise<void> {
    const contactUserId = event.contactUserId;
    if (!contactUserId || !event.journeyId) {
      await this.repository.markNotificationAttempt({
        id: event.id,
        status: "failed",
        attempts: event.attempts,
        attemptedAt: now.toISOString(),
        nextAttemptAt: new Date(now.getTime() + MAX_RETRY_WAIT_MS).toISOString(),
        failureReason: event.failureReason ?? "no_active_authorized_trusted_contact"
      });
      return;
    }
    if (await this.repository.hasContactAcknowledged(event.primaryUserId, event.journeyId)) {
      await this.repository.markNotificationAttempt({
        id: event.id,
        status: "acknowledged",
        attempts: event.attempts,
        attemptedAt: now.toISOString(),
        nextAttemptAt: now.toISOString()
      });
      return;
    }

    const attempts = event.attempts + 1;
    await this.repository.markNotificationAttempt({
      id: event.id,
      status: "sending",
      attempts,
      attemptedAt: now.toISOString(),
      nextAttemptAt: now.toISOString()
    });
    let failureReason: string | null = null;
    let accepted = false;
    if (!this.configured) {
      failureReason = "web_push_vapid_not_configured";
    } else {
      const subscriptions = await this.repository.listPushSubscriptions(contactUserId);
      if (subscriptions.length === 0) {
        failureReason = "no_active_web_push_subscription";
      } else {
        const outcomes = await Promise.allSettled(
          subscriptions.map(async (subscription) => {
            try {
              await webpush.sendNotification(
                {
                  endpoint: subscription.endpoint,
                  keys: { p256dh: subscription.p256dhKey, auth: subscription.authKey }
                },
                JSON.stringify({
                  title: event.payload.title ?? "KAVACH safety update",
                  body: event.payload.body ?? "A KAVACH journey update is available.",
                  eventKey: event.eventKey,
                  journeyId: event.journeyId,
                  eventType: event.eventType
                }),
                { TTL: 3_600, urgency: "high" }
              );
              return true;
            } catch (error) {
              const statusCode =
                typeof error === "object" && error !== null && "statusCode" in error
                  ? Number((error as { statusCode?: unknown }).statusCode)
                  : 0;
              if (statusCode === 404 || statusCode === 410) {
                await this.repository.revokePushSubscription(contactUserId, subscription.endpoint);
              }
              throw error;
            }
          })
        );
        accepted = outcomes.some((outcome) => outcome.status === "fulfilled");
        if (!accepted) failureReason = "all_web_push_endpoints_failed";
      }
    }

    const sentAt = now.toISOString();
    const nextAttemptAt = accepted
      ? sentAt
      : new Date(now.getTime() + retryDelayMs(attempts)).toISOString();
    await this.repository.markNotificationAttempt({
      id: event.id,
      status: accepted ? "sent" : "failed",
      attempts,
      attemptedAt: sentAt,
      nextAttemptAt,
      failureReason
    });
    const updated = (await this.repository.listNotifications(event.primaryUserId, 100)).find(
      (item) => item.id === event.id
    );
    await this.publish(
      event.primaryUserId,
      updated ?? { ...event, attempts, status: accepted ? "sent" : "failed", failureReason }
    );
  }

  private async publish(primaryUserId: string, event: NotificationHistoryRecord): Promise<void> {
    await this.sseHub.publishNotification(primaryUserId, {
      id: event.id,
      eventKey: event.eventKey,
      journeyId: event.journeyId,
      eventType: event.eventType,
      status: event.status,
      title: event.payload.title ?? "KAVACH safety update",
      body: event.payload.body ?? "A KAVACH journey update is available.",
      createdAt: event.createdAt,
      sentAt: event.sentAt,
      acknowledgedAt: event.acknowledgedAt,
      failureReason: event.failureReason
    });
  }
}

function retryDelayMs(attempt: number): number {
  const delays = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 6 * 60 * 60_000];
  return delays[Math.min(Math.max(0, attempt - 1), delays.length - 1)] ?? MAX_RETRY_WAIT_MS;
}

const MAX_ATTEMPTS = 5;
const MAX_RETRY_WAIT_MS = 6 * 60 * 60_000;
