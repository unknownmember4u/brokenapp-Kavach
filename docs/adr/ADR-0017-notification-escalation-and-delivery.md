# ADR-0017: Native Escalation, SMS Queue, and Web Push Delivery

**Status:** Accepted for Phase 6  
**Date:** 2026-12-16  
**Deciders:** KAVACH reliability engineering

## Context

Journey delay escalation must continue without Hermes or a backend connection, survive ordinary process/device restarts, prevent duplicate SMS, and report radio/network delivery honestly. Android exact-alarm availability is policy- and user-setting-dependent. Trusted-contact Web Push is a separate backend channel and cannot be treated as delivered just because a push service accepted the request.

## Decision

1. Kotlin owns the escalation state and deadlines in SQLite. A compare-and-update transaction claims each stage transition and inserts phone notification history, SMS queue rows, and backend outbox work before posting/sending anything.
2. Android schedules `RTC_WAKEUP` exact alarms only when `canScheduleExactAlarms()` permits it. Otherwise a unique WorkManager request is used and the UI reports that exact timing is not guaranteed. Boot, package replacement, wall-clock and timezone changes reconcile persisted state.
3. SMS queue messages and multipart segment callback state are persisted before `SmsManager` is called. Explicit immutable `PendingIntent`s deliver sent/delivery reports. An interrupted `sending` row becomes `possibly-sent`, never blindly retried. Only positive delivery reports yield `delivered`.
4. Calls use `ACTION_DIAL`; direct calls are not enabled. 112 is an explicit manual dialer action.
5. The backend persists notification events by unique event key before Web Push. VAPID Web Push retries are bounded and event history is stored in PostgreSQL. Push provider acceptance is `sent`, not `delivered`; a repeated push uses the same event key as the service-worker notification tag.
6. Trusted-contact acknowledgement suppresses future remote reminder delivery and is synced back to the phone when a connection is next available. It is not a primary-user safety response.

## Consequences

- Exact delivery remains subject to Android scheduling, notification permission, Doze/OEM behavior, radio state, SIM/carrier capability and user force-stop.
- If the phone is offline after a contact acknowledgement, it cannot learn of that acknowledgement until a later successful native sync. Backend push/SMS suppression is immediate server-side; local SMS suppression is eventual.
- SMS delivery reports are carrier-dependent. A missing report remains `sent` or `possibly-sent`, never `delivered`.
- Web Push requires operator-provisioned VAPID keys and an active trusted-contact subscription. The application does not claim delivery to a device based on push-service acceptance.
- Direct calling is intentionally omitted pending a future explicit configuration and permission workflow.
