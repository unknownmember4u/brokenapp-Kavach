# Phase 3 Plan: Live Location, Map and Dashboard

**Branch:** `phase-3/live-map-dashboard`  
**PRD References:** Sections 4.2, 4.3, 5.1 (Screen 3), 5.2, 6.1, 10, 15, 17 (Phase 3), 21, Addendum A.2 (`P-05`–`P-09`, `P-15`, `P-19`), Addendum A.4–A.5.  
**Target Device:** Realme Narzo 10A (`RMX2020`, Android 10, Helio G70, Mali-G52 2EEMC2, 720p, 3 GB baseline RAM).

## Objective

Deliver private self-hosted vector tiles and lightweight day/low-light styles, upgrade SSE streaming (`Last-Event-ID`, backpressure, presence, journey/emergency placeholders, immediate revocation), implement the MapLibre Native Live Location screen with display-only smoothing and offline region packs on Android, upgrade the Trusted Contact PWA dashboard with lazy-loaded MapLibre GL JS (pausing when hidden), and build a debug-only GPX/NMEA replay harness.

## Key Constraints

- **No Devanagari glyphs yet:** Phase 1 Devanagari shaping verification on `RMX2020` has not passed yet; day and low-light styles use **Latin labels only** (`ADR-0003`).
- **No unauthorized third-party tile requests:** All map tiles, glyphs, sprites, and styles are served privately under authenticated `/api/v1/tiles/*` endpoints or loaded from local offline packs.
- **No raw fix mutation:** Display smoothing and accuracy circle geometry never modify persisted `location_records`.
- **Honest states:** `LIVE`, `DELAYED`, `STALE`, `UNAVAILABLE` are always distinct textually and visually; stale data is never shown as live.

## Steps

1. **Tile Pipeline & ADR-0014 (`deploy/tiles/`):** Configure owner operating region manifest (`regions.json`), Planetiler + PMTiles/MBTiles generation script (`generate-tiles.sh`), and document format/layer/size/offline comparison in `docs/adr/ADR-0014-tile-pipeline-and-hosting.md`.
2. **Private Tile Hosting & Styles (`services/api`):** Implement authenticated, rate-limited `/api/v1/tiles/*` endpoints (styles, TileJSON, `.pbf` vector tiles, `.pmtiles` HTTP `206` Range support, glyphs, sprites) and lightweight day/low-light style generators.
3. **Real-Time SSE Upgrades (`services/api`):** Add bounded ring-buffer replay for `Last-Event-ID`, backpressure handling (`drain` / non-critical frame shedding), presence events, journey/emergency placeholder event channels, and sub-2-second revocation termination.
4. **Shared Display Logic & GPX/NMEA Replay (`packages/shared-types`, `internal/location`):** Implement `classifyLocationDisplayStatus`, `DisplayLocationSmoother`, geodesic `createAccuracyCircleGeoJson`, and debug-only GPX/NMEA replay parser with noise/jump/dropout/accuracy fault injection.
5. **Mobile Live Map & Offline Packs (`apps/mobile`):** Fix pre-existing MapLibre v11 API/test mismatches, implement `LiveLocationScreen` (`Map`, `Camera`, `GeoJSONSource`, `Layer`, heading, accuracy circle, health telemetry, destination-ready hook) and `OfflineMapsScreen` (`OfflineManager` pause/resume/delete, `<= 150 MB` `P-19` cap).
6. **Trusted Contact Dashboard (`apps/dashboard`):** Upgrade `MapPanel.tsx` and `App.tsx` with MapLibre GL JS marker, accuracy circle, day/low-light switch, tab-hidden render pause, `Last-Event-ID` SSE resume, and journey/emergency placeholder panels while preserving `P-15 <= 200 KB` gzip.
7. **Verification & Phase 3 Report:** Run `pnpm run check` (lint, typecheck, Vitest, Jest, dashboard/API builds), measure `P-15`, and document results and any hardware-dependent gaps in `docs/phase-reports/phase-3.md`.
