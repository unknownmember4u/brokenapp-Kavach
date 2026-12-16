import { PassThrough } from "node:stream";
import { createGunzip } from "node:zlib";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import { AuditService } from "@kavach/audit";
import {
  AuthService,
  AuthorizationGuard,
  DomainError,
  JwtKeyManager,
  hashSecret
} from "@kavach/auth";
import { ContactsService } from "@kavach/contacts";
import { DeviceService, type DeviceApprovalVerifier } from "@kavach/devices";
import { EmergencyService } from "@kavach/emergency";
import { DeviceHealthService } from "@kavach/health";
import { DestinationService, JourneyService } from "@kavach/journeys";
import { LocationService } from "@kavach/location";
import {
  CommercialTrafficRoutingProvider,
  NominatimGeocodingProvider,
  OfflineDistanceRoutingProvider,
  RoutingCoordinator,
  ValhallaRoutingProvider,
  type RoutingProvider
} from "@kavach/routing";
import type { ApiErrorEnvelope } from "@kavach/shared-types";
import Fastify, { type FastifyInstance } from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import type { Redis } from "ioredis";
import { Pool } from "pg";
import { ZodError } from "zod";
import { parseEnv } from "./env.js";
import { HeartbeatMonitorService } from "./health/heartbeat-monitor.js";
import { registerAuditRoutes } from "./routes/audit.js";
import { createAuthenticateHook } from "./routes/auth-guard.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerContactRoutes } from "./routes/contacts.js";
import { registerDestinationRoutes } from "./routes/destinations.js";
import { registerDeviceRoutes } from "./routes/devices.js";
import { registerEmergencyRoutes } from "./routes/emergency.js";
import { registerHealthRoutes } from "./routes/health.js";
import { registerJourneyRoutes } from "./routes/journeys.js";
import { registerLocationRoutes } from "./routes/locations.js";
import { registerNotificationRoutes } from "./routes/notifications.js";
import {
  NotificationDeliveryService,
  type WebPushConfig
} from "./notifications/notification-service.js";
import { registerRoutingRoutes } from "./routes/routing.js";
import { registerSettingsRoutes } from "./routes/settings.js";
import { registerStreamRoutes } from "./routes/stream.js";
import { registerTileRoutes } from "./routes/tiles.js";
import { registerUserRoutes } from "./routes/users.js";
import { createMemoryRepositoryBundle } from "./storage/memory-store.js";
import { createPostgresRepositoryBundle } from "./storage/postgres-store.js";
import type { RepositoryBundle } from "./storage/types.js";
import { SseHub } from "./stream/sse-hub.js";

export interface BuildAppOptions {
  logger?: boolean;
  corsOrigins?: string[];
  repositories?: RepositoryBundle;
  pool?: Pool;
  redis?: Redis;
  provisioningSecret?: string;
  provisioningSecretHash?: string;
  jwtKeys?: JwtKeyManager;
  rateLimitMax?: number;
  authRateLimitMax?: number;
  tileRateLimitMax?: number;
  tilesDir?: string;
  tilesRegionsFile?: string;
  bodyLimitBytes?: number;
  locationRetentionHours?: number;
  locationStaleThresholdMs?: number;
  approvalVerifier?: DeviceApprovalVerifier;
  routingProvider?: RoutingProvider;
  geocodingProvider?: NominatimGeocodingProvider;
  webPushConfig?: WebPushConfig;
}

export interface KavachRuntimeContext {
  repositories: RepositoryBundle;
  jwtKeys: JwtKeyManager;
  authService: AuthService;
  deviceService: DeviceService;
  contactsService: ContactsService;
  locationService: LocationService;
  healthService: DeviceHealthService;
  heartbeatMonitor: HeartbeatMonitorService;
  journeyService: JourneyService;
  emergencyService: EmergencyService;
  destinationService: DestinationService;
  routingProvider: RoutingProvider;
  geocodingProvider: NominatimGeocodingProvider;
  auditService: AuditService;
  authGuard: AuthorizationGuard;
  sseHub: SseHub;
  notificationDelivery: NotificationDeliveryService;
}

