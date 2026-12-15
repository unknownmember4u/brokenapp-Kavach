import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import { AuthorizationError } from "@kavach/auth";
import { API_BASE_PATH } from "@kavach/contracts";
import { buildServiceLiveness } from "@kavach/health";
import type { ApiErrorEnvelope } from "@kavach/shared-types";
import { healthResponseSchema } from "@kavach/validation";
import Fastify, { type FastifyInstance } from "fastify";
import { ZodError } from "zod";

export interface BuildAppOptions {
  logger?: boolean;
  corsOrigins?: string[];
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger ?? {
      level: process.env["LOG_LEVEL"] ?? "info",
      redact: {
        paths: [
          "req.headers.authorization",
          "req.headers.cookie",
          "*.password",
          "*.refreshToken",
          "*.accessToken",
          "*.latitude",
          "*.longitude",
          "*.phoneNumber"
        ],
        censor: "[REDACTED]"
      }
    }
  });

  await app.register(helmet, {
    contentSecurityPolicy: false
  });

  await app.register(cors, {
    origin: options.corsOrigins ?? false,
    credentials: true
  });

  await app.register(rateLimit, {
    max: 120,
    timeWindow: "1 minute"
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AuthorizationError) {
      const payload: ApiErrorEnvelope = {
        error: {
          code: "FORBIDDEN",
          message: error.message,
          requestId: request.id
        }
      };
      return reply.status(403).send(payload);
    }

    if (error instanceof ZodError) {
      const payload: ApiErrorEnvelope = {
        error: {
          code: "VALIDATION_ERROR",
          message: "Request validation failed",
          requestId: request.id
        }
      };
      return reply.status(400).send(payload);
    }

    const statusCode =
      typeof (error as { statusCode?: unknown }).statusCode === "number"
        ? (error as { statusCode: number }).statusCode
        : 500;

    if (statusCode === 429) {
      const payload: ApiErrorEnvelope = {
        error: {
          code: "RATE_LIMITED",
          message: "Rate limit exceeded",
          requestId: request.id
        }
      };
      return reply.status(429).send(payload);
    }

    request.log.error({ err: error }, "Unhandled API error");
    const payload: ApiErrorEnvelope = {
      error: {
        code: "INTERNAL_ERROR",
        message: "Internal server error",
        requestId: request.id
      }
    };
    return reply.status(statusCode >= 400 ? statusCode : 500).send(payload);
  });

  app.setNotFoundHandler((request, reply) => {
    const payload: ApiErrorEnvelope = {
      error: {
        code: "NOT_FOUND",
        message: "Route not found",
        requestId: request.id
      }
    };
    return reply.status(404).send(payload);
  });

  app.get(`${API_BASE_PATH}/health`, async () => {
    return healthResponseSchema.parse(buildServiceLiveness());
  });

  return app;
}
