# ADR-0006: Tile Source and Offline Map Pack Strategy

- **Status:** Accepted (Offline mobile pack format verification gated in Phase 1/Phase 3)
- **Date:** 2026-12-16
- **PRD References:** Addendum A.2 (`P-19` <= 150 MB), Addendum A.4

## Context

KAVACH must render maps offline on `REF-LOW` without Google Maps billing or Play Services dependency. MapLibre Android documentation explicitly notes that **PMTiles sources do not support offline pack downloads or caching**.

## Decision

1. **Vector Tile Source:** Self-hosted OpenStreetMap vector tiles for the owner's operating region (pending owner confirmation).
2. **Dashboard:** Reads a PMTiles archive via `maplibre-gl@6.22.0` (online/cached).
3. **Mobile Offline Packs:** Mobile uses MapLibre Native's offline region manager / MBTiles-backed offline pack (`<= 150 MB` default cap, `P-19`). PMTiles offline behavior will be verified against `@maplibre/maplibre-react-native@11.5.2` before any deviation.
4. **Style & Labels:** Minimal custom style (`<= 60` layers, no 3D/terrain/hillshade/pitch/raster basemap), Latin labels by default (Devanagari only after complex-script shaping verification).
