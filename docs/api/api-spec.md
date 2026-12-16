# KAVACH API Specification (`/api/v1`)

**PRD References:** Section 9 (API Design), Section 4.1–4.11, Section 12 (Security), Addendum A.5 (SSE live updates).

## 1. Conventions

- **Base Path:** `/api/v1`
- **Validation:** Every request body, query, and parameter is validated with Zod (`@kavach/validation`).
- **Authentication:** `Authorization: Bearer <access_token>` (short-lived access token + rotating refresh token).
- **Idempotency:** Write operations for events (`POST /locations`, `POST /journeys`, `POST /emergency/events`, etc.) use client-generated **UUIDv7** event IDs (`id` / `eventId`) and optional `Idempotency-Key` header. Retries return the canonical persisted result without duplicating records or notifications.
- **Authorization Rule (Non-Negotiable):** No read endpoint accepts an arbitrary `userId` and returns data without passing through `internal/auth`'s single central policy function `assertTrustedContactAccess(actor, targetUserId, requiredScope)`.
- **Error Envelope:**
  ```json
  {
    "error": {
      "code": "UNAUTHORIZED | FORBIDDEN | VALIDATION_ERROR | NOT_FOUND | CONFLICT | RATE_LIMITED | INTERNAL_ERROR",
      "message": "Human-readable safe error description",
      "requestId": "req_..."
    }
  }
  ```

## 2. Endpoints (PRD Section 9)

### Authentication

- `POST /api/v1/auth/provision` — Private provisioning for primary user or trusted contact account (Argon2id hashed password).
- `POST /api/v1/auth/login` — Authenticate user + device context; returns short-lived access token + refresh token.
- `POST /api/v1/auth/refresh` — Rotate refresh token (reuse detection revokes session family).
- `POST /api/v1/auth/logout` — Revoke active refresh session and audit event.

### Device Management

- `POST /api/v1/devices/register` — Register Android or web dashboard device (`deviceName`, `platform`, `pushToken`).
- `GET /api/v1/devices/current` — Return current authenticated device metadata and server clock timestamp (`serverTimeMs`) for clock-skew tracking.
- `POST /api/v1/devices/heartbeat` — Update `last_seen_at`.
- `DELETE /api/v1/devices/:id` — Revoke/remove device and associated refresh sessions.

### Trusted Contacts

- `POST /api/v1/contacts/invitations` — Primary user creates single-use, expiring pairing invitation code/QR payload.
- `POST /api/v1/contacts/invitations/:id/accept` — Trusted contact explicitly accepts invitation; requires primary confirmation / valid pairing token.
- `GET /api/v1/contacts` — List active/pending trusted contact relationship (max 1 active trusted contact).
- `DELETE /api/v1/contacts/:id` — Revoke trusted contact access immediately (invalidates SSE stream & read access).

### Location

- `POST /api/v1/locations` — Batch or single location ingestion keyed by UUIDv7 `id`; stores unmodified raw fix (`latitude`, `longitude`, `accuracy`, `altitude`, `speed`, `bearing`, `provider`, `isMock`, `batteryLevel`, `networkStatus`, `recordedAt`).
- `GET /api/v1/locations/latest` — Returns latest authorized location + computed staleness metadata (`assertTrustedContactAccess` required when read by trusted contact).
- `GET /api/v1/locations/history` — Bounded paginated location history within retention window (`assertTrustedContactAccess` required).

### Journey

- `POST /api/v1/journeys` — Create/start destination-based journey (`id` UUIDv7, `destinationName`, coordinates, `geofenceRadiusM`, `originLatitude`, `originLongitude`, `initialEta`, `routingSource`, `etaIsOffline`).
- `GET /api/v1/journeys/active` — Retrieve active/delayed/interrupted journey for authorized user (`assertTrustedContactAccess` required).
- `PATCH /api/v1/journeys/:id` — Update ETA, state transition, or route progress.
- `POST /api/v1/journeys/:id/complete` — Idempotent journey completion (`arrived`).
- `POST /api/v1/journeys/:id/cancel` — Idempotent journey cancellation (`cancelled`).
- `POST /api/v1/journeys/:id/acknowledge` — Primary user safety check-in / delay acknowledgement (`I'm Safe` / `Extend ETA`).

