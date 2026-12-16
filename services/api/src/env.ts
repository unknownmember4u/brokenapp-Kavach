import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().min(1).default("0.0.0.0"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  DATABASE_URL: z.string().min(1).optional(),
  REDIS_URL: z.string().min(1).optional(),
  CORS_ORIGINS: z.string().optional(),
  PROVISIONING_SECRET: z.string().min(16).optional(),
  PROVISIONING_SECRET_HASH: z
    .string()
    .regex(/^[0-9a-f]{64}$/i)
    .optional(),
  JWT_ACTIVE_KID: z.string().min(1).optional(),
  JWT_PRIVATE_KEY_PEM: z.string().min(1).optional(),
  JWT_PUBLIC_KEY_PEM: z.string().min(1).optional(),
  JWT_RETIRED_PUBLIC_KEYS_JSON: z.string().optional(),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_SECONDS: z.coerce.number().int().min(300).max(7_776_000).default(2_592_000),
  LOCATION_RETENTION_HOURS: z.coerce.number().int().min(1).max(720).default(72),
  LOCATION_STALE_THRESHOLD_MS: z.coerce.number().int().min(10_000).max(3_600_000).default(120_000),
  BODY_LIMIT_BYTES: z.coerce.number().int().min(1024).max(5_242_880).default(524_288),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(10_000).default(120),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(1_000).default(20),
  TILE_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(10_000).default(600),
  TILES_DIR: z.string().min(1).optional(),
  TILES_REGIONS_FILE: z.string().min(1).optional(),
  GEOCODER_BASE_URL: z.string().url().default("https://nominatim.openstreetmap.org"),
  GEOCODER_USER_AGENT: z.string().min(3).default("KAVACH-Safety-Backend/1.0 (self-hosted)"),
  VALHALLA_BASE_URL: z.string().url().optional(),
  TRAFFIC_ROUTING_BASE_URL: z.string().url().optional(),
  TRAFFIC_ROUTING_API_KEY: z.string().min(1).optional(),
  ROUTING_TIMEOUT_MS: z.coerce.number().int().min(300).max(15_000).default(2500),
  ROUTING_CACHE_TTL_MS: z.coerce.number().int().min(60_000).max(604_800_000).default(21_600_000),
  WEB_PUSH_VAPID_PUBLIC_KEY: z.string().min(1).optional(),
  WEB_PUSH_VAPID_PRIVATE_KEY: z.string().min(1).optional(),
  WEB_PUSH_VAPID_SUBJECT: z.string().min(3).default("mailto:admin@kavach.invalid")
});

export type ApiEnv = z.infer<typeof envSchema>;

export function parseEnv(raw: NodeJS.ProcessEnv = process.env): ApiEnv {
  return envSchema.parse(raw);
}
