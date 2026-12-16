# KAVACH System Architecture Overview

**PRD References:** Section 7 (Technical Architecture), Section 10 (Location Accuracy Engineering), Section 11 (Offline & Communication Failure Strategy), Addendum A.

## 1. Component Architecture

```mermaid
flowchart TB
  subgraph Android["Primary Android Device (REF-LOW)"]
    UI["React Native UI (Expo SDK 58, Hermes)\nThin UI & Config Only (<= 1 Hz when visible)"]
    Core["Kotlin Native Core (kavach-core)\nLocation, SQLite Writes, Outbox, Journey SM, ETA, Alarms, SMS, SOS, Keystore"]
    SQLite[("Local SQLite DB\nPersist-Before-Transmit")]
    UI <-->|Expo Modules API| Core
    Core <--> SQLite
  end

  subgraph Backend["Private Linux Server (Docker Compose)"]
    Proxy["Caddy Reverse Proxy (TLS)"]
    API["Fastify 5 Modular Monolith\n(/api/v1 + Zod + internal/*)"]
    PG[("PostgreSQL 17\nAuthoritative Store")]
    Redis[("Redis 7\nSSE Resume + BullMQ")]
    Proxy --> API
    API --> PG
    API --> Redis
  end

  subgraph Contact["Trusted Contact Client"]
    PWA["Vite + React PWA\nLazy MapLibre GL JS + Web Push"]
  end

  Core -->|HTTPS Batch Sync + UUIDv7| Proxy
  Core -.->|Independent Cellular Fallback| SMS["SMS Radio (SmsManager)"]
  Proxy -->|SSE /api/v1/stream + Web Push| PWA
```

## 2. Emergency SOS Persist-Before-Transmit Sequence

```mermaid
sequenceDiagram
  participant User as Primary User
  participant Core as kavach-core (Kotlin)
  participant DB as Local SQLite
  participant SMS as Android SmsManager
  participant API as Fastify /api/v1

  User->>Core: Complete SOS Hold
  Core->>DB: BEGIN TX -> Insert emergency_events + outbox + sms_queue (UUIDv7)
  DB-->>Core: COMMIT (<= 1s p95, P-10)
  Core->>Core: Capture latest/last-known fix, enter SchedulerMode.SOS, post persistent notification
  par Cellular SMS Fallback
    Core->>SMS: Hand off SMS payload (<= 3s typical, P-11)
    SMS-->>Core: Radio/Delivery Intent Status
    Core->>DB: Update sms_queue/channel status honestly (intent launch is not sent/delivered)
  and Internet Sync
    Core->>API: POST /api/v1/emergency/events (Idempotency-Key: UUIDv7)
    API-->>PWA: SSE emergency.updated (critical)
    API-->>Core: 200 OK (canonical event)
    Core->>DB: Mark outbox & emergency_events synced=1
  end
  User->>Core: Cancel (default 5s window) or Resolve
  Core->>API: POST /events/:id/cancel|resolve (idempotent terminal transition)
  API-->>PWA: SSE emergency.updated (cancelled/resolved)
```

TEST SOS uses the same durable sequence but visibly labels every local/remote/SMS payload as a drill and addresses **only** explicitly configured test recipients. It never contacts emergency services and never opens a call intent. Calling trusted contact or 112 is always a separate, explicit `ACTION_DIAL` user action in the UI; there is no automatic emergency-call path.

## 3. Non-Negotiable Architecture Rules

1. **Native core, thin UI:** Boot recovery, alarms, SMS, geofences, and background sync run in Kotlin without starting Hermes (`P-04` <= 60 MB PSS).
2. **No per-fix JS work:** Events cross to JS only when UI is visible, at <= 1 Hz.
3. **Persist before transmit:** Every emergency, SMS, journey, or escalation event is committed to SQLite before any network/radio attempt.
4. **Idempotent everything:** Client-generated UUIDv7 event IDs prevent duplicate SOS, journey completion, or SMS on retries.
5. **Honest state & monotonic time:** `SystemClock.elapsedRealtime()` for ages/intervals/timers; wall clock only for display and server sync timestamps.
