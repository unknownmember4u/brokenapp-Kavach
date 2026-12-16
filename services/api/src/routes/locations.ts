import { API_BASE_PATH } from "@kavach/contracts";
import type { LocationService } from "@kavach/location";
import type { BatchLocationItemResult, LocationRecord } from "@kavach/shared-types";
import {
  locationBatchIngestResponseSchema,
  locationHistoryQuerySchema,
  locationHistoryResponseSchema,
  locationRecordInputSchema,
  locationRecordResponseSchema,
  subjectQuerySchema
} from "@kavach/validation";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireActor } from "./auth-guard.js";

const rawLocationBatchBodySchema = z.object({
  records: z.array(z.unknown()).min(1).max(100)
});

export function registerLocationRoutes(
  app: FastifyInstance,
  locationService: LocationService,
  authenticate: preHandlerHookHandler
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/locations`,
    preHandler: [authenticate],
    schema: {
      body: rawLocationBatchBodySchema,
      response: {
        200: locationBatchIngestResponseSchema
      }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      const validRecords: LocationRecord[] = [];
      const schemaRejected: BatchLocationItemResult[] = [];

      for (const rawItem of request.body.records) {
        const parsed = locationRecordInputSchema.safeParse(rawItem);
        if (parsed.success) {
          validRecords.push(parsed.data);
        } else {
          const itemObj =
            rawItem !== null && typeof rawItem === "object"
              ? (rawItem as { id?: unknown; clientSeq?: unknown })
              : {};
          const fallbackId =
            typeof itemObj.id === "string" ? itemObj.id : "00000000-0000-7000-8000-000000000000";
          const fallbackSeq =
            typeof itemObj.clientSeq === "number" &&
            Number.isInteger(itemObj.clientSeq) &&
            itemObj.clientSeq >= 0
              ? itemObj.clientSeq
              : 0;
          schemaRejected.push({
            id: fallbackId,
            clientSeq: fallbackSeq,
            status: "rejected",
            errorCode: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid location item"
          });
        }
      }

      if (validRecords.length === 0) {
        return {
          acceptedCount: 0,
          duplicateCount: 0,
          rejectedCount: schemaRejected.length,
          serverTimeMs: Date.now(),
          results: schemaRejected
        };
      }

      const serviceResult = await locationService.ingestBatch(actor, validRecords);
      return {
        acceptedCount: serviceResult.acceptedCount,
        duplicateCount: serviceResult.duplicateCount,
        rejectedCount: serviceResult.rejectedCount + schemaRejected.length,
        serverTimeMs: serviceResult.serverTimeMs,
        results: [...serviceResult.results, ...schemaRejected]
      };
    }
  });

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/locations/latest`,
    preHandler: [authenticate],
    schema: {
      querystring: subjectQuerySchema,
      response: {
        200: locationRecordResponseSchema
      }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      return locationService.getLatest(actor, request.query.subjectUserId);
    }
  });

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/locations/history`,
    preHandler: [authenticate],
    schema: {
      querystring: locationHistoryQuerySchema,
      response: {
        200: locationHistoryResponseSchema
      }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      return locationService.getHistory(
        actor,
        request.query.subjectUserId,
        request.query.cursor,
        request.query.limit
      );
    }
  });
}
