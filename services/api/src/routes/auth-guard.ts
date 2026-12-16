import { AuthenticationError, type AuthenticatedActor, type AuthService } from "@kavach/auth";
import type { FastifyRequest, preHandlerHookHandler } from "fastify";

declare module "fastify" {
  interface FastifyRequest {
    actor?: AuthenticatedActor;
  }
}

export function createAuthenticateHook(authService: AuthService): preHandlerHookHandler {
  return async function authenticate(request: FastifyRequest): Promise<void> {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      throw new AuthenticationError("Missing bearer token");
    }

    const token = authHeader.slice("Bearer ".length).trim();
    if (!token) {
      throw new AuthenticationError("Empty bearer token");
    }

    request.actor = await authService.verifyActorSession(token);
  };
}

export function requireActor(request: FastifyRequest): AuthenticatedActor {
  if (!request.actor) {
    throw new AuthenticationError("Authenticated actor missing from request context");
  }
  return request.actor;
}
