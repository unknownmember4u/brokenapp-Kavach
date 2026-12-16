# Phase 4 Plan: Destination and Journey Management

**Branch:** `phase-4/journeys-destinations`  
**PRD References:** Sections 4.4, 4.5, 5.1 (Screens 2, 4, 5), 5.2, 8.1–8.3, 9, 11, 15, 17 (Phase 4), 21, Addendum A.  
**Target Device:** Realme Narzo 10A (`RMX2020`, Android 10, Helio G70, 3–4 GB RAM, Dual Nano-SIM, Realme UI).

## Objective

Implement destination-based automated journey monitoring end-to-end without manual departure-time entry: Kotlin pure state machine (`Draft`, `Active`, `In Progress`, `Delayed`, `Arrived`, `Cancelled`, `Expired`, `Interrupted`), multi-observation arrival detection, offline distance `RoutingProvider`, SQLite v3 persistence + process/reboot/clock recovery + outbox sync, backend destination/journey/geocoding APIs with `journey.updated` SSE streaming, and mobile + dashboard journey screens.

## Steps

1. **ADRs & Contracts:** Author `ADR-0015` (Nominatim geocoding behind backend cache/throttle), update `ADR-0008`, add destination/search contracts to `@kavach/validation` and `@kavach/contracts`, regenerate `openapi.json`, and add PostgreSQL migration `0004_phase4_journeys_destinations.sql`.
2. **Kotlin Native Journey Core (`kavach-core`):**
   - Upgrade `KavachSchemaMigrations` to v3 (`recent_destinations`, `journey_progress`, active journey uniqueness, recovery columns).
   - Implement pure `JourneyStateMachine`, `ArrivalDetector` (multi-observation + accuracy + movement stability + dwell time + manual confirmation), `OfflineDistanceRoutingProvider`, `JourneyMonitor`, `JourneyGeofenceHelper` (optional wake-up hint), and `JourneyRecoveryManager` (process death, reboot, service restart, clock changes).
   - Extend `SyncEngine` & `KavachCoreModule` for offline journey outbox sync and JS bridge APIs.
3. **Backend Domain & Routes (`internal/routing`, `internal/journeys`, `services/api`):**
   - Implement `RoutingProvider`, `OfflineDistanceRoutingProvider`, and rate-limited cached `NominatimGeocodingProvider`.
   - Implement `JourneyService` (server-side transition validation, device-authoritative live updates, idempotent operations, `canView(..., "journeyStatus")`, `SseHub.publishJourneyUpdated`) and `DestinationService` (Home/College/Work presets + custom).
   - Register `/api/v1/destinations*`, `/api/v1/journeys*`, and `/api/v1/routing*` in Fastify + `MemoryStore` + `PostgresStore`.
4. **Mobile & Dashboard UI:**
   - Mobile `JourneySetupScreen` (saved/recent/current/drop-a-pin/search, route preview, ETA source label, zero departure-time input) and `ActiveJourneyScreen` (MapLibre map, destination, ETA, distance remaining, state, Extend ETA, Cancel, I've Arrived), plus `HomeDashboardScreen` journey summary.
   - Dashboard `App.tsx` + `apiClient.ts` displaying live journey state & `journey.updated` SSE updates.
5. **Verification & Phase 4 Report:** Write Kotlin JVM tests (state transitions, guards, arrival detection, recovery, offline routing), Vitest integration/contract/geocoding/journey tests, and Jest UI tests; run `pnpm run check` and document Exit Gate status in `docs/phase-reports/phase-4.md`.
