# ADR-0009: Reverse Proxy and Notification Job Queue

- **Status:** Accepted
- **Date:** 2026-12-16
- **PRD References:** Section 7.1, Section 7.4, Addendum A.5

## Context

KAVACH runs on a single private Linux server with TLS termination, SSE streaming, and asynchronous Web Push / notification dispatch.

## Decision

1. **Reverse Proxy:** **Caddy 2** (`caddy:2-alpine` in `deploy/compose/docker-compose.yml`) for automatic TLS certificates and SSE-friendly `flush_interval -1` proxying.
2. **Job Queue:** **BullMQ** backed by **Redis 7** (`appendonly yes`) for reliable, retryable Web Push and notification dispatch decoupled from HTTP ingest latency (`P-17` <= 100 ms p95).
