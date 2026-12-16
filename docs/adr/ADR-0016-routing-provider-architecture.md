# ADR-0016: Backend Routing Provider Architecture, Caching, and Offline Fallback

- **Status:** Accepted
- **Date:** 2026-12-16
- **PRD References:** Section 4.5, Section 9, Section 17 (Phase 5), Addendum A.3

## Context

KAVACH needs turn-by-turn route geometry and realistic travel-duration estimation across urban and peri-urban India while preserving:

1. Low RAM and CPU overhead on the single self-hosted Linux server shared with PostgreSQL, Redis, Fastify, and Planetiler tiles.
2. Zero third-party API keys embedded in the Android APK (`CLAUDE.md` security & lean dependency rules).
3. Sub-second offline ETA responsiveness (`<= 1 s`) on `RMX2020` when cellular coverage drops.
4. Honest distinction between live traffic-aware routes, free-flow road-graph routes, cached routes, and offline straight-line estimates.

## Alternatives Considered

| Option                                             | Accuracy                                                                     | Latency               | Cost                                         | Server RAM                            | Regional Suitability (India)                                                              | Verdict                                               |
| -------------------------------------------------- | ---------------------------------------------------------------------------- | --------------------- | -------------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| **Valhalla (Self-Hosted)**                         | High road geometry & multi-modal (`auto`, `pedestrian`, `bicycle`/`transit`) | ~15–60 ms local HTTP  | \$0 (OSM PBF data)                           | ~400 MB–1.2 GB regional extract       | Strong OSM road coverage; no proprietary traffic feed by default (`trafficAware = false`) | **Selected (Default Online Free-Flow)**               |
| **OSRM (CH / MLD)**                                | High road speed accuracy for driving                                         | ~5–25 ms              | \$0                                          | 1.5–4+ GB per profile in RAM          | Requires separate daemon instances per mode (car/foot); heavier RAM on single node        | Rejected as default due to multi-modal RAM multiplier |
| **Commercial Traffic API (TomTom / HERE adapter)** | Highest live congestion & incident ETA (`trafficAware = true`)               | ~120–350 ms WAN HTTPS | Metered per-request API cost after free tier | 0 MB (external HTTPS)                 | Strong arterial live traffic in Indian metros; requires backend secret key                | **Selected as Optional Primary when configured**      |
| **On-Device Graph (Brouter/GraphHopper APK)**      | Moderate offline routing                                                     | ~50–200 ms            | \$0                                          | Heavy APK/storage bloat (+100–400 MB) | Breaks APK budget & `RMX2020` 3 GB RAM / 32 GB eMMC limits                                | Rejected                                              |

## Decision

1. **No Secrets on Device:** The Android client (`kavach-core`) calls only KAVACH's authenticated `POST /api/v1/routing/estimate` and `/recalculate` endpoints (`BackendOnlineRoutingProvider`). External provider credentials (`TRAFFIC_ROUTING_API_KEY`) exist strictly in server environment variables (`services/api/src/env.ts`).
2. **Backend Coordinator Priority Chain (`@kavach/routing`):**
   1. **Commercial Traffic Adapter** (enabled only if `TRAFFIC_ROUTING_BASE_URL` and `TRAFFIC_ROUTING_API_KEY` are set on the backend) — sets `trafficAware: true` **only** when the provider confirms live traffic data was applied.
   2. **Self-Hosted Valhalla Adapter** (enabled if `VALHALLA_BASE_URL` is configured) — uses dynamic costing (`auto` / `pedestrian` / `bus`), decodes `shape` (polyline6) for route geometry, and always sets `trafficAware: false`.
   3. **Cached Routing Provider (`route_cache`)** — serves unexpired cached routes keyed by quantized origin/destination/mode (`routingMode: "cached"`, `isCached: true`, `trafficAware: false`).
   4. **Offline Distance Fallback (`OfflineDistanceRoutingProvider`)** — always sets `etaIsOffline: true`, `routingMode: "offline"`, `trafficAware: false`, `confidence: "low"`, and `routingSource: "offline_straight_line_approx"`.
3. **Android Client Coordinator (`RoutingCoordinator`):**
   - Prefers authenticated `BackendOnlineRoutingProvider` (with strict 2.5 s timeout and 30 s / 60-req per-journey rate limits), falls back to SQLite `route_cache` (`CachedRoutingProvider`), and falls back within milliseconds to `OfflineDistanceRoutingProvider` blended with observed movement speed.
   - Prevents ETA jitter through deadband + directional hysteresis (`EtaStabilizer`) and keeps raw fixes immutable in `location_records`.

## Consequences

- Phone APK size and memory do not grow with road-graph databases or native routing SDKs.
- Dashboard and mobile clients always see exact provenance (`routingSource`, `routingMode`, `trafficAware`, `confidence`, `calculatedAt`).
- A live Valhalla container can be added to `deploy/compose/docker-compose.yml` later without changing any mobile or journey code.
