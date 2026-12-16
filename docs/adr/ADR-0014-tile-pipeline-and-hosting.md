# ADR-0014: Tile Generation Pipeline, Style Complexity, and Private Hosting

- **Status:** Accepted
- **Date:** 2026-12-16
- **PRD References:** Addendum A.2 (`P-05`, `P-06`, `P-07`, `P-15`, `P-19`), Addendum A.4, `ADR-0003`, `ADR-0006`

## Context

KAVACH needs self-hosted OpenStreetMap vector tiles for both:

1. The **Trusted Contact PWA dashboard** (`maplibre-gl@6.22.0`), which benefits from single-file HTTP Range-backed archives (`PMTiles`) or authenticated vector tile endpoints.
2. The **Android mobile app** (`@maplibre/maplibre-react-native@11.5.2`), which runs on Realme Narzo 10A (`RMX2020`, Mali-G52 2EEMC2, 720p, 3 GB baseline RAM, `eMMC 5.1`) and requires MapLibre Native `OfflineManager` packs (`<= 150 MB`, `P-19`) because MapLibre Android does not support offline caching of `pmtiles://` sources (`ADR-0006`).

## Pipeline Comparison

| Criterion            | Planetiler -> Protomaps PMTiles + MBTiles/PBF (Chosen)      | OpenMapTiles + TileServer-GL Stack                           |
| -------------------- | ----------------------------------------------------------- | ------------------------------------------------------------ |
| **Tile / Pack Size** | ~35–65 MB metro extract (zoom 5–14, lean layers; <= 150 MB) | ~90–180 MB (extra POI/3D/building attributes)                |
| **Rendering Perf**   | Fast on Mali-G52 (`<= 14` layers, no 3D/terrain/hillshade)  | Heavier default style (`60+` layers, 3D building extrusions) |
| **Layer Count**      | 10–12 style layers (day & low-light)                        | 60–100+ layers in OSM Bright / Liberty defaults              |
| **Offline Support**  | MBTiles/PBF -> MapLibre `OfflineManager`; PMTiles -> Range  | Requires custom tile extraction for mobile offline packs     |
| **Build Footprint**  | Single JVM/Docker pass (`deploy/tiles/generate-tiles.sh`)   | Multi-container Postgres + PostGIS + Imposm import           |

## Decision

1. **Generation Pipeline:** Use **Planetiler** (`deploy/tiles/planetiler-config.yml` & `deploy/tiles/generate-tiles.sh`) bounded to `deploy/tiles/regions.json` (zoom 5–14, `en`/Latin names) producing both `kavach-region.mbtiles` (for mobile `OfflineManager` and PBF extraction) and `kavach-region.pmtiles` (for dashboard HTTP Range serving).
2. **Private Authenticated Hosting:** Fastify (`services/api`) serves styles, TileJSON, `.pbf` vector tiles, `.pmtiles` (`206 Partial Content` Range requests), glyphs, and sprites exclusively behind JWT authentication + rate limiting under `/api/v1/tiles/*`. No unrestricted public tile relay is exposed.
3. **Day & Low-Light Styles:** Strictly `<= 14` minimal layers, zero 3D extrusions, zero terrain/hillshade, zero raster basemap tiles, explicit OSM attribution (`© OpenStreetMap contributors`), and **Latin labels only** (Devanagari remains disabled because Phase 1 `RMX2020` shaping verification has not yet passed).
