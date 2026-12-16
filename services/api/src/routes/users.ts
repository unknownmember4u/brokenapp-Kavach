import type { AuthService } from "@kavach/auth";
import { API_BASE_PATH } from "@kavach/contracts";
import { userProfileSchema } from "@kavach/validation";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireActor } from "./auth-guard.js";

export function registerUserRoutes(
  app: FastifyInstance,
  authService: AuthService,
  authenticate: preHandlerHookHandler
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/users/me`,
    preHandler: [authenticate],
    schema: {
      response: {
        200: userProfileSchema
      }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      return authService.getUserProfile(actor.userId);
    }
  });
}
