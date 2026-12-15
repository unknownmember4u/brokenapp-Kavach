#!/usr/bin/env bash
set -euo pipefail

pnpm run format:check
pnpm run check

if [ -d "apps/mobile/android" ]; then
  (cd apps/mobile/android && ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}" ./gradlew :kavach-core:testDebugUnitTest assembleDebug --no-daemon --max-workers=2)
fi

if [ -d "apps/mobile/android/app/build/outputs/apk/release" ]; then
  bash scripts/check-apk-size.sh
fi

