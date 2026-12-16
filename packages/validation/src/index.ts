import { isValidUuidV7 } from "@kavach/shared-types";
import { z } from "zod";

export const uuidV7Schema = z.string().refine(isValidUuidV7, {
  message: "Must be a valid RFC 9562 UUIDv7 identifier"
});

export const uuidSchema = z.uuid();

export const isoTimestampSchema = z.iso.datetime({ offset: true });

export const latitudeSchema = z.number().finite().min(-90).max(90);
export const longitudeSchema = z.number().finite().min(-180).max(180);

export const networkStatusSchema = z.enum(["online_wifi", "online_cellular", "offline", "unknown"]);

export const apiErrorCodeSchema = z.enum([
  "UNAUTHORIZED",
  "FORBIDDEN",
  "VALIDATION_ERROR",
  "NOT_FOUND",
  "CONFLICT",
  "IDEMPOTENCY_CONFLICT",
  "RATE_LIMITED",
  "SERVICE_UNAVAILABLE",
  "INTERNAL_ERROR"
]);

export const apiErrorEnvelopeSchema = z.object({
  error: z.object({
    code: apiErrorCodeSchema,
    message: z.string().min(1),
    requestId: z.string().min(1)
  })
});

export const paginationQuerySchema = z.object({
  cursor: z.string().min(1).max(256).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50)
});

export const paginationMetaSchema = z.object({
  limit: z.number().int().min(1).max(200),
  nextCursor: z.string().nullable(),
  hasMore: z.boolean()
});

export const idempotencyKeyHeaderSchema = z.object({
  "idempotency-key": uuidV7Schema
});

export const permissionScopeSchema = z.object({
  liveLocation: z.boolean(),
  journeyStatus: z.boolean(),
  emergencyAlerts: z.boolean(),
  deviceHealth: z.boolean()
});

export const authProvisionSchema = z.object({
  displayName: z.string().trim().min(1).max(80),
  phoneNumber: z
    .string()
    .trim()
    .regex(/^\+[1-9]\d{6,14}$/, "E.164 phone number required"),
  password: z.string().min(12).max(128),
  role: z.enum(["primary", "trusted_contact"])
});

export const authProvisionCeremonySchema = z.object({
  provisioningSecret: z.string().trim().min(16).max(256),
  primaryUser: authProvisionSchema.extend({
    role: z.literal("primary").default("primary")
  }),
  trustedContact: authProvisionSchema.extend({
    role: z.literal("trusted_contact").default("trusted_contact")
  })
});

export const authProvisionResponseSchema = z.object({
  primaryUserId: uuidSchema,
  trustedContactUserId: uuidSchema,
  primaryRecoveryCodes: z.array(z.string().min(8)).min(4),
  trustedContactRecoveryCodes: z.array(z.string().min(8)).min(4),
  provisioningLocked: z.literal(true),
  provisionedAt: isoTimestampSchema
});

export const authLoginSchema = z.object({
  phoneNumber: z
    .string()
    .trim()
    .regex(/^\+[1-9]\d{6,14}$/),
  password: z.string().min(1).max(128),
  deviceId: uuidSchema.optional(),
  deviceName: z.string().trim().min(1).max(80).optional(),
  platform: z.enum(["android", "web"]).optional()
});

export const authRefreshSchema = z.object({
  refreshToken: z.string().min(32).max(512),
  deviceId: uuidSchema
});

export const authLogoutSchema = z
  .object({
    refreshToken: z.string().min(32).max(512).optional(),
    allSessions: z.boolean().default(false)
  })
  .optional();

export const authTokenPairSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresInSeconds: z.number().int().positive(),
  serverTimeMs: z.number().int().nonnegative(),
  userId: uuidSchema,
  role: z.enum(["primary", "trusted_contact"]),
  deviceId: uuidSchema.nullable()
});

export const userProfileSchema = z.object({
  id: uuidSchema,
  displayName: z.string(),
  phoneNumber: z.string(),
  role: z.enum(["primary", "trusted_contact"]),
  status: z.enum(["active", "disabled"]),
  createdAt: isoTimestampSchema
});

export const deviceRegisterSchema = z.object({
  deviceName: z.string().trim().min(1).max(80),
  platform: z.enum(["android", "web"]),
  pushToken: z.string().trim().min(1).max(512).nullable().optional(),
  devicePublicKey: z.string().trim().min(16).max(2048).nullable().optional()
});

