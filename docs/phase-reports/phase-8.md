# Phase 8 Report: Offline Synchronization and Reliability

**Date:** 2026-12-16  
**Target Device:** Realme Narzo 10A (`RMX2020`, Android 10 / API 29, Helio G70, 3–4 GB RAM, eMMC 5.1, Dual Nano-SIM, Realme UI)  
**PRD References:** Section 9 (`/api/v1/locations`, `/api/v1/settings`, `/api/v1/destinations`, `/api/v1/health/heartbeat-status`), Section 17 (Phase 8)

---

## 1. Implemented Scope

### 1.1 Unified Outbox, Priority Queue, & Queue Management (`apps/mobile/modules/kavach-core`)

- **Unified Outbox & Separate SMS Queue ([`OutboxQueuePolicy.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/sync/OutboxQueuePolicy.kt), [`KavachDatabaseDao.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/db/KavachDatabaseDao.kt)):**
  - Unified asynchronous delivery for emergency activations/escalations, alerts, journey events, and device health snapshots in the SQLite `outbox` table (`schema v6+`), while SMS remains on its dedicated `sms_queue` / `sms_segments` pipeline.
  - Strict safety priority hierarchy enforced across `OutboxQueuePolicy` and `SyncEngine.syncPending`:
    1. `EMERGENCY` (`1000`, pending cap `256`, `Long.MAX_VALUE` expiration — never evicted or expired)
    2. `ALERT` (`800`, pending cap `500`)
    3. `JOURNEY` (`600`, pending cap `500`)
    4. `DEVICE_HEALTH` (`400`, pending cap `100`)
    5. `OTHER` (`300`, pending cap `100`)
    6. Location batches (up to `50` un-synced fixes only after priority outbox items are drained)
  - Replaceable snapshot compaction (`compaction_key`) supersedes stale `journey.patch` and `health.heartbeat` rows, while non-replaceable event streams (`emergency.*`, `journey.create/complete/cancel`, notifications) are never compacted away.
  - Expired non-emergency outbox rows are recorded into `local_audit_log` (`outbox.expired`) and metered before pruning inside `runRetentionCleanup`.

### 1.2 SyncWorker, Idempotency, & Recovery Triggers

