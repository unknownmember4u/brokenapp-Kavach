import type { AuthService } from "@kavach/auth";
import { API_BASE_PATH } from "@kavach/contracts";
import {
  authLoginSchema,
  authLogoutSchema,
  authProvisionCeremonySchema,
  authProvisionResponseSchema,
  authRefreshSchema,
  authTokenPairSchema,
  emptyAckResponseSchema
} from "@kavach/validation";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireActor } from "./auth-guard.js";

export function registerAuthRoutes(
  app: FastifyInstance,
  authService: AuthService,
  authenticate: preHandlerHookHandler,
  authRateLimitMax: number
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/auth/provision`,
    config: {
      rateLimit: {
        max: Math.min(authRateLimitMax, 10),
        timeWindow: "1 minute"
      }
    },
    schema: {
      body: authProvisionCeremonySchema,
      response: {
        200: authProvisionResponseSchema
      }
    },
    handler: async (request) => {
      return authService.provision(request.body);
    }
  });

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/auth/login`,
    config: {
      rateLimit: {
        max: authRateLimitMax,
        timeWindow: "1 minute"
      }
    },
    schema: {
      body: authLoginSchema,
      response: {
        200: authTokenPairSchema
      }
    },
    handler: async (request) => {
      return authService.login({
        phoneNumber: request.body.phoneNumber,
        password: request.body.password,
        deviceId: request.body.deviceId
      });
    }
  });

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/auth/refresh`,
    config: {
      rateLimit: {
        max: authRateLimitMax,
        timeWindow: "1 minute"
      }
    },
    schema: {
      body: authRefreshSchema,
      response: {
        200: authTokenPairSchema
      }
    },
    handler: async (request) => {
      return authService.refresh(request.body);
    }
  });

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/auth/logout`,
    preHandler: [authenticate],
    schema: {
      body: authLogoutSchema,
      response: {
        200: emptyAckResponseSchema
      }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      await authService.logout(actor, request.body ?? {});
      return { ok: true as const };
    }
  });
}