### ETA & Routing

- `POST /api/v1/routing/estimate` — Compute initial route & traffic-aware ETA when online (`etaIsOffline: false`).
- `POST /api/v1/routing/recalculate` — Recalculate ETA on meaningful movement/route deviation.
- `GET /api/v1/routing/providers/status` — Honest availability status of configured routing provider.

### Emergency (Phase 7)

- `POST /api/v1/emergency/events` — Idempotent event creation (`sos`, `delay_escalation`, `battery_critical`, `sensor_unavailable`) keyed by a client UUIDv7 and optional `Idempotency-Key`; retries return the canonical event with `duplicate: true` and never create a second event/SMS/outbox.
- `GET /api/v1/emergency/events?subjectUserId=...&limit=...` — Authorized primary/contact history within retention. Uses the central `emergencyAlerts` permission check; no emergency-only authorization shortcut.
- `GET /api/v1/emergency/events/:id` — Authorized event, observed channel states, and append-only timeline.
- `POST /api/v1/emergency/events/:id/acknowledge` — Trusted contact acknowledgement. Acknowledgement is idempotent and does **not** mark the primary user safe.
- `POST /api/v1/emergency/events/:id/cancel` — Primary user cancels an accidental SOS; terminal state and cancellation propagate to SSE/dashboard.
- `POST /api/v1/emergency/events/:id/resolve` — Primary user resolves an active emergency; terminal state propagates to SSE/dashboard.
- `PATCH /api/v1/emergency/events/:id/channels` — Reports **observed** per-channel states (`created`, `queued`, `sending`, `sent`, `delivered`, `failed`, `acknowledged`). `sent` is radio/provider handoff only; `delivered` requires a positive delivery report. States never regress and terminal events reject channel updates.

Lifecycle merges are monotonic (`active → acknowledged`, then `cancelled` or `resolved` terminal). Older/replayed state cannot reactivate a terminal event. `testMode` and the visible drill label are preserved in the event payload, timeline, SMS bodies, and remote alert. There is no emergency-call endpoint: manual calls are user-initiated `ACTION_DIAL` actions outside this API.

### Notifications (Phase 6)

- `POST /api/v1/notification-events` — Primary device uploads a persisted factual notification event using a unique `eventKey`; server stores history before Web Push attempts.
- `GET /api/v1/notification-events?subjectUserId=...&limit=...` — Authorized primary/contact notification history.
- `POST /api/v1/notification-events/acknowledge` — Trusted contact acknowledges reminders for one journey. Response explicitly reports `safetyStatusChanged: false`.
- `GET /api/v1/notification-events/acknowledgements?journeyId=...` — Primary native client polls acknowledgement state and stops future contact SMS after connectivity returns.
- `GET /api/v1/push/vapid-public-key`, `POST /api/v1/push/subscriptions`, `DELETE /api/v1/push/subscriptions` — Authenticated trusted-contact Web Push subscription lifecycle.

Push attempts are deduplicated by event key and retried with bounded backoff. `sent` means the Web Push service accepted the request; it does not mean a device displayed it. VAPID keys are operator-provisioned as `WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY`, and `WEB_PUSH_VAPID_SUBJECT`.

### Device Health

- `POST /api/v1/health/heartbeat` — Ingest battery, charging status, GPS status, network status, permission state (`recordedAt`).
- `GET /api/v1/health/latest` — Retrieve latest permitted device health snapshot (`assertTrustedContactAccess` required).

### Real-Time Stream (Addendum A.5) & Service Health

- `GET /api/v1/stream` — Authenticated Server-Sent Events (SSE) stream for the trusted contact dashboard with `Last-Event-ID` resume support (`location.updated`, `journey.updated`, `emergency.updated`, `health.updated`, `heartbeat`).
- `GET /api/v1/health` — Public minimal liveness check (`{ status: "ok", timestamp }` — no user or location data).
