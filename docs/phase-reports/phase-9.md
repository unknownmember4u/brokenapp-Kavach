# Phase 9 Report: Security Hardening

**Date:** 2026-12-16  
**Scope:** Practical security and privacy hardening across Android configuration and Fastify backend services.

## Files Modified

- [apps/mobile/app.json](file:///home/prakash/Projects/Kavach/apps/mobile/app.json)
- [apps/mobile/android/app/src/main/AndroidManifest.xml](file:///home/prakash/Projects/Kavach/apps/mobile/android/app/src/main/AndroidManifest.xml)
- [apps/mobile/plugins/withKavachAndroidConfig.js](file:///home/prakash/Projects/Kavach/apps/mobile/plugins/withKavachAndroidConfig.js)
- [packages/validation/src/index.ts](file:///home/prakash/Projects/Kavach/packages/validation/src/index.ts)
- [internal/devices/src/index.ts](file:///home/prakash/Projects/Kavach/internal/devices/src/index.ts)
- [services/api/src/app.ts](file:///home/prakash/Projects/Kavach/services/api/src/app.ts)
- [services/api/src/routes/devices.ts](file:///home/prakash/Projects/Kavach/services/api/src/routes/devices.ts)
- [services/api/src/routes/contacts.ts](file:///home/prakash/Projects/Kavach/services/api/src/routes/contacts.ts)
- [services/api/src/routes/destinations.ts](file:///home/prakash/Projects/Kavach/services/api/src/routes/destinations.ts)
- [services/api/src/routes/notifications.ts](file:///home/prakash/Projects/Kavach/services/api/src/routes/notifications.ts)
- [services/api/src/**tests**/phase9-security.test.ts](file:///home/prakash/Projects/Kavach/services/api/src/__tests__/phase9-security.test.ts)

## Security Issues Fixed

1. **Android Unused Permissions & Manifest Merge Stripping:** Removed unused `CALL_PHONE` from `app.json` (KAVACH opens manual `ACTION_DIAL` only) and removed `SYSTEM_ALERT_WINDOW`, `READ_EXTERNAL_STORAGE`, and `WRITE_EXTERNAL_STORAGE` from `AndroidManifest.xml`, adding explicit `tools:node="remove"` rules (also for `CAMERA`, `READ_CONTACTS`, `RECORD_AUDIO`, `READ_SMS`) in `withKavachAndroidConfig.js` alongside explicit `android:debuggable` attribute stripping.
2. **Role Authorization on Device Registration/Replacement:** Restricted `platform: "android"` registration and replacement in `DeviceService` (`internal/devices`) to `actor.role === "primary"`, blocking trusted contacts from binding Android tracking devices.
3. **SSRF Hardening on Web Push Endpoints:** Replaced permissive `z.url()` with `webPushEndpointSchema` requiring public `https:` URLs without embedded credentials and rejecting `localhost`, IPv4 loopback/private/link-local (`127.*`, `10.*`, `172.16-31.*`, `192.168.*`, `169.254.*`), IPv6 ULA/link-local, and `.local`/`.internal` hosts.
4. **Rate Limiting on Sensitive Auth, Pairing & Geocoding Routes:** Added `authRateLimitMax` per-minute rate limits to `POST /api/v1/devices/register`, `POST /api/v1/devices/replace`, `POST /api/v1/contacts/invitations`, and `POST /api/v1/contacts/:id/confirm`, plus `30/min` throttling on `GET /api/v1/destinations/search`.
5. **Centralized Notification Read Guard, Secret Startup Check & Log Redaction:** Routed `GET /api/v1/notification-events` uniformly through `authGuard.requireCanView(...)`; blocked wildcard `CORS_ORIGINS=*` when credentials are enabled; enforced `JWT_PRIVATE_KEY_PEM`/`JWT_PUBLIC_KEY_PEM` presence when `NODE_ENV=production`; expanded Pino redaction (`qrPayload`, `p256dhKey`, `authKey`, `pushToken`, `recipient`, `secret`, `token`, `address`, `x-kavach-secret`).

## Remaining Limitations

- Android Gradle manifest merger output and release APK build (`./gradlew assembleRelease`) could not be run on this host because `java`/`gradle` are not installed.
- Physical `RMX2020` verification and live PostgreSQL/Redis Compose checks remain dependent on target deployment hardware.

## Targeted Checks Executed

- `pnpm --filter @kavach/validation build && pnpm --filter @kavach/devices build && pnpm --filter @kavach/api build` — passed.
- `pnpm --filter @kavach/api typecheck` — passed.
- Targeted ESLint across modified TS files — passed.
- `pnpm exec vitest run services/api/src/__tests__/phase9-security.test.ts services/api/src/__tests__/phase2.test.ts packages/validation/src/__tests__/validation.test.ts packages/contracts/src/__tests__/contracts.test.ts` — `4` test files, `22` tests passed.
