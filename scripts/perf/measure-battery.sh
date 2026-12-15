#!/usr/bin/env bash
set -euo pipefail

ACTION="${1:-report}" # reset | report
PKG="${2:-com.kavach.app}"
OUT_FILE="${3:-docs/testing/perf-results/battery.json}"

if [ "$ACTION" = "reset" ]; then
  adb shell dumpsys batterystats --reset
  echo "Battery stats reset."
  exit 0
fi

mkdir -p "$(dirname "$OUT_FILE")"
BATT_OUT="$(adb shell dumpsys batterystats "$PKG")"

node -e '
const fs = require("node:fs");
const pkg = process.argv[1];
const out = process.argv[2];
const raw = process.argv[3] || "";
const uidMatch = raw.match(/Uid\s+([a-z0-9_]+):\s*([\d.]+)/i);
const payload = {
  metric: "P-12_P-13_battery_stats",
  package: pkg,
  uidPowerMah: uidMatch ? Number(uidMatch[2]) : null,
  rawLines: raw.split("\n").length,
  measuredAt: new Date().toISOString()
};
fs.writeFileSync(out, JSON.stringify(payload, null, 2) + "\n");
console.log(JSON.stringify(payload));
' "$PKG" "$OUT_FILE" "$BATT_OUT"

