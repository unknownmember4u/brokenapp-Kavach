# ADR-0003: MapLibre Vector Tiles and Accuracy/Speed Architecture

- **Status:** Accepted
- **Date:** 2026-12-16
- **PRD References:** Section 10, Addendum A.4

## Context

PRD Addendum A.4 supersedes Section 7.1's mention of React Native Maps. Google Maps SDK and `react-native-maps` impose API-key/billing dependencies, higher runtime overhead, and lack practical offline vector-tile support on `REF-LOW`.

## Decision

1. **Mobile Maps:** `@maplibre/maplibre-react-native` pinned to `11.5.2` (verified compatible with Expo SDK >= 54, RN >= 0.80, New Architecture) via its Expo config plugin.
   - _Transitive dependency audit:_ `@maplibre/maplibre-react-native@11.5.2` brings `@turf/length`, `@turf/helpers`, `@turf/distance`, and `@turf/nearest-point-on-line` internally. KAVACH application code will NOT add any direct `@turf/*` or mega-library dependencies; KAVACH's own geometry needs (Haversine distance, point-to-segment snapping distance) are implemented in tiny, pure Kotlin/TypeScript helpers.
2. **Dashboard Maps:** `maplibre-gl` pinned to `6.22.0`, always lazy-loaded so the initial dashboard JS bundle stays <= 200 KB gzip (`P-15`).
3. **Tiles & Style:**
   - Self-hosted OpenStreetMap vector tiles for the operating region (awaiting owner operating region confirmation).
   - Dashboard reads a PMTiles archive; mobile offline pack format (MapLibre offline region manager vs PMTiles support) will be verified directly on the pinned MapLibre Native Android artifact in Phase 1/Phase 3 per Addendum A.4.
   - Minimal custom style (<= 60 layers), no terrain, hillshade, 3D buildings, pitch, or raster basemap.
   - Latin labels by default; Devanagari labels enabled only after verifying complex-script shaping (e.g., क्ष, श्र, द्य) on the pinned MapLibre version.
   - Always render OpenStreetMap attribution, unmodified raw fix accuracy circle, and visually/textually distinct stale/low-confidence states.

## Consequences

- Zero Google Maps billing or Play Services Maps SDK dependency.
- Requires generating/hosting an OSM extract + minimal style JSON once the owner confirms the operating region.