declare module "fastify" {
  interface FastifyInstance {
    kavach: KavachRuntimeContext;
  }
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const env = parseEnv();
  const bodyLimitBytes = options.bodyLimitBytes ?? env.BODY_LIMIT_BYTES;
  const rateLimitMax = options.rateLimitMax ?? env.RATE_LIMIT_MAX;
  const authRateLimitMax = options.authRateLimitMax ?? env.AUTH_RATE_LIMIT_MAX;

  const allowedOrigins =
    options.corsOrigins ??
    (env.CORS_ORIGINS
      ? env.CORS_ORIGINS.split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : []);
  if (allowedOrigins.includes("*")) {
    throw new Error("Wildcard CORS origin '*' is forbidden when credentials are enabled");
  }
  if (
    env.NODE_ENV === "production" &&
    !options.jwtKeys &&
    (!env.JWT_PRIVATE_KEY_PEM || !env.JWT_PUBLIC_KEY_PEM)
  ) {
    throw new Error(
      "JWT_PRIVATE_KEY_PEM and JWT_PUBLIC_KEY_PEM are required when NODE_ENV=production"
    );
  }

  const app = Fastify({
    bodyLimit: bodyLimitBytes,
    logger: options.logger ?? {
      level: env.LOG_LEVEL,
      redact: {
        paths: [
          "req.headers.authorization",
          "req.headers.cookie",
          'req.headers["x-kavach-secret"]',
          "*.password",
          "*.refreshToken",
          "*.accessToken",
          "*.token",
          "*.secret",
          "*.provisioningSecret",
          "*.invitationCode",
          "*.manualCode",
          "*.qrPayload",
          "*.recoveryCode",
          "*.approvalCode",
          "*.p256dhKey",
          "*.authKey",
          "*.pushToken",
          "*.recipient",
          "*.address",
          "*.latitude",
          "*.longitude",
          "*.phoneNumber"
        ],
        censor: "[REDACTED]"
      }
    }
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  // Decompress gzip request bodies with strict uncompressed byte limit (zip-bomb protection)
  app.addHook("preParsing", async (request, _reply, payload) => {
    const contentEncoding = request.headers["content-encoding"];
    if (typeof contentEncoding !== "string" || contentEncoding.toLowerCase() !== "gzip") {
      return payload;
    }

    const gunzip = createGunzip();
    const out = Object.assign(new PassThrough(), { receivedEncodedLength: 0 });
    let totalBytes = 0;

    payload.on("data", (chunk: Buffer) => {
      out.receivedEncodedLength += chunk.length;
    });
    payload.on("error", (err) => {
      out.destroy(err);
    });
    gunzip.on("data", (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > bodyLimitBytes) {
        const err = Object.assign(new Error("Decompressed request body exceeds limit"), {
          statusCode: 413
        });
        gunzip.destroy(err);
        out.destroy(err);
        return;
      }
      out.write(chunk);
    });
    gunzip.on("end", () => {
      out.end();
    });
    gunzip.on("error", (err) => {
      const wrapped = Object.assign(new Error("Malformed gzip payload"), {
        statusCode: (err as { statusCode?: number }).statusCode ?? 400
      });
      out.destroy(wrapped);
    });

    payload.pipe(gunzip);
    return out;
  });

  await app.register(helmet, {
    contentSecurityPolicy: false
  });

  await app.register(cors, {
    origin:
      allowedOrigins.length > 0
        ? (origin, callback) => {
            if (!origin || allowedOrigins.includes(origin)) {
              callback(null, true);
              return;
            }
            callback(null, false);
          }
        : false,
    credentials: true
  });

  await app.register(rateLimit, {
    max: rateLimitMax,
    timeWindow: "1 minute",
    ...(options.redis ? { redis: options.redis } : {})
  });

  let repositories: RepositoryBundle;
  if (options.repositories) {
    repositories = options.repositories;
  } else if (options.pool) {
    repositories = createPostgresRepositoryBundle(options.pool, options.redis);
  } else if (env.DATABASE_URL) {
    const pool = new Pool({ connectionString: env.DATABASE_URL });
    repositories = createPostgresRepositoryBundle(pool, options.redis);
  } else {
    repositories = createMemoryRepositoryBundle();
  }

  let retiredPublicKeys: Array<{ kid: string; publicKeyPem: string }> = [];
  if (env.JWT_RETIRED_PUBLIC_KEYS_JSON) {
    try {
      const parsed = JSON.parse(env.JWT_RETIRED_PUBLIC_KEYS_JSON) as Array<{
        kid: string;
        publicKeyPem: string;
      }>;
      if (Array.isArray(parsed)) {
        retiredPublicKeys = parsed;
      }
    } catch {
      throw new Error("Invalid JWT_RETIRED_PUBLIC_KEYS_JSON format");
    }
  }

  const jwtKeys =
    options.jwtKeys ??
    new JwtKeyManager({
      activeKid: env.JWT_ACTIVE_KID,
      privateKeyPem: env.JWT_PRIVATE_KEY_PEM,
      publicKeyPem: env.JWT_PUBLIC_KEY_PEM,
      retiredPublicKeys
    });

  const provisioningSecretHash =
    options.provisioningSecretHash ??
    (options.provisioningSecret
      ? hashSecret(options.provisioningSecret)
      : (env.PROVISIONING_SECRET_HASH ??
        (env.PROVISIONING_SECRET ? hashSecret(env.PROVISIONING_SECRET) : undefined)));

  const auditService = new AuditService(repositories.auditRepo);
  const authGuard = new AuthorizationGuard(repositories.relationshipLookup, auditService);
  const sseHub = new SseHub(authGuard);
  const notificationDelivery = new NotificationDeliveryService(
    repositories.notificationRepo,
    repositories.contactsRepo,
    sseHub,
    options.webPushConfig ?? {
      publicKey: env.WEB_PUSH_VAPID_PUBLIC_KEY,
      privateKey: env.WEB_PUSH_VAPID_PRIVATE_KEY,
      subject: env.WEB_PUSH_VAPID_SUBJECT
    }
  );
  const notificationRetryTimer = setInterval(() => {
    void notificationDelivery.retryDue().catch((error: unknown) => {
      app.log.error({ err: error }, "Notification retry pass failed");
    });
  }, 15_000);
  notificationRetryTimer.unref();

  const sessionRevocationHook = {
    async onSessionsRevoked(event: {
      userId?: string;
      deviceId?: string | null;
      familyId?: string;
      sessionId?: string;
    }): Promise<void> {
      await repositories.markSessionsRevokedCache?.(event);
      sseHub.closeForRevokedSessions(event);
    }
  };

  const authService = new AuthService(repositories.authRepo, jwtKeys, {
    accessTokenTtlSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
    refreshTokenTtlSeconds: env.REFRESH_TOKEN_TTL_SECONDS,
    provisioningSecretHash,
    deviceLookup: repositories.deviceLookup,
    audit: auditService,
    revocationHook: sessionRevocationHook
  });

  const deviceService = new DeviceService(
    repositories.deviceRepo,
    repositories.authRepo,
    authService,
    {
      audit: auditService,
      revocationHook: sessionRevocationHook,
      approvalVerifier: options.approvalVerifier
    }
  );

  const contactsService = new ContactsService(repositories.contactsRepo, {
    audit: auditService,
    revocationHook: {
      async onContactRevoked(event): Promise<void> {
        if (event.contactUserId) {
          await repositories.invalidateRelationshipCache?.(
            event.primaryUserId,
            event.contactUserId
          );
        }
        sseHub.closeForRevokedContact(event.primaryUserId, event.contactUserId);
      }
    }
  });

  const locationService = new LocationService(
    repositories.locationRepo,
    authGuard,
    repositories.deviceLookup,
    repositories.subjectResolver,
    {
      staleThresholdMs: options.locationStaleThresholdMs ?? env.LOCATION_STALE_THRESHOLD_MS,
      retentionHours: options.locationRetentionHours ?? env.LOCATION_RETENTION_HOURS,
      audit: auditService,
      eventHook: {
        async onLocationUpdated(subjectUserId, latest): Promise<void> {
          await sseHub.publishLocation(subjectUserId, latest);
          await sseHub.publishPresence(subjectUserId, {
            subjectUserId,
            status: latest.isStale ? "background_or_idle" : "online",
            lastSeenAt: latest.receivedAt ?? latest.recordedAt,
            deviceId: latest.deviceId
          });
        }
      }
    }
  );

  const healthService = new DeviceHealthService(
    repositories.healthRepo,
    authGuard,
    repositories.deviceLookup,
    repositories.subjectResolver,
    {
      async onHealthUpdated(subjectUserId, snapshot): Promise<void> {
        await sseHub.publishHealth(subjectUserId, snapshot);
      }
    }
  );

  const heartbeatMonitor = new HeartbeatMonitorService(
    repositories.heartbeatMonitorRepo,
    repositories.userSettingsRepo,
    authGuard,
    repositories.subjectResolver,
    notificationDelivery
  );
  const heartbeatMonitorTimer = setInterval(() => {
    void heartbeatMonitor.checkDueAlerts().catch((error: unknown) => {
      app.log.error({ err: error }, "Heartbeat monitor pass failed");
    });
  }, 30_000);
  heartbeatMonitorTimer.unref();

  const journeyService = new JourneyService(
    repositories.journeyRepo,
    authGuard,
    repositories.subjectResolver,
    {
      audit: auditService,
      eventHook: {
        async onJourneyUpdated(subjectUserId, journey): Promise<void> {
          await sseHub.publishJourneyUpdated(subjectUserId, journey);
        }
      }
    }
  );

  const emergencyService = new EmergencyService(
    repositories.emergencyRepo,
    authGuard,
    repositories.deviceLookup
  );

  const destinationService = new DestinationService(repositories.destinationRepo);
  const routingProvider =
    options.routingProvider ??
    new RoutingCoordinator({
      commercialTraffic:
        env.TRAFFIC_ROUTING_BASE_URL && env.TRAFFIC_ROUTING_API_KEY
          ? new CommercialTrafficRoutingProvider({
              baseUrl: env.TRAFFIC_ROUTING_BASE_URL,
              apiKey: env.TRAFFIC_ROUTING_API_KEY,
              timeoutMs: env.ROUTING_TIMEOUT_MS
            })
          : null,
      selfHostedValhalla: env.VALHALLA_BASE_URL
        ? new ValhallaRoutingProvider({
            baseUrl: env.VALHALLA_BASE_URL,
            timeoutMs: env.ROUTING_TIMEOUT_MS
          })
        : null,
      routeCache: repositories.routeCacheRepo,
      offlineFallback: new OfflineDistanceRoutingProvider(),
      cacheTtlMs: env.ROUTING_CACHE_TTL_MS
    });
  const geocodingProvider =
    options.geocodingProvider ??
    new NominatimGeocodingProvider({
      baseUrl: env.GEOCODER_BASE_URL,
      userAgent: env.GEOCODER_USER_AGENT,
      cache: repositories.geocodeCacheRepo
    });

  app.decorate("kavach", {
    repositories,
    jwtKeys,
    authService,
    deviceService,
    contactsService,
    locationService,
    healthService,
    heartbeatMonitor,
    journeyService,
    emergencyService,
    destinationService,
    routingProvider,
    geocodingProvider,
    auditService,
    authGuard,
    sseHub,
    notificationDelivery
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof DomainError) {
      const payload: ApiErrorEnvelope = {
        error: {
          code: error.code,
          message: error.message,
          requestId: request.id
        }
      };
      return reply.status(error.statusCode).send(payload);
    }

    if (error instanceof ZodError) {
      const payload: ApiErrorEnvelope = {
        error: {
          code: "VALIDATION_ERROR",
          message: "Request validation failed",
          requestId: request.id
        }
      };
      return reply.status(400).send(payload);
    }

    const errWithCode = error as { statusCode?: unknown; code?: unknown; message?: unknown };
    const statusCode = typeof errWithCode.statusCode === "number" ? errWithCode.statusCode : 500;

    if (statusCode === 400 || errWithCode.code === "FST_ERR_VALIDATION") {
      const payload: ApiErrorEnvelope = {
        error: {
          code: "VALIDATION_ERROR",
          message: "Request validation failed",
          requestId: request.id
        }
      };
      return reply.status(400).send(payload);
    }

    if (statusCode === 413) {
      const payload: ApiErrorEnvelope = {
        error: {
          code: "VALIDATION_ERROR",
          message: "Request payload exceeds size limit",
          requestId: request.id
        }
      };
      return reply.status(413).send(payload);
    }

    if (statusCode === 429) {
      const payload: ApiErrorEnvelope = {
        error: {
          code: "RATE_LIMITED",
          message: "Rate limit exceeded",
          requestId: request.id
        }
      };
      return reply.status(429).send(payload);
    }

    request.log.error({ err: error }, "Unhandled API error");
    const payload: ApiErrorEnvelope = {
      error: {
        code: "INTERNAL_ERROR",
        message: "Internal server error",
        requestId: request.id
      }
    };
    return reply.status(statusCode >= 400 ? statusCode : 500).send(payload);
  });

