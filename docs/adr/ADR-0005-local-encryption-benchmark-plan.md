# ADR-0005: Local SQLite Encryption Strategy & `RMX2020` Benchmark Plan

- **Status:** Proposed (Implementation complete; awaiting `RMX2020` real-device benchmark execution)
- **Date:** 2026-12-16
- **PRD References:** Section 8.2, Section 6.3, Addendum A.2 (`P-16`), Addendum A.5

## Context

PRD Section 8.2 requires encrypting sensitive local data in SQLite on Android. Addendum A.5 states:

> "Field-level AES-GCM with a Keystore-held key for sensitive fields, or SQLCipher. The choice is made by benchmark on REF-LOW and recorded in an architecture decision record."

The confirmed primary device is **Realme Narzo 10A (`RMX2020`)** with `eMMC 5.1` slow random I/O, Helio G70, and `3 GB` baseline RAM. Budget `P-16` requires **local location insert <= 10 ms at p95**, and `P-03` caps release APK size at **<= 35 MB per ABI**.

## Phase 1 Implementation

1. **Candidate A (Implemented Default):** Standard Android SQLite (`WAL` mode + foreign keys via `KavachSqliteOpenHelper`) paired with `KeystoreFieldCipher` (`AES/GCM/NoPadding`, 256-bit key in `AndroidKeyStore`, 12-byte random IV per write) for sensitive text columns (`trusted_contact_meta.phone_number_enc`, `sms_queue.recipient_enc`, `sms_queue.body_enc`). Zero native `.so` APK size penalty.
2. **Candidate B (Fallback Only):** Full-database `net.zetetic:sqlcipher-android`. Deferred unless `KeystoreFieldCipher` fails security audit or `SQLCipher` benchmarks within `P-03` (<= 35 MB) and `P-16` (<= 10 ms p95) on `RMX2020`.
3. **On-Device Benchmark Harness:** `StorageEncryptionBenchmark` (`kavach-core`) runs 1,000 transactional Plain WAL inserts vs 1,000 Keystore AES-256-GCM field-encrypted WAL inserts, reporting `p50Ms`, `p95Ms`, `meanMs`, `maxMs`, and `P-16` pass/fail from the Diagnostics screen.
4. **Auth Tokens:** Stored exclusively in Android Keystore-backed native storage (`ADR-0010`), never in plain SQLite.

## Decision Gate

Execute `runStorageBenchmark(1000)` on a release build on the Realme Narzo 10A (`RMX2020`). If `keystoreAesGcmWal.p95Ms <= 10.0`, finalize Candidate A to `Accepted`.
