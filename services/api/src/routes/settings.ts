import type { AuditService } from "@kavach/audit";
import { AuthorizationError, ConflictError } from "@kavach/auth";
import { API_BASE_PATH } from "@kavach/contracts";
import type { UserSettingsRecord } from "@kavach/shared-types";
import { userSettingsResponseSchema, userSettingsUpsertSchema } from "@kavach/validation";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { IdempotencyRepository, UserSettingsRepository } from "../storage/types.js";
import { requireActor } from "./auth-guard.js";
import { withIdempotency } from "./idempotency.js";

function defaultSettings(userId: string): UserSettingsRecord {
  return {
    userId,
    preferredRouteMode: "driving",
    defaultGeofenceRadiusM: 150,
    missingHeartbeatThresholdMs: 180_000,
    lowLightMap: false,
    version: 1,
    updatedSeq: 0,
    updatedAt: new Date().toISOString()
  };
}

export function registerSettingsRoutes(
  app: FastifyInstance,
  userSettingsRepo: UserSettingsRepository,
  auditService: AuditService,
  idempotencyRepo: IdempotencyRepository,
  authenticate: preHandlerHookHandler
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/settings`,
    preHandler: [authenticate],
    schema: {
      response: {
        200: userSettingsResponseSchema
      }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      if (actor.role !== "primary") {
        throw new AuthorizationError("Only primary users manage account settings");
      }
      return (await userSettingsRepo.getByUser(actor.userId)) ?? defaultSettings(actor.userId);
    }
  });

  typed.route({
    method: "PUT",
    url: `${API_BASE_PATH}/settings`,
    preHandler: [authenticate],
    schema: {
      body: userSettingsUpsertSchema,
      response: {
        200: userSettingsResponseSchema
      }
    },
    handler: async (request, reply) => {
      const actor = requireActor(request);
      if (actor.role !== "primary") {
        throw new AuthorizationError("Only primary users manage account settings");
      }
      return withIdempotency(request, reply, idempotencyRepo, actor.userId, async () => {
        const candidate: UserSettingsRecord = {
          userId: actor.userId,
          preferredRouteMode: request.body.preferredRouteMode,
          defaultGeofenceRadiusM: request.body.defaultGeofenceRadiusM,
          missingHeartbeatThresholdMs: request.body.missingHeartbeatThresholdMs,
          lowLightMap: request.body.lowLightMap,
          version: request.body.version,
          updatedSeq: request.body.updatedSeq,
          updatedAt: new Date().toISOString()
        };
        const { record, outcome } = await userSettingsRepo.upsertLww(candidate);
        if (!outcome.applied && outcome.reason === "stale_rejected") {
          throw new ConflictError(
            `Stale settings version ${candidate.version} rejected (current version is ${record.version})`
          );
        }
        if (outcome.applied) {
          await auditService.record({
            actorId: actor.userId,
            action: "settings.updated",
            resourceType: "user_settings",
            resourceId: actor.userId,
            metadata: {
              version: record.version,
              updatedSeq: record.updatedSeq,
              thresholdMs: record.missingHeartbeatThresholdMs
            }
          });
        }
        return { status: 200, body: record };
      });
    }
  });
}
