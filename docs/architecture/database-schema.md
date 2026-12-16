# KAVACH Database Schema Design

**PRD References:** Section 8 (Database Design), Section 4.2 (Location Data Structure), Section 4.11 (Offline Queue), Addendum A.3 #6–#7 & A.5.

## 1. PostgreSQL Schema (Remote Authoritative Store)

Migration source: [`services/api/migrations/0001_initial.sql`](../../services/api/migrations/0001_initial.sql).

### Tables (PRD Section 8.1)

1. **`users`**: `id` (UUID), `display_name`, `phone_number` (unique), `password_hash` (Argon2id), `role` (`primary` | `trusted_contact`), `status` (`active` | `disabled`), `created_at`, `updated_at`.
2. **`devices`**: `id` (UUID), `user_id` -> `users.id`, `device_name`, `platform` (`android` | `web`), `device_public_key` (optional device binding), `push_token`, `registered_at`, `last_seen_at`, `status` (`active` | `revoked` | `replaced`).
3. **`trusted_contacts`**: `id` (UUID), `primary_user_id` -> `users.id`, `contact_user_id` -> `users.id`, `relationship`, `permission_scope` (JSONB: `live_location`, `journey_status`, `emergency_alerts`, `device_health`), `invitation_code_hash`, `invitation_expires_at`, `accepted_at`, `revoked_at`, `status` (`pending` | `active` | `revoked`).
   - Enforces at most one `active` trusted contact per `primary_user_id` via partial unique index.
4. **`location_records`**: `id` (UUIDv7 client-generated for idempotency), `device_id` -> `devices.id`, `latitude`, `longitude`, `accuracy`, `altitude`, `speed`, `bearing`, `provider`, `is_mock`, `battery_level`, `network_status`, `recorded_at`, `received_at`.
   - Indexed by `(device_id, recorded_at DESC)` for latest-location queries and retention pruning.
5. **`saved_destinations`**: `id` (UUID), `user_id` -> `users.id`, `name`, `address`, `latitude`, `longitude`, `geofence_radius_m` (default 100), `preferred_route_mode`, `created_at`.
6. **`journeys`**: `id` (UUIDv7), `user_id` -> `users.id`, `destination_id` -> `saved_destinations.id` (nullable for ad-hoc destination), `destination_name`, `destination_latitude`, `destination_longitude`, `geofence_radius_m`, `origin_latitude`, `origin_longitude`, `current_eta`, `initial_eta`, `routing_source`, `eta_is_offline`, `state` (`draft` | `active` | `in_progress` | `delayed` | `arrived` | `cancelled` | `expired` | `interrupted`), `started_at`, `completed_at`.
7. **`journey_events`**: `id` (UUIDv7 idempotency key), `journey_id` -> `journeys.id`, `event_type`, `event_payload` (JSONB), `created_at`, `processed_at`.
8. **`emergency_events`**: `id` (UUIDv7 idempotency key), `user_id` -> `users.id`, `device_id` -> `devices.id`, `journey_id` (nullable), `event_type` (`sos` | `delay_escalation` | `battery_critical` | `sensor_unavailable`), `location_record_id` -> `location_records.id` (nullable), `status` (`active` | `acknowledged` | `cancelled` | `resolved`), `activated_at`, `acknowledged_at`, `cancelled_at`, `resolved_at`. Phase 7 adds `test_mode`, `version` (optimistic monotonic merge), `payload` (test label/location/SOS deadline), and `updated_at` (migration `0007_phase7_emergency_sos.sql`).
9. **`notification_events`**: `id` (UUIDv7), `emergency_event_id` -> `emergency_events.id`, `channel` (`sms` | `web_push` | `sse`), `recipient`, `status` (`created` | `queued` | `sending` | `sent` | `delivered` | `failed` | `acknowledged`), `attempts`, `last_attempt_at`, `delivered_at`.
10. **`device_health`**: `id` (UUIDv7), `device_id` -> `devices.id`, `battery_level`, `charging_status`, `gps_status`, `network_status`, `permission_status` (JSONB), `recorded_at`.
11. **`audit_events`**: `id` (UUIDv7), `actor_id` -> `users.id` (nullable for system), `action`, `resource_type`, `resource_id`, `timestamp`, `metadata` (JSONB, redacted of raw tokens/secret codes).
12. **`web_push_subscriptions`** (Phase 6): authenticated trusted-contact endpoint and encryption keys, revocable per device; endpoint is unique and never exposed in notification history.
13. **`notification_history`** (Phase 6): unique `event_key`, primary/contact user, journey, factual context payload, attempts, bounded retry timestamp, `queued`/`sending`/`sent`/`failed`/`acknowledged` status and timestamps. `sent` means the Web Push service accepted it, not device delivery.
14. **`notification_contact_acknowledgements`** (Phase 6): idempotent primary/contact/journey acknowledgement; separate from primary-user safe response.
15. **`emergency_event_channels`** (Phase 7): one observed delivery state per `(event, channel, recipient)` with attempt count, failure reason, and `updated_at`. Allowed states are `created`, `queued`, `sending`, `sent`, `delivered`, `failed`, `acknowledged`; `sent` is provider/radio handoff only, `delivered` requires positive delivery evidence.
16. **`emergency_event_timeline`** (Phase 7): append-only event/channel transition history with actor, status, detail, and timestamp; unique per `(event, id)` so replayed transitions cannot duplicate history.

Also includes **`refresh_sessions`** (for refresh-token rotation & revocation, storing hashed refresh tokens, `device_id`, `expires_at`, `revoked_at`).

---

