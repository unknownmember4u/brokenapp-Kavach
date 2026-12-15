# ADR-0012: PostgreSQL Migration Tool (Thin SQL-First Runner)

- **Status:** Accepted
- **Date:** 2026-12-16
- **PRD References:** Section 8.1, Standing Rule 10 (Lean)

## Context

KAVACH requires deterministic, idempotent PostgreSQL schema migrations without heavy ORM/CLI dependencies.

## Decision

- Use a thin, SQL-first migration runner (`services/api/src/migrate.ts`) backed by `pg@8.23.1` and numbered SQL files in `services/api/migrations/*.sql`.
- Track applied migrations in `schema_migrations (filename, sha256, applied_at)` inside transactions, rejecting checksum drift and skipping already-applied files idempotently.
