#!/usr/bin/env bash
set -euo pipefail

PKG="${1:-com.kavach.app}"
OUT_FILE="${2:-docs/testing/perf-results/frames.json}"

mkdir -p "$(dirname "$OUT_FILE")"

GFX_OUT="$(adb shell dumpsys gfxinfo "$PKG" framestats)"

node -e '
const fs = require("node:fs");
const pkg = process.argv[1];
const out = process.argv[2];
const raw = process.argv[3] || "";
const totalMatch = raw.match(/Total frames rendered:\s*(\d+)/i);
const jankMatch = raw.match(/Janky frames:\s*(\d+)\s*\(([\d.]+)%\)/i);
const totalFrames = totalMatch ? Number(totalMatch[1]) : 0;
const jankyFrames = jankMatch ? Number(jankMatch[1]) : 0;
const jankyPct = jankMatch ? Number(jankMatch[2]) : 0;
const payload = {
  metric: "P-06_janky_frames",
  package: pkg,
  totalFrames,
  jankyFrames,
  jankyPercent: jankyPct,
  measuredAt: new Date().toISOString()
};
fs.writeFileSync(out, JSON.stringify(payload, null, 2) + "\n");
console.log(JSON.stringify(payload));
' "$PKG" "$OUT_FILE" "$GFX_OUT"

