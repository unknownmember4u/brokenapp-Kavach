import { API_BASE_PATH } from "@kavach/contracts";
import { buildServiceLiveness, type DeviceHealthService } from "@kavach/health";
import {
  deviceHealthHeartbeatSchema,
  emptyAckResponseSchema,
  healthResponseSchema,
  heartbeatStatusResponseSchema,
  subjectQuerySchema
} from "@kavach/validation";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { HeartbeatMonitorService } from "../health/heartbeat-monitor.js";
import { requireActor } from "./auth-guard.js";

export function registerHealthRoutes(
  app: FastifyInstance,
  deviceHealthService: DeviceHealthService,
  heartbeatMonitor: HeartbeatMonitorService,
  authenticate: preHandlerHookHandler
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/health`,
    schema: {
      response: {
        200: healthResponseSchema
      }
    },
    handler: async () => {
      return buildServiceLiveness();
    }
  });

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/health/heartbeat`,
    preHandler: [authenticate],
    schema: {
      body: deviceHealthHeartbeatSchema,
      response: {
        200: emptyAckResponseSchema
      }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      await deviceHealthService.recordHeartbeat(actor, request.body);
      return { ok: true as const };
    }
  });

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/health/latest`,
    preHandler: [authenticate],
    schema: {
      querystring: subjectQuerySchema,
      response: {
        200: deviceHealthHeartbeatSchema
      }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      return deviceHealthService.getLatest(actor, request.query.subjectUserId);
    }
  });

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/health/heartbeat-status`,
    preHandler: [authenticate],
    schema: {
      querystring: subjectQuerySchema,
      response: {
        200: heartbeatStatusResponseSchema
      }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      return heartbeatMonitor.getHeartbeatStatus(actor, request.query.subjectUserId);
    }
  });
}
