# Phase 2 Plan: Backend, Authentication and Trusted Contact Pairing

**Branch:** `phase-2/backend-auth-pairing`
**PRD References:** Sections 4.1, 4.2, 4.3, 4.10, 4.11, 5.2, 6.2–6.4, 7.1–7.4, 8.1–8.3, 9, 11, 12, 15, 17 (Phase 2), 21, Addendum A.

## Objective

Implement KAVACH's private Fastify modular-monolith backend, PostgreSQL + Redis persistence, one-time private provisioning, Argon2id + asymmetric EdDSA JWT authentication with rotating device-bound refresh tokens, device management & replacement, dual-acceptance trusted-contact pairing, central `canView` authorization, gzip-capable idempotent batch location ingestion, Kotlin `SyncWorker` + Android Keystore token storage, trusted contact PWA dashboard foundation (strictly non-caching for API/location data), and non-root Docker Compose deployment.

## Architecture & Security Constraints

1. **No public registration:** Provisioning requires a one-time server secret and permanently locks itself in PostgreSQL after creating the primary user, trusted contact, and single-use recovery codes.
2. **Central authorization (`canView`):** Every protected read (`locations`, `health`, `stream`, `contacts`) passes through `internal/auth`'s `canView(actor, subjectUserId, scope)` / `assertTrustedContactAccess(...)`.
3. **Asymmetric JWTs + Key Rotation + Device-Bound Refresh Tokens:** Access tokens signed with Ed25519 (`EdDSA`, `kid` header) supporting multi-key rotation; opaque 256-bit refresh tokens stored hashed in `sessions` with `family_id` reuse detection and immediate revocation.
4. **Kotlin-owned sync & tokens:** `NativeTokenStore` uses Android Keystore AES-256-GCM; JS never receives `accessToken` or `refreshToken`. `SyncWorker` reads durable SQLite outbox/records, batches with gzip, refreshes single-flight on 401, tracks server clock skew, and handles permanent vs transient errors.
5. **PWA privacy:** Dashboard service worker uses `NetworkOnly` for `/api/*` so location and auth responses are never cached.

## Implementation Steps

1. **PostgreSQL Migrations & Shared Contracts/Validation**
   - Add `services/api/migrations/0003_phase2_auth_pairing_sync.sql` (`provisioning_state`, `recovery_codes`, `pairing_invitations` dual-acceptance fields, `trusted_contacts` `contact_accepted_at`, `devices.device_public_key`, `signing_keys` metadata, `location_records.client_seq`).
   - Update `@kavach/validation`, `@kavach/shared-types`, and `@kavach/contracts` (plus regenerate `openapi.json`) for provisioning, device replacement, dual-party pairing confirmation, user profile, and location/health/audit routes.
2. **Domain Modules (`internal/*`)**
   - `internal/auth`: Argon2id (`19456 KiB, t=2, p=1`), Ed25519 JWT signing/verification + `KeyRing` rotation, opaque refresh token hashing, `canView(actor, subjectUserId, scope)` + `assertTrustedContactAccess`, provisioning service, session & recovery code services.
   - `internal/devices`: device registration, heartbeat, current-device + `serverTimeMs`, revocation, and password + recovery-code/approval device replacement.
   - `internal/contacts`: QR + short manual code invitation creation (hashed, expiring, 5-attempt limit, single-use), atomic race-safe `accept` + primary `confirm`, scope enforcement, immediate revocation.
   - `internal/location`: batch ingestion (`accepted` / `duplicate` / `rejected`), raw fix preservation, `location_latest` upsert, cursor-paginated history, staleness evaluation, retention pruning.
   - `internal/health` & `internal/audit`: device health heartbeat/latest + redacted immutable audit event logging.
3. **Fastify Backend (`services/api`)**
   - Modular route registration (`auth`, `users`, `devices`, `contacts`, `locations`, `health`, `audit`, `stream` SSE with revocation hook).
   - PostgreSQL (`pg`) and Redis (`ioredis`) adapters + graceful shutdown (`SIGINT`/`SIGTERM`), gzip request decompression with zip-bomb cap, `@fastify/rate-limit`, strict `CORS_ORIGINS`, request body/param limits, Pino log redaction.
4. **Native Background Sync (`apps/mobile/modules/kavach-core`)**
   - `NativeTokenStore` (Keystore AES-GCM), `SyncEngine` (pure Kotlin batching, gzip, backoff+jitter, single-flight token refresh, clock skew calculation, permanent vs transient error classification), `SyncWorker` (`WorkManager` with `NetworkType.CONNECTED`), and safe JS bridge methods (`getSessionStatus`, `loginNative`, `triggerSync`, `logoutNative` — never exposing tokens).
5. **Trusted Contact Dashboard (`apps/dashboard`)**
   - Login, pairing acceptance (`accept` form), session refresh/logout, text-based latest location + freshness/accuracy/battery/network display + SSE updates, lazy MapLibre preserved (`P-15` <= 200 KB gzip), PWA manifest + `NetworkOnly` `/api/` Workbox rule.
6. **Non-Root Docker Compose (`deploy/compose`, `deploy/proxy`, `services/api/Dockerfile`)**
   - Non-root PostgreSQL, Redis, API, and Caddy reverse proxy; internal-only database/Redis ports; updated `.env.example`.
7. **Verification, Benchmarks & Phase Report**
   - Security, auth, refresh reuse, pairing expiry/race condition, IDOR, rate limit, malformed request, duplicate ingestion, and `SyncWorker` JVM tests.
   - Argon2id password hashing benchmark on host + `POST /api/v1/locations` load test recording `P-17` (<= 100 ms p95).
   - Document everything in `docs/phase-reports/phase-2.md` and stop at Exit Gate.
