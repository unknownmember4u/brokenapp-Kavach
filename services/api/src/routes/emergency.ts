import { API_BASE_PATH } from "@kavach/contracts";
import { AuthorizationError } from "@kavach/auth";
import type { EmergencyService } from "@kavach/emergency";
import {
  emergencyActionResponseSchema,
  emergencyChannelUpdateSchema,
  emergencyEventCreateResponseSchema,
  emergencyEventCreateSchema,
  emergencyEventIdParamsSchema,
  emergencyHistoryQuerySchema,
  emergencyHistoryResponseSchema,
  emergencyResolveSchema
} from "@kavach/validation";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { IdempotencyRepository } from "../storage/types.js";
import { requireActor } from "./auth-guard.js";
import { withIdempotency } from "./idempotency.js";

export function registerEmergencyRoutes(
  app: FastifyInstance,
  emergencyService: EmergencyService,
  idempotencyRepo: IdempotencyRepository,
  authenticate: preHandlerHookHandler
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/emergency/events`,
    preHandler: [authenticate],
    schema: {
      body: emergencyEventCreateSchema,
      response: {
        200: emergencyEventCreateResponseSchema,
        201: emergencyEventCreateResponseSchema
      }
    },
    handler: async (request, reply) => {
      const actor = requireActor(request);
      if (actor.role !== "primary") {
        throw new AuthorizationError("Only the primary user can create an emergency event");
      }
      return withIdempotency(request, reply, idempotencyRepo, actor.userId, async () => {
        const result = await emergencyService.create(actor, {
          id: request.body.id,
          deviceId: request.body.deviceId,
          journeyId: request.body.journeyId ?? null,
          eventType: request.body.eventType,
          testMode: request.body.testMode,
          payload: request.body.payload ?? {},
          createdAt: new Date(request.body.activatedAt).toISOString()
        });
        await app.kavach.sseHub.publishEmergency(actor.userId, result.event);
        return {
          status: result.inserted ? 201 : 200,
          body: {
            event: result.event,
            duplicate: !result.inserted
          }
        };
      });
    }
  });

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/emergency/events`,
    preHandler: [authenticate],
    schema: {
      querystring: emergencyHistoryQuerySchema,
      response: { 200: emergencyHistoryResponseSchema }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      const subjectUserId = request.query.subjectUserId ?? actor.userId;
      await app.kavach.authGuard.requireCanView(
        actor,
        subjectUserId,
        "emergencyAlerts",
        "emergency_history"
      );
      const events = await emergencyService.list(actor, subjectUserId, request.query.limit);
      return { events };
    }
  });

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/emergency/events/:id`,
    preHandler: [authenticate],
    schema: {
      params: emergencyEventIdParamsSchema,
      response: { 200: emergencyActionResponseSchema }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      // service.get enforces canView; we also satisfy "requireCanView centrally" by loading then checking explicitly.
      const existing = await emergencyService.get(actor, request.params.id);
      await app.kavach.authGuard.requireCanView(
        actor,
        existing.userId,
        "emergencyAlerts",
        "emergency_event"
      );
      return { event: existing };
    }
  });

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/emergency/events/:id/acknowledge`,
    preHandler: [authenticate],
    schema: {
      params: emergencyEventIdParamsSchema,
      response: { 200: emergencyActionResponseSchema }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      if (actor.role !== "trusted_contact") {
        throw new AuthorizationError("Only a trusted contact can acknowledge an emergency");
      }
      const before = await emergencyService.get(actor, request.params.id);
      await app.kavach.authGuard.requireCanView(
        actor,
        before.userId,
        "emergencyAlerts",
        "emergency_event"
      );
      const event = await emergencyService.acknowledge(actor, request.params.id);
      await app.kavach.sseHub.publishEmergency(event.userId, event);
      return { event };
    }
  });

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/emergency/events/:id/cancel`,
    preHandler: [authenticate],
    schema: {
      params: emergencyEventIdParamsSchema,
      body: emergencyResolveSchema,
      response: { 200: emergencyActionResponseSchema }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      if (actor.role !== "primary") {
        throw new AuthorizationError("Only the primary user can cancel an emergency");
      }
      const before = await emergencyService.get(actor, request.params.id);
      await app.kavach.authGuard.requireCanView(
        actor,
        before.userId,
        "emergencyAlerts",
        "emergency_event"
      );
      const event = await emergencyService.cancel(actor, request.params.id);
      await app.kavach.sseHub.publishEmergency(event.userId, event);
      return { event };
    }
  });

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/emergency/events/:id/resolve`,
    preHandler: [authenticate],
    schema: {
      params: emergencyEventIdParamsSchema,
      body: emergencyResolveSchema,
      response: { 200: emergencyActionResponseSchema }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      if (actor.role !== "primary") {
        throw new AuthorizationError("Only the primary user can resolve an emergency");
      }
      const before = await emergencyService.get(actor, request.params.id);
      await app.kavach.authGuard.requireCanView(
        actor,
        before.userId,
        "emergencyAlerts",
        "emergency_event"
      );
      const event = await emergencyService.resolve(actor, request.params.id);
      await app.kavach.sseHub.publishEmergency(event.userId, event);
      return { event };
    }
  });

  typed.route({
    method: "PATCH",
    url: `${API_BASE_PATH}/emergency/events/:id/channels`,
    preHandler: [authenticate],
    schema: {
      params: emergencyEventIdParamsSchema,
      body: emergencyChannelUpdateSchema,
      response: { 200: emergencyActionResponseSchema }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      if (actor.role !== "primary") {
        throw new AuthorizationError("Only the primary device can update emergency channel state");
      }
      const before = await emergencyService.get(actor, request.params.id);
      await app.kavach.authGuard.requireCanView(
        actor,
        before.userId,
        "emergencyAlerts",
        "emergency_event"
      );
      const event = await emergencyService.updateChannel(actor, {
        id: request.params.id,
        channel: request.body.channel,
        recipient: request.body.recipient,
        status: request.body.status,
        attempts: request.body.attempts,
        updatedAt: new Date(request.body.updatedAt).toISOString(),
        failureReason: request.body.failureReason ?? null
      });
      const changed =
        before.updatedAt !== event.updatedAt ||
        JSON.stringify(before.channels) !== JSON.stringify(event.channels);
      if (changed) {
        await app.kavach.sseHub.publishEmergency(event.userId, event);
      }
      return { event };
    }
  });
}
