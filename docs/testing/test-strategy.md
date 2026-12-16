# KAVACH Test Strategy

**PRD References:** Section 15 (Testing Strategy), Section 16 (Acceptance Criteria `AC-01`–`AC-20`), Section 21 (Definition of Done), Addendum A.1–A.2 (`P-01`–`P-19`).

## 1. Unit Testing (Pure Logic First — Target >= 85% Line Coverage)

Pure logic modules must be isolated from Android framework singletons and I/O so they run deterministically in JVM (`kavach-core` JUnit) and Node (`vitest`):

- Location quality pipeline: coordinate/timestamp validation, accuracy classification (`Excellent`–`Poor`), stale detection (`elapsedRealtime`), implausible jump handling without dropping valid vehicle speeds, movement state transitions.
- Journey state machine (`draft` -> `active` -> `in_progress` -> `delayed` -> `arrived` / `cancelled` / `expired` / `interrupted`) + multi-observation arrival geofence.
- ETA calculation & stabilization + offline distance/speed model + provider fallback.
- Delay escalation state machine, timer scheduling, acknowledgement stopping escalation.
- SMS template builder, payload bounds, retry/backoff state machine, deduplication by UUIDv7.
- Shared Zod schemas (`@kavach/validation`), API contracts (`@kavach/contracts`), and central authorization policy (`@kavach/auth`).

**Rule:** Test failure paths (null fixes, clock jumps, revoked permissions, duplicate UUIDv7 events, network timeouts, malformed payloads), not only happy paths.

## 2. Integration Testing

- **Backend API (`services/api`):** Fastify `inject()` and PostgreSQL/Redis integration tests verifying Zod validation, Argon2id auth, refresh rotation & reuse detection, idempotent event ingestion, SSE `Last-Event-ID` resume, rate limits, and `403` enforcement when non-authorized actors request location/journey/emergency/health data.
- **Mobile Native Core (`kavach-core`):** Android instrumented / Robolectric tests for SQLite persistence-before-transmit, outbox surviving process restart, Keystore token storage, and native event emission throttling (<= 1 Hz when listening, 0 when no listener).
- **Dashboard (`apps/dashboard`):** Component & state tests for SSE reconnection, stale/offline visual+text indicators, and bundle budget check (`P-15` <= 200 KB gzip initial JS).

## 3. Real-Device Android & Emergency Testing (Phases 1–10)

- **Only release builds on the real `REF-LOW` primary device count as performance evidence** (never debug builds or emulators).
- Matrix (PRD 15.3–15.5): foreground, background, screen locked, battery saver on, internet disabled, mobile data disabled, Wi-Fi only, GPS disabled, SIM removed, dual-SIM, reboot, process kill, force-stop honesty, low battery, poor indoor GPS.
- Emergency testing (PRD 15.4): **Never test automated calling against real emergency services (`112`).** Use dedicated test SIM recipients only.
- Phase 7 drill matrix: at least **50 release-build SOS activations** on the real primary device with configured test recipients, covering hold completion below/inside/above the 1–3 s range, cancellation inside/outside the 5 s window, duplicate holds, SMS permission denied, SIM removed, internet off, process kill at each activation boundary, reboot recovery, contact acknowledgement, and cancellation/resolution propagation. Every drill must be visibly labelled as a test; no real emergency number may be dialled or receive SMS.

## 4. Performance Budget Gates (Addendum A.2)

- Automated CI/phase-gate checks:
  - `P-14`: Hermes JS bundle <= 4 MB
  - `P-15`: Dashboard initial JS <= 200 KB gzip (excluding lazy-loaded `maplibre-gl`)
- Real-device release-build checks (`adb shell dumpsys meminfo`, Macrobenchmark / frame stats, battery drain test, SQLite p95 insert timing): `P-01`–`P-13`, `P-16`–`P-19`.
