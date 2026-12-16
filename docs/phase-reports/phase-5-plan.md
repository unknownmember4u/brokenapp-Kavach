# Phase 5 Plan: Routing and ETA Engine

**Target Branch:** `phase-5/routing-eta-engine`  
**PRD References:** Section 4.5, Section 9 (`/api/v1/routing/*`, `/api/v1/journeys/:id`), Section 17 (Phase 5), Addendum A.3 (`RMX2020`)

## Architectural Sequence

1. **ADRs (`ADR-0016`, update `ADR-0008`):** Select Valhalla (self-hosted free-flow baseline) + optional commercial traffic-aware backend adapter (`OnlineHttpRoutingProvider`) + PostgreSQL/SQLite `route_cache` + Kotlin `OfflineDistanceRoutingProvider`, keeping all external API keys off the Android APK.
2. **Contracts & Migrations (`packages/shared-types`, `packages/validation`, `packages/contracts`, `0005_phase5_routing_eta.sql`):**
   - Extend `RoutingEstimate` with `trafficAware`, `isCached`, `routingMode` (`"online" | "cached" | "offline"`), `geometry` (`Array<[number, number]>`), and `confidence` (`"high" | "medium" | "low"`).
   - Extend `JourneySummary` / `journeyPatchSchema` with optional `routeGeometry`, `distanceRemainingM`, `trafficAware`, `confidence`, and `etaCalculatedAt`.
   - Extend `route_cache` and `journeys` tables via migration `0005`.
3. **Kotlin Routing & ETA Engine (`apps/mobile/modules/kavach-core`):**
   - `RouteGeometryProjector`: segment projection, remaining distance, monotonic forward progress, deviation detection, and display-only route snapping (`<= 35m` & high/acceptable quality only, raw fixes untouched).
   - `EtaEngine`, `RoutingCoordinator`, `CachedRoutingProvider`, `BackendOnlineRoutingProvider`, `EtaStabilizer`, `RecalculationPolicy`, `EtaConfidenceEvaluator`: Kotlin-owned provider fallback chain (`Online -> Cached -> Offline` with observed-speed blending), rate-limited/capped recalculations, GPS-noise deadband/hysteresis, strict `HIGH/MEDIUM/LOW` confidence rules, integrated with `JourneyMonitor`, `KavachDatabaseDao` (`route_cache`), `KavachCoreRuntime`, and `KavachCoreModule`.
4. **TypeScript Domain & Backend (`internal/eta`, `internal/routing`, `services/api`):**
   - Implement `internal/eta` (projection, stabilization, confidence, recalculation, trip evaluation metrics).
   - Extend `internal/routing` (`OnlineHttpRoutingProvider` supporting Valhalla & commercial traffic adapter, `CachedRoutingProvider`, `RoutingCoordinator`).
   - Wire `services/api` routes (`/api/v1/routing/estimate`, `/recalculate`, `/providers/status`, `PATCH /api/v1/journeys/:id`) and `SSE journey.updated`.
5. **Map UI (`apps/mobile`, `apps/dashboard`):**
   - Render route geometry polyline, display-only snapped marker, explicit `online`/`cached`/`offline` + `trafficAware` + `HIGH`/`MEDIUM`/`LOW` confidence + calculation timestamp.
6. **Replay Evaluation & Verification:**
   - Extend `scripts/perf/replay-location.mjs` with `--evaluate-eta` to score recorded trips (`MAE`, `RMSE`, `p95`, jumps under noise, recalculation counts) and record outputs.
   - Add Kotlin JVM, Vitest, and Jest suites; run `pnpm run check`; document verified results and hardware/JDK gaps in `docs/phase-reports/phase-5.md`.
