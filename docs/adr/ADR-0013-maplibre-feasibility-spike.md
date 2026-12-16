# ADR-0013: MapLibre Native Phase 1 Feasibility Spike (`RMX2020`)

- **Status:** Proposed (Spike integrated; awaiting real-device `RMX2020` release measurements)
- **Date:** 2026-12-16
- **PRD References:** Addendum A.2 (`P-03`, `P-05`, `P-06`, `P-07`), Addendum A.4, `ADR-0003`

## Context

`ADR-0003` selected `@maplibre/maplibre-react-native@11.5.2` over Google Maps SDK / `react-native-maps`. Before committing Phase 3–4 map screens on the confirmed **Realme Narzo 10A (`RMX2020`, Mali-G52 2EEMC2, 720p, 3 GB baseline RAM)**, Phase 1 must verify APK size impact, PSS memory, first-frame render time (`P-07`), pan/zoom jank (`P-06`), and Devanagari glyph shaping.

## Phase 1 Spike Design

- Implemented `apps/mobile/src/screens/MapFeasibilityScreen.tsx` using `MapView`, `Camera`, `ShapeSource`, `CircleLayer`, and `SymbolLayer`.
- Uses a 100% offline inline MapLibre style JSON (single background layer + GeoJSON source) so **zero network requests** occur during Phase 1.
- Renders a position marker, reported-accuracy circle, and Devanagari conjunct test label (`कवच · नई दिल्ली · क्ष श्र द्य`), plus a mount-to-`onDidFinishRenderingFrameFully` frame timer.

## Go / No-Go Criteria (Measured on `RMX2020` Release APK)

1. **Go** if:
   - Per-ABI release APK (`arm64-v8a`, `armeabi-v7a`) stays `<= 35 MB` (`P-03`).
   - Foreground map PSS stays `<= 250 MB` with zero OOM over a 30-min session (`P-05`).
   - First map frame renders `<= 1.5 s` median / `<= 2.5 s` p95 (`P-07`).
   - Pan/zoom janky frames stay `<= 15%` (`P-06`).
   - Devanagari labels render legibly (or Latin fallback is explicitly confirmed if MapLibre complex-script shaping is deficient, per Addendum A.4).
2. **No-Go / Mitigation:** If `P-03`/`P-05`/`P-06` fails on `RMX2020`, evaluate stripping unused MapLibre vector layers, disabling Devanagari glyphs in favor of Latin labels, or isolating map views behind explicit on-demand screen mounting.
