import type { ContactsService } from "@kavach/contacts";
import { API_BASE_PATH } from "@kavach/contracts";
import {
  contactConfirmSchema,
  contactInvitationAcceptSchema,
  contactInvitationCreateResponseSchema,
  contactInvitationCreateSchema,
  emptyAckResponseSchema,
  trustedContactListResponseSchema,
  trustedContactSummarySchema,
  uuidSchema
} from "@kavach/validation";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireActor } from "./auth-guard.js";

export function registerContactRoutes(
  app: FastifyInstance,
  contactsService: ContactsService,
  authenticate: preHandlerHookHandler,
  authRateLimitMax: number
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/contacts/invitations`,
    preHandler: [authenticate],
    config: {
      rateLimit: {
        max: authRateLimitMax,
        timeWindow: "1 minute"
      }
    },
    schema: {
      body: contactInvitationCreateSchema,
      response: {
        200: contactInvitationCreateResponseSchema
      }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      return contactsService.createInvitation(actor, request.body);
    }
  });

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/contacts/invitations/:id/accept`,
    preHandler: [authenticate],
    config: {
      rateLimit: {
        max: authRateLimitMax,
        timeWindow: "1 minute"
      }
    },
    schema: {
      params: z.object({ id: uuidSchema }),
      body: contactInvitationAcceptSchema,
      response: {
        200: trustedContactSummarySchema
      }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      return contactsService.acceptInvitation(
        actor,
        request.params.id,
        request.body.invitationCode
      );
    }
  });

  typed.route({
    method: "POST",
    url: `${API_BASE_PATH}/contacts/:id/confirm`,
    preHandler: [authenticate],
    config: {
      rateLimit: {
        max: authRateLimitMax,
        timeWindow: "1 minute"
      }
    },
    schema: {
      params: z.object({ id: uuidSchema }),
      body: contactConfirmSchema,
      response: {
        200: trustedContactSummarySchema
      }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      return contactsService.confirmPairing(actor, request.params.id, request.body.accept);
    }
  });

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/contacts`,
    preHandler: [authenticate],
    schema: {
      response: {
        200: trustedContactListResponseSchema
      }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      const contacts = await contactsService.listContacts(actor);
      return { contacts };
    }
  });

  typed.route({
    method: "DELETE",
    url: `${API_BASE_PATH}/contacts/:id`,
    preHandler: [authenticate],
    schema: {
      params: z.object({ id: uuidSchema }),
      response: {
        200: emptyAckResponseSchema
      }
    },
    handler: async (request) => {
      const actor = requireActor(request);
      await contactsService.revokeContact(actor, request.params.id);
      return { ok: true as const };
    }
  });
}
