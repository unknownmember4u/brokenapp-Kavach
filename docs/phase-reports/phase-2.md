# Phase 2 Report: Backend, Authentication and Trusted Contact Pairing

**Branch:** `phase-2/backend-auth-pairing`
**Date:** 2026-12-16
**PRD References:** Sections 4.1, 4.2, 4.3, 4.10, 4.11, 5.2, 6.2–6.4, 7.1–7.4, 8.1–8.3, 9, 11, 12, 15, 17 (Phase 2), 21, Addendum A

## 1. Implemented Scope

### 1.1 Database Schema, Contracts & Validation

- **Migration [`0003_phase2_auth_pairing_sync.sql`](file:///home/prakash/Projects/Kavach/services/api/migrations/0003_phase2_auth_pairing_sync.sql):** Added `provisioning_state` (singleton permanent lock), `recovery_codes`, `jwt_signing_keys`, `devices` replacement/revocation columns + partial unique active Android index, dual-acceptance columns on `pairing_invitations` and `trusted_contacts`, and `location_records.client_seq`.
- **Packages:** Extended [`@kavach/shared-types`](file:///home/prakash/Projects/Kavach/packages/shared-types/src/index.ts), [`@kavach/validation`](file:///home/prakash/Projects/Kavach/packages/validation/src/index.ts), and [`@kavach/contracts`](file:///home/prakash/Projects/Kavach/packages/contracts/src/index.ts), and regenerated [`openapi.json`](file:///home/prakash/Projects/Kavach/packages/contracts/openapi.json) with zero schema drift.

### 1.2 Domain Modules (`internal/*`)

- **`internal/audit` ([`index.ts`](file:///home/prakash/Projects/Kavach/internal/audit/src/index.ts)):** `AuditService` with recursive `redactAuditMetadata` stripping passwords, tokens, provisioning/pairing/recovery secrets, phone numbers, and coordinates.
- **`internal/auth` ([`index.ts`](file:///home/prakash/Projects/Kavach/internal/auth/src/index.ts)):**
  - `hashPassword` / `verifyPassword` using Argon2id (`@node-rs/argon2`, `m=19456 KiB, t=2, p=1`).
  - `JwtKeyManager` using Ed25519 (`EdDSA`) asymmetric signing with `kid` headers and multi-key rotation (`rotateKey()`).
  - `AuthService`: one-time private provisioning (`provision`) creating primary user, trusted contact, and 8 single-use recovery codes per account then permanently locking `provisioning_state`; device-bound login; opaque 256-bit refresh token rotation (`family_id`) with reuse detection and full-family revocation; session revocation and secure logout.
  - Central policy function `canView(actor, subjectUserId, scope, relationship)` + `assertTrustedContactAccess` + `AuthorizationGuard` (`requireCanView` auditing denials).
- **`internal/devices` ([`index.ts`](file:///home/prakash/Projects/Kavach/internal/devices/src/index.ts)):** `DeviceService` for registration (single active Android device enforced), heartbeats, current-device retrieval with `serverTimeMs`, revocation (revoking bound sessions and closing SSE streams), and `replaceDevice` requiring password authentication plus a single-use recovery code or approval code.
- **`internal/contacts` ([`index.ts`](file:///home/prakash/Projects/Kavach/internal/contacts/src/index.ts)):** `ContactsService` generating 256-bit QR secrets and 8-char Crockford Base32 manual codes (stored as SHA-256 hashes), expiry, single-use, 5-attempt lockout, race-safe atomic `acceptInvitation`, explicit primary `confirmPairing` dual-acceptance gate, permission scopes, and immediate `revokeContact` closing SSE streams.
- **`internal/location` ([`index.ts`](file:///home/prakash/Projects/Kavach/internal/location/src/index.ts)):** `LocationService` for batch ingestion, per-item validation, UUIDv7 duplicate detection, server `receivedAt`, `isStale` evaluation, cursor-paginated history, retention window enforcement, and `pruneExpiredLocations`.
- **`internal/health` ([`index.ts`](file:///home/prakash/Projects/Kavach/internal/health/src/index.ts)):** `DeviceHealthService` recording idempotent heartbeats and reading latest snapshots via `canView(..., "deviceHealth")`.

### 1.3 Fastify Backend (`services/api`)

- [`app.ts`](file:///home/prakash/Projects/Kavach/services/api/src/app.ts) & [`server.ts`](file:///home/prakash/Projects/Kavach/services/api/src/server.ts): Modular routes for `auth`, `users`, `devices`, `contacts`, `locations`, `health`, `audit`, and `stream` (SSE).
- Security & ops controls: Pino log redaction, Zod compiler validation, gzip request decompression with zip-bomb byte cap (`413`), strict `CORS_ORIGINS` allowlist, `@fastify/rate-limit` (Redis-backed when configured, tighter limits on auth/pairing), `@fastify/helmet`, `bodyLimit`, and graceful shutdown closing SSE streams, PostgreSQL pool, and Redis client.
- Persistence adapters: [`postgres-store.ts`](file:///home/prakash/Projects/Kavach/services/api/src/storage/postgres-store.ts) (`pg` + `ioredis`) and [`memory-store.ts`](file:///home/prakash/Projects/Kavach/services/api/src/storage/memory-store.ts) (hermetic test store).

### 1.4 Native Background Sync (`apps/mobile/modules/kavach-core`)

- [`NativeTokenStore.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/auth/NativeTokenStore.kt): Android Keystore AES-256-GCM encrypted token persistence (`SharedPreferences`) never exposed to JS (`PublicSessionStatus` only).
- [`SyncEngine.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/sync/SyncEngine.kt), [`HttpSyncTransport.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/sync/HttpSyncTransport.kt), [`SyncWorker.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/sync/SyncWorker.kt): Gzipped batch uploads from durable SQLite `location_records`, exponential backoff with jitter, single-flight mutex token refresh on `401`, `NetworkType.CONNECTED` recovery, permanent vs transient error classification, `serverClockSkewMs` tracking, and UUIDv7 generation ([`UuidV7Generator.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/db/UuidV7Generator.kt)).
- [`KavachCoreModule.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/KavachCoreModule.kt) & [`index.ts`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/index.ts): Safe native auth/sync bridge methods (`getSessionStatus`, `configureApiBaseUrl`, `loginNative`, `logoutNative`, `triggerSyncNow`).

### 1.5 Trusted Contact Dashboard (`apps/dashboard`) & Deployment (`deploy/`)

- [`App.tsx`](file:///home/prakash/Projects/Kavach/apps/dashboard/src/App.tsx), [`apiClient.ts`](file:///home/prakash/Projects/Kavach/apps/dashboard/src/apiClient.ts), [`vite.config.ts`](file:///home/prakash/Projects/Kavach/apps/dashboard/vite.config.ts): Login, QR/manual-code pairing acceptance, in-memory session & refresh handling, text-based latest location + freshness/accuracy/battery/network display + live SSE stream toggle, PWA manifest/icon (`73.49 kB` gzip entry, passing `P-15 <= 200 KB`), and Workbox `NetworkOnly` rule + `navigateFallbackDenylist: [/^\/api\//]` so `/api/*` is never cached.
- [`docker-compose.yml`](file:///home/prakash/Projects/Kavach/deploy/compose/docker-compose.yml), [`services/api/Dockerfile`](file:///home/prakash/Projects/Kavach/services/api/Dockerfile), [`deploy/proxy/Dockerfile`](file:///home/prakash/Projects/Kavach/deploy/proxy/Dockerfile), [`Caddyfile`](file:///home/prakash/Projects/Kavach/deploy/proxy/Caddyfile): Non-root containers (`70:70` postgres, `999:999` redis, `1000:1000` api, `1001:1001` proxy), internal-only DB/Redis network (`internal: true`, zero published host ports), `cap_drop: [ALL]`, `no-new-privileges:true`, `read_only: true` on `api` and `proxy`.

## 2. Added Dependencies & Justifications

- `@node-rs/argon2@2.2.2` (`internal/auth`): Required by PRD Section 4.1/12.2 for Argon2id password hashing (Node 22.24.0 lacks native `crypto.argon2`). Server-only; 0 mobile APK/dashboard impact.
- `ioredis@6.2.0` (`services/api`): Required by PRD Section 7.1 for Redis session revocation caching and distributed rate-limiting (`@fastify/rate-limit`). Server-only; 0 mobile APK/dashboard impact.

## 3. Benchmarks & Load Test Evidence (`docs/testing/perf-results/phase-2-bench.json`)

Measured on host (`linux x64`, Node `v22.24.0`) via `node scripts/perf/bench-phase2.mjs`:

- **Argon2id (`m=19456 KiB, t=2, p=1`, 20 iterations):**
  - `hash`: p50 = `13.215 ms`, p95 = `16.972 ms`, max = `28.112 ms`
  - `verify`: p50 = `12.932 ms`, p95 = `18.841 ms`, max = `20.459 ms`
- **`P-17` Ingestion Load Test (`POST /api/v1/locations`):**
  - Scope: `200` HTTP requests over `127.0.0.1` (`10` concurrent workers, `25` locations/batch = `5,000` locations total, gzip-compressed JSON, Ed25519 JWT auth, Zod validation, **`MemoryStore`** backend)
  - Latency: p50 = `30.181 ms`, **p95 = `48.247 ms`** (target `<= 100 ms`), p99 = `62.493 ms`, max = `69.227 ms`
  - Throughput: `7,487.9 locations/sec`

## 4. Verification Results

- `pnpm run lint`: **PASS** (0 errors, 0 warnings).
- `pnpm run format:check`: **PASS**.
- `pnpm run build`: **PASS** (18/18 workspace projects; dashboard entry `73.49 kB` gzip <= `200 KB` `P-15`).
- `pnpm exec vitest run`: **PASS** (10 test files, 36 tests passed: contracts drift, validation, shared-types, audit redaction, auth `canView`/Argon2id/JWT rotation, location unit tests, dashboard client & Workbox `NetworkOnly` policy, and full Fastify Phase 2 integration/security/SSE/race-condition tests).
- `./android/gradlew -p android :kavach-core:testDebugUnitTest --no-daemon --max-workers=2`: **PASS** (8 test suites, 18 tests, 0 failures, 0 skipped — including `SyncEngineTest` 5/5 tests).
- `pnpm --filter @kavach/mobile run test`: `KavachCoreSync.test.ts` **PASS** (1/1); pre-existing Phase 1 `App.test.tsx` fails with `Cannot read properties of undefined (reading 'batteryLevel')` due to its Phase 1 `setLocationSharingEnabled` mock omission (left untouched as Phase 1 scope; also pre-existing Phase 1 `apps/mobile` `typecheck` errors in `MapFeasibilityScreen.tsx` / `App.test.tsx` remain).

## 5. Deviations, Stubs, and Environment Limitations

1. **PostgreSQL, Redis & Docker Daemons Unavailable Locally:** `postgres-store.ts` and `docker-compose.yml` were compiled and typechecked cleanly, but live PostgreSQL/Redis integration, `0003_phase2_auth_pairing_sync.sql` execution against a live DB, PostgreSQL-backed `P-17` load testing, and `docker compose up` could not be executed in this workstation environment.
2. **Real-Device Android Testing Pending:** No physical Android device was attached (`adb devices` empty), so `SyncWorker` background execution and `LocationForegroundService` end-to-end upload against a live server remain pending physical device verification.
3. **In-Process SSE Hub:** `SseHub` runs in-process on the modular monolith API instance (appropriate for single-instance deployment per PRD 7.4; multi-instance horizontal scaling would require Redis pub/sub fan-out).

## 6. Exit Gate Status

| Gate | Requirement                                             | Status                                                                                                 |
| ---- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 1    | Provisioning and authentication work                    | **PASS** (Fastify integration + Argon2id + Ed25519 JWT tests; live PG pending server)                  |
| 2    | Pairing succeeds only after both parties accept         | **PASS** (verified pending block before primary confirm, race safety, expiry, 5-attempt cap)           |
| 3    | Phone uploads location in the background                | **PASS (JVM unit)** (`SyncEngineTest` 5/5 + `SyncWorker` compiled; real-device upload pending handset) |
| 4    | Contact can retrieve authorized location                | **PASS** (API + dashboard client + `canView` authorization tests)                                      |
| 5    | Revocation immediately blocks access and closes streams | **PASS** (verified HTTP `403` + live SSE `event: revoked` & stream termination)                        |
| 6    | Offline queues recover without duplicate records        | **PASS** (`SyncEngineTest` + API UUIDv7 idempotency & duplicate reporting tests)                       |
| 7    | Security and authorization tests pass                   | **PASS** (36/36 Vitest + 18/18 Kotlin JVM tests pass)                                                  |
