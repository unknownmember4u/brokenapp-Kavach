# ADR-0004: Fastify Modular Monolith, Zod Contracts, and SSE Live Updates

- **Status:** Accepted
- **Date:** 2026-12-16
- **PRD References:** Section 7.1–7.4, Section 9, Addendum A.5

## Context

KAVACH is a private two-participant system (one primary user, one trusted contact). Microservices add unnecessary operational complexity and latency on a single Linux server. Live updates to the trusted contact dashboard must recover cleanly from mobile/browser network drops.

## Decision

1. **Backend Stack (verified npm versions 2026-12-16):**
   - `fastify@5.12.10` with `@fastify/cors@11.4.3`, `@fastify/helmet@13.2.1`, `@fastify/rate-limit@11.3.0`.
   - `zod@4.6.7` shared via `@kavach/validation` and `@kavach/contracts` for strict request/response validation.
   - `pg@8.23.1` (PostgreSQL), `ioredis@6.2.0` (Redis), `bullmq@6.7.14` (notification job queue), `argon2@0.45.3` (Argon2id password hashing).
2. **Modular Monolith Boundaries:**
   - `services/api` wires HTTP/SSE routes, middleware, and worker lifecycle.
   - Domain logic lives in the 13 `internal/*` packages from PRD Section 7.4.
   - Every trusted-contact read endpoint routes through `internal/auth`'s single central policy function `assertTrustedContactAccess`.
3. **Real-Time Channel:**
   - Server-Sent Events (`GET /api/v1/stream`) is the default real-time channel (Addendum A.5), supporting `Last-Event-ID` resume from a bounded Redis stream/buffer. WebSocket will only be added if a measured need arises.
4. **Idempotency:**
   - Client-generated UUIDv7 IDs key location inserts, journey events, emergency events, and notification dispatches.

## Consequences

- Single deployable API service + worker process in Docker Compose, keeping operational overhead low.
- Shared Zod contracts catch mobile/dashboard/backend schema drift at compile and test time.
