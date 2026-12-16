# Phase 3 Report: Live Location, Map and Dashboard

**Branch:** `phase-3/live-map-dashboard`  
**Date:** 2026-12-16  
**Target Device:** Realme Narzo 10A (`RMX2020`, Android 10, Helio G70, Mali-G52 2EEMC2, 720p, 3–4 GB RAM)  
**PRD References:** Sections 4.2, 4.3, 5.1 (Screen 3), 5.2, 6.1, 10, 15, 17 (Phase 3), 21, Addendum A.2 (`P-05`–`P-09`, `P-15`, `P-19`), Addendum A.4–A.5

## 1. Implemented Scope

### 1.1 Tile Pipeline & Operating Region (`deploy/tiles/`, `docs/adr/`)

- **Region Manifest ([`regions.json`](file:///home/prakash/Projects/Kavach/deploy/tiles/regions.json)):** Parameterized operating region bounds (`india-ncr-default` default placeholder `[76.84, 28.40, 77.55, 28.88]` with `maxPackBytes = 150000000` per `P-19`, zoom 5–14, awaiting owner city/state confirmation).
- **Generation Pipeline ([`generate-tiles.sh`](file:///home/prakash/Projects/Kavach/deploy/tiles/generate-tiles.sh), [`planetiler-config.yml`](file:///home/prakash/Projects/Kavach/deploy/tiles/planetiler-config.yml)):** Planetiler pipeline producing `kavach-region.mbtiles` (mobile offline packs) and `kavach-region.pmtiles` (dashboard Range archive), enforcing the `150 MB` `P-19` size cap and Latin-only names.
- **ADR ([`ADR-0014`](file:///home/prakash/Projects/Kavach/docs/adr/ADR-0014-tile-pipeline-and-hosting.md)):** Documents the Planetiler -> PMTiles + MBTiles/PBF choice vs OpenMapTiles/TileServer-GL across pack size, Mali-G52 rendering performance, layer count (`<= 10`), and offline pack compatibility.

### 1.2 Private Tile Hosting & Lightweight Map Styles (`services/api`)

- **Authenticated Tile Server ([`tile-server.ts`](file:///home/prakash/Projects/Kavach/services/api/src/tiles/tile-server.ts), [`tiles.ts`](file:///home/prakash/Projects/Kavach/services/api/src/routes/tiles.ts)):**
  - All `/api/v1/tiles/*` endpoints require Bearer JWT authentication (`authenticate` preHandler) and per-user rate limiting (`TILE_RATE_LIMIT_MAX`, default 600/min); zero public tile relay is exposed.
  - Supports `/api/v1/tiles/regions`, `/api/v1/tiles/styles/:theme.json` (`day` / `lowlight`), `/api/v1/tiles/tilejson.json`, `/api/v1/tiles/v1/:z/:x/:y.pbf` (ETag + `Cache-Control: private`), `/api/v1/tiles/archive.pmtiles` (**HTTP `206 Partial Content` & `416` Range support**), `/api/v1/tiles/fonts/:fontstack/:range.pbf`, and `/api/v1/tiles/sprites/:asset`, with path-traversal guards.
  - **Style Rules:** 8 minimal layers (`background`, `water-fill`, `landcover-park`, `road-minor`, `road-major`, `road-highway`, `boundary-admin`, `place-label-latin`), zero 3D extrusions/terrain/raster tiles, explicit `"© OpenStreetMap contributors"` attribution, and **Latin labels only** (Devanagari remains disabled because Phase 1 `RMX2020` shaping verification has not yet passed).
- **Proxy ([`Caddyfile`](file:///home/prakash/Projects/Kavach/deploy/proxy/Caddyfile)):** Preserves `Cache-Control: private` for `/api/v1/tiles/*` while keeping all other `/api/*` endpoints `no-store`.

### 1.3 Real-Time SSE Streaming (`services/api/src/stream/sse-hub.ts`, `routes/stream.ts`)

- Added bounded per-subject event history (`maxHistoryPerSubject = 100`) supporting `Last-Event-ID` header and `?lastEventId=` resume with per-event `canActorView` scope checks.
- Added `presence.updated`, `journey.updated` (Phase 4 placeholder), and `emergency.updated` (Phase 7 placeholder) alongside `location.updated`, `health.updated`, and `heartbeat`.
- Added socket backpressure queueing (`maxClientQueueSize = 32`) with `"drain"` flushing and non-critical location/heartbeat frame shedding (never dropping `revoked` or emergency frames), plus immediate revocation stream closure.

### 1.4 Shared Display Logic & Debug Replay Harness

- **Display & Geometry ([`display.ts`](file:///home/prakash/Projects/Kavach/packages/shared-types/src/display.ts)):** `classifyLocationDisplayStatus` (`LIVE`, `DELAYED`, `STALE`, `UNAVAILABLE` — never marking stale/denied fixes as live), `DisplayLocationSmoother` (display-only filter scaled by accuracy, immutable raw fixes, no stale smoothing), and `createAccuracyCircleGeoJson` (geodesic polygon).
- **GPX/NMEA Replay ([`replay.ts`](file:///home/prakash/Projects/Kavach/internal/location/src/replay.ts), [`replay-location.mjs`](file:///home/prakash/Projects/Kavach/scripts/perf/replay-location.mjs)):** Debug-only (`NODE_ENV === "production"` throws) GPX `<trkpt>` and NMEA `$GPGGA`/`$GPRMC` parser with deterministic noise, jump, dropout, and accuracy fault injection.

### 1.5 Mobile Live Map & Offline Packs (`apps/mobile`)

- Fixed pre-existing Phase 1 `App.test.tsx` mock omission, MapLibre RN v11 API imports (`Map`, `Camera`, `GeoJSONSource`, `Layer`), and Jest ESM `.js` resolution (`jest.config.js`).
- **Live Location ([`LiveLocationScreen.tsx`](file:///home/prakash/Projects/Kavach/apps/mobile/src/screens/LiveLocationScreen.tsx)):** Renders `MapLibre` marker, geodesic accuracy polygon, heading, speed, GPS quality, battery, network status, last updated age, `LIVE`/`DELAYED`/`STALE`/`UNAVAILABLE` banner, day/low-light toggle, destination-ready Phase 4 hook, and authenticated `TransformRequestManager` header injection for `/api/v1/tiles/*` only.
- **Offline Packs ([`OfflineMapsScreen.tsx`](file:///home/prakash/Projects/Kavach/apps/mobile/src/screens/OfflineMapsScreen.tsx), [`offlinePacks.ts`](file:///home/prakash/Projects/Kavach/apps/mobile/src/map/offlinePacks.ts)):** Region selection, `OfflineManager.createPack` progress, pause/resume/delete, strict `150 MB` (`P-19`) cap enforcement, and airplane/offline rendering mode toggle.

### 1.6 Trusted Contact Dashboard (`apps/dashboard`)

- **MapLibre GL JS ([`MapPanel.tsx`](file:///home/prakash/Projects/Kavach/apps/dashboard/src/MapPanel.tsx), [`App.tsx`](file:///home/prakash/Projects/Kavach/apps/dashboard/src/App.tsx), [`locationStatus.ts`](file:///home/prakash/Projects/Kavach/apps/dashboard/src/locationStatus.ts)):** Lazy-loaded MapLibre GL JS with live marker, geodesic accuracy circle, day/low-light switch, same-origin `transformRequest` auth header, **`visibilitychange` render pause when tab is hidden**, `Last-Event-ID` SSE reconnection, honest `LIVE`/`DELAYED`/`STALE`/`UNAVAILABLE` + battery/GPS/connectivity/presence readouts, and Phase 4 Journey / Phase 7 Emergency placeholders.

## 2. Verification & Performance Evidence

- `pnpm run lint`: **PASS** (0 errors, 0 warnings).
- `pnpm run typecheck`: **PASS** (19/19 workspace projects, including `@kavach/mobile` and `@kavach/dashboard`).
- `pnpm exec vitest run`: **PASS** (13 test files, 44 tests passed — covering tile auth/ranges/styles, SSE `Last-Event-ID`/backpressure/revocation, display smoothing/accuracy geometry, GPX/NMEA replay, and dashboard visibility/freshness).
- `pnpm --filter @kavach/mobile run test`: **PASS** (3 test suites, 4 tests passed — `App.test.tsx`, `LiveAndOfflineMap.test.tsx`, `KavachCoreSync.test.ts`).
- `pnpm run build`: **PASS** (18/18 workspace projects built cleanly).
- **`P-15` Dashboard Initial JS Bundle (Vite build output):**
  - Entry `dist/assets/index-CkCTvN8K.js`: `240.39 kB` raw / **`74.90 kB` gzip** (`<= 200 KB` gzip target — **PASS**).
  - Lazy chunks: `MapPanel-DadYzy9L.js` (`1.47 kB` gzip) and `maplibre-zboaCvCf.js` (`308.55 kB` gzip).
- **Attached Devices (`adb devices -l`):** Empty (`List of devices attached` — no physical `RMX2020` attached in this environment).

## 3. Deviations, Stubs, and Hardware Pending Items

1. **Owner Operating Region (`deploy/tiles/regions.json`):** Defaulted to `india-ncr-default` bounds until owner confirms exact home city/state; raw OSM `.osm.pbf` extract and generated `.pmtiles`/`.mbtiles` binaries are not committed to Git.
2. **Real-Device Performance (`P-05`, `P-06`, `P-07`, `P-08`, `P-09`) & Airplane-Mode Device Test:** Cannot be measured without an attached Realme Narzo 10A (`RMX2020`) running a release APK and live backend instance.

## 4. Exit Gate Status

| Gate | Requirement                                          | Status                                                                             |
| ---- | ---------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 1    | Dashboard displays honest location states            | **PASS** (`LIVE`/`DELAYED`/`STALE`/`UNAVAILABLE` unit & UI verified)               |
| 2    | Offline home-region map works                        | **PARTIAL** (`OfflineManager` UI + `P-19` cap tested; `RMX2020` airplane pending)  |
| 3    | Revocation closes streams within two seconds         | **PASS** (`phase3.test.ts` verified immediate `DELETE /contacts/:id` termination)  |
| 4    | Performance targets measured (`P-05`–`P-09`, `P-15`) | **PARTIAL** (`P-15 = 74.90 kB` gzip **PASS**; `P-05`–`P-09` pending `RMX2020`)     |
| 5    | No unauthorized third-party tile requests occur      | **PASS** (authenticated same-origin `/api/v1/tiles/*` + `transformRequest` filter) |
| 6    | OSM attribution is visible                           | **PASS** (present in styles, TileJSON, `LiveLocationScreen`, and `MapPanel`)       |
