# Phase 10 Report: Production Release (KAVACH 1.0)

**Date:** 2026-12-16  
**Scope:** Private production release preparation for primary Android (`RMX2020`) and Linux server deployment.

## 1. Release APK Locations and Sizes

- **Target Output Directory:** `apps/mobile/android/app/build/outputs/apk/release/` (`app-arm64-v8a-release.apk`, `app-armeabi-v7a-release.apk`, `SHA256SUMS` via [scripts/release-android.sh](file:///home/prakash/Projects/Kavach/scripts/release-android.sh)).
- **Status / Observed Sizes:** Not built on this host — `java`, `gradle`, `adb`, and the owner's release keystore are not present in this environment. Per-ABI size limit remains `<= 35,000,000` bytes (`P-03`, enforced by [scripts/check-apk-size.sh](file:///home/prakash/Projects/Kavach/scripts/check-apk-size.sh)).

## 2. Backend Deployment Status

- **Prepared Artifacts (Not Running on Target Server Yet):**
  - Updated [docker-compose.yml](file:///home/prakash/Projects/Kavach/deploy/compose/docker-compose.yml) with non-root `postgres`, `redis`, one-shot `migrate` init container, `api`, and Caddy TLS `proxy` (`cap_drop: ALL`, `no-new-privileges:true`, private `kavach_internal` network for DB/Redis, read-only tile mount).
  - Updated [Caddyfile](file:///home/prakash/Projects/Kavach/deploy/proxy/Caddyfile) to require explicit `{$KAVACH_DOMAIN}` and `{$ACME_EMAIL}`.
  - Added [deploy.sh](file:///home/prakash/Projects/Kavach/deploy/compose/deploy.sh) (fails closed on missing/placeholder secrets and checks `/api/v1/health`) and [backup-db.sh](file:///home/prakash/Projects/Kavach/deploy/compose/backup-db.sh) (encrypted `pg_dump` via `openssl aes-256-cbc -pbkdf2` with 14-day rotation).
- `docker` / `docker-compose` are not installed on this host, so container startup, live DB migration, provisioning, and health verification remain pending deployment on the owner's Linux server.

## 3. Production Configuration Completed

- **Android (`apps/mobile`):** Bumped version to `1.0.0` in [app.json](file:///home/prakash/Projects/Kavach/apps/mobile/app.json) and [build.gradle](file:///home/prakash/Projects/Kavach/apps/mobile/android/app/build.gradle); replaced `signingConfig signingConfigs.debug` on release builds with owner-supplied `signingConfigs.release` (`KAVACH_RELEASE_STORE_FILE`, `KAVACH_RELEASE_STORE_PASSWORD`, `KAVACH_RELEASE_KEY_ALIAS`, `KAVACH_RELEASE_KEY_PASSWORD`) failing fast if unset; enabled R8/shrinkResources; disabled `EX_DEV_CLIENT_NETWORK_INSPECTOR` in [gradle.properties](file:///home/prakash/Projects/Kavach/apps/mobile/android/gradle.properties); removed `"Phase 1 local-only"` placeholder text and gated the dev `Map Spike` behind `__DEV__` in [App.tsx](file:///home/prakash/Projects/Kavach/apps/mobile/src/App.tsx) and [HomeDashboardScreen.tsx](file:///home/prakash/Projects/Kavach/apps/mobile/src/screens/HomeDashboardScreen.tsx); wired `EXPO_PUBLIC_API_BASE_URL` HTTPS configuration on startup.
- **Backend Env Template:** Completed [deploy/compose/.env.example](file:///home/prakash/Projects/Kavach/deploy/compose/.env.example) covering domain/ACME email, PostgreSQL/Redis passwords, Ed25519 JWT keys, one-time `PROVISIONING_SECRET_HASH` (to clear after initial provisioning), VAPID keys, optional routing endpoints, `BACKUP_ENCRYPTION_PASSPHRASE`, and `EXPO_PUBLIC_API_BASE_URL`.

## 4. Installation Guide Location

- [docs/deployment/installation-guide.md](file:///home/prakash/Projects/Kavach/docs/deployment/installation-guide.md)

## 5. Remaining Blockers Requiring Owner Input

1. **Owner Server Domain & TLS Email:** Set `KAVACH_DOMAIN`, `ACME_EMAIL`, `CORS_ORIGINS`, and `EXPO_PUBLIC_API_BASE_URL` (with DNS pointing to the Linux server on ports `80`/`443`).
2. **Owner Secrets & Keys:** Generate/provide `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `JWT_PRIVATE_KEY_PEM`, `JWT_PUBLIC_KEY_PEM`, `PROVISIONING_SECRET_HASH`, `WEB_PUSH_VAPID_*`, `BACKUP_ENCRYPTION_PASSPHRASE`, and optional tile dataset (`data/tiles/`) or traffic routing keys.
3. **Owner Android Release Keystore:** Create/provide `KAVACH_RELEASE_STORE_FILE`, `KAVACH_RELEASE_STORE_PASSWORD`, `KAVACH_RELEASE_KEY_ALIAS`, and `KAVACH_RELEASE_KEY_PASSWORD` to run `scripts/release-android.sh` in an environment with Android SDK + JDK.
4. **Target Host Execution & On-Device Verification:** Execute `deploy/compose/deploy.sh`, perform one-time account provisioning and clear `PROVISIONING_SECRET_HASH`, install the signed `arm64-v8a` APK on the physical `RMX2020`, and verify live login, pairing, location sync, and Test SOS.

## Targeted Checks Executed

- `bash -n scripts/release-android.sh deploy/compose/deploy.sh deploy/compose/backup-db.sh scripts/check-apk-size.sh` — passed.
- `pnpm --filter @kavach/mobile typecheck` — passed.
- `pnpm --filter @kavach/mobile test src/__tests__/App.test.tsx` — `1 passed, 1 total`.
- `pnpm exec eslint apps/mobile/src/App.tsx apps/mobile/src/screens/HomeDashboardScreen.tsx` — passed.
