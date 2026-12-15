# ADR-0010: Native Android Keystore Token Storage

- **Status:** Accepted
- **Date:** 2026-12-16
- **PRD References:** Section 12.2, Addendum A.3 #1, Addendum A.5

## Context

Background location sync and emergency event upload run in Kotlin (`WorkManager` / foreground service) even when the Hermes JS engine is not running (`P-04`).

## Decision

- Store access and refresh tokens exclusively in **Android Keystore-backed native encrypted storage** owned by `kavach-core`.
- React Native JS receives only session status (authenticated/unauthenticated, userId, role), never raw refresh tokens.
- Supersedes PRD Section 7.1's mention of `Expo SecureStore` per Addendum A.5.
