import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export type MapTheme = "day" | "lowlight";

export interface TileRegionConfig {
  id: string;
  name: string;
  status: string;
  bounds: [number, number, number, number];
  center: [number, number];
  minZoom: number;
  maxZoom: number;
  maxPackBytes: number;
  estimatedBytes: number;
  attribution: string;
}

export interface TileRegionsManifest {
  defaultRegionId: string;
  regions: TileRegionConfig[];
}

export const DEFAULT_REGIONS_MANIFEST: TileRegionsManifest = {
  defaultRegionId: "india-ncr-default",
  regions: [
    {
      id: "india-ncr-default",
      name: "Delhi NCR (Default India Region)",
      status: "ASSUMED_DEFAULT",
      bounds: [76.84, 28.4, 77.55, 28.88],
      center: [77.209, 28.6139],
      minZoom: 5,
      maxZoom: 14,
      maxPackBytes: 150_000_000,
      estimatedBytes: 42_000_000,
      attribution: "© OpenStreetMap contributors"
    }
  ]
};

export function loadRegionsManifest(regionsFile?: string): TileRegionsManifest {
  if (!regionsFile || !existsSync(regionsFile)) {
    return DEFAULT_REGIONS_MANIFEST;
  }
  const parsed = JSON.parse(readFileSync(regionsFile, "utf8")) as TileRegionsManifest;
  if (!Array.isArray(parsed.regions) || parsed.regions.length === 0) {
    return DEFAULT_REGIONS_MANIFEST;
  }
  return parsed;
}

export function buildTileJson(
  originBaseUrl: string,
  region: TileRegionConfig
): Record<string, unknown> {
  const prefix = originBaseUrl.replace(/\/+$/, "");
  return {
    tilejson: "3.0.0",
    name: `KAVACH ${region.name}`,
    attribution: region.attribution,
    scheme: "xyz",
    tiles: [`${prefix}/api/v1/tiles/v1/{z}/{x}/{y}.pbf`],
    minzoom: region.minZoom,
    maxzoom: region.maxZoom,
    bounds: region.bounds,
    center: [region.center[0], region.center[1], 12],
    vector_layers: [
      { id: "water", fields: { class: "String" } },
      { id: "landcover", fields: { class: "String" } },
      { id: "transportation", fields: { class: "String" } },
      { id: "boundary", fields: { admin_level: "Number" } },
      { id: "place", fields: { class: "String", name: "String", "name:en": "String" } }
    ]
  };
}

/**
 * Generates minimal MapLibre style JSON (<= 10 layers, zero 3D/terrain/raster,
 * Latin labels only until Phase 1 Devanagari shaping passes on RMX2020).
 */
export function buildMapStyle(theme: MapTheme, originBaseUrl = ""): Record<string, unknown> {
  const prefix = originBaseUrl.replace(/\/+$/, "");
  const isNight = theme === "lowlight";

  const palette = isNight
    ? {
        bg: "#0f172a",
        water: "#1e3a5f",
        park: "#14332a",
        roadMinor: "#334155",
        roadMajor: "#475569",
        roadHighway: "#b45309",
        boundary: "#64748b",
        labelText: "#e2e8f0",
        labelHalo: "#0f172a"
      }
    : {
        bg: "#f8fafc",
        water: "#bfdbfe",
        park: "#dcfce7",
        roadMinor: "#e2e8f0",
        roadMajor: "#cbd5e1",
        roadHighway: "#f59e0b",
        boundary: "#94a3b8",
        labelText: "#0f172a",
        labelHalo: "#ffffff"
      };

  return {
    version: 8,
    name: isNight ? "kavach-lowlight-v1" : "kavach-day-v1",
    sources: {
      kavach: {
        type: "vector",
        url: `${prefix}/api/v1/tiles/tilejson.json`,
        attribution: "© OpenStreetMap contributors"
      }
    },
    glyphs: `${prefix}/api/v1/tiles/fonts/{fontstack}/{range}.pbf`,
    sprite: `${prefix}/api/v1/tiles/sprites/sprite`,
    layers: [
      {
        id: "background",
        type: "background",
        paint: { "background-color": palette.bg }
      },
      {
        id: "water-fill",
        type: "fill",
        source: "kavach",
        "source-layer": "water",
        paint: { "fill-color": palette.water }
      },
      {
        id: "landcover-park",
        type: "fill",
        source: "kavach",
        "source-layer": "landcover",
        paint: { "fill-color": palette.park, "fill-opacity": 0.65 }
      },
      {
        id: "road-minor",
        type: "line",
        source: "kavach",
        "source-layer": "transportation",
        minzoom: 12,
        filter: ["in", ["get", "class"], ["literal", ["minor", "service", "track"]]],
        paint: { "line-color": palette.roadMinor, "line-width": 1.2 }
      },
      {
        id: "road-major",
        type: "line",
        source: "kavach",
        "source-layer": "transportation",
        minzoom: 9,
        filter: ["in", ["get", "class"], ["literal", ["primary", "secondary", "tertiary"]]],
        paint: { "line-color": palette.roadMajor, "line-width": 2.2 }
      },
      {
        id: "road-highway",
        type: "line",
        source: "kavach",
        "source-layer": "transportation",
        minzoom: 6,
        filter: ["in", ["get", "class"], ["literal", ["motorway", "trunk"]]],
        paint: { "line-color": palette.roadHighway, "line-width": 3 }
      },
      {
        id: "boundary-admin",
        type: "line",
        source: "kavach",
        "source-layer": "boundary",
        paint: {
          "line-color": palette.boundary,
          "line-width": 1,
          "line-dasharray": [2, 2]
        }
      },
      {
        id: "place-label-latin",
        type: "symbol",
        source: "kavach",
        "source-layer": "place",
        layout: {
          // Latin names only per Addendum A.4 until Phase 1 Devanagari shaping test passes
          "text-field": ["coalesce", ["get", "name:en"], ["get", "name:latin"], ["get", "name"]],
          "text-font": ["Noto Sans Regular"],
          "text-size": 12
        },
        paint: {
          "text-color": palette.labelText,
          "text-halo-color": palette.labelHalo,
          "text-halo-width": 1.2
        }
      }
    ]
  };
}

export interface ParsedByteRange {
  start: number;
  end: number;
}

export function parseHttpRangeHeader(
  rangeHeader: string,
  totalBytes: number
): ParsedByteRange | "invalid" {
  if (!rangeHeader.startsWith("bytes=") || totalBytes <= 0) {
    return "invalid";
  }
  const spec = rangeHeader.slice("bytes=".length).split(",")[0]?.trim();
  if (!spec) return "invalid";

  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match) return "invalid";

  const rawStart = match[1] ?? "";
  const rawEnd = match[2] ?? "";

  if (rawStart === "" && rawEnd === "") return "invalid";

  if (rawStart === "") {
    const suffixLen = Number(rawEnd);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return "invalid";
    const start = Math.max(0, totalBytes - suffixLen);
    return { start, end: totalBytes - 1 };
  }

  const start = Number(rawStart);
  const end = rawEnd === "" ? totalBytes - 1 : Math.min(totalBytes - 1, Number(rawEnd));

  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    start > end ||
    start >= totalBytes
  ) {
    return "invalid";
  }
  return { start, end };
}

export function resolveSafeTileFile(baseDir: string, ...segments: string[]): string | null {
  const root = path.resolve(baseDir);
  const target = path.resolve(root, ...segments);
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
    return null;
  }
  if (!existsSync(target)) {
    return null;
  }
  const st = statSync(target);
  if (!st.isFile()) {
    return null;
  }
  return target;
}
