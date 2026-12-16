# Phase 1 Plan: Android Foundation and Location Engine

**Branch:** `phase-1/android-location-engine`  
**PRD References:** Sections 4.2, 4.10, 4.11, 5.1 (Screens 1–3, 8), 6.1–6.5, 8.2–8.3, 10, 11, 13, 15, 21, Addendum A.  
**Target Primary Device:** Realme Narzo 10A (`RMX2020`, Android 10 / API 29, Helio G70, 3–4 GB RAM, eMMC 5.1, Dual Nano-SIM, Realme UI).

## Objective

Build KAVACH's Kotlin-owned offline-first location, persistence, adaptive scheduling, foreground service, device health, and boot/update recovery foundation in `apps/mobile/modules/kavach-core`, paired with thin React Native onboarding, home dashboard, diagnostics, and MapLibre feasibility UI — with **zero network traffic** in Phase 1.

## Architecture Constraints

1. **Native core, thin UI:** All SQLite writes, location acquisition, quality filtering, adaptive scheduling, foreground service lifecycle, and recovery live in Kotlin (`kavach-core`). Service/boot/watchdog runs must never start Hermes (`P-04` <= 60 MB PSS).
2. **Throttled RN bridge:** Location/health state crosses to JS only when an active listener is subscribed, capped at `<= 1 Hz`.
3. **Zero network traffic:** No HTTP/SSE/tile network calls in Phase 1. `LocationQualityPipeline` marks persisted fixes `synced = 0` for Phase 2+ sync.
4. **Honest limitations:** Never mask stale/unavailable fixes, permission revocations, or Realme UI background kills.

## Tasks & Implementation Plan

1. **Native SQLite Layer (`com.kavach.core.db`)**
   - Upgrade `KavachSchemaMigrations` to v2 adding `device_health_snapshots` and `recovery_events`.
   - Implement `KavachRetentionPolicy` (5,000-row / 72h synced location cap, 90-day pinned emergency guarantee, 2,000 non-emergency outbox cap, 1,000 audit cap).
   - Implement `KavachDatabaseDao` with explicit transactions, durable emergency insert + location pinning, and retention cleanup.
   - Implement `KeystoreFieldCipher` (`AES/GCM/NoPadding`, Android Keystore-backed) and `StorageEncryptionBenchmark` (`P-16` <= 10 ms p95 harness) to benchmark AES-GCM vs SQLCipher on `RMX2020`; update `ADR-0005`.
2. **Location Engine (`com.kavach.core.location`)**
   - `LocationSource` abstraction with `FusedLocationSource` (`play-services-location`) and `PlatformLocationSource` (`LocationManager` GPS + Network fallback).
   - `ResilientLocationEngine` automatic fallback on Play Services unavailability or provider failure.
3. **Location Quality Pipeline & Adaptive Scheduler (Pure Kotlin)**
   - `GeoMath` Haversine helper (zero `@turf/*` / mega-libraries).
   - `LocationQualityPipeline` implementing all 10 PRD Section 10.3 steps, supporting `ACQUIRING`, `HIGH_CONFIDENCE`, `ACCEPTABLE`, `LOW_CONFIDENCE`, `STALE`, `UNAVAILABLE`, preserving unmodified raw coordinates and `isMock`.
   - `AdaptiveScheduler` state machine (`STATIONARY`, `WALKING`, `VEHICLE`, `SOS`, `LOW_BATTERY`) with speed/confidence hysteresis, minimum dwell times (`elapsedRealtime`), and `SignificantMotionMonitor` integration.
4. **Foreground Service, Watchdog & Recovery (`com.kavach.core.service`, `com.kavach.core.recovery`)**
   - `LocationForegroundService` (`foregroundServiceType="location"`) with persistent notification, **Pause** and **Open** actions, `START_STICKY` restore, and monotonic service heartbeat.
   - `LocationWatchdogWorker` (`WorkManager` periodic watchdog) and `BootAndUpdateReceiver` (`BOOT_COMPLETED`, `MY_PACKAGE_REPLACED`) restoring from SQLite and logging `recovery_events` honestly.
   - Update `withKavachAndroidConfig.js` to register service & receiver in `AndroidManifest.xml`.
5. **Device Health (`com.kavach.core.health`)**
   - `DeviceHealthCollector` + pure `DeviceHealthEvaluator`: battery/charging, GPS state, location/background/notification/SMS permissions, read-only OS connectivity state, last fix, last sync (`null`), service heartbeat, and battery-optimization exemption status.
6. **React Native Bridge & Minimal Screens (`apps/mobile/modules/kavach-core`, `apps/mobile/src/`)**
   - Expose throttled (`<= 1 Hz`, 0 when unsubscribed) `onLocationStateChanged` / `onDeviceHealthChanged` events and query/control methods (`getCurrentState`, `setLocationSharingEnabled`, `getDeviceHealth`, `runStorageBenchmark`, `openAppSettings`, `openBatterySettings`).
   - Implement Onboarding, Home Dashboard (sharing indicator + two-tap disable), Diagnostics, and MapLibre Feasibility Spike screens without Reanimated or heavy navigation dependencies.
7. **MapLibre Feasibility Spike & ADR**
   - Render `@maplibre/maplibre-react-native` with an offline inline style (no network requests), marker + accuracy circle + Devanagari label (`कवच · नई दिल्ली`) + mount-to-render monotonic timer.
   - Record go/no-go decision criteria and benchmark plan in `docs/adr/ADR-0013-maplibre-feasibility-spike.md`.
8. **Unit Tests & Phase 1 Report**
   - Pure JVM JUnit tests targeting >= 85% coverage on `LocationQualityPipeline`, `AdaptiveScheduler`, `DeviceHealthEvaluator`, `UiEventThrottler`, `AesGcmFieldCipher`, and SQLite migrations/DAO/retention/durability.
   - Jest/React Native tests for `KavachCore` bridge wrapper, Onboarding, Home Dashboard two-tap disable, and Diagnostics screens.
   - Document execution and any environment/hardware blockers in `docs/phase-reports/phase-1.md`.
