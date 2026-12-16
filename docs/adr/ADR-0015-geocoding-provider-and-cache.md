# ADR-0015: Destination Geocoding Provider, Backend Caching, and Usage Policy

- **Status:** Accepted
- **Date:** 2026-12-16
- **PRD References:** Section 4.4, Section 5.1 (Screen 4), Section 17 (Phase 4), `ADR-0008`

## Context

Phase 4 requires typed destination search (`GET /api/v1/destinations/search`) alongside saved destinations, recent destinations, current location, and drop-a-pin selection. Direct mobile calls to third-party geocoding APIs would leak user location queries, bypass caching, and risk violating free-tier usage policies.

## Decision

1. **Provider:** Use **OpenStreetMap Nominatim** behind the private KAVACH backend (`/api/v1/destinations/search`), configurable to either a self-hosted Nominatim instance (`GEOCODER_BASE_URL`) or the public Nominatim endpoint (`https://nominatim.openstreetmap.org`) with a compliant `User-Agent` (`GEOCODER_USER_AGENT`, default `KAVACH-Safety-App/1.0`).
2. **Usage Policy & Rate Limiting:**
   - Enforce a strict server-side upstream throttle of **at most 1 request per second** (`minIntervalMs = 1000`) when calling Nominatim.
   - Normalize and cache responses in `geocoding_cache` (24-hour TTL) so repeated searches never hit upstream.
   - Bias searches toward the owner's configured operating region viewbox (`deploy/tiles/regions.json`).
3. **Offline Fallback:** When internet or geocoder is unavailable, `GET /api/v1/destinations/search` and the mobile app search locally across `saved_destinations` and `recent_destinations` and honestly label offline search mode.
4. **Excluded Alternatives:** Google Places API is excluded due to billing/API-key dependency and privacy; Pelias is deferred due to Elasticsearch hosting overhead for a single-user private server.
