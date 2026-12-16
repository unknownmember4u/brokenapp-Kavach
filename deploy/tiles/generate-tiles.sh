#!/usr/bin/env bash
set -euo pipefail

# KAVACH Vector Tile Pipeline (Planetiler -> MBTiles + Protomaps PMTiles)
# Requires Docker (or java + planetiler.jar + pmtiles CLI) on the build host.
# Produces:
#   1. data/tiles/kavach-region.mbtiles (mobile offline packs & vector PBF extraction)
#   2. data/tiles/kavach-region.pmtiles (dashboard HTTP Range archive)
#   3. data/tiles/v1/{z}/{x}/{y}.pbf (pre-extracted PBF tiles for zero-dependency API serving)

REGION_ID="${1:-india-ncr-default}"
OSM_PBF="${2:-data/osm/${REGION_ID}.osm.pbf}"
OUT_DIR="${3:-data/tiles}"
MAX_BYTES=150000000 # P-19: <= 150 MB default cap

mkdir -p "$OUT_DIR"

if [ ! -f "$OSM_PBF" ]; then
  echo "ERROR: Regional OSM extract not found at $OSM_PBF" >&2
  echo "Download an extract matching bounds in deploy/tiles/regions.json (e.g., Geofabrik) and re-run." >&2
  exit 1
fi

BOUNDS="$(node -e '
const fs = require("node:fs");
const cfg = JSON.parse(fs.readFileSync("deploy/tiles/regions.json", "utf8"));
const r = cfg.regions.find((x) => x.id === process.argv[1]);
if (!r) { console.error("Unknown region:", process.argv[1]); process.exit(1); }
console.log(r.bounds.join(","));
' "$REGION_ID")"

echo "Building MBTiles for region=$REGION_ID bounds=$BOUNDS (minzoom=5 maxzoom=14)..."
docker run --rm -v "$(pwd):/work" -w /work ghcr.io/onthegomap/planetiler:latest \
  --osm-path="/work/$OSM_PBF" \
  --output="/work/$OUT_DIR/kavach-region.mbtiles" \
  --bounds="$BOUNDS" \
  --minzoom=5 \
  --maxzoom=14 \
  --languages=en \
  --force

if command -v pmtiles >/dev/null 2>&1; then
  echo "Converting MBTiles -> PMTiles archive..."
  pmtiles convert "$OUT_DIR/kavach-region.mbtiles" "$OUT_DIR/kavach-region.pmtiles"
fi

for artifact in "$OUT_DIR/kavach-region.mbtiles" "$OUT_DIR/kavach-region.pmtiles"; do
  if [ -f "$artifact" ]; then
    size_bytes="$(stat -c%s "$artifact")"
    echo "$artifact: ${size_bytes} bytes (limit: ${MAX_BYTES} bytes)"
    if [ "$size_bytes" -gt "$MAX_BYTES" ]; then
      echo "ERROR: $artifact exceeds P-19 150 MB cap ($size_bytes > $MAX_BYTES)" >&2
      exit 1
    fi
  fi
done
