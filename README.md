# KAVACH (कवच)

> **"दूर रहकर भी, साथ।"** · _Presence Beyond Distance._

Private, offline-first personal safety and location intelligence platform for Android, built around one primary user and one authorized trusted contact.

## Repository Layout (PRD Section 7.4)

- `apps/mobile/` — React Native + Expo SDK 58 (development builds, New Architecture, Hermes) + local Kotlin Expo module (`modules/kavach-core`) + MapLibre Native
- `apps/dashboard/` — Trusted contact private web dashboard (Vite + React + TypeScript strict + MapLibre GL JS + PWA)
- `services/api/` — Node.js + Fastify + TypeScript strict modular monolith entrypoint
- `internal/` — Domain modules (`auth`, `devices`, `location`, `journeys`, `routing`, `eta`, `alerts`, `emergency`, `contacts`, `notifications`, `synchronization`, `audit`, `health`)
- `packages/` — Shared strict TypeScript packages (`shared-types`, `validation`, `contracts`)
- `deploy/` — Docker Compose and TLS reverse proxy configuration (`compose/`, `proxy/`)
- `docs/` — PRD (`KAVACH_PRD.pdf`), ADRs (`adr/`), architecture (`architecture/`), API spec (`api/`), security (`security/`), testing (`testing/`), and phase reports (`phase-reports/`)

## Engineering Commands

```bash
pnpm install
pnpm run lint
pnpm run format:check
pnpm run typecheck
pnpm run test
pnpm run build
```

## Source of Truth

- [Product Requirements Document (v1.1 + Addendum A)](./docs/KAVACH_PRD.pdf)
- [Standing Instructions](./docs/standing-instructions.md)
- [Reference Device Profile](./docs/device-profile.md)
