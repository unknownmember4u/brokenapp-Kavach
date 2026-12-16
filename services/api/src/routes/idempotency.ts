import { createHash } from "node:crypto";
import type { ApiErrorEnvelope } from "@kavach/shared-types";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { IdempotencyRepository } from "../storage/types.js";

const uuidSchema = z.uuid();

function hashRequestBody(body: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(body ?? null))
    .digest("hex");
}

export async function withIdempotency<T>(
  request: FastifyRequest,
  reply: FastifyReply,
  repo: IdempotencyRepository,
  userId: string,
  fn: () => Promise<{ status: number; body: T }>
): Promise<T | FastifyReply> {
  const rawKey = request.headers["idempotency-key"];
  if (rawKey === undefined) {
    const out = await fn();
    if (out.status !== 200) {
      reply.status(out.status);
    }
    return out.body;
  }

  if (typeof rawKey !== "string" || !uuidSchema.safeParse(rawKey.trim()).success) {
    const err: ApiErrorEnvelope = {
      error: {
        code: "VALIDATION_ERROR",
        message: "Idempotency-Key header must be a valid UUID",
        requestId: request.id
      }
    };
    return reply.status(400).send(err);
  }

  const key = rawKey.trim();
  const routePath = request.routeOptions?.url ?? request.url.split("?")[0] ?? request.url;
  const reqHash = hashRequestBody(request.body);
  const existing = await repo.get(userId, request.method, routePath, key);
  if (existing) {
    if (existing.requestHash !== reqHash) {
      const conflict: ApiErrorEnvelope = {
        error: {
          code: "IDEMPOTENCY_CONFLICT",
          message: "Idempotency-Key already used with a different request payload",
          requestId: request.id
        }
      };
      return reply.status(409).send(conflict);
    }
    return reply.status(existing.responseStatus).send(existing.responseBody);
  }

  const out = await fn();
  await repo.save({
    userId,
    method: request.method,
    path: routePath,
    idempotencyKey: key,
    requestHash: reqHash,
    responseStatus: out.status,
    responseBody: out.body,
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
  });
  if (out.status !== 200) {
    reply.status(out.status);
  }
  return out.body;
}
