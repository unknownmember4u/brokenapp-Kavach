# ADR-0008: Routing and Geocoding Providers

- **Status:** Accepted (Phase 4 offline `RoutingProvider` + Nominatim Geocoding; Phase 5 Valhalla + optional Traffic API via `ADR-0016`)
- **Date:** 2026-12-16
- **PRD References:** Section 4.4, Section 4.5, Section 17 (Phases 4–5), `ADR-0015`, `ADR-0016`

## Context

KAVACH requires destination search/geocoding and offline-capable route approximation in Phase 4, followed by online traffic-aware routing in Phase 5.

## Decision

- Define a strict `RoutingProvider` abstraction in both `internal/routing` and `kavach-core` (`OfflineDistanceRoutingProvider` implemented in Phase 4; `CachedRoutingProvider` and `OnlineRoutingProvider` added in Phase 5).
- `OfflineDistanceRoutingProvider` computes straight-line Haversine distance × road-winding factor (`1.25`) using travel-mode speeds and **always** sets `etaIsOffline: true`, `routingSource: "offline_straight_line_approx"`, and `confidence: "approximate"` so an offline estimate is never presented as a real road or traffic-aware route.
- Geocoding uses backend-proxied, cached, 1 req/s rate-limited OpenStreetMap Nominatim (`ADR-0015`).
