# ADR-0011: Android `minSdkVersion` Selection

- **Status:** Accepted
- **Date:** 2026-12-16
- **PRD References:** Addendum A.1 (`REF-LOW`), `docs/device-profile.md`

## Context

`docs/device-profile.md` establishes `REF-LOW` as Android 10–13 (API 29–33) until the owner confirms the physical primary device.

## Decision

- Set `minSdkVersion = 29` (Android 10) in `apps/mobile/app.json` (`expo-build-properties`).
- Compile against `compileSdkVersion = 37` and target `targetSdkVersion = 36` (Expo SDK 58).
- If the owner's confirmed primary device runs Android 9 or older, `minSdkVersion` will be lowered and re-verified before Phase 1 exit.
