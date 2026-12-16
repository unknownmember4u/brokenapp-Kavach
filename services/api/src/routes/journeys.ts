import { API_BASE_PATH } from "@kavach/contracts";
import type { JourneyService } from "@kavach/journeys";
import {
  journeyAcknowledgeSchema,
  journeyCreateSchema,
  journeyPatchSchema,
  journeySummarySchema,
  subjectQuerySchema
} from "@kavach/validation";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { IdempotencyRepository } from "../storage/types.js";
import { requireActor } from "./auth-guard.js";
import { withIdempotency } from "./idempotency.js";

const journeyIdParamsSchema = z.object({
  id: z.uuid()
});

export function registerJourneyRoutes(
  app: FastifyInstance,
  journeyService: JourneyService,
  idempotencyRepo: IdempotencyRepository,
  authenticate: preHandlerHookHandler
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/journeys`,
    preHandler: [authenticate],
    schema: {
      body: journeyCreateSchema,
      response: {
        200: journeySummarySchema
      }
    },
    handler: async (request, reply) => {
      const actor = requireActor(request);
      return withIdempotency(request, reply, idempotencyRepo, actor.userId, async () => ({
        status: 200,
        body: await journeyService.createJourney(actor, request.body)
      }));
    }
  });

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/journeys/active`,
    preHandler: [authenticate],
    schema: {
      querystring: subjectQuerySchema,
      response: {
        200: journeySummarySchema
      }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      return journeyService.getActiveJourney(actor, request.query.subjectUserId);
    }
  });

  typed.route({
    method: "PATCH",
    url: `${API_BASE_PATH}/journeys/:id`,
    preHandler: [authenticate],
    schema: {
      params: journeyIdParamsSchema,
      body: journeyPatchSchema,
      response: {
        200: journeySummarySchema
      }
    },
    handler: async (request, reply) => {
      const actor = requireActor(request);
      return withIdempotency(request, reply, idempotencyRepo, actor.userId, async () => ({
        status: 200,
        body: await journeyService.patchJourney(actor, request.params.id, request.body)
      }));
    }
  });

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/journeys/:id/complete`,
    preHandler: [authenticate],
    schema: {
      params: journeyIdParamsSchema,
      response: {
        200: journeySummarySchema
      }
    },
    handler: async (request, reply) => {
      const actor = requireActor(request);
      return withIdempotency(request, reply, idempotencyRepo, actor.userId, async () => ({
        status: 200,
        body: await journeyService.completeJourney(actor, request.params.id)
      }));
    }
  });

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/journeys/:id/cancel`,
    preHandler: [authenticate],
    schema: {
      params: journeyIdParamsSchema,
      response: {
        200: journeySummarySchema
      }
    },
    handler: async (request, reply) => {
      const actor = requireActor(request);
      return withIdempotency(request, reply, idempotencyRepo, actor.userId, async () => ({
        status: 200,
        body: await journeyService.cancelJourney(actor, request.params.id)
      }));
    }
  });

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/journeys/:id/acknowledge`,
    preHandler: [authenticate],
    schema: {
      params: journeyIdParamsSchema,
      body: journeyAcknowledgeSchema,
      response: {
        200: journeySummarySchema
      }
    },
    handler: async (request, reply) => {
      const actor = requireActor(request);
      return withIdempotency(request, reply, idempotencyRepo, actor.userId, async () => ({
        status: 200,
        body: await journeyService.acknowledgeJourney(actor, request.params.id, request.body)
      }));
    }
  });
}
