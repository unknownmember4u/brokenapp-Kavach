#!/usr/bin/env bash
set -euo pipefail

PKG="${1:-com.kavach.app}"
ACTIVITY="${2:-com.kavach.app/.MainActivity}"
APK_DIR="${3:-apps/mobile/android/app/build/outputs/apk/release}"
OUT_DIR="docs/testing/perf-results"

mkdir -p "$OUT_DIR"

bash scripts/perf/measure-start.sh "$PKG" "$ACTIVITY" 5 cold "$OUT_DIR/start-cold.json"
bash scripts/perf/measure-start.sh "$PKG" "$ACTIVITY" 5 warm "$OUT_DIR/start-warm.json"
bash scripts/perf/measure-memory.sh "$PKG" "$OUT_DIR/memory.json"

node -e '
const fs = require("node:fs");
const path = require("node:path");
const apkDir = process.argv[1];
const outDir = process.argv[2];
const apks = fs.existsSync(apkDir)
  ? fs.readdirSync(apkDir).filter((f) => f.endsWith(".apk")).map((f) => {
      const bytes = fs.statSync(path.join(apkDir, f)).size;
      return { file: f, bytes, mb: Number((bytes / 1e6).toFixed(2)), mib: Number((bytes / 1048576).toFixed(2)) };
    })
  : [];
const summary = {
  generatedAt: new Date().toISOString(),
  coldStart: JSON.parse(fs.readFileSync(path.join(outDir, "start-cold.json"), "utf8")),
  warmStart: JSON.parse(fs.readFileSync(path.join(outDir, "start-warm.json"), "utf8")),
  memory: JSON.parse(fs.readFileSync(path.join(outDir, "memory.json"), "utf8")),
  releaseApks: apks
};
fs.writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify(summary, null, 2));
' "$APK_DIR" "$OUT_DIR"

