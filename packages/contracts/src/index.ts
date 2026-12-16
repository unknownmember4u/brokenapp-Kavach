import {
  apiErrorEnvelopeSchema,
  auditEventSchema,
  auditEventsResponseSchema,
  authLoginSchema,
  authLogoutSchema,
  authProvisionCeremonySchema,
  authProvisionResponseSchema,
  authProvisionSchema,
  authRefreshSchema,
  authTokenPairSchema,
  batchLocationItemResultSchema,
  contactConfirmSchema,
  contactInvitationAcceptSchema,
  contactInvitationCreateResponseSchema,
  contactInvitationCreateSchema,
  destinationSearchResponseSchema,
  deviceHealthHeartbeatSchema,
  deviceHeartbeatSchema,
  deviceMetadataSchema,
  deviceRegisterSchema,
  deviceReplaceResponseSchema,
  deviceReplaceSchema,
  emergencyActionResponseSchema,
  emergencyChannelUpdateSchema,
  emergencyEventCreateResponseSchema,
  emergencyEventCreateSchema,
  emergencyEventResponseSchema,
  emergencyHistoryQuerySchema,
  emergencyHistoryResponseSchema,
  emergencyResolveSchema,
  emptyAckResponseSchema,
  healthResponseSchema,
  heartbeatStatusResponseSchema,
  locationBatchIngestResponseSchema,
  locationBatchIngestSchema,
  locationHistoryResponseSchema,
  locationRecordInputSchema,
  locationRecordResponseSchema,
  notificationAcknowledgedResponseSchema,
  notificationAcknowledgementQuerySchema,
  notificationAcknowledgementResponseSchema,
  notificationAcknowledgeSchema,
  notificationEventCreateResponseSchema,
  notificationEventCreateSchema,
  notificationHistoryItemSchema,
  notificationHistoryQuerySchema,
  notificationHistoryResponseSchema,
  webPushPublicKeySchema,
  webPushSubscriptionDeleteSchema,
  webPushSubscriptionResponseSchema,
  webPushSubscriptionSchema,
  journeyAcknowledgeSchema,
  journeyCreateSchema,
  journeyPatchSchema,
  journeySummarySchema,
  paginationMetaSchema,
  routingEstimateRequestSchema,
  routingEstimateResponseSchema,
  routingProviderStatusSchema,
  savedDestinationCreateSchema,
  savedDestinationListResponseSchema,
  savedDestinationSchema,
  trustedContactListResponseSchema,
  trustedContactSummarySchema,
  userProfileSchema,
  userSettingsResponseSchema,
  userSettingsUpsertSchema
} from "@kavach/validation";
import { z } from "zod";

export const API_BASE_PATH = "/api/v1" as const;

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface EndpointContract {
  id: string;
  tag: string;
  summary: string;
  method: HttpMethod;
  path: `${typeof API_BASE_PATH}/${string}`;
  requiresAuth: boolean;
  requiresTrustedContactCheck: boolean;
  idempotentByEventId: boolean;
  supportsIdempotencyKeyHeader: boolean;
  paginated?: boolean;
  requestSchema?: keyof typeof OPENAPI_SCHEMA_REGISTRY;
  querySchema?: keyof typeof OPENAPI_SCHEMA_REGISTRY;
  responseSchema: keyof typeof OPENAPI_SCHEMA_REGISTRY;
}

