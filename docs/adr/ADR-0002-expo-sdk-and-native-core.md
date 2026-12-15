# ADR-0002: Expo SDK 58, Development Builds, and Kotlin Native Core (`kavach-core`)

- **Status:** Accepted
- **Date:** 2026-12-16
- **PRD References:** Section 7.1, Section 13, Addendum A.1–A.5

## Context

KAVACH must run reliably on `REF-LOW` (2 GB RAM, entry-level Cortex-A53/A55, aggressive OEM battery management, Android 10–13) while executing background location, journey state transitions, ETA fallback, escalation timers, SOS persistence, and SMS fallback even when the JS engine is terminated.

## Decision

1. **Pinned Mobile Stack (verified on npm/expo.dev 2026-12-16):**
   - `expo`: `58.1.3` (current stable SDK 58)
   - `react-native`: `0.88.2` (New Architecture enabled, Hermes engine enabled)
   - `react`: `19.3.0`
   - `expo-dev-client`: `58.0.23` (development builds only; Expo Go is never used)
2. **Local Native Module (`apps/mobile/modules/kavach-core`):**
   - Built on the Expo Modules API (`expo-modules-core@~58.2.2`) in Kotlin.
   - Owns location acquisition (`FusedLocationProviderClient`), foreground service lifecycle, all SQLite writes, persistent outbox + `WorkManager` sync, journey state machine, ETA engine, `AlarmManager` escalation timers, SOS event creation, SMS queue/radio integration, and Android Keystore-backed token storage.
   - React Native UI renders configuration and live state at <= 1 Hz only when visible; service-only launches (boot, alarm, SMS delivery, geofence) must not initialize Hermes (`P-04`: <= 60 MB PSS).
3. **Excluded Heavy Libraries:**
   - `react-native-reanimated` and `react-native-worklets` are strictly excluded (`Addendum A.3 #4`).

## Consequences

- Native Android build (`expo prebuild` + Gradle) is required to build and test native features.
- Safety logic remains testable on JVM (Kotlin unit tests) and resilient to JS engine termination.
