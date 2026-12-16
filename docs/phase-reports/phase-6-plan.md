# Phase 6 Plan: Notification and SMS Escalation

**Target Branch:** `phase-6/notification-sms-escalation` (repository currently accumulates prior phase work)  
**PRD References:** Sections 4.6–4.8, 5.1–5.2, 8.2, 9, 11, 13, 15–17, 21, Addendum A.3/A.5

## Architecture and Implementation Sequence

1. **Native domain and persistence (`apps/mobile/modules/kavach-core`):** Add a persisted, idempotent escalation state machine (stages 0–4), configurable first/reminder/final offsets, event/action history, durable response handling, context snapshots, queue records, and migration. Use elapsed time for durations and wall time only for alarm scheduling/display; reconstruct deadlines after reboot/clock changes.
2. **Alarm/recovery and notification delivery:** Schedule an exact alarm only when Android allows it; otherwise schedule unique WorkManager work and expose an explicit timing warning. Reconcile alarms after boot, package update, wall-clock/time-zone changes, ETA updates, and cancellation. Add notification channels, persistent sharing status, response actions, Android 13 notification permission checks, and no full-screen-intent dependency.
3. **Native SMS/call controls:** Implement explicit immutable PendingIntent receivers, multipart SmsManager sends, sent/delivery reports, subscription selection and capability/signal status, bounded retries/backoff/deduplication, and `possibly-sent` reconciliation for ambiguous sends. Add GSM-7/UCS-2 segment counting and templates. Calling remains `ACTION_DIAL`; 112 stays a manual action.
4. **Mobile UI/bridge:** Expose escalation state, settings, notification permission status, SMS estimation/queue status, and response actions through the native module. Add safety response controls and historical outcomes without making JS part of background decisions.
5. **Backend and dashboard:** Add idempotent event/notification persistence and authorized history APIs, Web Push delivery adapter with retry/dedupe behavior, SSE/dashboard notification history, and clear delivery statuses. Keep push delivery distinct from recipient acknowledgement.
6. **Verification and report:** Add pure Kotlin/TypeScript tests for timing, idempotency, GSM/UCS-2 segment sizing, retries, and backend dedupe; run repository checks and Android compilation where the installed toolchain permits. Record real-device exit-gate status, limitations, and all unverified behavior in `docs/phase-reports/phase-6.md`.

## Safety Invariants

- Missing ETA is a delayed journey, not evidence that the user is in danger; contextual messages contain only supported destination, delay, location/age/accuracy, GPS, and network facts.
- `I'm Safe` stops escalation. Contact acknowledgement suppresses additional contact reminders but does not mutate primary-user safety status.
- Persist each event/message before any radio or network operation; no duplicate stage/action/message on replay.
- SMS is not reported delivered without a delivery report. Ambiguous platform send state is `possibly-sent` and is not retried blindly.
- No automatic emergency-service calls; direct calling requires explicit configuration and permission, otherwise launch `ACTION_DIAL`.
- Core timer/state decisions continue natively with JS/backend unavailable.

## Exit Gate Evidence Required

1. Full escalation tested on the real RMX2020 device (not available in this environment unless attached).
2. `I'm Safe` stops all future escalation.
3. SMS states derive from actual sent/delivery broadcasts.
4. Duplicate SMS is prevented, including process restart and ambiguous send-result cases.
5. Escalation proceeds without JS or backend.
6. Calls are manual by default; 112 is never automated.

## Known Environment Constraints at Plan Time

Prior Phase 4/5 reports state that the Kotlin/JUnit suite and device-specific boot/restart testing were not run because JDK/Android hardware was unavailable. Phase 6 will not claim the real-device gate without physical-device evidence.