- **Scheduling & Resilience ([`SyncEngine.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/sync/SyncEngine.kt), [`SyncWorker.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/sync/SyncWorker.kt), [`LocationForegroundService.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/service/LocationForegroundService.kt)):**
  - Single-flight mutex synchronization with `NetworkType.CONNECTED` WorkManager constraints, periodic 15-minute WorkManager checks, `ConnectivityManager.registerDefaultNetworkCallback` immediate triggers, exponential backoff with jitter (`OutboxQueuePolicy.retryDelayMs`), and circuit breaker (`CIRCUIT_FAILURE_THRESHOLD = 4`, `CIRCUIT_OPEN_MS = 120_000`).
  - Permanent (`400`, `404`, `422`) vs. transient/rate-limit (`429`, `5xx`, `IOException`) error paths are separated.
  - Duplicate server responses (`duplicate: true` or `409 Conflict` / server `duplicateCount`) mark items synced without re-enqueuing and increment `sync.duplicate_events` natively as well as returning `duplicateCount` from `POST /api/v1/locations`.

### 1.3 Conflict Resolution & PostgreSQL Schema (`internal/synchronization`, `internal/journeys`, `services/api`)

- **Conflict Policies ([`internal/synchronization/src/index.ts`](file:///home/prakash/Projects/Kavach/internal/synchronization/src/index.ts), [`internal/journeys/src/index.ts`](file:///home/prakash/Projects/Kavach/internal/journeys/src/index.ts), [`0008_phase8_sync_conflicts_heartbeat.sql`](file:///home/prakash/Projects/Kavach/services/api/migrations/0008_phase8_sync_conflicts_heartbeat.sql)):**
  - **Journeys (`resolveJourneyDeviceAuthority`):** Device-authoritative live state and ETA updates; strictly older `etaCalculatedAt` replays are rejected (`409 Conflict`).
  - **User Settings (`resolveSettingsLww`, [`settings.ts`](file:///home/prakash/Projects/Kavach/services/api/src/routes/settings.ts)):** Monotonic `version` + `updatedSeq` LWW via `GET /api/v1/settings` and idempotent `PUT /api/v1/settings`; stale writes return `409 Conflict`.
  - **Saved Destinations (`resolveDestinationTombstoneConflict`, [`destinations.ts`](file:///home/prakash/Projects/Kavach/services/api/src/routes/destinations.ts)):** Soft-delete tombstones (`version`, `deleted_at`) prevent stale client versions from resurrecting deleted destinations (`409 Conflict`).
  - **Emergency Events (`mergeEmergencyMonotonic`):** Monotonic lifecycle merge preventing cancelled/resolved events from reverting.
  - **Pairing (`resolvePairingAuthority`):** Server-authoritative relationship state.

### 1.4 Connectivity Classification & Overdue Heartbeat Detection

- **Android Connectivity States ([`DeviceHealthCollector.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/health/DeviceHealthCollector.kt), [`DiagnosticsScreen.tsx`](file:///home/prakash/Projects/Kavach/apps/mobile/src/screens/DiagnosticsScreen.tsx)):**
  - Pure classifier distinguishes `offline`, `captive_portal`, `online_backend_unreachable`, `online_wifi`, and `online_cellular`, surfaced alongside `lastSyncWallMs` on the mobile Diagnostics screen.
- **Missing Heartbeat Monitoring ([`heartbeat-monitor.ts`](file:///home/prakash/Projects/Kavach/services/api/src/health/heartbeat-monitor.ts), [`health.ts`](file:///home/prakash/Projects/Kavach/services/api/src/routes/health.ts), [`apps/dashboard/src/App.tsx`](file:///home/prakash/Projects/Kavach/apps/dashboard/src/App.tsx)):**
  - Evaluates actively sharing primary devices via `GET /api/v1/health/heartbeat-status` and background checks (`checkDueAlerts`) against configurable per-user thresholds (`missingHeartbeatThresholdMs`).
  - Notifies trusted contacts when overdue using honest status phrasing (`"The cause is unknown."`), without claiming the phone ran out of battery or was powered off.

### 1.5 Data Integrity, Disk-Full Safety, Revocation Cleanup, & Privacy-Preserving Local Metrics

- **Data Integrity & Disk-Full Handling ([`KavachDatabaseDao.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/db/KavachDatabaseDao.kt), [`KavachCoreModule.kt`](file:///home/prakash/Projects/Kavach/apps/mobile/modules/kavach-core/android/src/main/java/com/kavach/core/KavachCoreModule.kt)):**
  - `checkIntegrity()` runs `PRAGMA quick_check` and `PRAGMA foreign_key_check`; `runDataIntegrityCheckAndRecover()` extracts emergency state backups before logging corruption recovery events.
  - `SQLiteFullException` raises `DatabaseStorageFullException`, handled in `LocationForegroundService` via `pruneNonEmergencyForLowStorage()`, which deletes route caches and synced non-pinned history while preserving all unsynced emergency events, emergency outbox items, emergency-pinned fixes, and `sms_queue` items.
  - On auth revocation or logout (`SyncWorker` / `KavachCoreModule`), `SyncWorker.cancelAll()` stops background work and `clearCachesOnRevocation()` scrubs cached data.
- **Privacy-Preserving Local Metrics (`local_metric_counters` / `local_metric_samples`):**
  - Tracks `location.accepted`, `location.rejected`, `location.freshness_ms`, `location.accuracy_m`, `sync.success`, `sync.failures`, `sync.duplicate_events`, `sms.sent`, `sms.failed`, `eta.error_s`, `journey.false_delays`, `device.battery_pct`, and `service.recovery_attempts` with zero behavioral analytics or raw coordinate telemetry.

---

## 2. Verification & Evidence

Executed in workspace after final edits (`pnpm run format && pnpm run format:check && pnpm run check`):

- **Formatting (`prettier --check .`):** Passed (`exit 0`).
- **Lint (`eslint .`):** Passed (`exit 0`).
- **TypeScript Typecheck (`pnpm -r --if-present run typecheck`):** Passed across all `19` workspace projects (`exit 0`).
- **Vitest (`pnpm run test`):** `23` test files passed (`23/23`), `80` tests passed (`80/80`), including:
  - [`internal/synchronization/src/__tests__/synchronization.test.ts`](file:///home/prakash/Projects/Kavach/internal/synchronization/src/__tests__/synchronization.test.ts) (`7/7` tests passed)
  - [`services/api/src/__tests__/phase8-sync.test.ts`](file:///home/prakash/Projects/Kavach/services/api/src/__tests__/phase8-sync.test.ts) (`4/4` tests passed)
  - [`packages/contracts/src/__tests__/contracts.test.ts`](file:///home/prakash/Projects/Kavach/packages/contracts/src/__tests__/contracts.test.ts) (`5/5` tests passed)
- **Mobile Jest (`@kavach/mobile`):** `5` test suites passed (`5/5`), `11` tests passed (`11/11`).
- **Build (`pnpm run build`):** All TS libraries, `services/api`, and `apps/dashboard` Vite PWA bundle built cleanly (`exit 0`).

---

## 3. Environment Gaps & Pending Verification

- **Kotlin JVM Tests (`SyncEngineTest.kt`, `OutboxQueuePolicyTest.kt`, `KavachSchemaMigrationsTest.kt`) & Android Gradle Build:** `java`, `javac`, `gradle`, and `adb` are not installed in this Linux container, so Gradle JVM unit tests and APK assembly were not executed here.
- **Live PostgreSQL & Real-Device Verification (`RMX2020`):** Live PostgreSQL migration (`0008_phase8_sync_conflicts_heartbeat.sql`), physical offline/captive-portal toggles, Doze/reboot WorkManager recovery, and on-device memory/APK performance re-measurements remain pending JDK/Android Studio and physical `RMX2020` attachment.
