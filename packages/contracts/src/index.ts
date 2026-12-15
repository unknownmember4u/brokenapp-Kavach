export const API_BASE_PATH = "/api/v1" as const;

export type HttpMethod = "GET" | "POST" | "PATCH" | "DELETE";

export interface EndpointContract {
  id: string;
  method: HttpMethod;
  path: `${typeof API_BASE_PATH}/${string}`;
  requiresAuth: boolean;
  requiresTrustedContactCheck: boolean;
  idempotentByEventId: boolean;
}

export const API_ENDPOINTS: readonly EndpointContract[] = [
  // Authentication
  {
    id: "auth.provision",
    method: "POST",
    path: "/api/v1/auth/provision",
    requiresAuth: false,
    requiresTrustedContactCheck: false,
    idempotentByEventId: false
  },
  {
    id: "auth.login",
    method: "POST",
    path: "/api/v1/auth/login",
    requiresAuth: false,
    requiresTrustedContactCheck: false,
    idempotentByEventId: false
  },
  {
    id: "auth.refresh",
    method: "POST",
    path: "/api/v1/auth/refresh",
    requiresAuth: false,
    requiresTrustedContactCheck: false,
    idempotentByEventId: false
  },
  {
    id: "auth.logout",
    method: "POST",
    path: "/api/v1/auth/logout",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true
  },

  // Device Management
  {
    id: "devices.register",
    method: "POST",
    path: "/api/v1/devices/register",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: false
  },
  {
    id: "devices.current",
    method: "GET",
    path: "/api/v1/devices/current",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true
  },
  {
    id: "devices.heartbeat",
    method: "POST",
    path: "/api/v1/devices/heartbeat",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true
  },
  {
    id: "devices.delete",
    method: "DELETE",
    path: "/api/v1/devices/:id",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true
  },

  // Trusted Contacts
  {
    id: "contacts.invite",
    method: "POST",
    path: "/api/v1/contacts/invitations",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: false
  },
  {
    id: "contacts.accept",
    method: "POST",
    path: "/api/v1/contacts/invitations/:id/accept",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true
  },
  {
    id: "contacts.list",
    method: "GET",
    path: "/api/v1/contacts",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true
  },
  {
    id: "contacts.revoke",
    method: "DELETE",
    path: "/api/v1/contacts/:id",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true
  },

  // Location
  {
    id: "location.ingest",
    method: "POST",
    path: "/api/v1/locations",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true
  },
  {
    id: "location.latest",
    method: "GET",
    path: "/api/v1/locations/latest",
    requiresAuth: true,
    requiresTrustedContactCheck: true,
    idempotentByEventId: true
  },
  {
    id: "location.history",
    method: "GET",
    path: "/api/v1/locations/history",
    requiresAuth: true,
    requiresTrustedContactCheck: true,
    idempotentByEventId: true
  },

  // Journey
  {
    id: "journeys.create",
    method: "POST",
    path: "/api/v1/journeys",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true
  },
  {
    id: "journeys.active",
    method: "GET",
    path: "/api/v1/journeys/active",
    requiresAuth: true,
    requiresTrustedContactCheck: true,
    idempotentByEventId: true
  },
  {
    id: "journeys.patch",
    method: "PATCH",
    path: "/api/v1/journeys/:id",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true
  },
  {
    id: "journeys.complete",
    method: "POST",
    path: "/api/v1/journeys/:id/complete",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true
  },
  {
    id: "journeys.cancel",
    method: "POST",
    path: "/api/v1/journeys/:id/cancel",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true
  },
  {
    id: "journeys.acknowledge",
    method: "POST",
    path: "/api/v1/journeys/:id/acknowledge",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true
  },

  // ETA & Routing
  {
    id: "routing.estimate",
    method: "POST",
    path: "/api/v1/routing/estimate",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: false
  },
  {
    id: "routing.recalculate",
    method: "POST",
    path: "/api/v1/routing/recalculate",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: false
  },
  {
    id: "routing.providers.status",
    method: "GET",
    path: "/api/v1/routing/providers/status",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true
  },

  // Emergency
  {
    id: "emergency.create",
    method: "POST",
    path: "/api/v1/emergency/events",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true
  },
  {
    id: "emergency.list",
    method: "GET",
    path: "/api/v1/emergency/events",
    requiresAuth: true,
    requiresTrustedContactCheck: true,
    idempotentByEventId: true
  },
  {
    id: "emergency.acknowledge",
    method: "POST",
    path: "/api/v1/emergency/events/:id/acknowledge",
    requiresAuth: true,
    requiresTrustedContactCheck: true,
    idempotentByEventId: true
  },
  {
    id: "emergency.resolve",
    method: "POST",
    path: "/api/v1/emergency/events/:id/resolve",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true
  },

  // Device Health
  {
    id: "health.heartbeat",
    method: "POST",
    path: "/api/v1/health/heartbeat",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true
  },
  {
    id: "health.latest",
    method: "GET",
    path: "/api/v1/health/latest",
    requiresAuth: true,
    requiresTrustedContactCheck: true,
    idempotentByEventId: true
  },

  // Real-time stream & service liveness
  {
    id: "stream.sse",
    method: "GET",
    path: "/api/v1/stream",
    requiresAuth: true,
    requiresTrustedContactCheck: true,
    idempotentByEventId: true
  },
  {
    id: "service.health",
    method: "GET",
    path: "/api/v1/health",
    requiresAuth: false,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true
  }
] as const;
