# KAVACH System Architecture Overview

**PRD References:** Section 7 (Technical Architecture), Section 10 (Location Accuracy Engineering), Section 11 (Offline & Communication Failure Strategy), Addendum A (Low-End Device Performance & Map Requirements).

## 1. Two-Participant Private Model

KAVACH serves **one primary user** (Android device) and **one authorized trusted contact** (authenticated private PWA dashboard + SMS fallback). There is no public registration, social feed, or arbitrary third-party location access.

## 2. Mobile Architecture: Native Core, Thin UI (Addendum A.3)

```text
+-------------------------------------------------------------------+
|                     PRIMARY ANDROID DEVICE                        |
|                                                                   |
|  React Native UI (Expo SDK 58, New Architecture, Hermes)          |
|  - Thin presentation & config editing only                        |
|  - Subscribes to native state at <= 1 Hz ONLY when UI is visible  |
|  - MapLibre Native (vector tiles via data sources, no RN re-render|
|    per fix)                                                       |
+---------------------------------+---------------------------------+
                                  | Expo Modules API (kavach-core)
+---------------------------------v---------------------------------+
|                    KOTLIN NATIVE CORE (kavach-core)               |
|  - Owns ALL SQLite writes (UI reads via module queries)           |
|  - FusedLocationProviderClient + Foreground Service               |
|  - Quality pipeline, movement & adaptive intervals                |
|  - Journey state machine & multi-observation arrival geofence     |
|  - ETA engine (online/cached/offline distance) & delay timers     |
|  - Emergency SOS creation, AlarmManager timers, SMS queue & radio |
|  - Background sync worker (WorkManager) + Android Keystore tokens |
|  - Monotonic elapsedRealtime for all ages/intervals/timers        |
+---------------------------------+---------------------------------+
                                  | Persist-before-transmit SQLite
                                  | (Encrypted sensitive fields /
                                  |  bounded outbox & retention caps)
```

### Non-Negotiable Mobile Rules

1. **JS Engine Dead Safety:** Boot recovery, alarm triggers, SMS send/delivery intents, geofence arrival, delay escalation, and background sync run in Kotlin without starting the Hermes JS runtime.
2. **Persist Before Transmit:** Every location fix, journey transition, escalation stage, SMS, and SOS event is committed to SQLite before any network or cellular radio call.
3. **Idempotency:** Every client-generated event uses a **UUIDv7** event ID so retries across network outages or process restarts never duplicate SOS, journey transitions, or SMS alerts.
4. **Honest State:** Display distinguishes `ACQUIRING`, `HIGH_CONFIDENCE`, `ACCEPTABLE`, `LOW_CONFIDENCE`, `STALE`, and `UNAVAILABLE`. Offline ETA is explicitly labelled approximate. SMS/call states report exact radio/intent status (`created`, `queued`, `sending`, `sent`, `delivered`, `failed`, `acknowledged`).

## 3. Backend Modular Monolith (`services/api` + `internal/*`)

- **Runtime:** Node.js LTS, Fastify 5, TypeScript strict, Zod validation.
- **Persistence & Queues:** PostgreSQL (authoritative remote state), Redis (ephemeral live state, pub/sub, BullMQ notification job queue).
- **Real-time Channel:** Server-Sent Events (`GET /api/v1/stream`) with `Last-Event-ID` resume support (Addendum A.5).
- **Single Central Authorization Policy:** Every trusted-contact read endpoint invokes `internal/auth` (`assertTrustedContactAccess`) to verify an active, non-revoked pairing and explicit permission scope.

## 4. Trusted Contact Dashboard (`apps/dashboard`)

- Vite + React + TypeScript strict installable PWA.
- Initial JS bundle kept <= 200 KB gzip (`P-15`); MapLibre GL JS is lazy-loaded (`import("maplibre-gl")`) on the map view.
- Consumes self-hosted OpenStreetMap vector tiles (PMTiles archive) with OpenStreetMap attribution and minimal style layers (<= 60).
- Receives live updates via SSE + Web Push notifications for alerts/SOS, backed by independent SMS fallback from the Android device.
