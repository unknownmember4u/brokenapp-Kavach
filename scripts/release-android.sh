#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
ANDROID_DIR="$ROOT_DIR/apps/mobile/android"
OUT_DIR="$ANDROID_DIR/app/build/outputs/apk/release"

if [ -z "${EXPO_PUBLIC_API_BASE_URL:-}" ] || [[ "$EXPO_PUBLIC_API_BASE_URL" != https://* ]]; then
  echo "ERROR: Set EXPO_PUBLIC_API_BASE_URL to your production https:// API origin before building." >&2
  exit 1
fi

for var in KAVACH_RELEASE_STORE_FILE KAVACH_RELEASE_STORE_PASSWORD KAVACH_RELEASE_KEY_ALIAS KAVACH_RELEASE_KEY_PASSWORD; do
  if [ -z "${!var:-}" ]; then
    echo "ERROR: Missing owner signing variable $var" >&2
    exit 1
  fi
done

if [ ! -f "$KAVACH_RELEASE_STORE_FILE" ]; then
  echo "ERROR: Release keystore file not found at KAVACH_RELEASE_STORE_FILE=$KAVACH_RELEASE_STORE_FILE" >&2
  exit 1
fi

(cd "$ANDROID_DIR" && ./gradlew assembleRelease)

"$ROOT_DIR/scripts/check-apk-size.sh" "$OUT_DIR"

(
  cd "$OUT_DIR"
  rm -f SHA256SUMS
  sha256sum *.apk > SHA256SUMS
  cat SHA256SUMS
)