export const deviceMetadataSchema = z.object({
  id: uuidSchema,
  userId: uuidSchema,
  deviceName: z.string(),
  platform: z.enum(["android", "web"]),
  status: z.enum(["active", "revoked", "replaced"]),
  lastSeenAt: isoTimestampSchema,
  serverTimeMs: z.number().int().nonnegative()
});

export const deviceReplaceSchema = z
  .object({
    password: z.string().min(1).max(128),
    recoveryCode: z.string().trim().min(8).max(64).optional(),
    approvalCode: z.string().trim().min(8).max(128).optional(),
    newDeviceName: z.string().trim().min(1).max(80),
    platform: z.enum(["android", "web"]),
    pushToken: z.string().trim().min(1).max(512).nullable().optional(),
    devicePublicKey: z.string().trim().min(16).max(2048).nullable().optional()
  })
  .refine((value) => Boolean(value.recoveryCode || value.approvalCode), {
    message: "Either recoveryCode or approvalCode is required for device replacement"
  });

export const deviceReplaceResponseSchema = z.object({
  device: deviceMetadataSchema,
  tokens: authTokenPairSchema,
  replacedDeviceId: uuidSchema.nullable()
});

export const deviceHeartbeatSchema = z.object({
  deviceId: uuidSchema,
  observedAt: isoTimestampSchema
});

export const contactInvitationCreateSchema = z.object({
  relationship: z.string().trim().min(1).max(60),
  permissionScope: permissionScopeSchema,
  expiresInMinutes: z.number().int().min(5).max(1440).default(60)
});

export const contactInvitationCreateResponseSchema = z.object({
  id: uuidSchema,
  primaryUserId: uuidSchema,
  relationship: z.string(),
  permissionScope: permissionScopeSchema,
  qrPayload: z.string().min(1),
  manualCode: z.string().min(6),
  expiresAt: isoTimestampSchema,
  maxAttempts: z.number().int().positive(),
  status: z.literal("pending")
});

export const contactInvitationAcceptSchema = z.object({
  invitationCode: z.string().trim().min(6).max(128)
});

export const contactConfirmSchema = z.object({
  accept: z.boolean().default(true)
});

export const trustedContactSummarySchema = z.object({
  id: uuidSchema,
  primaryUserId: uuidSchema,
  contactUserId: uuidSchema.nullable(),
  relationship: z.string(),
  permissionScope: permissionScopeSchema,
  status: z.enum(["pending", "active", "revoked"]),
  contactAcceptedAt: isoTimestampSchema.nullable().optional(),
  primaryConfirmedAt: isoTimestampSchema.nullable().optional(),
  acceptedAt: isoTimestampSchema.nullable(),
  revokedAt: isoTimestampSchema.nullable()
});

export const trustedContactListResponseSchema = z.object({
  contacts: z.array(trustedContactSummarySchema)
});

export const subjectQuerySchema = z.object({
  subjectUserId: uuidSchema.optional()
});

export const locationHistoryQuerySchema = paginationQuerySchema.extend({
  subjectUserId: uuidSchema.optional()
});

export const locationRecordInputSchema = z.object({
  id: uuidV7Schema,
  deviceId: uuidSchema,
  clientSeq: z.number().int().nonnegative(),
  latitude: latitudeSchema,
  longitude: longitudeSchema,
  accuracy: z.number().finite().min(0).max(10_000),
  altitude: z.number().finite().nullable().default(null),
  speed: z.number().finite().min(0).max(200).nullable().default(null),
  bearing: z.number().finite().min(0).max(360).nullable().default(null),
  provider: z.string().trim().min(1).max(40),
  isMock: z.boolean().default(false),
  batteryLevel: z.number().int().min(0).max(100),
  networkStatus: networkStatusSchema,
  recordedAt: isoTimestampSchema
});

export const locationBatchIngestSchema = z.object({
  records: z.array(locationRecordInputSchema).min(1).max(100)
});

export const batchLocationItemResultSchema = z.object({
  id: uuidV7Schema,
  clientSeq: z.number().int().nonnegative(),
  status: z.enum(["accepted", "duplicate", "rejected"]),
  errorCode: apiErrorCodeSchema.optional(),
  message: z.string().optional()
});

export const locationBatchIngestResponseSchema = z.object({
  acceptedCount: z.number().int().nonnegative(),
  duplicateCount: z.number().int().nonnegative(),
  rejectedCount: z.number().int().nonnegative(),
  serverTimeMs: z.number().int().nonnegative(),
  results: z.array(batchLocationItemResultSchema)
});

export const locationRecordResponseSchema = locationRecordInputSchema.extend({
  receivedAt: isoTimestampSchema,
  isStale: z.boolean()
});

