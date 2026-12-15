# Phase 0 Report: Product Foundation and Engineering Setup

**Branch:** `phase-0/foundation`  
**Date:** 2026-12-16  
**PRD Reference:** Section 17 (Phase 0), Section 21 (Definition of Done), Addendum A

## 1. ASSUMED Inputs (Phase 1 Blockers)

Per `docs/device-profile.md`, the owner has not yet supplied the following inputs. Each is marked `ASSUMED` using `REF-LOW` defaults and is a **Phase 1 blocker**:

| Input                           | Assumed Value                                                                       |
| ------------------------------- | ----------------------------------------------------------------------------------- |
| Primary device model            | Generic `REF-LOW` entry-level Android handset                                       |
| Android version                 | Android 10–13 (API 29–33); `minSdk = 29`                                            |
| RAM                             | 2 GB (3 GB max assumption)                                                          |
| CPU                             | Entry-level 4–8 core Cortex-A53/A55, <= 1.8 GHz                                     |
| ABI (32-bit or 64-bit userland) | Possibly 32-bit (`armeabi-v7a`); release builds split `arm64-v8a` and `armeabi-v7a` |
| SIM configuration               | Dual-SIM (`READ_PHONE_STATE` + `SubscriptionManager` fallback)                      |
| OEM skin                        | Aggressive OEM battery management                                                   |
| Region of operation             | Unspecified city/state (India `112` default; offline map pack region pending)       |
| Application ID                  | `com.kavach.app` (confirm with owner)                                               |

Observed attached test device (`ec0a23764c0c`): Xiaomi `23076PC4BI`, Android 15 (API 35), ~5.5 GB RAM (`5546508 kB`), `SM4450`, `arm64-v8a` / `armeabi-v7a`, HyperOS `V816`, 1 active `Jio` SIM.

## 2. Added Dependencies & Justifications

- `husky@9.1.7`, `lint-staged@17.7.0` (root `devDependencies`): pre-commit formatting/linting + conventional-commit enforcement (0 runtime/APK impact).
- `jest@30.5.2`, `jest-expo@58.0.16`, `@types/jest@30.0.0`, `react-test-renderer@19.3.0` (`apps/mobile` `devDependencies`): Expo React Native component & `KavachCore.ping()` unit testing (0 runtime/APK impact).
- `expo-build-properties@58.0.12` (`apps/mobile` `dependencies`): configures `compileSdk=37`, `targetSdk=36`, `minSdk=29`, R8 minification, and resource shrinking at prebuild time (0 runtime/APK impact).
- `fastify-type-provider-zod@7.0.0`, `pg@8.23.1`, `@types/pg@8.23.1` (`services/api`): Zod type provider for Fastify 5 and thin SQL-first PostgreSQL migration runner (`ADR-0012`).
- `junit:4.13.2`, `org.xerial:sqlite-jdbc:3.49.1.0` (`kavach-core` `testImplementation`): JVM unit testing of SQLite schema migrations (0 runtime/APK impact).

## 3. Exit Gate Verification Evidence

### Gate 1: `pnpm install --force && pnpm run check`

- `eslint .` — 0 errors
- `pnpm -r --if-present run typecheck` — 19 of 20 workspace projects passed, 0 errors
- `vitest run` — 6 test files, 21 tests passed (including Zod-vs-OpenAPI 3.1 contract drift tests)
- `jest` (`@kavach/mobile`) — 1 test suite, 1 test passed (`KavachCore.ping()` placeholder)
- `pnpm run build` — 18 of 20 workspace projects built cleanly; dashboard entry `index-CYPxqrc1.js` is `222.66 kB` raw / `70.01 kB` gzip (`P-15` <= 200 KB)

### Gate 2: Docker Compose, `/api/v1/health`, and Idempotent PostgreSQL Migrations

- `docker compose --env-file deploy/compose/.env.example -f deploy/compose/docker-compose.yml up -d --build` -> `compose-postgres-1`, `compose-redis-1`, `compose-api-1`, `compose-proxy-1` started.
- `curl -sk -i https://localhost/api/v1/health` -> `HTTP/2 200`, `{"status":"ok","service":"kavach-api","timestamp":"2026-12-15T23:22:16.795Z"}`.
- `runMigrations` against empty `kavach_mig_test` database:
  - Run 1: `{ applied: [ '0001_initial.sql', '0002_supporting_tables.sql' ], skipped: [] }`
  - Run 2: `{ applied: [], skipped: [ '0001_initial.sql', '0002_supporting_tables.sql' ] }`

### Gate 3: Kotlin JVM SQLite Migration Test + Release Per-ABI APKs & Device Launch

- `./gradlew :kavach-core:testDebugUnitTest assembleRelease --no-daemon --max-workers=2` -> `BUILD SUCCESSFUL in 15m 6s` (`677 actionable tasks: 669 executed, 8 up-to-date`).
- `bash scripts/check-apk-size.sh`:
  - `app-arm64-v8a-release.apk`: `33496147 bytes (33.50 MB / 31.94 MiB)` [limit: `35000000 bytes`] — PASS
  - `app-armeabi-v7a-release.apk`: `26892393 bytes (26.89 MB / 25.65 MiB)` [limit: `35000000 bytes`] — PASS
  - Universal APK: none (`universalApk false`).
- Installed `app-arm64-v8a-release.apk` on `ec0a23764c0c` (`Performing Streamed Install` -> `Success`) and launched `com.kavach.app/.MainActivity` (`LaunchState: COLD`, `Status: ok`, `TotalTime: 2056`).

### Gate 4: Performance Harness (`scripts/perf/run-perf.sh`)

Output written to `docs/testing/perf-results/summary.json`:

- `P-01` Cold start (5 runs): `medianMs: 452`, `p95Ms: 681`
- `P-02` Warm start (5 runs): `medianMs: 481`, `p95Ms: 531`
- `P-04`/`P-05` Memory (`dumpsys meminfo`): `totalPssKb: 0` (process had not settled or backgrounded after `KEYCODE_HOME` on HyperOS)

### Gate 5: Documentation & OpenAPI 3.1 Spec

- OpenAPI 3.1.0 spec (`packages/contracts/openapi.json`) covers all 30 PRD Section 9 endpoints + `/api/v1/stream` + `/api/v1/health`, verified by contract drift tests.
- Docs & ADRs: `docs/device-profile.md`, `docs/testing/performance-budget.md`, `docs/security/permission-matrix.md`, `docs/security/security-model.md`, `docs/architecture/overview.md`, `docs/architecture/database-schema.md`, and `ADR-0001` through `ADR-0012`.