export const OPENAPI_SCHEMA_REGISTRY = {
  ApiErrorEnvelope: apiErrorEnvelopeSchema,
  PaginationMeta: paginationMetaSchema,
  EmptyAckResponse: emptyAckResponseSchema,
  HealthResponse: healthResponseSchema,
  AuthProvisionRequest: authProvisionCeremonySchema,
  AuthProvisionAccountRequest: authProvisionSchema,
  AuthProvisionResponse: authProvisionResponseSchema,
  AuthLoginRequest: authLoginSchema,
  AuthRefreshRequest: authRefreshSchema,
  AuthLogoutRequest: authLogoutSchema,
  AuthTokenPair: authTokenPairSchema,
  UserProfile: userProfileSchema,
  DeviceRegisterRequest: deviceRegisterSchema,
  DeviceMetadata: deviceMetadataSchema,
  DeviceReplaceRequest: deviceReplaceSchema,
  DeviceReplaceResponse: deviceReplaceResponseSchema,
  DeviceHeartbeatRequest: deviceHeartbeatSchema,
  ContactInvitationCreateRequest: contactInvitationCreateSchema,
  ContactInvitationCreateResponse: contactInvitationCreateResponseSchema,
  ContactInvitationAcceptRequest: contactInvitationAcceptSchema,
  ContactConfirmRequest: contactConfirmSchema,
  TrustedContactSummary: trustedContactSummarySchema,
  TrustedContactListResponse: trustedContactListResponseSchema,
  AuditEvent: auditEventSchema,
  AuditEventsResponse: auditEventsResponseSchema,
  LocationRecordInput: locationRecordInputSchema,
  LocationBatchIngestRequest: locationBatchIngestSchema,
  BatchLocationItemResult: batchLocationItemResultSchema,
  LocationBatchIngestResponse: locationBatchIngestResponseSchema,
  LocationRecordResponse: locationRecordResponseSchema,
  LocationHistoryResponse: locationHistoryResponseSchema,
  JourneyCreateRequest: journeyCreateSchema,
  JourneyPatchRequest: journeyPatchSchema,
  JourneyAcknowledgeRequest: journeyAcknowledgeSchema,
  JourneySummary: journeySummarySchema,
  SavedDestinationCreateRequest: savedDestinationCreateSchema,
  SavedDestination: savedDestinationSchema,
  SavedDestinationListResponse: savedDestinationListResponseSchema,
  DestinationSearchResponse: destinationSearchResponseSchema,
  RoutingEstimateRequest: routingEstimateRequestSchema,
  RoutingEstimateResponse: routingEstimateResponseSchema,
  RoutingProviderStatus: routingProviderStatusSchema,
  HeartbeatStatusResponse: heartbeatStatusResponseSchema,
  UserSettingsUpsertRequest: userSettingsUpsertSchema,
  UserSettingsResponse: userSettingsResponseSchema,
  EmergencyEventCreateRequest: emergencyEventCreateSchema,
  EmergencyEventCreateResponse: emergencyEventCreateResponseSchema,
  EmergencyEvent: emergencyEventResponseSchema,
  EmergencyHistoryQuery: emergencyHistoryQuerySchema,
  EmergencyHistoryResponse: emergencyHistoryResponseSchema,
  EmergencyActionResponse: emergencyActionResponseSchema,
  EmergencyChannelUpdateRequest: emergencyChannelUpdateSchema,
  EmergencyResolveRequest: emergencyResolveSchema,
  DeviceHealthHeartbeatRequest: deviceHealthHeartbeatSchema,
  WebPushSubscriptionRequest: webPushSubscriptionSchema,
  WebPushSubscriptionDeleteRequest: webPushSubscriptionDeleteSchema,
  WebPushPublicKeyResponse: webPushPublicKeySchema,
  WebPushSubscriptionResponse: webPushSubscriptionResponseSchema,
  NotificationEventCreateRequest: notificationEventCreateSchema,
  NotificationEventCreateResponse: notificationEventCreateResponseSchema,
  NotificationHistoryItem: notificationHistoryItemSchema,
  NotificationHistoryQuery: notificationHistoryQuerySchema,
  NotificationHistoryResponse: notificationHistoryResponseSchema,
  NotificationAcknowledgeRequest: notificationAcknowledgeSchema,
  NotificationAcknowledgementQuery: notificationAcknowledgementQuerySchema,
  NotificationAcknowledgementResponse: notificationAcknowledgementResponseSchema,
  NotificationAcknowledgedResponse: notificationAcknowledgedResponseSchema
} as const;

