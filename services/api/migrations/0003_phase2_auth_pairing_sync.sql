-- KAVACH Phase 2 Schema Additions: Private Provisioning, Recovery Codes,
-- Asymmetric Key Rotation Metadata, Device Replacement, Dual-Acceptance Pairing,
-- and Location Batch Sync Sequencing.

CREATE TABLE IF NOT EXISTS provisioning_state (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id = TRUE),
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  primary_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  trusted_contact_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO provisioning_state (id, is_locked)
VALUES (TRUE, FALSE)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS recovery_codes (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_recovery_codes_user_unused
  ON recovery_codes(user_id)
  WHERE used_at IS NULL;

CREATE TABLE IF NOT EXISTS jwt_signing_keys (
  kid TEXT PRIMARY KEY,
  algorithm TEXT NOT NULL DEFAULT 'EdDSA',
  public_key_pem TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  retired_at TIMESTAMPTZ
);

ALTER TABLE devices
  ADD COLUMN IF NOT EXISTS device_public_key TEXT,
  ADD COLUMN IF NOT EXISTS replaced_by_device_id UUID REFERENCES devices(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ;

-- Enforce at most one active primary Android device per user
CREATE UNIQUE INDEX IF NOT EXISTS uq_devices_one_active_android
  ON devices(user_id)
  WHERE platform = 'android' AND status = 'active';

ALTER TABLE pairing_invitations
  ADD COLUMN IF NOT EXISTS relationship TEXT NOT NULL DEFAULT 'Trusted Contact',
  ADD COLUMN IF NOT EXISTS contact_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS contact_accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS primary_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS trusted_contact_id UUID REFERENCES trusted_contacts(id) ON DELETE SET NULL;

ALTER TABLE trusted_contacts
  ADD COLUMN IF NOT EXISTS contact_accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS primary_confirmed_at TIMESTAMPTZ;

ALTER TABLE location_records
  ADD COLUMN IF NOT EXISTS client_seq BIGINT NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_location_records_received
  ON location_records(received_at DESC);

CREATE INDEX IF NOT EXISTS idx_sessions_device_active
  ON sessions(device_id)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_sessions_family
  ON sessions(family_id);
