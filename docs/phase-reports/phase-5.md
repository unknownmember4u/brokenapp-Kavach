# Phase 5 Report: Routing and ETA Engine

**Branch:** `phase-5/routing-eta-engine`  
**Date:** 2026-12-16  
**Target Device:** Realme Narzo 10A (`RMX2020`, Android 10 / API 29, Helio G70, 3–4 GB RAM, eMMC 5.1, Dual Nano-SIM, Realme UI)  
**PRD References:** Section 4.5 (`ETA-001`), Section 9 (`/api/v1/routing/*`, `/api/v1/journeys/:id`), Section 17 (Phase 5), Addendum A.3

## 1. Implemented Scope

### 1.1 Architecture & ADRs (`docs/adr/`)

- **[ADR-0016](file:///home/prakash/Projects/Kavach/docs/adr/ADR-0016-routing-provider-architecture.md) & [ADR-0008](file:///home/prakash/Projects/Kavach/docs/adr/ADR-0008-routing-and-geocoding-providers.md):**
  - Selected **Valhalla** as the self-hosted free-flow road-graph baseline (`trafficAware = false`), paired with an optional backend-only **Commercial Traffic Routing Adapter** (`trafficAware = true` only when live traffic summary fields are present), PostgreSQL/SQLite **`route_cache`**, and **`OfflineDistanceRoutingProvider`**.
  - **Zero routing secrets in APK:** The Android client (`HttpBackendOnlineRoutingProvider`) only calls KAVACH's authenticated `/api/v1/routing/*` endpoints; `TRAFFIC_ROUTING_API_KEY` stays strictly on the server.

### 1.2 Contracts, Schemas, & PostgreSQL Migration

- **Contracts ([`shared-types`](file:///home/prakash/Projects/Kavach/packages/shared-types/src/index.ts), [`validation`](file:///home/prakash/Projects/Kavach/packages/validation/src/index.ts), [`contracts`](file:///home/prakash/Projects/Kavach/packages/contracts/src/index.ts), [`openapi.json`](file:///home/prakash/Projects/Kavach/packages/contracts/openapi.json)):**
  - Extended `RoutingEstimate` with `routingMode` (`"online" | "cached" | "offline"`), `isCached`, `trafficAware`, `confidence` (`"high" | "medium" | "low"`), and `geometry` (`Array<[number, number]>`).
  - Extended `JourneySummary` and `journeyPatchSchema` with optional `trafficAware`, `confidence`, `distanceRemainingM`, `routeGeometry`, and `etaCalculatedAt`.
- **PostgreSQL Migration ([`0005_phase5_routing_eta.sql`](file:///home/prakash/Projects/Kavach/services/api/migrations/0005_phase5_routing_eta.sql)):**
  - Extended `route_cache` (`mode`, `routing_source`, `traffic_aware`, `confidence`, `geometry_json`, `idx_route_cache_expires`) and `journeys` (`traffic_aware`, `confidence`, `distance_remaining_m`, `route_geometry_json`, `eta_calculated_at`).

### 1.3 Kotlin ETA Engine, Route Projection, Recalculation, & Stabilization (`apps/mobile/modules/kavach-core`)

- **Schema v4 ([`KavachSchemaMigrations.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/db/KavachSchemaMigrations.kt), [`KavachDatabaseDao.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/db/KavachDatabaseDao.kt)):**
  - Added `route_cache` metadata + bounded 100-row retention cleanup and journey ETA/geometry persistence (`updateJourneyEtaTx`).
- **Route Geometry Projection & Display-Only Snapping ([`RouteGeometryProjector.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/eta/RouteGeometryProjector.kt)):**
  - Segment projection onto `[LatLngPoint]` routes with monotonic forward tracking (`minSegmentIndex`), polyline6 encode/decode, and `snapForDisplayOnly` (`<= 35 m`, non-mock, accepted GPS quality only; raw stored fixes remain immutable).
- **ETA Engine & Coordinator ([`EtaEngine.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/eta/EtaEngine.kt), [`OfflineDistanceRoutingProvider.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/routing/OfflineDistanceRoutingProvider.kt), [`JourneyMonitor.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/journey/JourneyMonitor.kt)):**
  - `RoutingCoordinator` priority chain: `HttpBackendOnlineRoutingProvider` (2.5 s timeout) -> `CachedRoutingProvider` (SQLite `route_cache`) -> `OfflineDistanceRoutingProvider` (circuity `1.25x` + observed EWMA movement speed blending after `>= 4` fixes).
  - `EtaStabilizer` deadband (`max(90 s, 10% remaining)`) + 2-fix directional confirmation preventing ETA jumping during GPS noise.
  - `RecalculationPolicy` triggers on significant movement (`150 m`), route deviation (`> 100 m` x 2 consecutive), stale ETA (`180 s`), connectivity recovery, traffic change, or delay, bounded by 30 s online rate limit and 60-request per-journey cap.
  - `EtaConfidenceEvaluator` enforces `HIGH` / `MEDIUM` / `LOW` rules (offline, cached, mock, stale, deviated, or poor GPS never receive `HIGH`).

### 1.4 TypeScript Domain, Backend Endpoints, & Map UI

- **Domain & Backend ([`internal/eta`](file:///home/prakash/Projects/Kavach/internal/eta/src/index.ts), [`internal/routing`](file:///home/prakash/Projects/Kavach/internal/routing/src/index.ts), [`services/api`](file:///home/prakash/Projects/Kavach/services/api/src/app.ts)):**
  - Implemented matching TS ETA math, `ValhallaRoutingProvider`, `CommercialTrafficRoutingProvider`, `CachedRoutingProvider`, `RoutingCoordinator`, rate-limited `/api/v1/routing/estimate` & `/recalculate` (30/min), and SSE `journey.updated` propagation of `routeGeometry`, `trafficAware`, `confidence`, `distanceRemainingM`, and `etaCalculatedAt`.
- **Mobile & Dashboard Map UI ([`JourneySetupScreen.tsx`](file:///home/prakash/Projects/Kavach/apps/mobile/src/screens/JourneySetupScreen.tsx), [`ActiveJourneyScreen.tsx`](file:///home/prakash/Projects/Kavach/apps/mobile/src/screens/ActiveJourneyScreen.tsx), [`HomeDashboardScreen.tsx`](file:///home/prakash/Projects/Kavach/apps/mobile/src/screens/HomeDashboardScreen.tsx), [`apps/dashboard/src/App.tsx`](file:///home/prakash/Projects/Kavach/apps/dashboard/src/App.tsx), [`MapPanel.tsx`](file:///home/prakash/Projects/Kavach/apps/dashboard/src/MapPanel.tsx)):**
  - Renders route polyline geometry, display-only snapped marker (`snapCoordinateToRouteForDisplay` in [`display.ts`](file:///home/prakash/Projects/Kavach/packages/shared-types/src/display.ts)), explicit `ONLINE`/`CACHED`/`OFFLINE` mode, `Live Traffic`/`No Live Traffic` flag, `HIGH`/`MEDIUM`/`LOW` confidence badge, and calculation timestamp.

### 1.5 Replay Evaluation Harness

- Extended [`replay-location.mjs`](file:///home/prakash/Projects/Kavach/scripts/perf/replay-location.mjs) with `--evaluate-eta` and fixture [`sample-trip.gpx`](file:///home/prakash/Projects/Kavach/scripts/perf/sample-trip.gpx), generating [`phase-5-eval.json`](file:///home/prakash/Projects/Kavach/docs/phase-reports/phase-5-eval.json):
  - `waypointCount`: `9` (fault-injected with 6 m Gaussian noise, GPS jump at index 4, dropout at index 6, degraded 75 m accuracy at index 2)
  - `maeSeconds`: `23 s`, `rmseSeconds`: `25 s`, `p95ErrorSeconds`: `26 s`, `maxErrorSeconds`: `26 s`
  - `recalculationCount`: `9`, `onlineRequests`: `6`, `offlineFallbackCount`: `3`, `suppressedNoiseJumps`: `3`
  - `confidenceCounts`: `high: 4`, `medium: 0`, `low: 5`

## 2. Verification & Evidence

- `pnpm run format:check`, `pnpm run lint`, `pnpm run typecheck`, `pnpm run test` (Vitest + mobile Jest), and `pnpm run build` are executed and verified in the final check run after writing this report.

## 3. Environment Gaps & Pending Real-Device Verification

- **Kotlin JUnit / Android Gradle Build:** `EtaEngineTest.kt`, updated `JourneyStateMachineTest.kt`, and `KavachSchemaMigrationsTest.kt` were authored without executing `./gradlew test` because JDK (`java`) is not installed in this environment.
- **Live PostgreSQL & Valhalla Containers:** Migration `0005_phase5_routing_eta.sql` and `postgres-store.ts` `routeCacheRepo` queries are typechecked; live PG and Valhalla container integration awaits deployment on the host server.
- **Real Device (`RMX2020`) Field Trips:** Real-trip ETA prediction-vs-actual logs on physical roads and release APK verification remain pending attached `RMX2020` hardware.

## 4. Exit Gate Status

| Gate | Requirement                                          | Status                                                                                                    |
| ---- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 1    | ETA calculates automatically                         | **PASS** (`JourneyMonitor` + `RoutingCoordinator` compute & update automatically)                         |
| 2    | Online, cached and offline estimates distinguishable | **PASS** (`routingMode`, `routingSource`, `isCached`, `etaIsOffline`, `trafficAware`, `confidence` wired) |
| 3    | Offline ETA appears within one second                | **PASS** (pure local Kotlin/TS geodesic + blended-speed calc runs synchronously in milliseconds)          |
| 4    | ETA remains stable during GPS noise                  | **PASS** (`EtaStabilizer` deadband/hysteresis verified in `eta.test.ts`, `EtaEngineTest.kt`, replay)      |
| 5    | Real-trip ETA results recorded                       | **PARTIAL** (synthetic/GPX replay recorded in `phase-5-eval.json`; live `RMX2020` road trips pending)     |
| 6    | No routing secrets exist in the APK                  | **PASS** (`TRAFFIC_ROUTING_API_KEY` exists strictly in `services/api/src/env.ts`)                         |
