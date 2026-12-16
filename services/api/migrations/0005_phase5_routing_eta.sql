-- Phase 5: Routing cache provenance/geometry and live ETA metadata on journeys

ALTER TABLE route_cache
  ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'driving'
    CHECK (mode IN ('walking', 'driving', 'transit')),
  ADD COLUMN IF NOT EXISTS routing_source TEXT NOT NULL DEFAULT 'cached_route',
  ADD COLUMN IF NOT EXISTS traffic_aware BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS confidence TEXT NOT NULL DEFAULT 'medium'
    CHECK (confidence IN ('high', 'medium', 'low')),
  ADD COLUMN IF NOT EXISTS geometry_json JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS idx_route_cache_expires ON route_cache(expires_at);

ALTER TABLE journeys
  ADD COLUMN IF NOT EXISTS traffic_aware BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS confidence TEXT NOT NULL DEFAULT 'low'
    CHECK (confidence IN ('high', 'medium', 'low')),
  ADD COLUMN IF NOT EXISTS distance_remaining_m DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS route_geometry_json JSONB,
  ADD COLUMN IF NOT EXISTS eta_calculated_at TIMESTAMPTZ;
