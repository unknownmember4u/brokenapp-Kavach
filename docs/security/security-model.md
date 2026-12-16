# KAVACH Security & Privacy Model

**PRD References:** Section 6.3–6.4, Section 12 (Security & Privacy Architecture), Addendum A.5.

## 1. STRIDE Threat Model (PRD Section 12.1)

| PRD 12.1 Threat                       | STRIDE Category                    | Mitigation                                                                                                                                                                    |
| ------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unauthorized account access           | Spoofing                           | Private provisioning only (no public registration), Argon2id password hashing, per-IP/account rate limiting.                                                                  |
| Stolen device                         | Information Disclosure             | Android Keystore-backed token storage, encrypted local sensitive fields (`ADR-0005`), `allowBackup=false`, `DELETE /api/v1/devices/:id` revocation.                           |
| Compromised auth token                | Spoofing / Elevation               | Short-lived access tokens (15 min), rotating single-use refresh tokens with `family_id` reuse detection & full family revocation.                                             |
| Unauthorized location requests        | Information Disclosure / Elevation | Single central policy function `assertTrustedContactAccess` enforced on every read endpoint and SSE stream; zero public location endpoints.                                   |
| Forged location events                | Tampering / Spoofing               | Device-bound authenticated sessions, `is_mock` flag capture, server `received_at` + clock-skew tracking.                                                                      |
| Replayed emergency requests           | Repudiation / DoS                  | Client-generated UUIDv7 event IDs + `Idempotency-Key` + `idempotency_keys` table; retries return canonical state without duplicating SOS or SMS.                              |
| Pairing abuse                         | Spoofing / Tampering               | Single-use expiring `pairing_invitations` (hashed QR secret + hashed short manual code, `max_attempts = 5`), max 1 active trusted contact, explicit acceptance on both sides. |
| Data exposure from server/client logs | Information Disclosure             | Pino redaction (`authorization`, `cookie`, `password`, `refreshToken`, `accessToken`, `latitude`, `longitude`, `phoneNumber`); release Android log redaction.                 |
| Malicious app modification            | Tampering                          | Private signed release APK with R8 minification, `usesCleartextTraffic=false`, `network_security_config.xml`, zero hardcoded secrets.                                         |

## 2. Token Design

- **Access Token:** Short-lived JWT (15 minutes), bound to `userId`, `role`, and `deviceId`. Verified on every protected `/api/v1/*` request.
- **Refresh Token:** Opaque CSPRNG 256-bit secret, stored as SHA-256 hash in `sessions` (`family_id`, `device_id`, `expires_at`, `revoked_at`).
- **Rotation & Reuse Detection:** Each `POST /api/v1/auth/refresh` issues a new refresh token in the same `family_id` and revokes the prior token. Presenting an already-revoked token revokes the entire `family_id` and emits an `audit_events` record.
- **Device Binding:** Native Android tokens live in Android Keystore-backed storage (`ADR-0010`); JS receives only session status.

## 3. Password Hashing (Argon2id)

Per the **OWASP Password Storage Cheat Sheet**, KAVACH uses **Argon2id** with at least the OWASP minimum baseline:

- **Memory (`m`):** `19456 KiB` (`19 MiB`)
- **Iterations (`t`):** `2`
- **Parallelism (`p`):** `1`

## 4. Pairing Protocol

1. Primary user calls `POST /api/v1/contacts/invitations` -> server generates a 256-bit QR secret and a short manual code, stores only their hashes in `pairing_invitations` with `expires_at` (default 60 min) and `max_attempts = 5`.
2. Trusted contact scans QR or enters short code via `POST /api/v1/contacts/invitations/:id/accept`. Failed attempts increment `attempts`; exceeding `max_attempts` invalidates the invitation.
3. Both sides confirm the relationship (`trusted_contacts.status = 'active'`); partial unique index enforces at most 1 active trusted contact per primary user.

## 5. Replay Protection & Central Authorization (`internal/auth`)

- Every read of location, journey, emergency, or device health data calls `assertTrustedContactAccess(actor, targetUserId, scope)`. Emergency reads/actions additionally require the `emergencyAlerts` scope through the same central policy; acknowledgement is trusted-contact-only and cancellation/resolution are primary-only.
- Emergency creation (`POST /api/v1/emergency/events`) is keyed by client UUIDv7 `id` + `Idempotency-Key`. Lifecycle and channel versions merge monotonically; an observed `sent` state means radio/provider handoff, never confirmed delivery.
- TEST SOS reuses the same authorization and durable lifecycle but is visibly labelled and addressed only to explicitly configured encrypted test recipients. It cannot fall back to the trusted contact or emergency services. Calling remains a separate manual `ACTION_DIAL` action; KAVACH never auto-dials.

## 6. Audit Event Catalogue

All privileged actions emit `audit_events`: `auth.provision`, `auth.login`, `auth.login_failed`, `auth.refresh_reuse_detected`, `auth.logout`, `device.registered`, `device.revoked`, `contact.invited`, `contact.accepted`, `contact.revoked`, `access.denied`, `emergency.created`, `emergency.acknowledged`, `emergency.resolved`.

## 7. Consent Model & Data Classification / Retention

- Primary user explicitly grants and can revoke in two taps: location sharing, trusted contact access, background location, emergency SMS, calling, and notifications (`consent_records`).
- Trusted contact can **never** enable tracking, disable sharing, access microphone/camera, or read contacts/messages.

| Data Class                 | Examples                                       | Storage                         | Retention Default                     |
| -------------------------- | ---------------------------------------------- | ------------------------------- | ------------------------------------- |
| Credentials & Tokens       | Argon2id hashes, refresh hashes, Keystore keys | PostgreSQL / Android Keystore   | Until logout / device revocation      |
| Live & Historical Location | `location_records`, `location_latest`          | SQLite (5,000 cap) / PostgreSQL | 72 hours (configurable)               |
| Emergency & SMS Events     | `emergency_events`, `sms_queue`                | SQLite / PostgreSQL             | Minimum 90 days post-sync             |
| Audit Logs                 | `audit_events`, `local_audit_log`              | SQLite (1,000 cap) / PostgreSQL | 180 days (redacted of secrets/coords) |
