# KAVACH Device Profile

Status: **Default REF-LOW profile active** (awaiting owner confirmation of actual primary device hardware in Phase 0/Phase 1).

| Attribute       | Reference Profile (`REF-LOW`, PRD Addendum A.1)                                              | Confirmed Primary Device |
| --------------- | -------------------------------------------------------------------------------------------- | ------------------------ |
| Device Model    | TBD (awaiting owner input)                                                                   | Pending confirmation     |
| Android Version | Android 10–13 (API 29–33)                                                                    | Pending confirmation     |
| RAM             | 2 GB (3 GB max assumption)                                                                   | Pending confirmation     |
| CPU             | Entry-level 4–8 core Cortex-A53/A55 class, <= 1.8 GHz                                        | Pending confirmation     |
| Storage         | 32 GB eMMC (slow random I/O)                                                                 | Pending confirmation     |
| Display         | 720p, 60 Hz                                                                                  | Pending confirmation     |
| Userland ABI    | Possibly 32-bit (`armeabi-v7a`); both `armeabi-v7a` and `arm64-v8a` must be built and tested | Pending confirmation     |
| ROM / Battery   | OEM skin with aggressive battery management                                                  | Pending confirmation     |
| GNSS            | Single-frequency (L1) receiver; no dual-frequency assumption                                 | Pending confirmation     |
| SIM Setup       | TBD (single or dual-SIM; awaiting owner input)                                               | Pending confirmation     |

> **Rule:** If the actual primary device is weaker than `REF-LOW`, the actual device becomes the reference profile. All performance budgets (`P-01` to `P-19`) must be measured only on release builds on the real device.