## 2. Android Local SQLite Schema (`kavach-core` Owned Writes)

Per Addendum A.5, the Kotlin layer (`kavach-core`) owns **all writes** to the local SQLite database; JS reads through the native module.

### Tables (PRD Section 8.2)

1. `app_config` (`key TEXT PRIMARY KEY`, `value_json TEXT NOT NULL`, `updated_elapsed_ms INTEGER NOT NULL`) — sharing toggle, adaptive intervals, escalation timings, server clock skew, retention settings.
2. `trusted_contact_meta` (`id TEXT PRIMARY KEY`, `display_name TEXT`, `phone_number_enc TEXT`, `permission_scope_json TEXT`, `status TEXT`, `synced_at_ms INTEGER`).
3. `saved_destinations` (`id TEXT PRIMARY KEY`, `name TEXT`, `address TEXT`, `latitude REAL`, `longitude REAL`, `geofence_radius_m INTEGER`, `preferred_route_mode TEXT`, `updated_at_ms INTEGER`).
4. `journeys` (`id TEXT PRIMARY KEY`, `destination_id TEXT`, `destination_name TEXT`, `dest_lat REAL`, `dest_lng REAL`, `geofence_radius_m INTEGER`, `origin_lat REAL`, `origin_lng REAL`, `initial_eta_ms INTEGER`, `current_eta_ms INTEGER`, `routing_source TEXT`, `eta_is_offline INTEGER`, `state TEXT`, `started_elapsed_ms INTEGER`, `started_wall_ms INTEGER`, `completed_wall_ms INTEGER`).
5. `location_records` (`id TEXT PRIMARY KEY`, `latitude REAL`, `longitude REAL`, `accuracy REAL`, `altitude REAL`, `speed REAL`, `bearing REAL`, `provider TEXT`, `is_mock INTEGER`, `quality_state TEXT`, `battery_level INTEGER`, `network_status TEXT`, `elapsed_realtime_ms INTEGER`, `wall_clock_ms INTEGER`, `synced INTEGER DEFAULT 0`).
   - **Cap & Eviction:** Bounded to max 5,000 rows or configured retention window (default 72h for synced fixes). Unsynced fixes referenced by pending emergency events are pinned until synced.
6. `emergency_events` (`id TEXT PRIMARY KEY` UUIDv7, `event_type TEXT`, `journey_id TEXT`, `location_record_id TEXT`, `status TEXT`, `activated_elapsed_ms INTEGER`, `activated_wall_ms INTEGER`, `payload_json TEXT`, `synced INTEGER DEFAULT 0`). Phase 7 adds `test_mode`, `version`, `cancel_deadline_wall_ms`, `acknowledged_wall_ms`, `cancelled_wall_ms`, `resolved_wall_ms`, and `updated_wall_ms` (migration v7).
   - **Never evicted** before `synced = 1` AND local retention period expiry (PRD/Standing Rule 7). One transactional activation writes the event + remote outbox + SMS queue before any radio/network transmission.
7. `emergency_event_channels` (`emergency_event_id`, `channel`, `recipient_label`, `status`, `attempts`, `updated_wall_ms`, `failure_reason`) and `emergency_event_timeline` (`id`, `event_type`, `status`, `created_wall_ms`, `detail_json`) record observed channel states and append-only lifecycle history. `sos_test_recipients` stores encrypted, explicitly configured drill recipients only; TEST SOS never falls back to the trusted contact or emergency number.
8. `offline_outbox` (`id TEXT PRIMARY KEY`, `event_type TEXT`, `payload_json TEXT`, `delivery_status TEXT`, `retry_count INTEGER`, `next_retry_elapsed_ms INTEGER`, `created_elapsed_ms INTEGER`, `created_wall_ms INTEGER`, `expires_wall_ms INTEGER`).
   - **Cap & Eviction:** Bounded queue (default max 2,000 non-emergency items); emergency events take priority and are never dropped before sync.
9. `escalation_state` / `notification_state` (Phase 6): one row per journey with stage `0..4`, ETA wall time, elapsed and wall deadline, per-stage timing configuration, contact acknowledgement flag, and primary response id/type. Stage transitions are compare-and-update guarded.
10. `sms_queue` (Phase 6 extensions): encrypted recipient/body, unique dedupe key, SIM subscription, status (`queued`, `sending`, `sent`, `delivered`, `failed`, `delivery_failed`, `possibly-sent`), attempt cap/backoff, estimated segment count and failure reason.
11. `sms_segments`: per-part sent and delivery callback states. Queue becomes `delivered` only after a positive report for every segment.
12. `notification_history`: bounded local event/response history with factual context and local notification status.
13. `escalation_responses`: durable, unique user response ids and response payloads.
14. `local_audit_events` (`id TEXT PRIMARY KEY`, `action TEXT`, `resource_type TEXT`, `resource_id TEXT`, `metadata_json TEXT`, `wall_clock_ms INTEGER`).
    - **Cap:** Ring-capped at 1,000 most recent rows.

## 3. Data Retention Defaults (PRD Section 8.3)

- Live location: kept while sharing is active; detailed history pruned automatically after 72 hours (configurable).
- Emergency events: retained minimum 90 days or until explicit user deletion after sync. Local SQLite eviction skips unsynced events and location fixes pinned by an emergency; remote history is pruned only inside this retention floor (migration `0007_phase7_emergency_sos.sql` indexes `activated_at` for bounded retention queries).
- Failed outbox records (non-emergency): expire after 7 days / max retry policy.
- Auth tokens: stored in Android Keystore-backed native storage (not plain SQLite), revoked immediately on logout/device removal.
