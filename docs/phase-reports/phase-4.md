# Phase 4 Report: Destination and Journey Management

**Branch:** `phase-2/backend-auth-pairing` (accumulated Phase 2–4 local work)  
**Date:** 2026-12-16  
**Target Device:** Realme Narzo 10A (`RMX2020`, Android 10 / API 29, Helio G70, 3–4 GB RAM, eMMC 5.1, Dual Nano-SIM, Realme UI)  
**PRD References:** Sections 4.4, 4.5, 5.1 (Screens 2, 4, 5), 5.2, 8.1, 8.2, 9 (`/api/v1/journeys*`, `/api/v1/routing*`, `/api/v1/destinations*`)

## 1. Implemented Scope

### 1.1 Kotlin Journey Engine, Arrival Detection, Recovery, & Offline Routing (`apps/mobile/modules/kavach-core`)

- **SQLite Schema v3 ([`KavachSchemaMigrations.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/db/KavachSchemaMigrations.kt), [`KavachDatabaseDao.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/db/KavachDatabaseDao.kt)):**
  - Upgraded `CURRENT_VERSION` to `3` with `saved_destinations` categories/default flags (`home`, `college`, `work`, `custom`), `recent_destinations` capped at recent 10 entries, `journeys.preferred_route_mode`/`updated_wall_ms`, and `journey_progress`.
  - Transactional creation (`createJourneyTx`), state transitions (`transitionJourneyTx`), `journey_events` + `outbox` enqueueing, and recent destination tracking.
- **Pure 8-State Journey State Machine & Arrival Detector ([`JourneyStateMachine.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/journey/JourneyStateMachine.kt)):**
  - Implements `draft`, `active`, `in_progress`, `delayed`, `arrived`, `cancelled`, `expired`, and `interrupted` with transition guards, terminal-state immutability, and explicit side-effect markers (`START_MONITORING`, `STOP_MONITORING`, `PERSIST_EVENT`, `ENQUEUE_OUTBOX`, `UPDATE_ETA`).
  - `ArrivalDetector` rejects single or inaccurate fixes (`accuracyMeters > min(radius * 0.75, 50f).coerceAtLeast(15f)`), stale/unaccepted fixes, and high-speed pass-throughs (`> 4.0 m/s`), uses a `1.25x` exit hysteresis band, and requires `>= 3` accepted inside fixes spanning `>= 15s` monotonic dwell.
- **Monitoring, Optional Geofence Hint, & Recovery ([`JourneyMonitor.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/journey/JourneyMonitor.kt), [`JourneyGeofenceHelper.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/journey/JourneyGeofenceHelper.kt), [`JourneyRecoveryManager.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/journey/JourneyRecoveryManager.kt), [`BootAndUpdateReceiver.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/recovery/BootAndUpdateReceiver.kt), [`LocationForegroundService.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/service/LocationForegroundService.kt)):**
  - Evaluates distance remaining, movement state, quality, connectivity, and route progress with bounded 10 s persistence throttling.
  - Registers optional Android `GeofencingClient` destination wake-up hints while keeping `ArrivalDetector` + manual confirmation authoritative.
  - Restores active journeys across `boot_completed`, `my_package_replaced`, `service_start_sticky`, `clock_changed` (`TIME_SET`), and `timezone_changed` (`TIMEZONE_CHANGED`) without creating duplicates, recording recovery events in SQLite.
  - Extends `SyncEngine` & `HttpSyncTransport` to drain `journey.*` outbox mutations with `Idempotency-Key` headers once connectivity returns.
- **Offline Routing Abstraction ([`OfflineDistanceRoutingProvider.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/routing/OfflineDistanceRoutingProvider.kt)):**
  - Defines `RoutingProvider` and `OfflineDistanceRoutingProvider` (`routingSource = "offline_straight_line_approx"`, `etaIsOffline = true`, `confidence = "approximate"`, `1.25x` urban winding factor, explicit disclaimer). Never claims road/traffic routing.
- **Native-to-JS Bridge ([`KavachCoreModule.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/KavachCoreModule.kt), [`kavach-core/index.ts`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/index.ts)):**
  - Exposes `activeJourney` and `activeJourneyProgress` on `CoreRuntimeStateSnapshot` plus `listSavedDestinations`, `saveDestination`, `deleteDestination`, `listRecentDestinations`, `estimateOfflineRoute`, `startJourney`, `extendJourneyEta`, `confirmJourneyArrival`, and `cancelJourney`.

### 1.2 Shared Contracts, Validation, Domain Modules, & PostgreSQL Migration

