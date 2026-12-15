#!/usr/bin/env bash
set -euo pipefail

APK_DIR="${1:-apps/mobile/android/app/build/outputs/apk/release}"
# P-03 target: <= 35 MB (35 * 1024 * 1024 = 36,700,160 bytes; enforce 35,000,000 bytes strict SI MB)
MAX_BYTES="${2:-35000000}"

if [ ! -d "$APK_DIR" ]; then
  echo "ERROR: Release APK directory not found: $APK_DIR" >&2
  exit 1
fi

shopt -s nullglob
APKS=("$APK_DIR"/*.apk)
if [ ${#APKS[@]} -eq 0 ]; then
  echo "ERROR: No release APKs found in $APK_DIR" >&2
  exit 1
fi

FAIL=0
for apk in "${APKS[@]}"; do
  base="$(basename "$apk")"
  if [[ "$base" == *"universal"* ]]; then
    echo "ERROR: Universal release APK is disallowed by P-03 / Phase 0 spec: $base" >&2
    FAIL=1
  fi
  size_bytes="$(stat -c%s "$apk")"
  size_mb="$(awk "BEGIN { printf \"%.2f\", $size_bytes / 1000000 }")"
  size_mib="$(awk "BEGIN { printf \"%.2f\", $size_bytes / 1048576 }")"
  echo "$base: ${size_bytes} bytes (${size_mb} MB / ${size_mib} MiB) [limit: ${MAX_BYTES} bytes]"
  if [ "$size_bytes" -gt "$MAX_BYTES" ]; then
    echo "ERROR: $base exceeds P-03 budget ($size_bytes > $MAX_BYTES bytes)" >&2
    FAIL=1
  fi
done

exit "$FAIL"

