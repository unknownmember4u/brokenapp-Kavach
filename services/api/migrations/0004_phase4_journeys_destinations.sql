-- Phase 4: Saved destinations categories/defaults, journey route mode/updated_at, geocoding cache

ALTER TABLE saved_destinations
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'custom'
    CHECK (category IN ('home', 'college', 'work', 'custom')),
  ADD COLUMN IF NOT EXISTS is_default BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_saved_destinations_user_updated
  ON saved_destinations(user_id, is_default DESC, updated_at DESC);

ALTER TABLE journeys
  ADD COLUMN IF NOT EXISTS preferred_route_mode TEXT NOT NULL DEFAULT 'driving'
    CHECK (preferred_route_mode IN ('walking', 'driving', 'transit')),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE UNIQUE INDEX IF NOT EXISTS uq_journeys_one_active_per_user
  ON journeys(user_id)
  WHERE state IN ('active', 'in_progress', 'delayed', 'interrupted');

CREATE TABLE IF NOT EXISTS geocode_cache (
  query_key TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  attribution TEXT NOT NULL,
  results_json JSONB NOT NULL,
  cached_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_geocode_cache_expires ON geocode_cache(expires_at);
