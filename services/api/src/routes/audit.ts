import type { AuditService } from "@kavach/audit";
import { API_BASE_PATH } from "@kavach/contracts";
import { auditEventsResponseSchema, paginationQuerySchema } from "@kavach/validation";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireActor } from "./auth-guard.js";

export function registerAuditRoutes(
  app: FastifyInstance,
  auditService: AuditService,
  authenticate: preHandlerHookHandler
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/audit/events`,
    preHandler: [authenticate],
    schema: {
      querystring: paginationQuerySchema,
      response: {
        200: auditEventsResponseSchema
      }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      return auditService.listForActor(actor.userId, request.query.cursor, request.query.limit);
    }
  });
}