export const API_ENDPOINTS: readonly EndpointContract[] = [
  // Authentication
  {
    id: "auth.provision",
    tag: "Authentication",
    summary: "One-time private provisioning for primary user and trusted contact",
    method: "POST",
    path: "/api/v1/auth/provision",
    requiresAuth: false,
    requiresTrustedContactCheck: false,
    idempotentByEventId: false,
    supportsIdempotencyKeyHeader: true,
    requestSchema: "AuthProvisionRequest",
    responseSchema: "AuthProvisionResponse"
  },
  {
    id: "auth.login",
    tag: "Authentication",
    summary: "Authenticate account and optional device context",
    method: "POST",
    path: "/api/v1/auth/login",
    requiresAuth: false,
    requiresTrustedContactCheck: false,
    idempotentByEventId: false,
    supportsIdempotencyKeyHeader: false,
    requestSchema: "AuthLoginRequest",
    responseSchema: "AuthTokenPair"
  },
  {
    id: "auth.refresh",
    tag: "Authentication",
    summary: "Rotate single-use refresh token with reuse-detection revocation",
    method: "POST",
    path: "/api/v1/auth/refresh",
    requiresAuth: false,
    requiresTrustedContactCheck: false,
    idempotentByEventId: false,
    supportsIdempotencyKeyHeader: false,
    requestSchema: "AuthRefreshRequest",
    responseSchema: "AuthTokenPair"
  },
  {
    id: "auth.logout",
    tag: "Authentication",
    summary: "Revoke active refresh session and emit audit record",
    method: "POST",
    path: "/api/v1/auth/logout",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: true,
    responseSchema: "EmptyAckResponse"
  },

  // Users
  {
    id: "users.me",
    tag: "Users",
    summary: "Retrieve authenticated user profile",
    method: "GET",
    path: "/api/v1/users/me",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    responseSchema: "UserProfile"
  },

  // Device Management
  {
    id: "devices.register",
    tag: "Devices",
    summary: "Register primary Android or trusted-contact web device",
    method: "POST",
    path: "/api/v1/devices/register",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: false,
    supportsIdempotencyKeyHeader: true,
    requestSchema: "DeviceRegisterRequest",
    responseSchema: "DeviceMetadata"
  },
  {
    id: "devices.current",
    tag: "Devices",
    summary: "Get current device metadata and server clock timestamp for skew tracking",
    method: "GET",
    path: "/api/v1/devices/current",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    responseSchema: "DeviceMetadata"
  },
  {
    id: "devices.heartbeat",
    tag: "Devices",
    summary: "Record device connectivity heartbeat",
    method: "POST",
    path: "/api/v1/devices/heartbeat",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: true,
    requestSchema: "DeviceHeartbeatRequest",
    responseSchema: "EmptyAckResponse"
  },
  {
    id: "devices.delete",
    tag: "Devices",
    summary: "Revoke device and associated refresh token sessions",
    method: "DELETE",
    path: "/api/v1/devices/:id",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: true,
    responseSchema: "EmptyAckResponse"
  },
  {
    id: "devices.replace",
    tag: "Devices",
    summary: "Replace active device with password and recovery/approval verification",
    method: "POST",
    path: "/api/v1/devices/replace",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: false,
    supportsIdempotencyKeyHeader: true,
    requestSchema: "DeviceReplaceRequest",
    responseSchema: "DeviceReplaceResponse"
  },

  // Trusted Contacts
  {
    id: "contacts.invite",
    tag: "Contacts",
    summary: "Create single-use expiring pairing invitation (QR + short manual code)",
    method: "POST",
    path: "/api/v1/contacts/invitations",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: false,
    supportsIdempotencyKeyHeader: true,
    requestSchema: "ContactInvitationCreateRequest",
    responseSchema: "ContactInvitationCreateResponse"
  },
  {
    id: "contacts.accept",
    tag: "Contacts",
    summary: "Trusted contact accepts pairing invitation with QR secret or short code",
    method: "POST",
    path: "/api/v1/contacts/invitations/:id/accept",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: true,
    requestSchema: "ContactInvitationAcceptRequest",
    responseSchema: "TrustedContactSummary"
  },
  {
    id: "contacts.confirm",
    tag: "Contacts",
    summary: "Primary user explicitly confirms accepted pairing to activate access",
    method: "POST",
    path: "/api/v1/contacts/:id/confirm",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: true,
    requestSchema: "ContactConfirmRequest",
    responseSchema: "TrustedContactSummary"
  },
  {
    id: "contacts.list",
    tag: "Contacts",
    summary: "Get active or pending trusted contact relationships",
    method: "GET",
    path: "/api/v1/contacts",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    responseSchema: "TrustedContactListResponse"
  },
  {
    id: "contacts.revoke",
    tag: "Contacts",
    summary: "Immediately revoke trusted contact access",
    method: "DELETE",
    path: "/api/v1/contacts/:id",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: true,
    responseSchema: "EmptyAckResponse"
  },

  // Location
  {
    id: "location.ingest",
    tag: "Location",
    summary: "Idempotent batch location ingestion with per-item clientSeq and result reporting",
    method: "POST",
    path: "/api/v1/locations",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: true,
    requestSchema: "LocationBatchIngestRequest",
    responseSchema: "LocationBatchIngestResponse"
  },
  {
    id: "location.latest",
    tag: "Location",
    summary: "Get latest authorized location with honest staleness flag",
    method: "GET",
    path: "/api/v1/locations/latest",
    requiresAuth: true,
    requiresTrustedContactCheck: true,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    responseSchema: "LocationRecordResponse"
  },
  {
    id: "location.history",
    tag: "Location",
    summary: "Get cursor-paginated location history within retention window",
    method: "GET",
    path: "/api/v1/locations/history",
    requiresAuth: true,
    requiresTrustedContactCheck: true,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    paginated: true,
    responseSchema: "LocationHistoryResponse"
  },

  // Destinations & Geocoding Search
  {
    id: "destinations.list",
    tag: "Destinations",
    summary: "List saved destinations with Home, College, Work suggestions",
    method: "GET",
    path: "/api/v1/destinations",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    responseSchema: "SavedDestinationListResponse"
  },
  {
    id: "destinations.upsert",
    tag: "Destinations",
    summary: "Create or update a saved destination",
    method: "POST",
    path: "/api/v1/destinations",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: true,
    requestSchema: "SavedDestinationCreateRequest",
    responseSchema: "SavedDestination"
  },
  {
    id: "destinations.delete",
    tag: "Destinations",
    summary: "Delete a saved destination",
    method: "DELETE",
    path: "/api/v1/destinations/:id",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    responseSchema: "EmptyAckResponse"
  },
  {
    id: "destinations.search",
    tag: "Destinations",
    summary: "Search destinations via cached and rate-limited backend geocoding proxy",
    method: "GET",
    path: "/api/v1/destinations/search",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    responseSchema: "DestinationSearchResponse"
  },

  // Journey
  {
    id: "journeys.create",
    tag: "Journeys",
    summary: "Create destination-based journey without manual departure time",
    method: "POST",
    path: "/api/v1/journeys",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: true,
    requestSchema: "JourneyCreateRequest",
    responseSchema: "JourneySummary"
  },
  {
    id: "journeys.active",
    tag: "Journeys",
    summary: "Get active, delayed, or interrupted journey",
    method: "GET",
    path: "/api/v1/journeys/active",
    requiresAuth: true,
    requiresTrustedContactCheck: true,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    responseSchema: "JourneySummary"
  },
  {
    id: "journeys.patch",
    tag: "Journeys",
    summary: "Update journey ETA, routing source, or state",
    method: "PATCH",
    path: "/api/v1/journeys/:id",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: true,
    requestSchema: "JourneyPatchRequest",
    responseSchema: "JourneySummary"
  },
  {
    id: "journeys.complete",
    tag: "Journeys",
    summary: "Idempotently mark journey arrived/completed",
    method: "POST",
    path: "/api/v1/journeys/:id/complete",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: true,
    responseSchema: "JourneySummary"
  },
  {
    id: "journeys.cancel",
    tag: "Journeys",
    summary: "Idempotently cancel journey",
    method: "POST",
    path: "/api/v1/journeys/:id/cancel",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: true,
    responseSchema: "JourneySummary"
  },
  {
    id: "journeys.acknowledge",
    tag: "Journeys",
    summary: "Record primary user safety check-in or ETA extension",
    method: "POST",
    path: "/api/v1/journeys/:id/acknowledge",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: true,
    requestSchema: "JourneyAcknowledgeRequest",
    responseSchema: "JourneySummary"
  },

  // ETA & Routing
  {
    id: "routing.estimate",
    tag: "Routing",
    summary: "Compute initial online route and ETA estimate",
    method: "POST",
    path: "/api/v1/routing/estimate",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: false,
    supportsIdempotencyKeyHeader: false,
    requestSchema: "RoutingEstimateRequest",
    responseSchema: "RoutingEstimateResponse"
  },
  {
    id: "routing.recalculate",
    tag: "Routing",
    summary: "Recalculate route and ETA after meaningful movement or deviation",
    method: "POST",
    path: "/api/v1/routing/recalculate",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: false,
    supportsIdempotencyKeyHeader: false,
    requestSchema: "RoutingEstimateRequest",
    responseSchema: "RoutingEstimateResponse"
  },
  {
    id: "routing.providers.status",
    tag: "Routing",
    summary: "Inspect honest availability of configured routing provider",
    method: "GET",
    path: "/api/v1/routing/providers/status",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    responseSchema: "RoutingProviderStatus"
  },

  // Emergency
  {
    id: "emergency.create",
    tag: "Emergency",
    summary: "Idempotently persist an emergency event and its channel timeline",
    method: "POST",
    path: "/api/v1/emergency/events",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: true,
    requestSchema: "EmergencyEventCreateRequest",
    responseSchema: "EmergencyEventCreateResponse"
  },
  {
    id: "emergency.list",
    tag: "Emergency",
    summary: "List authorized emergency history within retention policy",
    method: "GET",
    path: "/api/v1/emergency/events",
    requiresAuth: true,
    requiresTrustedContactCheck: true,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    paginated: true,
    querySchema: "EmergencyHistoryQuery",
    responseSchema: "EmergencyHistoryResponse"
  },
  {
    id: "emergency.get",
    tag: "Emergency",
    summary: "Retrieve one authorized emergency event and timeline",
    method: "GET",
    path: "/api/v1/emergency/events/:id",
    requiresAuth: true,
    requiresTrustedContactCheck: true,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    responseSchema: "EmergencyActionResponse"
  },
  {
    id: "emergency.acknowledge",
    tag: "Emergency",
    summary: "Trusted contact acknowledges an emergency alert",
    method: "POST",
    path: "/api/v1/emergency/events/:id/acknowledge",
    requiresAuth: true,
    requiresTrustedContactCheck: true,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: true,
    responseSchema: "EmergencyActionResponse"
  },
  {
    id: "emergency.cancel",
    tag: "Emergency",
    summary: "Primary user cancels an active emergency and propagates the cancellation",
    method: "POST",
    path: "/api/v1/emergency/events/:id/cancel",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: true,
    requestSchema: "EmergencyResolveRequest",
    responseSchema: "EmergencyActionResponse"
  },
  {
    id: "emergency.resolve",
    tag: "Emergency",
    summary: "Primary user resolves an active emergency",
    method: "POST",
    path: "/api/v1/emergency/events/:id/resolve",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: true,
    requestSchema: "EmergencyResolveRequest",
    responseSchema: "EmergencyActionResponse"
  },
  {
    id: "emergency.channel.update",
    tag: "Emergency",
    summary: "Report an observed emergency delivery-channel state",
    method: "PATCH",
    path: "/api/v1/emergency/events/:id/channels",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: true,
    requestSchema: "EmergencyChannelUpdateRequest",
    responseSchema: "EmergencyActionResponse"
  },

  // Device Health
  {
    id: "health.heartbeat",
    tag: "DeviceHealth",
    summary: "Report battery, GPS, network, and permission diagnostics",
    method: "POST",
    path: "/api/v1/health/heartbeat",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: true,
    requestSchema: "DeviceHealthHeartbeatRequest",
    responseSchema: "EmptyAckResponse"
  },
  {
    id: "health.latest",
    tag: "DeviceHealth",
    summary: "Get latest authorized device health diagnostics",
    method: "GET",
    path: "/api/v1/health/latest",
    requiresAuth: true,
    requiresTrustedContactCheck: true,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    responseSchema: "DeviceHealthHeartbeatRequest"
  },

  // Notifications and Web Push
  {
    id: "push.vapid.public_key",
    tag: "Notifications",
    summary: "Get the configured public Web Push VAPID key",
    method: "GET",
    path: "/api/v1/push/vapid-public-key",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    responseSchema: "WebPushPublicKeyResponse"
  },
  {
    id: "push.subscriptions.create",
    tag: "Notifications",
    summary: "Register the authenticated trusted-contact device for Web Push",
    method: "POST",
    path: "/api/v1/push/subscriptions",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    requestSchema: "WebPushSubscriptionRequest",
    responseSchema: "WebPushSubscriptionResponse"
  },
  {
    id: "push.subscriptions.delete",
    tag: "Notifications",
    summary: "Revoke one Web Push endpoint owned by the authenticated contact",
    method: "DELETE",
    path: "/api/v1/push/subscriptions",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    requestSchema: "WebPushSubscriptionDeleteRequest",
    responseSchema: "WebPushSubscriptionResponse"
  },
  {
    id: "notifications.create",
    tag: "Notifications",
    summary:
      "Persist an idempotent journey notification and deliver through Web Push when available",
    method: "POST",
    path: "/api/v1/notification-events",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: true,
    requestSchema: "NotificationEventCreateRequest",
    responseSchema: "NotificationEventCreateResponse"
  },
  {
    id: "notifications.list",
    tag: "Notifications",
    summary: "List authorized notification history for the primary user",
    method: "GET",
    path: "/api/v1/notification-events",
    requiresAuth: true,
    requiresTrustedContactCheck: true,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    querySchema: "NotificationHistoryQuery",
    responseSchema: "NotificationHistoryResponse"
  },
  {
    id: "notifications.acknowledgements.read",
    tag: "Notifications",
    summary: "Read contact acknowledgement state for native synchronization",
    method: "GET",
    path: "/api/v1/notification-events/acknowledgements",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    querySchema: "NotificationAcknowledgementQuery",
    responseSchema: "NotificationAcknowledgementResponse"
  },
  {
    id: "notifications.acknowledge",
    tag: "Notifications",
    summary: "Acknowledge contact reminders without changing primary-user safety state",
    method: "POST",
    path: "/api/v1/notification-events/acknowledge",
    requiresAuth: true,
    requiresTrustedContactCheck: true,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    requestSchema: "NotificationAcknowledgeRequest",
    responseSchema: "NotificationAcknowledgedResponse"
  },

  // Audit
  {
    id: "audit.list",
    tag: "Audit",
    summary: "List redacted security audit events for authenticated user",
    method: "GET",
    path: "/api/v1/audit/events",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    paginated: true,
    responseSchema: "AuditEventsResponse"
  },

  // Real-time stream & service liveness
  {
    id: "stream.sse",
    tag: "Streaming",
    summary: "Authenticated Server-Sent Events live stream with Last-Event-ID resume",
    method: "GET",
    path: "/api/v1/stream",
    requiresAuth: true,
    requiresTrustedContactCheck: true,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    responseSchema: "EmptyAckResponse"
  },
  {
    id: "service.health",
    tag: "System",
    summary: "Public minimal service liveness probe",
    method: "GET",
    path: "/api/v1/health",
    requiresAuth: false,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    responseSchema: "HealthResponse"
  },
  {
    id: "health.heartbeat_status",
    tag: "DeviceHealth",
    summary: "Evaluate overdue heartbeat status for actively sharing primary user",
    method: "GET",
    path: "/api/v1/health/heartbeat-status",
    requiresAuth: true,
    requiresTrustedContactCheck: true,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    responseSchema: "HeartbeatStatusResponse"
  },
  {
    id: "settings.get",
    tag: "Settings",
    summary: "Read versioned user settings",
    method: "GET",
    path: "/api/v1/settings",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: false,
    responseSchema: "UserSettingsResponse"
  },
  {
    id: "settings.upsert",
    tag: "Settings",
    summary: "Idempotently merge user settings using versioned LWW",
    method: "PUT",
    path: "/api/v1/settings",
    requiresAuth: true,
    requiresTrustedContactCheck: false,
    idempotentByEventId: true,
    supportsIdempotencyKeyHeader: true,
    requestSchema: "UserSettingsUpsertRequest",
    responseSchema: "UserSettingsResponse"
  }
] as const;