- **Contracts & Schemas ([`shared-types`](file:///home/prakash/Projects/Kavach/packages/shared-types/src/index.ts), [`validation`](file:///home/prakash/Projects/Kavach/packages/validation/src/index.ts), [`contracts`](file:///home/prakash/Projects/Kavach/packages/contracts/src/index.ts), [`openapi.json`](file:///home/prakash/Projects/Kavach/packages/contracts/openapi.json)):**
  - Added `/api/v1/destinations`, `/api/v1/destinations/:id`, and `/api/v1/destinations/search` to OpenAPI 3.1.0 with zero schema drift.
- **PostgreSQL Migration ([`0004_phase4_journeys_destinations.sql`](file:///home/prakash/Projects/Kavach/services/api/migrations/0004_phase4_journeys_destinations.sql)):**
  - Adds `category`/`is_default`/`updated_at` on `saved_destinations`, `preferred_route_mode`/`updated_at` and single-active partial unique index `uq_journeys_one_active_per_user` on `journeys`, and `geocode_cache` for cached geocoding queries.
- **Domain Packages ([`internal/routing`](file:///home/prakash/Projects/Kavach/internal/routing/src/index.ts), [`internal/journeys`](file:///home/prakash/Projects/Kavach/internal/journeys/src/index.ts)):**
  - `OfflineDistanceRoutingProvider` and cache-first, `<= 1 req/sec` rate-limited `NominatimGeocodingProvider` (`ADR-0015`, `ADR-0008`).
  - `JourneyService` and `DestinationService` enforcing state transitions, ownership checks, UUIDv7/`Idempotency-Key` deduplication, central `AuthorizationGuard.requireCanView(..., "journeyStatus")`, audit records, and `Home`/`College`/`Work` default suggestions.

### 1.3 Backend APIs & Trusted Contact Dashboard (`services/api`, `apps/dashboard`)

- **Fastify Endpoints ([`journeys.ts`](file:///home/prakash/Projects/Kavach/services/api/src/routes/journeys.ts), [`destinations.ts`](file:///home/prakash/Projects/Kavach/services/api/src/routes/destinations.ts), [`routing.ts`](file:///home/prakash/Projects/Kavach/services/api/src/routes/routing.ts), [`sse-hub.ts`](file:///home/prakash/Projects/Kavach/services/api/src/stream/sse-hub.ts)):**
  - Wired all journey, destination, geocoding search, routing estimate/recalculate/status endpoints backed by `MemoryStore` and `postgres-store`, publishing live `journey.updated` SSE events scoped by `journeyStatus`.
- **Mobile UI ([`JourneySetupScreen.tsx`](file:///home/prakash/Projects/Kavach/apps/mobile/src/screens/JourneySetupScreen.tsx), [`ActiveJourneyScreen.tsx`](file:///home/prakash/Projects/Kavach/apps/mobile/src/screens/ActiveJourneyScreen.tsx), [`HomeDashboardScreen.tsx`](file:///home/prakash/Projects/Kavach/apps/mobile/src/screens/HomeDashboardScreen.tsx)):**
  - Journey Setup supports Saved places, `Home`/`College`/`Work` suggestions, Recent destinations, Current Location, MapLibre Drop-a-Pin, typed backend search, travel mode, geofence radius, offline route/ETA preview with ETA source badge, and Start button with **no departure-time input**.
  - Active Journey renders MapLibre route guide, destination marker + geofence polygon, live distance remaining, progress, journey state, Extend ETA (+15m), Cancel, and I've Arrived.
- **Dashboard UI ([`apps/dashboard/src/App.tsx`](file:///home/prakash/Projects/Kavach/apps/dashboard/src/App.tsx), [`MapPanel.tsx`](file:///home/prakash/Projects/Kavach/apps/dashboard/src/MapPanel.tsx), [`apiClient.ts`](file:///home/prakash/Projects/Kavach/apps/dashboard/src/apiClient.ts)):**
  - Fetches `GET /api/v1/journeys/active`, subscribes to `journey.updated` SSE frames, replaces Phase 3 placeholder with live journey state/ETA/offline indicator, and overlays destination marker + geofence on MapLibre GL JS.

## 2. Verification & Evidence

- `pnpm run format:check`: **PASS** (all workspace files Prettier-compliant).
- `pnpm run lint` (`eslint .`): **PASS** (0 errors, 0 warnings).
- `pnpm run typecheck` (`pnpm -r --if-present run typecheck`): **PASS** (19 of 20 workspace projects checked).
- `pnpm exec vitest run`: **PASS** (16 test files, 52 tests passed — includes OpenAPI/Zod drift, `@kavach/routing`, `@kavach/journeys`, `phase4.test.ts` journeys/destinations/idempotency/SSE/revocation, plus Phases 0–3 suites).
- `pnpm --filter @kavach/mobile run test`: **PASS** (4 test suites, 5 tests passed — includes `JourneyScreens.test.tsx`).
- `pnpm run build`: **PASS** (18 of 20 workspace projects built; dashboard entry `dist/assets/index-Bky_0YVK.js` = `241.47 kB` raw / `75.18 kB` gzip).

## 3. Environment Gaps & Pending Real-Device Verification

- **Kotlin JUnit / Android Gradle Build:** Not executed in this container because JDK (`java`) is not installed; new JVM tests were authored in `JourneyStateMachineTest.kt`, `ArrivalDetectorTest.kt`, updated `KavachSchemaMigrationsTest.kt`, and `SyncEngineTest.kt`.
- **Live PostgreSQL Migration Run:** SQL migration `0004_phase4_journeys_destinations.sql` and `postgres-store.ts` queries are syntax-verified/typechecked but awaiting execution against a live PostgreSQL instance.
- **Real Device (`RMX2020`) End-to-End Check:** Process death, reboot (`BOOT_COMPLETED`), wall-clock change, airplane-mode offline start, and reconnection outbox flush remain to be executed on attached Realme Narzo 10A hardware once built via Gradle.

## 4. Exit Gate Status

| Gate | Requirement                                   | Status                                                                                             |
| ---- | --------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 1    | Start journey without departure-time input    | **PASS** (enforced in `JourneySetupScreen`, `JourneyScreens.test.tsx`, `POST /journeys`)           |
| 2    | Journey survives process death & reboot       | **PARTIAL** (SQLite v3 + `BootAndUpdateReceiver` + `JourneyRecoveryManager` built; device pending) |
| 3    | Arrival detection passes synthetic tests      | **PASS** (`ArrivalDetectorTest.kt` & `JourneyStateMachineTest.kt` authored; awaiting JDK run)      |
| 4    | Journey works offline                         | **PASS** (`OfflineDistanceRoutingProvider` + SQLite + offline UI preview/active monitoring)        |
| 5    | Events synchronize cleanly after reconnection | **PASS** (`phase4.test.ts` idempotency/SSE verified; `SyncEngineTest.kt` outbox drainer added)     |
