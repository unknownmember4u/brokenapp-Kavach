# KAVACH 1.0 Installation & Release Guide

## 1. Backend Production Setup (Owner Linux Server)

1. Generate the production Ed25519 signing keys, one-time provisioning SHA-256 hash, and VAPID keys:
   ```bash
   openssl genpkey -algorithm ed25519 -out jwt_private.pem
   openssl pkey -in jwt_private.pem -pubout -out jwt_public.pem
   printf '%s' '<your-one-time-provisioning-secret>' | sha256sum
   ```
2. Copy and configure `deploy/compose/.env`:
   ```bash
   cp deploy/compose/.env.example deploy/compose/.env
   chmod 600 deploy/compose/.env
   ```
   Fill `KAVACH_DOMAIN`, `ACME_EMAIL`, `CORS_ORIGINS=https://<domain>`, `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `JWT_PRIVATE_KEY_PEM`, `JWT_PUBLIC_KEY_PEM`, `PROVISIONING_SECRET_HASH`, `WEB_PUSH_VAPID_*`, and `BACKUP_ENCRYPTION_PASSPHRASE`.
3. Place offline map tiles in `data/tiles/` (see `deploy/tiles/generate-tiles.sh` and `regions.json`).
4. Run migrations and start TLS reverse proxy, API, PostgreSQL, and Redis:
   ```bash
   bash deploy/compose/deploy.sh
   ```
5. Execute initial one-time account provisioning against `POST https://<domain>/api/v1/auth/provision`, then **disable provisioning** by clearing `PROVISIONING_SECRET_HASH=` in `deploy/compose/.env` and restarting the `api` container (`docker compose -f deploy/compose/docker-compose.yml up -d api`).
6. Schedule automated encrypted daily backups (cron root or backup user):
   ```cron
   0 2 * * * /path/to/Kavach/deploy/compose/backup-db.sh >> /var/log/kavach-backup.log 2>&1
   ```

## 2. Signed Per-ABI Android Release APKs (Owner Machine)

1. Generate your private Android keystore (never commit it):
   ```bash
   keytool -genkeypair -v -storetype PKCS12 -keystore kavach-release.p12 -alias kavach -keyalg RSA -keysize 4096 -validity 3650
   ```
2. Export signing credentials and production URL, then build per-ABI APKs (`arm64-v8a`, `armeabi-v7a`) and generate `SHA256SUMS`:
   ```bash
   export EXPO_PUBLIC_API_BASE_URL="https://<your-domain>"
   export KAVACH_RELEASE_STORE_FILE="/secure/path/kavach-release.p12"
   export KAVACH_RELEASE_STORE_PASSWORD="..."
   export KAVACH_RELEASE_KEY_ALIAS="kavach"
   export KAVACH_RELEASE_KEY_PASSWORD="..."
   bash scripts/release-android.sh
   ```

## 3. Primary Device (`RMX2020`) Installation & Configuration

1. Verify checksum and install the `arm64-v8a` APK:
   ```bash
   sha256sum -c apps/mobile/android/app/build/outputs/apk/release/SHA256SUMS --ignore-missing
   adb install -r apps/mobile/android/app/build/outputs/apk/release/app-arm64-v8a-release.apk
   ```
2. Launch KAVACH and grant required permissions step-by-step:
   - **Location:** Allow precise foreground location, then in Android Settings -> App permissions -> Location choose **Allow all the time** (`ACCESS_BACKGROUND_LOCATION`).
   - **Notifications & Alarms:** Grant notifications and allow **Alarms & reminders** (`SCHEDULE_EXACT_ALARM`) when prompted.
   - **SMS:** Grant `SEND_SMS` and select the primary SIM card for offline emergency SMS alerts (`READ_PHONE_STATE`).
3. **Realme UI / Android Battery Restrictions (`RMX2020`):**
   - Open Settings -> Battery -> App battery management -> KAVACH -> enable **Allow background activity**, **Allow auto launch**, and **Unrestricted / Don't optimize** (`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`), and disable **App Quick Freeze**.
4. **Account Sign-In & Trusted Contact Pairing:**
   - Sign in on Android with the provisioned primary account and configure trusted contact emergency SOS recipient preferences.
   - Open `https://<your-domain>` on the trusted contact's browser/PWA, sign in, and scan/enter the one-time pairing invitation code from KAVACH.
   - Confirm the pairing explicitly on the primary phone.

## 4. Initial Release Verification Checklist

- [ ] `https://<your-domain>/api/v1/health` returns `200 ok`.
- [ ] Primary login + trusted contact PWA pairing confirmation succeeds.
- [ ] Foreground notification ("KAVACH Sharing Active") appears when sharing starts and updates location sync on the dashboard.
- [ ] Emergency **Test SOS** (with configured test recipient) exercises countdown, notification, and cancellation without contacting real emergency contacts or auto-dialling `112`.
