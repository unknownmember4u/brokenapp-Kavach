#!/usr/bin/env bash
set -euo pipefail

PKG="${1:-com.kavach.app}"
OUT_FILE="${2:-docs/testing/perf-results/memory.json}"

mkdir -p "$(dirname "$OUT_FILE")"

MEM_OUT="$(adb shell dumpsys meminfo "$PKG")"
TOTAL_PSS_KB="$(echo "$MEM_OUT" | awk '/TOTAL PSS:/ { print $3; exit }' | tr -d '\r')"
if [ -z "$TOTAL_PSS_KB" ]; then
  TOTAL_PSS_KB="$(echo "$MEM_OUT" | awk '/TOTAL:/ { print $2; exit }' | tr -d '\r')"
fi

node -e '
const fs = require("node:fs");
const pkg = process.argv[1];
const out = process.argv[2];
const pssKb = Number(process.argv[3] || 0);
const raw = process.argv[4] || "";
const hermesRunning = /hermes/i.test(raw);
const payload = {
  metric: "P-04_P-05_memory_pss",
  package: pkg,
  totalPssKb: pssKb,
  totalPssMb: Number((pssKb / 1024).toFixed(2)),
  hermesDetectedInMeminfo: hermesRunning,
  measuredAt: new Date().toISOString()
};
fs.writeFileSync(out, JSON.stringify(payload, null, 2) + "\n");
console.log(JSON.stringify(payload));
' "$PKG" "$OUT_FILE" "${TOTAL_PSS_KB:-0}" "$MEM_OUT"