export const locationHistoryResponseSchema = z.object({
  items: z.array(locationRecordResponseSchema),
  pagination: paginationMetaSchema
});

export const journeyStateSchema = z.enum([
  "draft",
  "active",
  "in_progress",
  "delayed",
  "arrived",
  "cancelled",
  "expired",
  "interrupted"
]);

export const routeModeSchema = z.enum(["driving", "walking", "transit"]);

export const destinationCategorySchema = z.enum(["home", "college", "work", "custom"]);

export const savedDestinationCreateSchema = z.object({
  id: uuidSchema.optional(),
  name: z.string().trim().min(1).max(120),
  address: z.string().trim().max(300).nullable().default(null),
  latitude: latitudeSchema,
  longitude: longitudeSchema,
  geofenceRadiusM: z.number().int().min(25).max(1000).default(150),
  preferredRouteMode: routeModeSchema.default("driving"),
  category: destinationCategorySchema.default("custom"),
  isDefault: z.boolean().default(false)
});

export const savedDestinationSchema = z.object({
  id: uuidSchema,
  userId: uuidSchema,
  name: z.string(),
  address: z.string().nullable(),
  latitude: latitudeSchema,
  longitude: longitudeSchema,
  geofenceRadiusM: z.number().int().min(25).max(1000),
  preferredRouteMode: routeModeSchema,
  category: destinationCategorySchema,
  isDefault: z.boolean(),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema
});

export const savedDestinationListResponseSchema = z.object({
  destinations: z.array(savedDestinationSchema)
});

export const destinationSearchQuerySchema = z.object({
  q: z.string().trim().min(2).max(120),
  lat: z.coerce.number().finite().min(-90).max(90).optional(),
  lng: z.coerce.number().finite().min(-180).max(180).optional(),
  limit: z.coerce.number().int().min(1).max(10).default(5)
});

export const destinationSearchResultSchema = z.object({
  placeId: z.string().min(1),
  name: z.string().min(1),
  displayName: z.string().min(1),
  latitude: latitudeSchema,
  longitude: longitudeSchema,
  category: z.string().nullable(),
  provider: z.string().min(1),
  attribution: z.string().min(1)
});

export const destinationSearchResponseSchema = z.object({
  query: z.string(),
  provider: z.string(),
  attribution: z.string(),
  cached: z.boolean(),
  results: z.array(destinationSearchResultSchema)
});

export const journeyCreateSchema = z.object({
  id: uuidV7Schema,
  destinationId: uuidSchema.nullable().default(null),
  destinationName: z.string().trim().min(1).max(120),
  destinationLatitude: latitudeSchema,
  destinationLongitude: longitudeSchema,
  geofenceRadiusM: z.number().int().min(25).max(1000).default(100),
  originLatitude: latitudeSchema,
  originLongitude: longitudeSchema,
  initialEta: isoTimestampSchema,
  routingSource: z.string().trim().min(1).max(60),
  etaIsOffline: z.boolean(),
  preferredRouteMode: routeModeSchema.optional()
});

export const etaConfidenceSchema = z.enum(["high", "medium", "low"]);
export const routingModeSchema = z.enum(["online", "cached", "offline"]);
export const routeCoordinateSchema = z.tuple([longitudeSchema, latitudeSchema]);

export const journeyPatchSchema = z.object({
  currentEta: isoTimestampSchema.optional(),
  routingSource: z.string().trim().min(1).max(60).optional(),
  etaIsOffline: z.boolean().optional(),
  state: journeyStateSchema.optional(),
  trafficAware: z.boolean().optional(),
  confidence: etaConfidenceSchema.optional(),
  distanceRemainingM: z.number().finite().min(0).max(5_000_000).nullable().optional(),
  routeGeometry: z.array(routeCoordinateSchema).max(2000).nullable().optional(),
  etaCalculatedAt: isoTimestampSchema.nullable().optional()
});

export const journeyAcknowledgeSchema = z.object({
  action: z.enum(["im_safe", "extend_eta", "need_assistance"]),
  extendMinutes: z.number().int().min(1).max(240).optional()
});

