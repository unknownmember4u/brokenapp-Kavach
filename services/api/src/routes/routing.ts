import { API_BASE_PATH } from "@kavach/contracts";
import type { RoutingProvider } from "@kavach/routing";
import {
  routingEstimateRequestSchema,
  routingEstimateResponseSchema,
  routingProviderStatusSchema
} from "@kavach/validation";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireActor } from "./auth-guard.js";

export function registerRoutingRoutes(
  app: FastifyInstance,
  routingProvider: RoutingProvider,
  authenticate: preHandlerHookHandler
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/routing/estimate`,
    preHandler: [authenticate],
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
    schema: {
      body: routingEstimateRequestSchema,
      response: {
        200: routingEstimateResponseSchema
      }
    },
    handler: async (request) => {
      requireActor(request);
      return routingProvider.estimate(request.body);
    }
  });

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/routing/recalculate`,
    preHandler: [authenticate],
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
    schema: {
      body: routingEstimateRequestSchema,
      response: {
        200: routingEstimateResponseSchema
      }
    },
    handler: async (request) => {
      requireActor(request);
      return routingProvider.estimate({
        ...request.body,
        bypassCache: request.body.bypassCache ?? true
      });
    }
  });

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/routing/providers/status`,
    preHandler: [authenticate],
    schema: {
      response: {
        200: routingProviderStatusSchema
      }
    },
    handler: async (request) => {
      requireActor(request);
      return routingProvider.status();
    }
  });
}
