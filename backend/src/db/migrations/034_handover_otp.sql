-- Handover Verification OTP (after mutual NFC confirm, before Collected/Delivered).
-- OTP is stored hashed; cipher column is AES-GCM encrypted for authorized in-app display only.

CREATE TABLE IF NOT EXISTS handover_otp_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id UUID NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  handover_type VARCHAR(20) NOT NULL
    CHECK (handover_type IN ('collection', 'delivery')),
  nfc_checkpoint_id UUID REFERENCES nfc_checkpoints(id) ON DELETE SET NULL,
  sender_id UUID REFERENCES users(id) ON DELETE SET NULL,
  traveler_id UUID REFERENCES users(id) ON DELETE SET NULL,
  receiver_id UUID REFERENCES users(id) ON DELETE SET NULL,
  otp_hash TEXT NOT NULL,
  otp_cipher TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'verified', 'expired', 'failed')),
  party1_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  party2_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  party1_confirmed_at TIMESTAMPTZ,
  party2_confirmed_at TIMESTAMPTZ,
  attempt_count INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 5,
  expires_at TIMESTAMPTZ NOT NULL,
  nfc_verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  gps_lat DOUBLE PRECISION,
  gps_lng DOUBLE PRECISION,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_handover_otp_active
  ON handover_otp_verifications (delivery_id, handover_type)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_handover_otp_delivery
  ON handover_otp_verifications (delivery_id, handover_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_handover_otp_expires
  ON handover_otp_verifications (expires_at)
  WHERE status = 'pending';
