# ADR-0018: Emergency SOS Lifecycle, Drill Isolation, and Safe Calling

**Status:** Accepted for Phase 7  
**Date:** 2026-12-16  
**Deciders:** KAVACH reliability engineering

## Context

Emergency activation must create exactly one durable event even if the app is killed during activation, the network is unavailable, SMS fails, or a request is retried. The primary user needs a visible cancellation window, a trusted contact needs authoritative state, and both phone and dashboard must distinguish an observed channel outcome from an attempted launch. TEST SOS must be safe to exercise repeatedly without alarming a real contact or emergency service. The PRD prohibits automatic emergency-service calling.

## Decision

1. Kotlin `SosManager` owns SOS activation, test activation, cancellation, resolution, acknowledgement, and recovery. One SQLite transaction persists the UUIDv7 event, remote outbox work, SMS queue rows, observed channel rows, and an append-only timeline before any network or radio call. Duplicate activations return the canonical existing event.
2. The event has a monotonic lifecycle: `active`, `acknowledged`, then terminal `cancelled` or `resolved`. Channel states are independent and observed only: `created`, `queued`, `sending`, `sent`, `delivered`, `failed`, `acknowledged`. SmsManager invocation is handoff (`sent` only with a positive sent report); delivery requires a delivery report. A dialer launch is never a call state.
3. TEST SOS reuses the durable lifecycle but is visibly labelled in local, SMS, outbox, timeline, and dashboard payloads. It may address only explicitly configured, encrypted test recipients. It never falls back to the trusted contact or emergency number and never opens a dialer.
4. Press-and-hold defaults to 2 seconds and is configurable only within 1–3 seconds. Haptics, a visible progress indicator, and a TalkBack-accessible action support activation. A separate explicit TEST SOS control is provided. Cancellation defaults to a 5-second window; cancellation/resolution are idempotent and propagate remote follow-up messages and SSE updates.
5. Location is pinned to the event when available. `current` is used only for a sufficiently fresh, sufficiently accurate fix; older or coarse fixes are labelled `last-known`. SOS scheduler mode is bounded by a persisted deadline and restored from SQLite after process start/boot without recreating the event.
6. The backend exposes create/get/list/acknowledge/cancel/resolve/channel routes. Reads and actions use the central trusted-contact authorization policy and `emergencyAlerts` scope. Event-ID and `Idempotency-Key` deduplication, version checks, and terminal-state guards make retries and stale sync harmless.
7. Local emergency events are never evicted before sync and retention expiry; remote history is retained at least 90 days. Unsynced location fixes pinned by an emergency are retained too.
8. Trusted-contact and 112 calling remain separate manual `ACTION_DIAL` actions. The app has no `CALL_PHONE` permission and no automatic call path.

## Consequences

- P-10 (SQLite commit, p95 ≤ 1 s) and P-11 (SMS radio handoff, typical ≤ 3 s) are measured only on a release build on the real low-end reference device; emulator/debug timings are not evidence.
- SMS delivery reports and Web Push delivery are external carrier/device signals. Missing evidence leaves the channel at the last honestly observed state.
- Boot and process recovery depend on Android/OEM permissions; if the OS prevents a receiver or foreground service, the durable event remains and is reconciled when the app next runs.
- The dashboard can display a stale last-known location, but must label its accuracy and age rather than presenting it as live.
