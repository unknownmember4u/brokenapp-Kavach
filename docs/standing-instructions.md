# KAVACH — Standing Instructions for Every Session

## What this project is

KAVACH is a private, offline-first Android personal-safety app for one primary user and one authorized trusted contact. It does continuous consent-based location sharing, automated journey monitoring with ETA, delay escalation, SMS fallback, one-tap SOS, and emergency communication. The source of truth is `docs/KAVACH_PRD.pdf` (PRD revision 1.1 including Addendum A). Read the parts relevant to the current phase in full before writing code. If this file and the PRD disagree, Addendum A wins, then this file, then the rest of the PRD. Flag any conflict you find in the phase report.

## Stack (fixed unless an ADR changes it)

- **Mobile:** React Native + Expo (development builds, never Expo Go) + TypeScript strict, New Architecture, Hermes. Use the current stable Expo SDK at project creation (`58.1.3` / React Native `0.88.2`, pinned in Phase 0).
- **Android native core:** Kotlin (Expo Modules API local module `kavach-core`).
- **Maps:** MapLibre Native via `@maplibre/maplibre-react-native` (mobile), MapLibre GL JS (dashboard). Not Google Maps, not `react-native-maps`.
- **Backend:** Node.js LTS, Fastify, TypeScript strict, Zod, PostgreSQL, Redis, SSE for live updates, a job queue for notifications.
- **Trusted contact client:** private web dashboard (Vite + React + TypeScript, installable PWA, Web Push).
- **Infra:** Docker, Docker Compose, Linux server, reverse proxy with TLS, encrypted backups.
- **Monorepo layout:** exact PRD Section 7.4 layout (`apps/mobile`, `apps/dashboard`, `services/api`, `internal/*`, `packages/*`, `deploy/*`, `docs/*`).

## Reference low-end device (REF-LOW) and performance budgets

See `docs/device-profile.md` and `docs/KAVACH_PRD.pdf` Addendum A.1 & A.2 (budgets `P-01` through `P-19`). Measure only on release builds on the real device. Emulators and debug builds are not evidence.

## Architecture rules (non-negotiable)

1. **Native core, thin UI.** Kotlin owns location, SQLite writes, outbox/sync, journey state machine, ETA engine, escalation timers, SMS, SOS, alarms, and auth tokens used by background sync. React Native renders UI and edits configuration. Every safety function must work with the JS engine dead.
2. **No per-fix JS work.** Events cross to JS only when UI is visible, at most 1 Hz. When nothing listens, emit nothing.
3. **Persist before transmit.** Every emergency, SMS, journey or escalation event is committed to SQLite before any network or radio attempt.
4. **Idempotent everything.** Client-generated UUIDv7 event ids. Server operations keyed by them.
5. **Honest state.** Never show a stale location as live, offline estimate as traffic-aware, call connected from intent launch, SMS delivered without delivery report, or guaranteed continuous tracking.
6. **Monotonic time.** Use `elapsedRealtime` for ages, intervals and timers. Wall clock only for display and server timestamps, tracking server clock skew.
7. **Bounded everything.** Every queue, cache, table and log has a size cap and eviction policy. Emergency events are never evicted before sync and retention expiry.
8. **Authorization on every read.** Single central policy function verifying trusted-contact relationship on every read.
9. **Privacy.** No hidden recording, no microphone/camera, no contacts/message reading, no third-party analytics. Tracking indicator always visible while sharing; revocable in two taps.
10. **Lean.** Every new dependency needs written justification and measured APK, memory, and startup impact in the PR description. No Reanimated or worklets. No lodash, moment, turf or other mega-libraries.

## Engineering & Phase Protocol

- TypeScript strict, ESLint and Prettier clean, no `any` without a justified comment. Kotlin with ktlint or detekt clean.
- Test pure logic first (>= 85% line coverage on location pipeline, state machines, ETA, queue, SMS builder), including failure paths.
- No secrets in the repo. Validate all input with Zod on the server. Redact tokens and coordinates from release logs.
- Every non-trivial decision gets an ADR in `docs/adr/`. Update docs with the code.
- Conventional commits. Branch per phase: `phase-N/<topic>`. Never commit generated build output.
- A feature is done only when PRD Section 21 (Definition of Done) is met.
- Follow the 6-step Phase protocol: read PRD/reports -> write `docs/phase-reports/phase-N-plan.md` -> small verified steps -> run Exit Gate & write `docs/phase-reports/phase-N.md` -> list every stub/deviation/limitation -> stop at Exit Gate.
