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

export const authLoginSchema = z.object({
  phoneNumber: z
    .string()
    .trim()
    .regex(/^\+[1-9]\d{6,14}$/),
  password: z.string().min(1).max(128),
  deviceId: uuidSchema.optional()
});

export const deviceRegisterSchema = z.object({
  deviceName: z.string().trim().min(1).max(80),
  platform: z.enum(["android", "web"]),
  pushToken: z.string().trim().min(1).max(512).nullable().optional()
});

export const contactInvitationCreateSchema = z.object({
  relationship: z.string().trim().min(1).max(60),
  permissionScope: permissionScopeSchema,
  expiresInMinutes: z.number().int().min(5).max(1440).default(60)
});

export const contactInvitationAcceptSchema = z.object({
  invitationCode: z.string().trim().min(6).max(64)
});

export const locationRecordInputSchema = z.object({
  id: uuidV7Schema,
  deviceId: uuidSchema,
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
  etaIsOffline: z.boolean()
});

export const journeyPatchSchema = z.object({
  currentEta: isoTimestampSchema.optional(),
  routingSource: z.string().trim().min(1).max(60).optional(),
  etaIsOffline: z.boolean().optional(),
  state: journeyStateSchema.optional()
});

export const emergencyEventCreateSchema = z.object({
  id: uuidV7Schema,
  deviceId: uuidSchema,
  journeyId: uuidV7Schema.nullable().default(null),
  eventType: z.enum(["sos", "delay_escalation", "battery_critical", "sensor_unavailable"]),
  locationRecordId: uuidV7Schema.nullable().default(null),
  activatedAt: isoTimestampSchema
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

export const healthResponseSchema = z.object({
  status: z.literal("ok"),
  service: z.literal("kavach-api"),
  timestamp: isoTimestampSchema
});
