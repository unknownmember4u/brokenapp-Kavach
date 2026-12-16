# Phase 8 Plan: Offline Synchronization and Reliability

**Date:** 2026-12-16  
**PRD references:** Sections 4.11, 6.1–6.5, 8.2–8.3, 11–13, 14–17, 21, Addendum A.2/A.3  
**Prior reports reviewed:** Phases 0–6 and the Phase 6 plan. Root `CLAUDE.md` is absent; the only dependency copies under `node_modules` are not repository guidance. `docs/standing-instructions.md` is followed.

## Existing State and Constraints

- Phase 2 added native SQLite location batch upload, WorkManager `NetworkType.CONNECTED` recovery, exponential backoff/jitter and journey/outbox synchronization.
- Phase 3 added SSE connectivity and bounded resume history; Phase 4 added journey mutations to the outbox; Phase 6 added notification event outbox items and dedicated SMS queueing.
- The current `SyncEngine.syncPending` uploads location batches before draining ordinary outbox rows, so a large location backlog can delay emergency work. Outbox types are only partially generalized and there's no class quotas/compaction/audit for expiry, circuit breaker, rich connectivity diagnosis, SQLite integrity recovery, or local metrics.
- Device-native build/performance evidence may be blocked: prior reports and this environment indicate no JDK/Android device. No P-10/P-11 or Phase 8 real-device performance claim will be made without release-device measurements.
- The worktree contains uncommitted Phase 6 changes and partial Phase 7 foundation edits made immediately before this Phase 8 request (plan, schemas/contracts, API dependency and migration). Preserve those changes; do not claim Phase 7 complete or expand into its SOS UI/calling workflow.

## Implementation Sequence

1. **Unified queue model:** Normalize durable sync events to typed outbox classes (emergency, alert/escalation, journey, health, location batch), assign strict priority and per-class quotas/TTL, add bounded exponential backoff with jitter and circuit-breaker state, and persist expired/compacted event audit records. SMS stays separate. Unsynced emergency records are pinned and never evicted.
2. **Priority scheduler and transport:** Drain highest-priority ready events first, reserving bounded work/time for urgent classes before location batches. Batch locations only after emergency/alert/journey/health work. Ensure network retries and token refresh do not hold queue transactions; cap concurrency to one sync flight. Add connected network callback triggers plus WorkManager fallback and service-triggered immediate sync.
3. **Server idempotency and merge:** Verify event identity/idempotency across duplicate create/retry paths. Apply device-authoritative journey updates, versioned LWW for settings, versioned tombstones for destinations, monotonic emergency lifecycle merge, and server-authoritative pairing. Expose duplicate counters and deterministic tests. Where domain/API support is absent, implement the persistence/sync contract and document unimplemented consumers rather than claim end-to-end coverage.
4. **Connectivity and missing heartbeat:** Distinguish OS offline, online-but-backend-unreachable, captive portal, and backend-reachable using network validation plus a bounded authenticated health probe. Persist/display last successful sync. Add configurable missing-heartbeat threshold and backend alert/event generation for active sharing, stating only that reports are overdue—not why.
5. **Integrity, storage and privacy metrics:** Add SQLite `quick_check`/recovery handling, disk-full-safe transaction behavior and protection for unsynced emergency rows; retention workers and token/session cleanup hooks. Persist bounded local aggregates for location success/freshness/accuracy, sync, SMS, duplicate, ETA/delay, battery and recovery metrics only—no behavioral analytics or coordinates in metric payloads.
6. **Verification and report:** Add deterministic unit/integration tests for priority under backlog, quotas, expiry/audit, retries/circuit breaker, network classifications, idempotency/duplicate counters, conflict rules, integrity failure and storage-full preservation. Run workspace checks, Android tests if possible, static review, and write `docs/phase-reports/phase-8.md`. Stop before Phase 9.

## Conflict Resolution Rules

- **Journeys:** device is authoritative; server accepts idempotent device transitions and rejects stale versions.
- **Settings:** versioned last-writer-wins by monotonic version/update sequence; wall time is informational only.
- **Destinations:** versioned upserts and tombstones; stale updates cannot resurrect a deleted destination.
- **Emergency:** monotonic lifecycle merge; acknowledgement may advance active, terminal cancel/resolve cannot be reversed. Preserve event IDs and append statuses, never infer channel success.
- **Pairing:** server authoritative; client cache is refreshed from authorized server state.

## Safety Invariants

- Emergency/SOS work is scheduled ahead of any location batch; location backlog cannot monopolize network or SQLite transactions.
- Emergency event/outbox writes commit before network/radio; unsynced emergency events are never dropped by count or age cleanup.
- Permanent errors are quarantined and audited; transient failures use bounded exponential backoff with jitter. Circuit breaker pauses repeated probes but does not prevent local operation or SMS queueing.
- One-flight sync and request IDs make replay safe. Server retries return canonical state; counters distinguish accepted from duplicate delivery.
- Connectivity labels describe evidence, not speculation. An overdue heartbeat is not evidence of a reason, danger, or device shutdown.
- Local metrics are aggregate, bounded, and privacy-preserving; no behavior profiles or raw coordinates are added.
- SMS remains on its own bounded queue and channel-state reporting remains honest.

## Exit Gate Evidence Required

1. Crash/reboot tests preserve all pending classes, especially emergency events.
2. Duplicate delivery tests produce one server event/state and increment duplicate counters.
3. A large location backlog does not delay a newly queued emergency event.
4. Per-class queue bounds, TTL cleanup, compaction and audit records are verified; emergency records remain retained until sync.
5. Corruption/disk-full tests leave emergency data intact or fail closed with actionable diagnostics.
6. Measure any affected performance budgets on release RMX2020 hardware, or mark unverified if unavailable.

## Environment Constraints Known at Planning

Phase 4–6 reports document unavailable Android/JDK hardware or toolchains for native testing; current session has no Java executable or attached device. Live PostgreSQL/Redis may also be unavailable. These constraints will be checked and stated in the final report.
