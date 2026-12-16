import { AuthorizationError, type AuthorizationGuard } from "@kavach/auth";
import { API_BASE_PATH } from "@kavach/contracts";
import type { PrimarySubjectResolver } from "@kavach/location";
import { generateUuidV7 } from "@kavach/shared-types";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { SseHub } from "../stream/sse-hub.js";
import { requireActor } from "./auth-guard.js";

const streamQuerySchema = z.object({
  subjectUserId: z.uuid().optional(),
  lastEventId: z.coerce.number().int().min(0).optional()
});

export function registerStreamRoutes(
  app: FastifyInstance,
  authGuard: AuthorizationGuard,
  subjectResolver: PrimarySubjectResolver,
  sseHub: SseHub,
  authenticate: preHandlerHookHandler
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/stream`,
    preHandler: [authenticate],
    schema: {
      querystring: streamQuerySchema
    },
    handler: async (request, reply) => {
      const actor = requireActor(request);
      let subjectUserId = request.query.subjectUserId;
      if (!subjectUserId) {
        if (actor.role === "primary") {
          subjectUserId = actor.userId;
        } else {
          const linked = await subjectResolver.findPrimaryUserForContact(actor.userId);
          if (!linked) {
            throw new AuthorizationError("No active trusted-contact relationship found");
          }
          subjectUserId = linked;
        }
      }

      await authGuard.requireCanView(actor, subjectUserId, "liveLocation", "sse_stream");

      const headerLastId = request.headers["last-event-id"];
      const parsedHeaderLastId =
        typeof headerLastId === "string" && /^\d+$/.test(headerLastId.trim())
          ? Number(headerLastId.trim())
          : undefined;
      const resumeFromId = parsedHeaderLastId ?? request.query.lastEventId;

      reply.hijack();
      const raw = reply.raw;
      raw.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no"
      });
      raw.write(
        `id: 0\nevent: heartbeat\ndata: ${JSON.stringify({ serverTimeMs: Date.now(), subjectUserId })}\n\n`
      );

      const client = sseHub.register({
        id: generateUuidV7(),
        actor,
        subjectUserId,
        res: raw
      });

      if (resumeFromId !== undefined) {
        await sseHub.replayMissedEvents(client, resumeFromId);
      }
    }
  });
}