export const journeySummarySchema = z.object({
  id: uuidV7Schema,
  userId: uuidSchema,
  destinationId: uuidSchema.nullable(),
  destinationName: z.string(),
  destinationLatitude: latitudeSchema,
  destinationLongitude: longitudeSchema,
  geofenceRadiusM: z.number().int(),
  originLatitude: latitudeSchema,
  originLongitude: longitudeSchema,
  initialEta: isoTimestampSchema,
  currentEta: isoTimestampSchema,
  routingSource: z.string(),
  etaIsOffline: z.boolean(),
  state: journeyStateSchema,
  startedAt: isoTimestampSchema,
  completedAt: isoTimestampSchema.nullable(),
  preferredRouteMode: routeModeSchema.optional(),
  updatedAt: isoTimestampSchema.optional(),
  trafficAware: z.boolean().optional(),
  confidence: etaConfidenceSchema.optional(),
  distanceRemainingM: z.number().nonnegative().nullable().optional(),
  routeGeometry: z.array(routeCoordinateSchema).nullable().optional(),
  etaCalculatedAt: isoTimestampSchema.nullable().optional()
});

export const routingEstimateRequestSchema = z.object({
  originLatitude: latitudeSchema,
  originLongitude: longitudeSchema,
  destinationLatitude: latitudeSchema,
  destinationLongitude: longitudeSchema,
  mode: z.enum(["driving", "walking", "transit"]).default("driving"),
  bypassCache: z.boolean().optional()
});

export const routingEstimateResponseSchema = z.object({
  durationSeconds: z.number().int().nonnegative(),
  distanceMeters: z.number().nonnegative(),
  estimatedArrival: isoTimestampSchema,
  routingSource: z.string(),
  routingMode: routingModeSchema,
  etaIsOffline: z.boolean(),
  isCached: z.boolean(),
  trafficAware: z.boolean(),
  confidence: etaConfidenceSchema,
  calculatedAt: isoTimestampSchema,
  geometry: z.array(routeCoordinateSchema)
});

export const routingProviderStatusSchema = z.object({
  provider: z.string(),
  available: z.boolean(),
  trafficAware: z.boolean(),
  checkedAt: isoTimestampSchema,
  providers: z
    .array(
      z.object({
        id: z.string(),
        kind: z.enum(["commercial_traffic", "self_hosted", "cached", "offline"]),
        available: z.boolean(),
        trafficAware: z.boolean()
      })
    )
    .optional()
});

export const emergencyEventCreateSchema = z.object({
  id: uuidV7Schema,
  deviceId: uuidSchema,
  journeyId: uuidV7Schema.nullable().default(null),
  eventType: z.enum(["sos", "delay_escalation", "battery_critical", "sensor_unavailable"]),
  locationRecordId: uuidV7Schema.nullable().default(null),
  activatedAt: isoTimestampSchema
});

export const emergencyEventResponseSchema = z.object({
  id: uuidV7Schema,
  userId: uuidSchema,
  deviceId: uuidSchema,
  journeyId: uuidV7Schema.nullable(),
  eventType: z.enum(["sos", "delay_escalation", "battery_critical", "sensor_unavailable"]),
  locationRecordId: uuidV7Schema.nullable(),
  status: z.enum(["active", "acknowledged", "cancelled", "resolved"]),
  activatedAt: isoTimestampSchema,
  acknowledgedAt: isoTimestampSchema.nullable(),
  resolvedAt: isoTimestampSchema.nullable()
});

export const emergencyResolveSchema = z.object({
  resolution: z.enum(["cancelled", "resolved"]),
  reason: z.string().trim().max(240).optional()
});

export const deviceHealthHeartbeatSchema = z.object({
  id: uuidV7Schema,
  deviceId: uuidSchema,
  batteryLevel: z.number().int().min(0).max(100),
  chargingStatus: z.boolean(),
  gpsStatus: z.enum(["enabled", "disabled", "permission_denied"]),
  networkStatus: networkStatusSchema,
  permissionStatus: z.object({
    fineLocation: z.boolean(),
    backgroundLocation: z.boolean(),
    notifications: z.boolean(),
    sms: z.boolean()
  }),
  recordedAt: isoTimestampSchema
});

export const auditEventSchema = z.object({
  id: uuidV7Schema,
  actorId: uuidSchema.nullable(),
  action: z.string().min(1),
  resourceType: z.string().min(1),
  resourceId: z.string().min(1),
  timestamp: isoTimestampSchema,
  metadata: z.record(z.string(), z.unknown())
});

export const auditEventsResponseSchema = z.object({
  items: z.array(auditEventSchema),
  pagination: paginationMetaSchema
});

export const healthResponseSchema = z.object({
  status: z.literal("ok"),
  service: z.literal("kavach-api"),
  timestamp: isoTimestampSchema
});

export const emptyAckResponseSchema = z.object({
  ok: z.literal(true)
});
