# Phase 6 Report: Notification and SMS Escalation

**Date:** 2026-12-16  
**Target device:** Realme Narzo 10A (`RMX2020`, Android 10 / API 29)  
**PRD references:** Sections 4.6–4.8, 8.2, 9, 11, 13, 15–17, and 21  
**Scope:** Phase 6 only; Phase 7 was not started.

## 1. Implemented Scope

### 1.1 Native escalation and notification behavior

- Added a Kotlin escalation state machine with persisted stage, response, ETA/deadline, configurable first/reminder/final intervals, and idempotent transition claims in SQLite. State decisions are owned by the native layer and do not require JavaScript or backend availability.
- Added restart/recovery scheduling using exact alarms when Android permits them and unique WorkManager work as fallback. Recovery hooks reconcile scheduling after boot, package replacement, wall-clock changes, and timezone changes. The UI can expose when exact timing is unavailable.
- Added factual notification templates and Android notification channels/actions for “I’m Safe,” ETA extension, arrival, assistance, and manual SOS. A missed ETA is represented as a check-in prompt, not proof of danger. A primary-user safe response terminates escalation.
- Added local notification history and bounded retention. Contact acknowledgement is persisted separately and suppresses future contact reminders; it does not mark the primary user safe.

### 1.2 SMS, calls, and user controls

- Added durable native SMS queueing, deduplication keys, SIM selection/status, GSM-7/UCS-2 segment estimates, multipart sent/delivery callback tracking, retry controls, and queue history. Uncertain interrupted sends are represented as `possibly-sent`; delivery is reported only after positive delivery callbacks.
- Added SMS permission/status and escalation timing controls to onboarding and the active-journey screen.
- Removed `CALL_PHONE`. Trusted-contact calling and 112 use the Android dialer (`ACTION_DIAL`) and remain explicit manual actions; KAVACH does not automatically call emergency services.

### 1.3 Backend notifications and contracts

- Added PostgreSQL migration `0006_phase6_notifications.sql` for Web Push subscriptions, idempotent notification history/retry state, and separate trusted-contact acknowledgement records.
- Added authenticated subscription, VAPID public-key, event create, history, and acknowledgement routes, with request and response validation schemas and OpenAPI endpoint coverage.
- Added bounded Web Push retries, event-key deduplication, stale-subscription revocation, SSE history updates, and dashboard notification history/subscription UI plus a push service worker. Push-provider acceptance is reported as `sent`, not device delivery.
- Documented the architecture in [ADR-0017](../adr/ADR-0017-notification-escalation-and-delivery.md), updated the API and database documentation, and recorded the implementation sequence in [phase-6-plan.md](phase-6-plan.md).

## 2. Verification

The final `pnpm run check` completed successfully, including:

- ESLint
- Workspace TypeScript typechecks
- Vitest: **19 test files, 61 tests passed**
- Mobile Jest: **4 suites, 5 tests passed**
- Production TypeScript/API/dashboard builds

`pnpm run format:check` and `git diff --check` also passed. The generated `packages/contracts/openapi.json` includes the Phase 6 endpoints and schemas.

## 3. Environment Gaps and Pending Verification

- **Android Gradle/JUnit:** Not run. `./gradlew :kavach-core:testDebugUnitTest` stops because this environment has no Java runtime (`JAVA_HOME is not set and no 'java' command could be found`). The Kotlin implementation and native tests therefore remain uncompiled and unexecuted here.
- **Real device:** No RMX2020 was attached. Exact-alarm behavior, Android notification permission/channel UX, process-death and reboot recovery, WorkManager timing, dual-SIM routing, SMS sent/delivery reports, OEM battery restrictions, and manual dialer behavior have not been field-verified.
- **Live infrastructure:** PostgreSQL migration execution and real Web Push/VAPID delivery were not exercised against deployed services. VAPID configuration and trusted-contact browser subscription are prerequisites for delivery.
- **Delivery semantics:** Carrier delivery reports and push display are inherently external and may be absent. The implementation intentionally avoids claiming delivery without the corresponding positive signal.

## 4. Exit Gate Status

| Gate | Requirement                                                                                                | Status                                                                            |
| ---- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 1    | Escalation stages and responses persist, deduplicate, and recover independently of JS/backend availability | **Implemented; native build/runtime verification pending**                        |
| 2    | Missed ETA uses factual, non-alarmist context; “I’m Safe” stops escalation                                 | **Implemented; covered by native state/template logic, Android tests not run**    |
| 3    | Contact acknowledgement suppresses contact reminders without changing primary safety state                 | **Implemented; backend acknowledgement test passes; device sync/runtime pending** |
| 4    | Exact alarm is used when available; fallback and timing warning exist otherwise                            | **Implemented; OS/OEM timing unverified**                                         |
| 5    | SMS queue is durable, deduplicated, multipart-aware, and honest about uncertain/delivery states            | **Implemented; Kotlin tests and carrier behavior unverified**                     |
| 6    | Calls remain manual; 112 never auto-dials                                                                  | **Implemented using `ACTION_DIAL`; device behavior unverified**                   |
| 7    | Backend notification history, retries, Web Push subscriptions, and contracts are integrated                | **Code/build checks pass; live PostgreSQL/Web Push delivery pending**             |
| 8    | Real-device RMX2020 exit-gate exercise completed                                                           | **NOT VERIFIED — blocked by unavailable device and Android toolchain**            |

**Overall:** Phase 6 implementation and TypeScript/backend/dashboard checks are complete. The Phase 6 exit gate is **not fully passed** until Android Gradle/JUnit and the required RMX2020 field checks are run. No Phase 7 work was started.
