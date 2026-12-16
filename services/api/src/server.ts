import { Redis } from "ioredis";
import { Pool } from "pg";
import { buildApp } from "./app.js";
import { parseEnv } from "./env.js";

const env = parseEnv();

const pool = env.DATABASE_URL ? new Pool({ connectionString: env.DATABASE_URL }) : undefined;
const redis = env.REDIS_URL
  ? new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2, enableReadyCheck: true })
  : undefined;

const app = await buildApp({ pool, redis });

let isShuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (isShuttingDown) return;
  isShuttingDown = true;
  app.log.info({ signal }, "Shutting down KAVACH API gracefully");
  try {
    await app.close();
    process.exit(0);
  } catch (error) {
    app.log.error({ err: error }, "Error during graceful shutdown");
    process.exit(1);
  }
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

try {
  await app.listen({ port: env.PORT, host: env.HOST });
} catch (error) {
  app.log.error(error);
  await app.close().catch(() => {});
  process.exit(1);
}