  app.setNotFoundHandler((request, reply) => {
    const payload: ApiErrorEnvelope = {
      error: {
        code: "NOT_FOUND",
        message: "Route not found",
        requestId: request.id
      }
    };
    return reply.status(404).send(payload);
  });

  const authenticate = createAuthenticateHook(authService);
  registerHealthRoutes(app, healthService, heartbeatMonitor, authenticate);
  registerSettingsRoutes(
    app,
    repositories.userSettingsRepo,
    auditService,
    repositories.idempotencyRepo,
    authenticate
  );
  registerAuthRoutes(app, authService, authenticate, authRateLimitMax);
  registerUserRoutes(app, authService, authenticate);
  registerDeviceRoutes(app, deviceService, authenticate, authRateLimitMax);
  registerContactRoutes(app, contactsService, authenticate, authRateLimitMax);
  registerDestinationRoutes(
    app,
    destinationService,
    geocodingProvider,
    repositories.idempotencyRepo,
    authenticate
  );
  registerJourneyRoutes(app, journeyService, repositories.idempotencyRepo, authenticate);
  registerEmergencyRoutes(app, emergencyService, repositories.idempotencyRepo, authenticate);
  registerRoutingRoutes(app, routingProvider, authenticate);
  registerLocationRoutes(app, locationService, authenticate);
  registerNotificationRoutes(
    app,
    repositories.notificationRepo,
    notificationDelivery,
    authenticate
  );
  registerAuditRoutes(app, auditService, authenticate);
  registerTileRoutes(app, authenticate, {
    tilesDir: options.tilesDir ?? env.TILES_DIR,
    regionsFile: options.tilesRegionsFile ?? env.TILES_REGIONS_FILE,
    rateLimitMax: options.tileRateLimitMax ?? env.TILE_RATE_LIMIT_MAX
  });
  registerStreamRoutes(app, authGuard, repositories.subjectResolver, sseHub, authenticate);

  app.addHook("onClose", async () => {
    clearInterval(notificationRetryTimer);
    clearInterval(heartbeatMonitorTimer);
    sseHub.closeAll();
    await repositories.close();
  });

  return app;
}
