-- Phase 7: versioned emergency lifecycle, observed delivery channels and audit timeline.
ALTER TABLE emergency_events
  ADD COLUMN IF NOT EXISTS test_mode BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_emergency_events_history_retention
  ON emergency_events(activated_at DESC);
CREATE INDEX IF NOT EXISTS idx_emergency_events_active
  ON emergency_events(user_id, activated_at DESC)
  WHERE status IN ('active', 'acknowledged');

CREATE TABLE IF NOT EXISTS emergency_event_channels (
  id UUID PRIMARY KEY,
  emergency_event_id UUID NOT NULL REFERENCES emergency_events(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('sms', 'web_push', 'sse')),
  recipient TEXT NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('created', 'queued', 'sending', 'sent', 'delivered', 'failed', 'acknowledged')
  ),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  failure_reason TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (emergency_event_id, channel, recipient)
);
CREATE INDEX IF NOT EXISTS idx_emergency_channels_event
  ON emergency_event_channels(emergency_event_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS emergency_event_timeline (
  id UUID PRIMARY KEY,
  emergency_event_id UUID NOT NULL REFERENCES emergency_events(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (emergency_event_id, id)
);
CREATE INDEX IF NOT EXISTS idx_emergency_timeline_event
  ON emergency_event_timeline(emergency_event_id, created_at ASC);

COMMENT ON TABLE emergency_events IS
  'Emergency event history retained for at least 90 days; clients must not evict unsynced local events.';
COMMENT ON TABLE emergency_event_channels IS
  'Observed per-channel states only. sent is provider/radio handoff; delivered requires positive delivery evidence.';
COMMENT ON TABLE emergency_event_timeline IS
  'Append-only emergency lifecycle and channel transition history.';
