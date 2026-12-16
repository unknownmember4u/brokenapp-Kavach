# Phase 7 Plan: Emergency SOS and Calling

**Date:** 2026-12-16  
**PRD references:** Sections 4.7–4.9, 5.1–5.2, 8.1–8.3, 9 (Emergency), 11, 12, 13, 15.4, 16, 17, 18, 21, Addendum A.2/A.3  
**Prior reports:** Phases 4, 5, and 6; Phase 6 SOS seed persists a local emergency row but has no complete lifecycle manager or emergency API.

## Repository Guidance

- No repository-level `CLAUDE.md` was found. The only matches are in `node_modules` and are dependency guidance, not KAVACH project instructions.
- Follow `docs/standing-instructions.md`: Kotlin owns safety workflows; persist before transmit; idempotency; central authorization; monotonic durations; bounded retention; no automatic emergency calling; document decisions and measure performance only on real release hardware.
- No conflict found between PRD revision 1.1 and the Phase 7 request. The PRD's rule against automatic emergency-service calling remains controlling; 112 is a user-confirmed `ACTION_DIAL` action.

## Implementation Sequence

1. **Emergency domain, contracts, and persistence:** Replace the `internal/emergency` stub with lifecycle/state merge rules, typed event/channel states, validated APIs and contract/OpenAPI entries. Add PostgreSQL emergency history/channel state and SQLite schema migration for explicit event status, drill flag, timeline, recipients/channels, lifecycle version and bounded retention. Preserve existing rows.
2. **Native SOS workflow:** Add Kotlin `SosManager` as owner of activate/test/cancel/resolve/acknowledge lifecycle. In one SQLite transaction, insert the event plus remote outbox and SMS queue records (using only configured test recipients in drill mode); use a stable event UUID/idempotency key and persist before radio/network. Then capture latest and last-known-good fix, enter SOS scheduler mode, dispatch available SMS, queue remote sync, post persistent notification and expose active SOS. Use existing location service at emergency priority with bounded duration/rate and restore only active SOS after process start/boot. Never promote launch/dispatch attempts to sent/delivered.
3. **Mobile bridge and SOS UI:** Expose preflight capabilities (location and accuracy/age, SMS, SIM, internet, pairing), SOS hold duration (default 2s, allowed 1–3s), activation progress, haptics, screen-reader accessibility action, five-second cancellation default, event status/history, and idempotent cancel/resolve. Add clear TEST SOS separate from real activation; test label must be present in local/remote/SMS payloads and no call intent is used.
4. **Emergency screen and history:** Show trusted contact, current/last-known location with accuracy and timestamp, event/channel timeline, cancellation/resolution state, manual trusted-contact and 112 dialer actions, and explicit capability limitations. Add retained local emergency history.
5. **Backend and dashboard:** Implement authenticated create/list/acknowledge/resolve/cancel operations with central trusted-contact authorization on reads/actions, event-ID idempotency, append-only status timeline, monotonic lifecycle merge (terminal cancellation/resolution cannot be reverted by older state), and SSE propagation. Dashboard shows urgent banner, location/accuracy, battery/network, timeline, map link, acknowledge/call actions, and terminal states. Add event retention policy (minimum 90 days after sync per security model; no removal of unsynced local events).
6. **Verification/report:** Unit/integration tests for state monotonicity, permissions, idempotency, test-recipient isolation, safe dialing, channel status honesty, cancellation propagation, retention and authorization. Run repository checks and Android tests if toolchain exists. Attempt to measure P-10 and P-11 only on release RMX2020; record unavailable measurements honestly. Write `phase-7.md` and stop before Phase 8.

## Safety Invariants

- SOS creates one durable event; local transaction/outbox/SMS rows commit before any transmission. Retries reuse the same event identity.
- Channel states (`created`, `queued`, `sending`, `sent`, `delivered`, `failed`, `acknowledged`) represent observed channel outcomes only. Web Push acceptance is not device delivery; SMS delivery requires platform delivery reports; intent launch is not a connected call.
- Drill SOS is visibly a test and can address only explicit test recipients. It never uses configured emergency/trusted-contact recipients unless separately listed as test recipients and never invokes phone-call intents.
- Cancel and resolve are distinct, idempotent terminal transitions; later stale updates cannot reactivate the event. Contact notifications include cancellation/resolution updates.
- Contact acknowledgement does not change primary-user state. Reads and mutations enforce primary/contact role and the active relationship centrally.
- `ACTION_DIAL` is the only 112 path and requires a direct user action. No automatic 112 call path is permitted.
- Location is current only when its timestamp/accuracy justify that label; retain/report last-known-good separately. SOS high-frequency updates are bounded and subject to Android permissions/platform limits.
- History is bounded locally and retained remotely for at least 90 days after sync; unsynced emergency data is not evicted.

## Exit Gate Evidence Required

1. Drill SOS reaches the explicitly configured test recipients through each available channel, with test labeling and no emergency-service call.
2. Measure release-device P-10 (hold complete to durable SQLite commit, p95 <= 1 s) and P-11 (hold complete to `SmsManager` invocation, typical <= 3 s), or report as unverified if hardware/toolchain is unavailable.
3. Duplicate/retry/restart tests show one canonical event and no duplicate channel notifications.
4. Contact receives cancellation/resolution update and dashboard reflects the terminal state.
5. Process death and reboot restore the same active SOS, without duplicate events or accidental restoration of terminal events.
6. Static review/tests establish there is no automatic call/112 invocation; only explicit dialer actions exist.

## Environment Constraints Known at Planning

Prior Phase 4–6 reports record no Java runtime and no attached RMX2020. Android compilation, native JUnit, target-device SMS, recovery, P-10/P-11, and live PostgreSQL/Web Push verification may remain blocked; the final report must distinguish implemented behavior from verified behavior.
