# Phase 1 Report: Android Foundation and Location Engine

**Branch:** `phase-1/android-location-engine`  
**Date:** 2026-12-16  
**Target Device:** Realme Narzo 10A (`RMX2020`, Android 10 / API 29, Helio G70, 3–4 GB RAM, eMMC 5.1, Dual Nano-SIM, Realme UI)  
**PRD References:** Sections 4.2, 4.10, 4.11, 5.1, 6, 8.2–8.3, 10, 11, 13, 15, 21, Addendum A

## 1. Environment & Verification Blocker

> [!WARNING]
> **Compilation, unit test execution, release APK builds, and real-device verification could NOT be executed in this session** because Node.js, `pnpm`, JDK 17, Android SDK (`platforms`, `build-tools`, `platform-tools`, NDK), `adb`, and the physical Realme Narzo 10A (`RMX2020`) handset are unavailable in this environment. All items below describe code and tests authored on disk; every Exit Gate check requiring execution remains **`PENDING`**.

## 2. Implemented Scope

### Native Core (`apps/mobile/modules/kavach-core`)
- **SQLite Layer (`com.kavach.core.db`):**
  - `KavachSchemaMigrations`: versioned v1 -> v2 schema adding `device_health_snapshots`, `recovery_events`, and retention indexes.
  - `KavachSqliteOpenHelper`: WAL mode + foreign key enforcement + transactional upgrades.
  - `KavachDatabaseDao`: transactional CRUD for `app_config`, `location_records`, `emergency_events` (with atomic location pinning), `device_health_snapshots`, `recovery_events`, `local_audit_log`, and `runRetentionCleanup`.
  - `KavachRetentionPolicy`: 5,000-row / 72h synced location cap, 90-day pinned emergency retention (never evicts `pinned_by_emergency = 1` or `synced = 0`), 2,000 non-emergency outbox cap, 1,000 audit cap.
  - `FieldCipher` (`AesGcmCipherCore` + `KeystoreFieldCipher`) and `StorageEncryptionBenchmark` (`Plain WAL` vs `AndroidKeyStore AES-256-GCM` 1,000-row insert benchmark for `P-16`).
- **Location Engine, Quality Pipeline & Adaptive Scheduler (`com.kavach.core.location`):**
  - `LocationSource`, `FusedLocationSource` (`play-services-location:21.3.0`), `PlatformLocationSource` (`LocationManager` GPS + Network), and `ResilientLocationEngine` automatic fallback.
  - `LocationQualityPipeline` implementing all 10 PRD Section 10.3 steps (`ACQUIRING`, `HIGH_CONFIDENCE`, `ACCEPTABLE`, `LOW_CONFIDENCE`, `STALE`, `UNAVAILABLE`), raw coordinate preservation, `isMock` preservation, fast-vehicle acceptance, and implausible jump rejection.
  - `AdaptiveScheduler` (`STATIONARY`, `WALKING`, `VEHICLE`, `SOS`, `LOW_BATTERY`) with speed/confidence hysteresis, monotonic `elapsedRealtime` dwell times, and `SignificantMotionMonitor` (`TYPE_SIGNIFICANT_MOTION`, safe no-op if unsupported).
- **Service, Health & Native Recovery (`com.kavach.core.{service,health,recovery}`):**
  - `LocationForegroundService` (`foregroundServiceType="location"`, persistent notification with **Open** and **Pause** actions, `START_STICKY` restore, zero Hermes/JS initialization).
  - `LocationWatchdogWorker` (`androidx.work:work-runtime-ktx:2.10.0`, 15-min periodic check) and `BootAndUpdateReceiver` (`BOOT_COMPLETED`, `MY_PACKAGE_REPLACED`), recording honest outcomes (`restored`, `blocked_permission`, `blocked_os_fgs_restriction`, `failed`) in `recovery_events`.
  - `DeviceHealthCollector` + `DeviceHealthEvaluator` (battery, charging, GPS state, fine/coarse/background/notification/SMS permissions, battery-optimization exemption, read-only OS connectivity state, last fix, last sync `null`, service heartbeat).
  - `KavachCoreModule` + `UiEventThrottler`: zero events when no JS listener is active, `<= 1 Hz` throttled `onStateUpdate`, and query/control API (`ping`, `getCoreStatus`, `getCurrentState`, `setLocationSharingEnabled`, `runStorageBenchmark`, `openAppSettings`, `openBatteryOptimizationSettings`).

