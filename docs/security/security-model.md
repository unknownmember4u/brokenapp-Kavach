# KAVACH Security & Privacy Model

**PRD References:** Section 6.3–6.4, Section 12 (Security & Privacy Architecture), Addendum A.5.

## 1. Threat Model (PRD Section 12.1)

| Threat                                         | Mitigation                                                                                                                                                    |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unauthorized account access                    | Private provisioning only (no public registration), Argon2id password hashing, rate limiting on auth routes.                                                  |
| Stolen device                                  | Android Keystore-backed token storage, encrypted local sensitive fields (`ADR-0005`), device revocation (`DELETE /devices/:id`), remote session invalidation. |
| Compromised auth token                         | Short-lived access tokens (e.g., 15 min), rotating single-use refresh tokens with reuse-detection family revocation.                                          |
| Unauthorized location requests                 | Single central policy function `assertTrustedContactAccess` enforced on every read endpoint and SSE subscription; no public location endpoints.               |
| Forged / replayed location or emergency events | Authenticated device-bound tokens + client UUIDv7 idempotency keys + server reception timestamps (`received_at`) and clock-skew tracking.                     |
| Pairing abuse                                  | Single-use expiring invitation codes (hashed at rest), max 1 active trusted contact per primary user, explicit consent & revocation.                          |
| Data exposure from server/client logs          | Structured logger redaction policy: tokens, passwords, phone numbers, and precise coordinates are redacted from release logs.                                 |
| Malicious app modification                     | Private signed release APK with R8 minification; no hardcoded secrets in repository or APK.                                                                   |

## 2. Central Authorization Policy (`internal/auth`)

Every read of location, journey, emergency, or device health data must call `assertTrustedContactAccess(actor, targetUserId, scope)`:

- **Self-access:** `actor.userId === targetUserId` is permitted for the primary user's own device/session.
- **Trusted contact access:** Allowed **only if** a `trusted_contacts` record exists with `primary_user_id === targetUserId`, `contact_user_id === actor.userId`, `status === "active"`, `revoked_at === null`, and `permission_scope[scope] === true`.
- Any failure returns `403 FORBIDDEN` and emits an `audit_events` record.

## 3. Consent & Privacy Controls (PRD Section 12.3–12.4)

- Primary user explicitly approves: location sharing, trusted contact pairing, background location, SMS capability, calling, and notifications.
- Tracking indicator (Android foreground notification + UI banner) is always visible while sharing is active.
- Sharing is revocable in **two taps** on the primary user app; trusted contact cannot enable tracking, disable sharing, access microphone/camera, or read contacts/messages.
- Zero third-party behavioral analytics or ad SDKs.