function toOpenApiPath(expressPath: string): string {
  return expressPath.replace(/:([a-zA-Z0-9_]+)/g, "{$1}");
}

function stripJsonSchemaMeta(raw: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...raw };
  delete copy["$schema"];
  return copy;
}

export function buildOpenApiSpec(): Record<string, unknown> {
  const schemas: Record<string, unknown> = {};
  for (const [name, zodSchema] of Object.entries(OPENAPI_SCHEMA_REGISTRY)) {
    const jsonSchema = z.toJSONSchema(zodSchema, { target: "draft-2020-12" }) as Record<
      string,
      unknown
    >;
    schemas[name] = stripJsonSchemaMeta(jsonSchema);
  }

  const paths: Record<string, Record<string, unknown>> = {};
  for (const ep of API_ENDPOINTS) {
    const oasPath = toOpenApiPath(ep.path);
    const methodKey = ep.method.toLowerCase();
    const pathEntry = paths[oasPath] ?? {};

    const parameters: Record<string, unknown>[] = [];
    const pathParams = ep.path.match(/:([a-zA-Z0-9_]+)/g) ?? [];
    for (const rawParam of pathParams) {
      const paramName = rawParam.slice(1);
      parameters.push({
        name: paramName,
        in: "path",
        required: true,
        schema: { type: "string", format: "uuid" }
      });
    }

    if (ep.querySchema) {
      const querySchema = z.toJSONSchema(OPENAPI_SCHEMA_REGISTRY[ep.querySchema], {
        target: "draft-2020-12"
      }) as { properties?: Record<string, unknown>; required?: string[] };
      for (const [name, schema] of Object.entries(querySchema.properties ?? {})) {
        parameters.push({
          name,
          in: "query",
          required: querySchema.required?.includes(name) ?? false,
          schema
        });
      }
    }

    if (ep.supportsIdempotencyKeyHeader) {
      parameters.push({ $ref: "#/components/parameters/IdempotencyKey" });
    }

    if (ep.paginated) {
      parameters.push(
        { $ref: "#/components/parameters/PaginationCursor" },
        { $ref: "#/components/parameters/PaginationLimit" }
      );
    }

    const operation: Record<string, unknown> = {
      operationId: ep.id,
      tags: [ep.tag],
      summary: ep.summary,
      ...(ep.requiresAuth ? { security: [{ bearerAuth: [] }] } : {}),
      ...(parameters.length > 0 ? { parameters } : {}),
      ...(ep.requestSchema
        ? {
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: { $ref: `#/components/schemas/${ep.requestSchema}` }
                }
              }
            }
          }
        : {}),
      responses: {
        "200":
          ep.id === "stream.sse"
            ? {
                description: "Server-Sent Events stream (text/event-stream)",
                content: {
                  "text/event-stream": {
                    schema: { type: "string" }
                  }
                }
              }
            : {
                description: "Success",
                content: {
                  "application/json": {
                    schema: { $ref: `#/components/schemas/${ep.responseSchema}` }
                  }
                }
              },
        "400": { $ref: "#/components/responses/ErrorResponse" },
        "401": { $ref: "#/components/responses/ErrorResponse" },
        "403": { $ref: "#/components/responses/ErrorResponse" },
        "409": { $ref: "#/components/responses/ErrorResponse" },
        "429": { $ref: "#/components/responses/ErrorResponse" }
      }
    };

    pathEntry[methodKey] = operation;
    paths[oasPath] = pathEntry;
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "KAVACH API",
      version: "1.0.0",
      description:
        "Private, offline-first personal safety API under /api/v1. Supports UUIDv7 idempotency, cursor pagination, per-item batch location ingestion reporting, and central trusted-contact authorization."
    },
    servers: [{ url: "/", description: "Relative base server (/api/v1 paths)" }],
    paths,
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT"
        }
      },
      parameters: {
        IdempotencyKey: {
          name: "Idempotency-Key",
          in: "header",
          required: false,
          description:
            "Client-generated RFC 9562 UUIDv7 idempotency key for safe retries without duplicate side effects.",
          schema: { type: "string", format: "uuid" }
        },
        PaginationCursor: {
          name: "cursor",
          in: "query",
          required: false,
          description: "Opaque cursor returned by previous page nextCursor.",
          schema: { type: "string", minLength: 1, maxLength: 256 }
        },
        PaginationLimit: {
          name: "limit",
          in: "query",
          required: false,
          description: "Maximum items per page (1..200, default 50).",
          schema: { type: "integer", minimum: 1, maximum: 200, default: 50 }
        }
      },
      responses: {
        ErrorResponse: {
          description: "Standardized KAVACH error envelope",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ApiErrorEnvelope" }
            }
          }
        }
      },
      schemas
    }
  };
}