### React Native UI & Map Spike (`apps/mobile/src/`)
- `OnboardingScreen.tsx` & `androidPermissions.ts`: two-step foreground -> background location flow, notification request (API 33+), Realme UI battery optimization guidance, explicit consent gate, and honest background limitation notice.
- `HomeDashboardScreen.tsx`: visible sharing indicator, **two-tap sharing disable**, latest local SQLite fix display, device summary.
- `DiagnosticsScreen.tsx`: full permissions/health readout, recovery log, `runStorageBenchmark` runner, and OS background limitation notice.
- `MapFeasibilityScreen.tsx`: offline inline MapLibre style (0 network requests), position marker, accuracy circle, Devanagari shaping test label (`कवच · नई दिल्ली · क्ष श्र द्य`), and mount-to-first-frame timer.

### Added Native Dependencies (Justified)
- `com.google.android.gms:play-services-location:21.3.0`: required by PRD Section 4.2/7.1/10.2 for `FusedLocationProviderClient` (APK size impact pending release build measurement).
- `androidx.work:work-runtime-ktx:2.10.0`: required by PRD Section 7.1/13 for `WorkManager` watchdog (APK size impact pending release build measurement).

## 3. Deviations, Stubs, and Open Inputs

1. **Device Profile Inputs Still Pending Final Confirmation (`docs/device-profile.md`):** RAM/storage variant (`3 GB / 32 GB` vs `4 GB / 64 GB`), stock ROM ABI userland (`armeabi-v7a` vs `arm64-v8a`), operating region, and `com.kavach.app` ID remain marked `ASSUMED` / `VARIANT ASSUMED` until confirmed on the physical `RMX2020`.
2. **Phase 1 Offline-Only Sync:** `LocationQualityPipeline` sets `readyForNetworkSync = false` and `location_records.synced = 0`; zero network calls are performed (Phase 2 scope).
3. **Tests Written (Not Yet Executed):**
   - Kotlin JVM JUnit suites: `KavachSchemaMigrationsTest`, `AesGcmCipherCoreTest`, `LocationQualityPipelineTest`, `AdaptiveSchedulerTest`, `ResilientLocationEngineTest`, `DeviceHealthEvaluatorTest`, `UiEventThrottlerTest`.
   - Jest/React Native suite: `apps/mobile/src/__tests__/App.test.tsx`.

## 4. Exit Gate Status

| Gate | Requirement                                                     | Status                                      |
| ---- | --------------------------------------------------------------- | ------------------------------------------- |
| 1    | Unit & workspace tests pass (`>= 85%` coverage on pure logic)   | **PENDING** (no `node`/`pnpm`/`java` here)  |
| 2    | Background tracking works on real `RMX2020`                     | **PENDING** (no Android SDK/`adb`/device)   |
| 3    | Location survives process restart                               | **PENDING** (real-device check required)    |
| 4    | Reboot recovery works or reports exact Realme UI/OS limitation  | **PENDING** (real-device check required)    |
| 5    | Performance measurements recorded (`P-01`..`P-19` / AES-GCM)    | **PENDING** (release build on `RMX2020`)    |
| 6    | Zero network traffic generated in Phase 1                       | **DESIGNED** (verified statically; no HTTP) |
| 7    | Map feasibility decision documented (`ADR-0013`)                | **DOCUMENTED** (metrics pending `RMX2020`)  |
