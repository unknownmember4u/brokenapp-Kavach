#!/usr/bin/env bash
set -euo pipefail

PKG="${1:-com.kavach.app}"
ACTIVITY="${2:-com.kavach.app/.MainActivity}"
RUNS="${3:-5}"
MODE="${4:-cold}" # cold | warm
OUT_FILE="${5:-docs/testing/perf-results/start-${MODE}.json}"

mkdir -p "$(dirname "$OUT_FILE")"

TIMES=()
for i in $(seq 1 "$RUNS"); do
  if [ "$MODE" = "cold" ]; then
    adb shell am force-stop "$PKG"
    sleep 1
  else
    adb shell input keyevent KEYCODE_HOME >/dev/null 2>&1 || true
    sleep 1
  fi

  output="$(adb shell am start -W -n "$ACTIVITY")"
  total_ms="$(echo "$output" | awk '/TotalTime:/ { print $2 }' | tr -d '\r')"
  if [ -z "$total_ms" ]; then
    echo "ERROR: Could not parse TotalTime from am start -W output" >&2
    exit 1
  fi
  TIMES+=("$total_ms")
done

node -e '
const fs = require("node:fs");
const mode = process.argv[1];
const pkg = process.argv[2];
const out = process.argv[3];
const vals = process.argv.slice(4).map(Number).sort((a, b) => a - b);
const mid = Math.floor(vals.length / 2);
const median = vals.length % 2 === 0 ? (vals[mid - 1] + vals[mid]) / 2 : vals[mid];
const p95Idx = Math.min(vals.length - 1, Math.ceil(vals.length * 0.95) - 1);
const p95 = vals[p95Idx];
const payload = {
  metric: mode === "cold" ? "P-01_cold_start_ms" : "P-02_warm_start_ms",
  package: pkg,
  runs: vals.length,
  samplesMs: vals,
  medianMs: median,
  p95Ms: p95,
  measuredAt: new Date().toISOString()
};
fs.writeFileSync(out, JSON.stringify(payload, null, 2) + "\n");
console.log(JSON.stringify(payload));
' "$MODE" "$PKG" "$OUT_FILE" "${TIMES[@]}"

