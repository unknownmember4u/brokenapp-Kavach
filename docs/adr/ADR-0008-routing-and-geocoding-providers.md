# ADR-0008: Routing and Geocoding Providers

- **Status:** Proposed (Provider selection decided in Phases 4 and 5)
- **Date:** 2026-12-16
- **PRD References:** Section 4.4, Section 4.5, Section 17 (Phases 4–5)

## Context

KAVACH requires destination search/geocoding (Phase 4) and online traffic-aware routing with offline distance/speed fallback (Phase 5). The owner has not yet supplied a routing/geocoding provider choice or API keys.

## Decision

- Define a strict `RoutingProvider` abstraction (`OnlineRoutingProvider`, `CachedRoutingProvider`, `OfflineDistanceProvider`) in `internal/routing` and `kavach-core`.
- Defer final online provider selection (e.g., self-hosted OSRM/Valhalla vs managed API) to Phase 4/5 once owner confirms operating region and provider/API keys.
- Offline ETA fallback is always implemented locally in Kotlin and explicitly labelled approximate (`etaIsOffline: true`).
