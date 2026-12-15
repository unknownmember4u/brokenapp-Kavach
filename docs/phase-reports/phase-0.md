# Phase 0 Report: Product Foundation and Engineering Setup

**Branch:** `phase-0/foundation`  
**Date:** 2026-12-16  
**PRD Reference:** Section 17 (Phase 0), Section 21 (Definition of Done), Addendum A

## 1. Summary of Completed Deliverables

- **Repository & Monorepo Layout (PRD Section 7.4):**
  - `apps/mobile` (Expo SDK `58.1.3`, React Native `0.88.2`, React `19.3.0`, New Architecture, Hermes, `@maplibre/maplibre-react-native@11.5.2`, local Kotlin module `modules/kavach-core`)
  - `apps/dashboard` (Vite `8.4.4`, React `19.3.0`, TypeScript strict PWA with lazy-loaded `maplibre-gl@6.22.0`)
  - `services/api` (Fastify `5.12.10`, Zod `4.6.7`, `/api/v1/health`, PostgreSQL initial migration `migrations/0001_initial.sql`, `Dockerfile`)
  - `internal/{alerts,audit,auth,contacts,devices,emergency,eta,health,journeys,location,notifications,routing,synchronization}`
  - `packages/{shared-types,validation,contracts}`
  - `deploy/{compose,proxy}` (`docker-compose.yml`, `.env.example`, `Caddyfile`)
- **Documentation & ADRs:**
  - [docs/standing-instructions.md](../standing-instructions.md) and [docs/device-profile.md](../device-profile.md) (`REF-LOW` defaults)
  - [docs/architecture/overview.md](../architecture/overview.md), [docs/architecture/database-schema.md](../architecture/database-schema.md), [docs/architecture/git-and-conventions.md](../architecture/git-and-conventions.md)
  - [docs/api/api-spec.md](../api/api-spec.md)
  - [docs/security/security-model.md](../security/security-model.md) and [docs/security/android-permission-matrix.md](../security/android-permission-matrix.md) (updated to match Expo SDK 58 `compileSdk: 37`, `targetSdk: 36`, `minSdk: 24`)
  - [docs/testing/test-strategy.md](../testing/test-strategy.md)
  - ADRs: [ADR-0001](../adr/ADR-0001-monorepo-and-tooling.md) through [ADR-0005](../adr/ADR-0005-local-encryption-benchmark-plan.md)

## 2. PRD Conflicts Flagged (Section 7.1 vs Addendum A / Standing Instructions)

Per standing instructions (precedence: Addendum A > Standing Instructions > PRD body), the following conflicts in `docs/KAVACH_PRD.pdf` Section 7.1 are resolved and documented:

1. **Map SDK (Section 7.1 vs Addendum A.4):** Section 7.1 lists `React Native Maps`; superseded by `@maplibre/maplibre-react-native` (mobile) and `maplibre-gl` (dashboard).
2. **Token Storage (Section 7.1 vs Addendum A.5):** Section 7.1 lists `Expo SecureStore`; superseded by Android Keystore-backed native storage inside `kavach-core` so native background sync runs without starting Hermes.
3. **Local SQLite Ownership (Section 7.1 vs Addendum A.5 & Rule 1):** Section 7.1 places `SQLite` under Mobile Application (RN); superseded so Kotlin (`kavach-core`) owns all SQLite writes and JS reads via the native module.
4. **Live Updates Channel (Section 7.1 vs Addendum A.5):** Section 7.1 lists `WebSocket or SSE`; Addendum A.5 sets SSE (`GET /api/v1/stream`) with `Last-Event-ID` resume as the default real-time channel.

## 3. Exit Gate Measurements & Command Output

### 3.1 Lint, Format, Typecheck, Unit/API Tests, Build, and Compose Validation

Command: `pnpm run format:check && pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run build && docker compose --env-file deploy/compose/.env.example -f deploy/compose/docker-compose.yml config --quiet`

- **Prettier (`format:check`):** `All matched files use Prettier code style!` (exit 0)
- **ESLint (`lint`):** 0 errors, 0 warnings (exit 0)
- **TypeScript (`typecheck`):** 19 of 20 workspace projects checked (`tsc -p tsconfig.json --noEmit`), 0 errors
- **Vitest (`test`):**
  ```text
  ✓ packages/shared-types/src/__tests__/shared-types.test.ts (3 tests) 20ms
  ✓ packages/contracts/src/__tests__/contracts.test.ts (2 tests) 10ms
  ✓ packages/validation/src/__tests__/validation.test.ts (5 tests) 37ms
  ✓ internal/auth/src/__tests__/auth.test.ts (3 tests) 12ms
  ✓ apps/dashboard/src/__tests__/locationStatus.test.ts (3 tests) 10ms
  ✓ services/api/src/__tests__/app.test.ts (2 tests) 708ms

  Test Files  6 passed (6)
       Tests  18 passed (18)
  ```
- **Vitest Coverage (`pnpm run test:coverage`):**
  - `packages/contracts/src/index.ts`: 100% lines
  - `packages/validation/src/index.ts`: 100% lines
  - `internal/auth/src/index.ts`: 100% lines
  - `packages/shared-types/src/index.ts`: 92.59% lines
  - `services/api/src/app.ts`: 45.83% lines (`services/api/src/server.ts` 0%, 11 stub `internal/*` descriptors 0%)
