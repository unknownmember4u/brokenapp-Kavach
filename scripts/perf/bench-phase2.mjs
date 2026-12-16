/* global Buffer, console, performance, fetch, process, URL */
import { writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { hashPassword, verifyPassword } from "../../internal/auth/dist/index.js";
import { generateUuidV7 } from "../../packages/shared-types/dist/index.js";
import { buildApp } from "../../services/api/dist/app.js";

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[idx].toFixed(3));
}

async function runArgon2idBenchmark(iterations = 20) {
  const hashTimes = [];
  const verifyTimes = [];

  // Warmup
  const warmupHash = await hashPassword("warmup-password-kavach-2026");
  await verifyPassword(warmupHash, "warmup-password-kavach-2026");

  for (let i = 0; i < iterations; i += 1) {
    const t0 = performance.now();
    const hashed = await hashPassword(`kavach-bench-pass-${i}`);
    const t1 = performance.now();
    const ok = await verifyPassword(hashed, `kavach-bench-pass-${i}`);
    const t2 = performance.now();
    if (!ok) throw new Error("Argon2id verification failed during benchmark");
    hashTimes.push(t1 - t0);
    verifyTimes.push(t2 - t1);
  }

  hashTimes.sort((a, b) => a - b);
  verifyTimes.sort((a, b) => a - b);

  return {
    params: { algorithm: "argon2id", memoryCostKiB: 19456, timeCost: 2, parallelism: 1 },
    iterations,
    hashMs: {
      p50: percentile(hashTimes, 50),
      p95: percentile(hashTimes, 95),
      max: percentile(hashTimes, 100)
    },
    verifyMs: {
      p50: percentile(verifyTimes, 50),
      p95: percentile(verifyTimes, 95),
      max: percentile(verifyTimes, 100)
    }
  };
}

async function runIngestionLoadTest() {
  const provisioningSecret = "bench-provisioning-secret-2026-0001";
  const app = await buildApp({
    logger: false,
    provisioningSecret,
    rateLimitMax: 100_000,
    authRateLimitMax: 100_000
  });

  const address = await app.listen({ port: 0, host: "127.0.0.1" });
  try {
    const provRes = await fetch(`${address}/api/v1/auth/provision`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provisioningSecret,
        primaryUser: {
          displayName: "Bench Primary",
          phoneNumber: "+919800000001",
          password: "bench-primary-password-123",
          role: "primary"
        },
        trustedContact: {
          displayName: "Bench Contact",
          phoneNumber: "+919800000002",
          password: "bench-contact-password-123",
          role: "trusted_contact"
        }
      })
    });
    if (!provRes.ok) throw new Error(`Provision failed: ${provRes.status}`);

    const loginRes = await fetch(`${address}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phoneNumber: "+919800000001",
        password: "bench-primary-password-123"
      })
    });
    const initialTokens = await loginRes.json();

    const regRes = await fetch(`${address}/api/v1/devices/register`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${initialTokens.accessToken}`
      },
      body: JSON.stringify({ deviceName: "Bench Device", platform: "android" })
    });
    const device = await regRes.json();

    const boundLoginRes = await fetch(`${address}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phoneNumber: "+919800000001",
        password: "bench-primary-password-123",
        deviceId: device.id
      })
    });
    const tokens = await boundLoginRes.json();

    const totalBatches = 200;
    const batchSize = 25;
    const concurrency = 10;
    const latencies = [];
    let seq = 1;
    let totalAccepted = 0;

    // Warmup 5 batches
    for (let w = 0; w < 5; w += 1) {
      const payload = gzipSync(
        Buffer.from(
          JSON.stringify({
            records: [
              {
                id: generateUuidV7(),
                deviceId: device.id,
                clientSeq: seq++,
                latitude: 28.6139,
                longitude: 77.209,
                accuracy: 6.0,
                provider: "fused",
                batteryLevel: 85,
                networkStatus: "online_cellular",
                recordedAt: new Date().toISOString()
              }
            ]
          })
        )
      );
      await fetch(`${address}/api/v1/locations`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Encoding": "gzip",
          Authorization: `Bearer ${tokens.accessToken}`
        },
        body: payload
      });
    }

    const startWall = performance.now();
    let nextBatch = 0;
    async function worker() {
      while (nextBatch < totalBatches) {
        nextBatch += 1;
        const records = [];
        const baseNow = Date.now();
        for (let i = 0; i < batchSize; i += 1) {
          records.push({
            id: generateUuidV7(baseNow),
            deviceId: device.id,
            clientSeq: seq++,
            latitude: 28.6139 + i * 0.0001,
            longitude: 77.209 + i * 0.0001,
            accuracy: 6.5,
            altitude: 215,
            speed: 4.2,
            bearing: 90,
            provider: "fused",
            isMock: false,
            batteryLevel: 84,
            networkStatus: "online_cellular",
            recordedAt: new Date(baseNow).toISOString()
          });
        }
        const gz = gzipSync(Buffer.from(JSON.stringify({ records })));
        const t0 = performance.now();
        const resp = await fetch(`${address}/api/v1/locations`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Content-Encoding": "gzip",
            Authorization: `Bearer ${tokens.accessToken}`
          },
          body: gz
        });
        const body = await resp.json();
        const t1 = performance.now();
        if (!resp.ok || body.acceptedCount !== batchSize) {
          throw new Error(`Ingest batch failed: ${resp.status} ${JSON.stringify(body)}`);
        }
        totalAccepted += body.acceptedCount;
        latencies.push(t1 - t0);
      }
    }

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    const totalMs = performance.now() - startWall;
    latencies.sort((a, b) => a - b);

    const p95 = percentile(latencies, 95);
    return {
      budgetId: "P-17",
      targetP95Ms: 100,
      passesP17Budget: p95 <= 100,
      storageBackend: "MemoryStore (PostgreSQL daemon unavailable in local environment)",
      totalRequests: totalBatches,
      batchSize,
      totalLocationsIngested: totalAccepted,
      concurrency,
      totalDurationMs: Number(totalMs.toFixed(2)),
      throughputLocationsPerSec: Number(((totalAccepted / totalMs) * 1000).toFixed(1)),
      latencyMs: {
        p50: percentile(latencies, 50),
        p95,
        p99: percentile(latencies, 99),
        max: percentile(latencies, 100)
      }
    };
  } finally {
    await app.close();
  }
}

const argon2id = await runArgon2idBenchmark(20);
const ingestion = await runIngestionLoadTest();
const report = {
  recordedAt: new Date().toISOString(),
  nodeVersion: process.version,
  platform: process.platform,
  arch: process.arch,
  argon2id,
  ingestion
};

writeFileSync(
  new URL("../../docs/testing/perf-results/phase-2-bench.json", import.meta.url),
  JSON.stringify(report, null, 2) + "\n"
);
console.warn(JSON.stringify(report, null, 2));
