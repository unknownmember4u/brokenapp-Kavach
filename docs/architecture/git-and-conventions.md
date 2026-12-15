# Git Workflow & Engineering Conventions

## 1. Branch & Commit Workflow

- **`main`**: Protected baseline branch; always passes lint, typecheck, and tests.
- **Phase branches**: `phase-<N>/<topic>` (e.g., `phase-0/foundation`).
- **Conventional Commits**: `<type>(<scope>): <summary>` where `<type>` is one of `feat`, `fix`, `docs`, `chore`, `refactor`, `test`, `build`, `ci`.
- **Small commits**: Commit logical units as each verified step passes checks.
- **Never commit**: `node_modules/`, `dist/`, `build/`, `.expo/`, generated `apps/mobile/android/` or `ios/`, `.env` files, keystores (`*.jks`, `*.keystore`), or `.apk`/`.aab` binaries.

## 2. TypeScript & JS Conventions

- `strict: true`, `noUncheckedIndexedAccess: true`, `noImplicitOverride: true`, `noImplicitReturns: true`.
- **Zero `any`**: `@typescript-eslint/no-explicit-any` is an error. Any rare unavoidable case requires an inline `eslint-disable` with written justification.
- **Formatting**: Prettier (`semi: true`, `singleQuote: false`, `trailingComma: "none"`, `printWidth: 100`).
- **Validation**: All external API payloads and environment variables are parsed through Zod schemas.
- **No Mega-Libraries**: Never add `lodash`, `moment`, `date-fns`, `turf` (direct), `react-native-reanimated`, or `react-native-worklets`. Small geometry/time utilities are hand-written and unit-tested.

## 3. Kotlin & Android Conventions

- Local native core lives in `apps/mobile/modules/kavach-core/`.
- Formatted/linted with `ktlint` (via Gradle plugin `org.jlleitschuh.gradle.ktlint` or CLI) / `detekt`.
- All durations/ages/timers use `SystemClock.elapsedRealtime()`; wall clock (`System.currentTimeMillis()`) is strictly for display and server sync timestamps alongside `serverClockSkewMs`.
- Release logs must redact tokens, phone numbers, and precise coordinates.

## 4. Definition of Done (PRD Section 21)

A feature is complete only when:

1. Functional requirements are implemented.
2. Unit tests pass (target >= 85% line coverage on pure logic).
3. Integration tests pass.
4. Failure conditions are tested (not just happy paths).
5. Security requirements are reviewed.
6. Documentation & ADRs are updated.
7. Acceptance criteria are satisfied.
8. Implementation is reviewed, committed, and has no critical regressions.
