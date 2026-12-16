# KAVACH Device Profile

Status: **PARTIALLY CONFIRMED (Primary Device: Realme Narzo 10A `RMX2020`)** — primary handset hardware confirmed by owner on 2026-12-16; RAM/storage variant (`3GB/32GB` vs `4GB/64GB`), exact OS patch/ABI userland (`armeabi-v7a` vs `arm64-v8a`), operating region, and `com.kavach.app` ID remain pending final on-device confirmation.

## 1. Confirmed Primary Device Profile (Realme Narzo 10A — `RMX2020`)

| Field                      | Value                                                                                                  | Status              |
| -------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------- |
| **Model**                  | Realme Narzo 10A (`RMX2020`)                                                                           | CONFIRMED           |
| **Android version**        | Android 10 (API 29) with Realme UI (`minSdk = 29`; verify on-device if updated to Android 11)          | CONFIRMED (API 29+) |
| **RAM & Storage**          | `32 GB / 3 GB RAM` (or `64 GB / 4 GB RAM` variant), `eMMC 5.1` — `3 GB / 32 GB` treated as baseline    | VARIANT ASSUMED     |
| **CPU / SoC**              | MediaTek MT6769V/CB Helio G70 (12 nm), Octa-core (2×2.0 GHz Cortex-A75 + 6×1.7 GHz Cortex-A55)         | CONFIRMED           |
| **GPU**                    | Mali-G52 2EEMC2                                                                                        | CONFIRMED           |
| **Display**                | 6.5" IPS LCD, 720 × 1600 (~270 ppi, 20:9), 60 Hz                                                       | CONFIRMED           |
| **ABI (32-bit or 64-bit)** | Release splits both `armeabi-v7a` and `arm64-v8a` (confirm stock ROM userland ABI via `adb`)           | ASSUMED (`both`)    |
| **SIM configuration**      | Dual Nano-SIM (`Nano-SIM + Nano-SIM`); `READ_PHONE_STATE` + `SubscriptionManager` fallback             | CONFIRMED           |
| **OEM skin**               | Realme UI (ColorOS-derived aggressive battery management / App Quick Freeze / Auto-launch limits)      | CONFIRMED           |
| **GNSS**                   | GPS, GLONASS, BDS (single-frequency L1)                                                                | CONFIRMED           |
| **Sensors**                | Rear fingerprint, accelerometer, proximity, compass (no gyroscope; verify `TYPE_SIGNIFICANT_MOTION`)   | CONFIRMED           |
| **Battery**                | 5000 mAh, 10W wired                                                                                    | CONFIRMED           |
| **Region of operation**    | Unspecified city/state (defaults to India `112` emergency number; offline map pack region pending)     | ASSUMED             |
| **Application ID**         | `com.kavach.app`                                                                                       | ASSUMED             |

> **Rule:** Because Realme Narzo 10A (`RMX2020`, `3 GB RAM` / `eMMC 5.1` / `Helio G70` / `Android 10` / `Realme UI`) is the confirmed primary device, it is the reference device for all `P-01` to `P-19` performance budgets. All performance budgets must be measured on **release builds** on this real handset.

### Engineering Implications of `RMX2020`

1. **Realme UI / ColorOS Background Restrictions:** Realme UI aggressively suspends background services ("App Quick Freeze", "Power Saver", "Auto-launch"). Phase 1 must use a visible `location` foreground service, `WorkManager` watchdog, explicit battery-optimization exemption guidance, and honest degraded-state diagnostics rather than claiming guaranteed background survival.
2. **eMMC 5.1 Slow Random I/O:** SQLite WAL mode + batched/indexed writes and benchmarked field-level AES-GCM vs SQLCipher are critical to stay under `P-16` (`<= 10 ms` p95 insert).
3. **No Gyroscope:** Movement classification and adaptive scheduling cannot assume a gyroscope; rely on fused GNSS speed/bearing/accuracy, monotonic timestamps, and optional `TYPE_SIGNIFICANT_MOTION` when present.
4. **720p Mali-G52 2EEMC2 GPU:** Keep MapLibre layer count minimal with zero 3D buildings, terrain, hillshade, or pitch (`ADR-0003`) to stay within `P-06` (`<= 15%` pan/zoom jank).

## 2. Observed Phase 0 Smoke-Test Device (Secondary Reference Only)

Used during Phase 0 harness smoke testing only (`ec0a23764c0c`):

- **Manufacturer / Model:** Xiaomi `23076PC4BI` (Android 15 / API 35, ~5.5 GB RAM, `SM4450`, `arm64-v8a`, HyperOS `V816`, Dual-SIM slot with 1 active `Jio` SIM).
- Because this device has significantly more RAM and a faster SoC than `RMX2020`, it does **not** relax any `RMX2020` / `REF-LOW` performance targets.
