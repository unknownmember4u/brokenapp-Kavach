# KAVACH Device Profile

Status: **ASSUMED (`REF-LOW` defaults active)** — awaiting owner confirmation of the actual primary device and operating region. All `ASSUMED` fields below are listed as a Phase 1 blocker in `docs/phase-reports/phase-0.md`.

## 1. Primary Device & Operating Region (Owner Inputs)

| Field                      | Value (`REF-LOW` Default)                                                                          | Status  |
| -------------------------- | -------------------------------------------------------------------------------------------------- | ------- |
| **Model**                  | Generic `REF-LOW` entry-level Android handset                                                      | ASSUMED |
| **Android version**        | Android 10–13 (API 29–33); `minSdk = 29`                                                           | ASSUMED |
| **RAM**                    | 2 GB (3 GB maximum assumption)                                                                     | ASSUMED |
| **CPU**                    | Entry-level 4–8 core Cortex-A53/A55 class, <= 1.8 GHz                                              | ASSUMED |
| **ABI (32-bit or 64-bit)** | Possibly 32-bit userland (`armeabi-v7a`); release builds split both `armeabi-v7a` and `arm64-v8a`  | ASSUMED |
| **SIM configuration**      | Dual-SIM (`READ_PHONE_STATE` + `SubscriptionManager` fallback to default SIM)                      | ASSUMED |
| **OEM skin**               | Aggressive OEM battery management (MIUI / HyperOS / ColorOS / OneUI class background restrictions) | ASSUMED |
| **Region of operation**    | Unspecified city/state (defaults to India `112` emergency number; offline map pack region pending) | ASSUMED |

> **Rule:** If the actual primary device is weaker than `REF-LOW`, the actual device becomes the reference profile. All performance budgets (`P-01` to `P-19`) must be measured on release builds on the real device.

## 2. Observed Attached Test Device (Phase 0 Verification Hardware)

The following physical device was attached via `adb` (`ec0a23764c0c`) during Phase 0 verification:

- **Manufacturer / Model:** Xiaomi `23076PC4BI`
- **Android Version / API:** Android 15 (API 35, build `AQ3A.240912.001`)
- **RAM:** `5546508 kB` (~5.5 GB `MemTotal`)
- **SoC / Platform:** `SM4450` (`parrot`, Snapdragon 4 Gen 2)
- **ABIs:** `arm64-v8a,armeabi-v7a,armeabi` (primary `arm64-v8a`)
- **OEM Skin:** Xiaomi HyperOS / MIUI `V816`
- **Display:** `1080x2460`
- **SIM State:** Dual-SIM slot (`LOADED,ABSENT`, 1 active `Jio` SIM)

Because this test device is stronger than `REF-LOW` (more RAM and newer Android), it is used for Phase 0 smoke/harness verification only and does **not** relax `REF-LOW` budgets.
