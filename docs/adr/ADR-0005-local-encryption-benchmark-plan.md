# ADR-0005: Local SQLite Encryption Strategy & REF-LOW Benchmark Plan

- **Status:** Proposed (Decision gate in Phase 1 on REF-LOW)
- **Date:** 2026-12-16
- **PRD References:** Section 8.2, Section 6.3, Addendum A.2 (`P-16`), Addendum A.5

## Context

PRD Section 8.2 requires encrypting sensitive local data in SQLite on Android. Addendum A.5 states:

> "Field-level AES-GCM with a Keystore-held key for sensitive fields, or SQLCipher. The choice is made by benchmark on REF-LOW and recorded in an architecture decision record."

Additionally, budget `P-16` requires **local location insert <= 10 ms at p95** on `REF-LOW` (32 GB eMMC slow random I/O, Cortex-A53/A55), and `P-03` caps release APK size at **<= 35 MB per ABI** (SQLCipher adds native `.so` weight per ABI).

## Decision

1. **Candidate A (Preferred Default pending benchmark):** Standard Android SQLite (WAL mode) + **field-level AES-GCM** with keys stored in Android Keystore (`AES/GCM/NoPadding`, 256-bit key in `AndroidKeyStore`), encrypting sensitive columns (trusted contact phone number, destination addresses, SMS recipient/body, auth/pairing metadata, and optionally coordinate blobs if benchmark permits). Zero extra native `.so` APK bloat.
2. **Candidate B:** Full-database encryption via **SQLCipher** (`net.zetetic:sqlcipher-android`).
3. **Auth Tokens:** Regardless of SQLite option, access and refresh tokens are always stored in Android Keystore-backed native encrypted storage (never plain SQLite).
4. **Phase 1 Exit Benchmark:** Measure p95 insert latency (`P-16` <= 10 ms), APK size delta (`P-03` <= 35 MB), and cold startup PSS (`P-04` <= 60 MB) on `REF-LOW` release build, then finalize this ADR to `Accepted`.

## Consequences

- Keeps Phase 0/Phase 1 APK lean while ensuring sensitive fields and tokens are never stored in plaintext.
- Explicitly defers full-DB SQLCipher adoption unless field-level AES-GCM proves insufficient or SQLCipher meets `P-03`/`P-16` on `REF-LOW`.
