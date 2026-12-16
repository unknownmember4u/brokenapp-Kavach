import { DomainError } from "@kavach/auth";
import { API_BASE_PATH } from "@kavach/contracts";
import type { DestinationService } from "@kavach/journeys";
import { GeocoderUnavailableError, type NominatimGeocodingProvider } from "@kavach/routing";
import {
  destinationSearchQuerySchema,
  destinationSearchResponseSchema,
  emptyAckResponseSchema,
  savedDestinationCreateSchema,
  savedDestinationListResponseSchema,
  savedDestinationSchema
} from "@kavach/validation";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { IdempotencyRepository } from "../storage/types.js";
import { requireActor } from "./auth-guard.js";
import { withIdempotency } from "./idempotency.js";

const destinationIdParamsSchema = z.object({
  id: z.uuid()
});

export function registerDestinationRoutes(
  app: FastifyInstance,
  destinationService: DestinationService,
  geocodingProvider: NominatimGeocodingProvider,
  idempotencyRepo: IdempotencyRepository,
  authenticate: preHandlerHookHandler
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/destinations`,
    preHandler: [authenticate],
    schema: {
      response: {
        200: savedDestinationListResponseSchema
      }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      return {
        destinations: await destinationService.listDestinations(actor)
      };
    }
  });

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/destinations`,
    preHandler: [authenticate],
    schema: {
      body: savedDestinationCreateSchema,
      response: {
        200: savedDestinationSchema
      }
    },
    handler: async (request, reply) => {
      const actor = requireActor(request);
      return withIdempotency(request, reply, idempotencyRepo, actor.userId, async () => ({
        status: 200,
        body: await destinationService.upsertDestination(actor, request.body)
      }));
    }
  });

  typed.route({
    method: "DELETE",
    url: `${API_BASE_PATH}/destinations/:id`,
    preHandler: [authenticate],
    schema: {
      params: destinationIdParamsSchema,
      response: {
        200: emptyAckResponseSchema
      }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      await destinationService.deleteDestination(actor, request.params.id);
      return { ok: true as const };
    }
  });

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/destinations/search`,
    preHandler: [authenticate],
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
    schema: {
      querystring: destinationSearchQuerySchema,
      response: {
        200: destinationSearchResponseSchema
      }
    },
    handler: async (request) => {
      requireActor(request);
      try {
        return await geocodingProvider.search({
          query: request.query.q,
          nearLat: request.query.lat,
          nearLng: request.query.lng,
          limit: request.query.limit
        });
      } catch (err) {
        if (err instanceof GeocoderUnavailableError) {
          throw new DomainError("SERVICE_UNAVAILABLE", 503, err.message);
        }
        throw err;
      }
    }
  });
}
