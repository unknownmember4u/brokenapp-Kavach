-- Phase 8: Versioned LWW user settings, destination tombstones, and overdue heartbeat alert tracking

ALTER TABLE saved_destinations
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_saved_destinations_active
  ON saved_destinations(user_id, updated_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS user_settings (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  preferred_route_mode TEXT NOT NULL DEFAULT 'driving'
    CHECK (preferred_route_mode IN ('walking', 'driving', 'transit')),
  default_geofence_radius_m INTEGER NOT NULL DEFAULT 150
    CHECK (default_geofence_radius_m BETWEEN 25 AND 1000),
  missing_heartbeat_threshold_ms INTEGER NOT NULL DEFAULT 180000,
  low_light_map BOOLEAN NOT NULL DEFAULT FALSE,
  version INTEGER NOT NULL DEFAULT 1,
  updated_seq BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS heartbeat_alerts (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_heartbeat_at TIMESTAMPTZ,
  elapsed_ms INTEGER NOT NULL,
  threshold_ms INTEGER NOT NULL,
  alerted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_heartbeat_alerts_user ON heartbeat_alerts(user_id, alerted_at DESC);
