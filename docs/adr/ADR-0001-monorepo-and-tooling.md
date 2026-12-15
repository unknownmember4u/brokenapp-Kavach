# ADR-0001: Monorepo Layout, Package Manager, and Language Tooling

- **Status:** Accepted
- **Date:** 2026-12-16
- **PRD References:** Section 7.4 (Backend Modules), Section 17 (Phase 0), Addendum A.3 #3

## Context

KAVACH consists of an Android Expo/Kotlin mobile client, a Vite React PWA dashboard, a Fastify modular monolith API, 13 internal domain modules, shared strict TypeScript packages, and Docker deployment configs. All TypeScript packages must share strict type definitions and Zod contracts without bloated dependencies.

## Decision

1. **Monorepo layout:** Follow PRD Section 7.4 exactly (`apps/mobile`, `apps/dashboard`, `services/api`, `internal/*`, `packages/*`, `deploy/*`, `docs/*`).
2. **Package manager:** `pnpm` (`12.28.0`) with `nodeLinker: hoisted` in `pnpm-workspace.yaml` so React Native Metro and Expo Android Gradle autolinking resolve dependencies predictably without symlink edge cases.
3. **TypeScript version:** Pin `typescript` to `6.0.3` (matching `expo-template-blank-typescript@58.0.39` and satisfied by `typescript-eslint@8.76.0`, whose peer dependency requires `<6.1.0`; `typescript@7.0.2` is excluded until `typescript-eslint` supports TS 7).
4. **Linting, formatting, and testing:**
   - `eslint@10.17.0` + `typescript-eslint@8.76.0` + `eslint-config-prettier@10.2.0` (`no-explicit-any: error`)
   - `prettier@3.10.3`
   - `vitest@5.1.2` for pure domain logic, Zod schemas, API contracts, and dashboard tests
   - Kotlin linting via `org.jlleitschuh.gradle.ktlint` (`15.0.0`) / `detekt` in the Android Gradle build.

## Consequences

- Strict type sharing across mobile, dashboard, and backend via `@kavach/shared-types`, `@kavach/validation`, and `@kavach/contracts`.
- `nodeLinker: hoisted` avoids pnpm store symlink issues in Android Gradle builds while keeping workspace boundaries enforced by TypeScript project references and ESLint.