- **Workspace Build (`pnpm run build`):** 18 of 20 workspace projects built cleanly.
- **Docker Compose (`docker compose --env-file deploy/compose/.env.example -f deploy/compose/docker-compose.yml config --quiet`):** Exited 0.

### 3.2 Budget Checks Measured in Phase 0

| Budget | Target                                            | Phase 0 Measured Value                                                                                                   | Status                      |
| ------ | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------- |
| `P-14` | Hermes JS bundle <= 4 MB                          | `1,500,061 bytes` (`1.5 MB` / `1.43 MiB`, `598 modules`, `apps/mobile/dist/_expo/static/js/android/index-*.hbc`)         | Pass (pre-feature baseline) |
| `P-15` | Dashboard initial JS <= 200 KB gzip (excl. map)   | `index-CYPxqrc1.js`: `222.66 kB` raw / `70.01 kB` gzip (`69,286 bytes` via Node `zlib.gzipSync`); `maplibre` lazy-loaded | Pass (pre-feature baseline) |
| `P-03` | Release APK size <= 35 MB per ABI (ceiling 45 MB) | Not measured (Phase 0 built universal 4-ABI `app-debug.apk`: `218M`; `kavach-core-debug.aar`: `5.0K`)                    | Deferred to Phase 1 release |

### 3.3 Android Development Build (`apps/mobile/android`)

Command: `cd apps/mobile/android && ANDROID_HOME=/home/unknown/Android/Sdk ./gradlew assembleDebug --no-daemon --max-workers=2`

```text
[ExpoRootProject] Using the following versions:
  - buildTools:  37.0.0
  - minSdk:      24
  - compileSdk:  37
  - targetSdk:   36
  - ndk:         27.1.12297006
  - kotlin:      2.2.10
  - ksp:         2.2.10-2.0.2

Using expo modules
  - kavach-core (0.1.0)
  ...
BUILD SUCCESSFUL in 5m 57s
520 actionable tasks: 80 executed, 440 up-to-date
```

- Output artifacts (gitignored): `apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk` (`218M`), `apps/mobile/modules/kavach-core/android/build/outputs/aar/kavach-core-debug.aar` (`5.0K`).

## 4. Stubs, Deviations, Deferred Items, and Known Limitations

### Stubs in Phase 0

1. **11 `internal/*` domain module descriptors (`phaseStatus: "stub"`):** `internal/alerts`, `internal/audit`, `internal/contacts`, `internal/devices`, `internal/emergency`, `internal/eta`, `internal/journeys`, `internal/location`, `internal/notifications`, `internal/routing`, `internal/synchronization`. Only `internal/auth` (`assertTrustedContactAccess`) and `internal/health` (`buildServiceLiveness`) contain Phase 0 runtime logic.
2. **`services/api`:** Registers `GET /api/v1/health`, global `AuthorizationError` / `ZodError` / `404` / `429` error handling, Helmet, CORS, and rate limiting. All Section 9 auth, device, contact, location, journey, routing, emergency, health, and SSE routes are deferred to Phase 2+.
3. **`apps/mobile/modules/kavach-core` (`KavachCoreModule.kt`):** Skeleton exposing only `getCoreStatus()` (with `SystemClock.elapsedRealtime()`). Foreground location service, SQLite schema/writes, outbox sync, journey state machine, ETA, escalation alarms, SMS, SOS, and Android Keystore token storage are deferred to Phase 1+.
4. **`apps/dashboard`:** Skeleton PWA with `describeLocationFreshness` and lazy-loaded `MapPanel` (blank background MapLibre style centered on `[77.209, 28.6139]`). Auth, SSE live stream, Web Push, and self-hosted OSM vector/PMTiles integration are deferred to Phase 2–3.

### Deviations & Known Limitations

1. **Kotlin lint (`ktlint` / `detekt`) not yet wired in Gradle:** `ADR-0001` specifies `org.jlleitschuh.gradle.ktlint` / `detekt`, but neither plugin is configured in `apps/mobile/modules/kavach-core/android/build.gradle` yet and neither CLI is installed locally (`which ktlint detekt` returned none). `KavachCoreModule.kt` (27 lines) was manually inspected; Gradle `ktlint` wiring is deferred to Phase 1 before adding core Kotlin logic.
2. **Release-build & real-device metrics (`P-01`–`P-13`, `P-16`–`P-19`):** Not measurable in Phase 0 without a confirmed `REF-LOW` physical Android device and release signing setup.
3. **Environment workarounds during verification:**
   - `npx expo export --platform android` ran with `HOME=/tmp/kavach-home EXPO_NO_TELEMETRY=1` because `/home/unknown/.expo` was not writable in the sandbox.
   - `./gradlew assembleDebug` ran outside the sandbox (`--max-workers=2`) after clearing an empty stale transform cache entry (`/home/unknown/.gradle/caches/9.4.1/transforms/187372bccb72ade3df669633ad176194`).
   - `docker compose config` requires `--env-file deploy/compose/.env.example` (or a local `.env`) because `POSTGRES_PASSWORD` is intentionally required without a hardcoded default.
4. **Pending Owner Inputs:** Primary device model / Android version / RAM / SIM setup, operating region (city and state) for offline maps, routing and geocoding provider + API keys, server host and domain, signing keystore passphrase, and trusted contact / test SIM recipients remain at `REF-LOW` / placeholder defaults.
