# Phase 0 Plan: Product Foundation and Engineering Setup

**Branch:** `phase-0/foundation`  
**PRD Reference:** Section 17 (Phase 0), Section 7 (Technical Architecture), Section 8 (Database Design), Section 9 (API Design), Section 12 (Security & Privacy), Section 13 (Android Platform Constraints), Section 15 (Testing Strategy), Section 21 (Definition of Done), Addendum A.

## Objective

Establish the KAVACH modular monolith repository layout, verified dependency pins, architecture/security/API/database documentation, engineering tooling (TypeScript strict, ESLint, Prettier, Vitest, Kotlin linting), and compilable development skeletons for backend, dashboard, shared packages, and the Expo SDK 58 + Kotlin `kavach-core` Android development build.

## Tasks

1. **Repository & Git Workflow Foundation**
   - Initialize `main` with `docs/KAVACH_PRD.pdf` and `.gitignore`; create `phase-0/foundation`.
   - Record `docs/standing-instructions.md` and `docs/device-profile.md` (defaulting to `REF-LOW` until owner supplies primary device details).
   - Scaffold exact PRD Section 7.4 directory structure:
     - `apps/mobile`, `apps/dashboard`
     - `services/api`
     - `internal/{auth,devices,location,journeys,routing,eta,alerts,emergency,contacts,notifications,synchronization,audit,health}`
     - `packages/{shared-types,validation,contracts}`
     - `deploy/{compose,proxy}`
     - `docs/{architecture,adr,security,api,testing,phase-reports}`
     - `README.md`
2. **Verify External Versions & Author ADRs (`docs/adr/`)**
   - Verify current stable Expo SDK (`58.1.3`), React Native (`0.88.2`), React (`19.3.0`), `@maplibre/maplibre-react-native` (`11.5.2`), `maplibre-gl` (`6.22.0`), `fastify` (`5.12.10`), `zod` (`4.6.7`), `vite` (`8.4.4`), `typescript` (`6.0.3`), `vitest` (`5.1.2`), `eslint` (`10.17.0`), `prettier` (`3.10.3`).
   - Author ADR-0001 through ADR-0005 covering monorepo/tooling, Expo SDK + `kavach-core` native architecture, MapLibre + vector tiles, backend modular monolith + SSE + UUIDv7 idempotency, and local SQLite encryption benchmark plan.
3. **Architecture, Database, API, Security & Testing Docs**
   - `docs/architecture/overview.md` and `docs/architecture/git-and-conventions.md`
   - `docs/architecture/database-schema.md` + `services/api/migrations/0001_initial.sql` (PostgreSQL) + local SQLite schema specification
   - `docs/api/api-spec.md` covering all Section 9 `/api/v1` endpoints, SSE stream, and idempotency keys
   - `docs/security/security-model.md` and `docs/security/android-permission-matrix.md`
   - `docs/testing/test-strategy.md`
4. **Workspace Tooling & Shared Packages (`packages/*`, `internal/*`)**
   - Configure `pnpm-workspace.yaml`, `.npmrc`, `tsconfig.base.json`, `eslint.config.mjs`, `.prettierrc`, and root `package.json` scripts.
   - Implement `packages/shared-types` (domain types, UUIDv7 helper/validator, monotonic vs wall-clock types, quality/journey/emergency enums), `packages/validation` (Zod v4 schemas), and `packages/contracts` (typed API route & SSE contract definitions).
   - Scaffold all 13 `internal/*` domain modules with explicit module boundaries, central trusted-contact authorization policy in `internal/auth`, and pure unit tests.
5. **Service & App Skeletons + Development Builds**
   - `services/api`: Fastify 5 + Zod API server skeleton with `/api/v1/health` and modular route registration + unit/integration tests via `fastify.inject()`.
   - `apps/dashboard`: Vite 8 + React 19 + TypeScript strict PWA skeleton with lazy-loaded MapLibre GL JS setup; verify production bundle stays well below `P-15` (<= 200 KB gzip initial JS).
   - `apps/mobile`: Expo SDK 58 (`58.1.3`), RN `0.88.2`, New Architecture + Hermes, `@maplibre/maplibre-react-native` config plugin, `expo-dev-client`, and local Kotlin Expo module `modules/kavach-core` (Android-only native core skeleton + ktlint/Android build verification).
   - `deploy/compose/` & `deploy/proxy/`: Docker Compose (PostgreSQL, Redis, API, Caddy/Nginx reverse proxy template) and `.env.example` (no secrets).

## Risks & Mitigations

- **Android SDK / NDK / Gradle build environment:** Local `/home/unknown/Android/Sdk` currently has `platforms/android-35` and `build-tools/{34.0.0,35.0.0}`, without an NDK directory pre-installed. Expo RN 0.88 / MapLibre Native prebuild may request specific Android SDK/NDK components or Gradle downloads. _Mitigation:_ Run `npx expo prebuild --platform android` and `./gradlew assembleDebug` early; record exact missing SDK/NDK requirements or build results transparently in `phase-0.md`.
- **pnpm symlink resolution with Expo/Metro/Gradle:** Strict pnpm store can confuse Gradle autolinking. _Mitigation:_ Verify with `.npmrc` (`node-linker=hoisted` or verified autolinking) and test `expo prebuild`.
- **TypeScript 7 vs `typescript-eslint`:** `typescript@latest` is `7.0.2`, while `typescript-eslint@8.76.0` requires `<6.1.0`. _Mitigation:_ Pin `typescript@6.0.3` (which matches Expo SDK 58 template `~6.0.3`) and document in ADR-0001.
- **MapLibre RN `@turf/*` transitive dependency:** `@maplibre/maplibre-react-native@11.5.2` depends internally on four `@turf/*` micro-packages (`length`, `helpers`, `distance`, `nearest-point-on-line`). _Mitigation:_ Explicitly note this transitive dependency in ADR-0003 and ensure zero direct turf/lodash/moment dependencies in our packages.

## Test Plan (Phase 0 Exit Gate)

1. `pnpm run lint` — 0 errors across all workspaces.
2. `pnpm run format:check` — Prettier clean across repository.
3. `pnpm run typecheck` — `tsc --noEmit` strict clean across all packages, internal modules, API, dashboard, and mobile.
4. `pnpm run test` — Vitest unit & Fastify `inject()` contract/auth-policy/validation tests pass with 0 skipped tests.
5. `pnpm --filter @kavach/dashboard build` — Vite build succeeds and initial JS gzip size is measured against `P-15` (<= 200 KB).
6. `pnpm --filter @kavach/api build` — API compiles cleanly.
7. `apps/mobile` Expo prebuild (`npx expo prebuild --platform android`) + Android Gradle verification (`assembleDebug` / Kotlin compilation of `kavach-core`) and `npx expo export --platform android` Hermes bundle size check against `P-14` (<= 4 MB).
8. `docker compose -f deploy/compose/docker-compose.yml config` — validates Compose configuration cleanly.
