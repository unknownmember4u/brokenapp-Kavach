import { API_BASE_PATH } from "@kavach/contracts";
import type { DeviceService } from "@kavach/devices";
import {
  deviceHeartbeatSchema,
  deviceMetadataSchema,
  deviceRegisterSchema,
  deviceReplaceResponseSchema,
  deviceReplaceSchema,
  emptyAckResponseSchema,
  uuidSchema
} from "@kavach/validation";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireActor } from "./auth-guard.js";

export function registerDeviceRoutes(
  app: FastifyInstance,
  deviceService: DeviceService,
  authenticate: preHandlerHookHandler,
  authRateLimitMax = 20
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/devices/register`,
    preHandler: [authenticate],
    config: {
      rateLimit: {
        max: authRateLimitMax,
        timeWindow: "1 minute"
      }
    },
    schema: {
      body: deviceRegisterSchema,
      response: {
        200: deviceMetadataSchema
      }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      return deviceService.registerDevice(actor, request.body);
    }
  });

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/devices/current`,
    preHandler: [authenticate],
    schema: {
      response: {
        200: deviceMetadataSchema
      }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      return deviceService.getCurrentDevice(actor);
    }
  });

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/devices/heartbeat`,
    preHandler: [authenticate],
    schema: {
      body: deviceHeartbeatSchema,
      response: {
        200: emptyAckResponseSchema
      }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      await deviceService.recordHeartbeat(actor, request.body.deviceId, request.body.observedAt);
      return { ok: true as const };
    }
  });

  typed.route({
    method: "DELETE",
    url: `${API_BASE_PATH}/devices/:id`,
    preHandler: [authenticate],
    schema: {
      params: z.object({ id: uuidSchema }),
      response: {
        200: emptyAckResponseSchema
      }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      await deviceService.revokeDevice(actor, request.params.id);
      return { ok: true as const };
    }
  });

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/devices/replace`,
    preHandler: [authenticate],
    config: {
      rateLimit: {
        max: authRateLimitMax,
        timeWindow: "1 minute"
      }
    },
    schema: {
      body: deviceReplaceSchema,
      response: {
        200: deviceReplaceResponseSchema
      }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      return deviceService.replaceDevice(actor, request.body);
    }
  });
}
