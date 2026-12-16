import { API_BASE_PATH } from "@kavach/contracts";
import { AuthorizationError } from "@kavach/auth";
import { generateUuidV7 } from "@kavach/shared-types";
import {
  notificationAcknowledgedResponseSchema,
  notificationAcknowledgementQuerySchema,
  notificationAcknowledgementResponseSchema,
  notificationAcknowledgeSchema,
  notificationEventCreateResponseSchema,
  notificationEventCreateSchema,
  notificationHistoryQuerySchema,
  notificationHistoryResponseSchema,
  webPushPublicKeySchema,
  webPushSubscriptionDeleteSchema,
  webPushSubscriptionResponseSchema,
  webPushSubscriptionSchema
} from "@kavach/validation";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { NotificationRepository } from "../storage/types.js";
import type { NotificationDeliveryService } from "../notifications/notification-service.js";
import { requireActor } from "./auth-guard.js";

export function registerNotificationRoutes(
  app: FastifyInstance,
  repository: NotificationRepository,
  delivery: NotificationDeliveryService,
  authenticate: preHandlerHookHandler
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/push/vapid-public-key`,
    preHandler: [authenticate],
    schema: { response: { 200: webPushPublicKeySchema } },
    handler: async () => ({ publicKey: delivery.vapidPublicKey })
  });

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/push/subscriptions`,
    preHandler: [authenticate],
    schema: {
      body: webPushSubscriptionSchema,
      response: { 201: webPushSubscriptionResponseSchema }
    },
    handler: async (request, reply) => {
      const actor = requireActor(request);
      if (actor.role !== "trusted_contact")
        throw new AuthorizationError(
          "Web Push subscriptions are for the trusted-contact dashboard"
        );
      const body = request.body;
      await repository.upsertPushSubscription({
        id: generateUuidV7(),
        userId: actor.userId,
        deviceId: actor.deviceId ?? null,
        endpoint: body.endpoint,
        p256dhKey: body.keys.p256dh,
        authKey: body.keys.auth,
        createdAt: new Date().toISOString()
      });
      return reply.code(201).send({ ok: true });
    }
  });

  typed.route({
    method: "DELETE",
    url: `${API_BASE_PATH}/push/subscriptions`,
    preHandler: [authenticate],
    schema: {
      body: webPushSubscriptionDeleteSchema,
      response: { 200: webPushSubscriptionResponseSchema }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      if (actor.role !== "trusted_contact")
        throw new AuthorizationError(
          "Only the trusted-contact account can revoke its push subscription"
        );
      await repository.revokePushSubscription(actor.userId, request.body.endpoint);
      return { ok: true as const };
    }
  });

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/notification-events`,
    preHandler: [authenticate],
    schema: {
      body: notificationEventCreateSchema,
      response: {
        200: notificationEventCreateResponseSchema,
        201: notificationEventCreateResponseSchema
      }
    },
    handler: async (request, reply) => {
      const actor = requireActor(request);
      if (actor.role !== "primary")
        throw new AuthorizationError(
          "Only the primary user can create journey notification events"
        );
      const body = request.body;
      const result = await delivery.createEvent({
        id: body.id,
        eventKey: body.eventKey,
        primaryUserId: actor.userId,
        journeyId: body.journeyId,
        eventType: body.eventType,
        payload: {
          title: body.title,
          body: body.body,
          context: body.context
        },
        createdAt: new Date(body.createdAt).toISOString()
      });
      return reply.code(result.inserted ? 201 : 200).send({
        id: result.event.id,
        eventKey: result.event.eventKey,
        status: result.event.status,
        duplicate: !result.inserted
      });
    }
  });

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/notification-events`,
    preHandler: [authenticate],
    schema: {
      querystring: notificationHistoryQuerySchema,
      response: { 200: notificationHistoryResponseSchema }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      const subject = request.query.subjectUserId ?? actor.userId;
      if (actor.role === "primary") {
        if (subject !== actor.userId)
          throw new AuthorizationError(
            "Primary accounts may only read their own notification history"
          );
      } else {
        await app.kavach.authGuard.requireCanView(
          actor,
          subject,
          "emergencyAlerts",
          "notification_history"
        );
      }
      return { notifications: await delivery.list(subject, request.query.limit) };
    }
  });

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/notification-events/acknowledgements`,
    preHandler: [authenticate],
    schema: {
      querystring: notificationAcknowledgementQuerySchema,
      response: { 200: notificationAcknowledgementResponseSchema }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      if (actor.role !== "primary")
        throw new AuthorizationError(
          "Only the primary account can read acknowledgement synchronization state"
        );
      return {
        acknowledged: await repository.hasContactAcknowledged(actor.userId, request.query.journeyId)
      };
    }
  });

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/notification-events/acknowledge`,
    preHandler: [authenticate],
    schema: {
      body: notificationAcknowledgeSchema,
      response: { 200: notificationAcknowledgedResponseSchema }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      if (actor.role !== "trusted_contact")
        throw new AuthorizationError("Only the trusted contact can acknowledge contact reminders");
      await app.kavach.authGuard.requireCanView(
        actor,
        request.body.subjectUserId,
        "emergencyAlerts",
        "notification_acknowledge"
      );
      await delivery.acknowledge({
        actorUserId: actor.userId,
        primaryUserId: request.body.subjectUserId,
        journeyId: request.body.journeyId
      });
      return { ok: true as const, safetyStatusChanged: false as const };
    }
  });
}
