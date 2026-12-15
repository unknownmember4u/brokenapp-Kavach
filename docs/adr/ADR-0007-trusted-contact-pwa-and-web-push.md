# ADR-0007: Trusted Contact Client (PWA with Web Push)

- **Status:** Accepted
- **Date:** 2026-12-16
- **PRD References:** Section 2.3, Section 5.2, Addendum A.2 (`P-15`), Addendum A.5

## Context

The trusted contact needs an authenticated, installable, low-latency client to view live location, journey ETA, and emergency alerts without requiring a separate native app store distribution.

## Decision

- Build `apps/dashboard` as an installable **Progressive Web App (PWA)** using Vite 8, React 19, TypeScript strict, and `vite-plugin-pwa`.
- Lazy-load `maplibre-gl` so initial JS stays `<= 200 KB` gzip (`P-15`).
- Deliver real-time updates via SSE (`GET /api/v1/stream`) when open, and **Web Push** (`push_subscriptions`) for background emergency/delay alerts, backed by independent cellular SMS from the primary Android device.
