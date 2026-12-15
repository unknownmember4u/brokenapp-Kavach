-- KAVACH PostgreSQL Initial Schema (PRD Section 8.1)
-- Revision 1.1

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  display_name TEXT NOT NULL,
  phone_number TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('primary', 'trusted_contact')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS devices (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_name TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('android', 'web')),
  push_token TEXT,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'replaced'))
);

CREATE INDEX IF NOT EXISTS idx_devices_user_status ON devices(user_id, status);

CREATE TABLE IF NOT EXISTS refresh_sessions (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id UUID REFERENCES devices(id) ON DELETE CASCADE,
  family_id UUID NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS trusted_contacts (
  id UUID PRIMARY KEY,
  primary_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contact_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  relationship TEXT NOT NULL,
  permission_scope JSONB NOT NULL,
  invitation_code_hash TEXT,
  invitation_expires_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'revoked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enforce single active trusted contact per primary user
CREATE UNIQUE INDEX IF NOT EXISTS uq_trusted_contacts_one_active
  ON trusted_contacts(primary_user_id)
  WHERE status = 'active' AND revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS location_records (
  id UUID PRIMARY KEY,
  device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  latitude DOUBLE PRECISION NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude DOUBLE PRECISION NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  accuracy DOUBLE PRECISION NOT NULL CHECK (accuracy >= 0),
  altitude DOUBLE PRECISION,
  speed DOUBLE PRECISION CHECK (speed IS NULL OR speed >= 0),
  bearing DOUBLE PRECISION CHECK (bearing IS NULL OR (bearing >= 0 AND bearing <= 360)),
  provider TEXT NOT NULL,
  is_mock BOOLEAN NOT NULL DEFAULT FALSE,
  battery_level INTEGER NOT NULL CHECK (battery_level BETWEEN 0 AND 100),
  network_status TEXT NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_location_records_device_recorded
  ON location_records(device_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS saved_destinations (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  address TEXT,
  latitude DOUBLE PRECISION NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude DOUBLE PRECISION NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  geofence_radius_m INTEGER NOT NULL DEFAULT 100 CHECK (geofence_radius_m BETWEEN 25 AND 1000),
  preferred_route_mode TEXT NOT NULL DEFAULT 'driving',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS journeys (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  destination_id UUID REFERENCES saved_destinations(id) ON DELETE SET NULL,
  destination_name TEXT NOT NULL,
  destination_latitude DOUBLE PRECISION NOT NULL,
  destination_longitude DOUBLE PRECISION NOT NULL,
  geofence_radius_m INTEGER NOT NULL DEFAULT 100,
  origin_latitude DOUBLE PRECISION NOT NULL,
  origin_longitude DOUBLE PRECISION NOT NULL,
  current_eta TIMESTAMPTZ NOT NULL,
  initial_eta TIMESTAMPTZ NOT NULL,
  routing_source TEXT NOT NULL,
  eta_is_offline BOOLEAN NOT NULL,
  state TEXT NOT NULL CHECK (
    state IN ('draft', 'active', 'in_progress', 'delayed', 'arrived', 'cancelled', 'expired', 'interrupted')
  ),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_journeys_user_state ON journeys(user_id, state);

CREATE TABLE IF NOT EXISTS journey_events (
  id UUID PRIMARY KEY,
  journey_id UUID NOT NULL REFERENCES journeys(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  event_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS emergency_events (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  journey_id UUID REFERENCES journeys(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (
    event_type IN ('sos', 'delay_escalation', 'battery_critical', 'sensor_unavailable')
  ),
  location_record_id UUID REFERENCES location_records(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'acknowledged', 'cancelled', 'resolved')),
  activated_at TIMESTAMPTZ NOT NULL,
  acknowledged_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_emergency_events_user_activated
  ON emergency_events(user_id, activated_at DESC);

CREATE TABLE IF NOT EXISTS notification_events (
  id UUID PRIMARY KEY,
  emergency_event_id UUID NOT NULL REFERENCES emergency_events(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('sms', 'web_push', 'sse')),
  recipient TEXT NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('created', 'queued', 'sending', 'sent', 'delivered', 'failed', 'acknowledged')
  ),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_attempt_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS device_health (
  id UUID PRIMARY KEY,
  device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  battery_level INTEGER NOT NULL CHECK (battery_level BETWEEN 0 AND 100),
  charging_status BOOLEAN NOT NULL,
  gps_status TEXT NOT NULL,
  network_status TEXT NOT NULL,
  permission_status JSONB NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_device_health_device_recorded
  ON device_health(device_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS audit_events (
  id UUID PRIMARY KEY,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_audit_events_timestamp ON audit_events(timestamp DESC);

