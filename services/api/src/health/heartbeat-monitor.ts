import { AuthorizationError, type AuthenticatedActor, type AuthorizationGuard } from "@kavach/auth";
import type { HealthSubjectResolver } from "@kavach/health";
import { generateUuidV7, type HeartbeatStatusSnapshot } from "@kavach/shared-types";
import { evaluateMissingHeartbeat } from "@kavach/synchronization";
import type { NotificationDeliveryService } from "../notifications/notification-service.js";
import type { HeartbeatMonitorRepository, UserSettingsRepository } from "../storage/types.js";

const DEFAULT_THRESHOLD_MS = 180_000;
const ALERT_COOLDOWN_MS = 180_000;

export class HeartbeatMonitorService {
  constructor(
    private readonly heartbeatRepo: HeartbeatMonitorRepository,
    private readonly settingsRepo: UserSettingsRepository,
    private readonly authGuard: AuthorizationGuard,
    private readonly subjectResolver: HealthSubjectResolver,
    private readonly notificationDelivery?: Pick<NotificationDeliveryService, "createEvent">
  ) {}

  async getHeartbeatStatus(
    actor: AuthenticatedActor,
    requestedSubjectUserId?: string,
    nowMs: number = Date.now()
  ): Promise<HeartbeatStatusSnapshot> {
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

    const [info, settings] = await Promise.all([
      this.heartbeatRepo.getSubjectHeartbeatInfo(subjectUserId),
      this.settingsRepo.getByUser(subjectUserId)
    ]);

    return evaluateMissingHeartbeat({
      subjectUserId,
      activeSharing: info.activeSharing,
      lastHeartbeatAtIso: info.lastHeartbeatAt,
      nowMs,
      thresholdMs: settings?.missingHeartbeatThresholdMs ?? DEFAULT_THRESHOLD_MS
    });
  }

  /**
   * Scans actively sharing primary users and triggers a trusted-contact alert when
   * their reporting window is overdue, without speculating on root cause.
   */
  async checkDueAlerts(nowMs: number = Date.now()): Promise<number> {
    const activeUsers = await this.heartbeatRepo.listActivePrimaryUsers();
    let alertsSent = 0;

    for (const user of activeUsers) {
      const settings = await this.settingsRepo.getByUser(user.userId);
      const thresholdMs = settings?.missingHeartbeatThresholdMs ?? DEFAULT_THRESHOLD_MS;
      const status = evaluateMissingHeartbeat({
        subjectUserId: user.userId,
        activeSharing: user.activeSharing,
        lastHeartbeatAtIso: user.lastHeartbeatAt,
        nowMs,
        thresholdMs
      });
      if (!status.overdue) continue;

      const cooldownSinceIso = new Date(nowMs - ALERT_COOLDOWN_MS).toISOString();
      const recentlyAlerted = await this.heartbeatRepo.hasRecentHeartbeatAlert(
        user.userId,
        cooldownSinceIso
      );
      if (recentlyAlerted) continue;

      const alertedAt = new Date(nowMs).toISOString();
      const elapsedMs = status.elapsedSinceHeartbeatMs ?? thresholdMs;
      await this.heartbeatRepo.recordHeartbeatAlert({
        id: generateUuidV7(nowMs),
        userId: user.userId,
        lastHeartbeatAt: status.lastHeartbeatAt,
        elapsedMs,
        thresholdMs,
        alertedAt
      });

      const windowBucket = Math.floor(nowMs / ALERT_COOLDOWN_MS);
      await this.notificationDelivery?.createEvent({
        id: generateUuidV7(nowMs),
        eventKey: `heartbeat.overdue:${user.userId}:${windowBucket}`,
        primaryUserId: user.userId,
        journeyId: null,
        eventType: "health.heartbeat_overdue",
        payload: {
          overdue: true,
          lastHeartbeatAt: status.lastHeartbeatAt,
          elapsedSinceHeartbeatMs: elapsedMs,
          thresholdMs,
          message: status.statusNote
        },
        createdAt: alertedAt
      });

      alertsSent += 1;
    }

    return alertsSent;
  }
}
