-- Receiver NFC-2 handoff refusal (before delivery confirmation).
-- Safe additive change: new enum value + nullable columns only.

ALTER TYPE delivery_status ADD VALUE IF NOT EXISTS 'handoff_refused';

ALTER TABLE deliveries
  ADD COLUMN IF NOT EXISTS handoff_refused_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS handoff_refusal_reason VARCHAR(64),
  ADD COLUMN IF NOT EXISTS handoff_refusal_note TEXT;

CREATE INDEX IF NOT EXISTS idx_deliveries_handoff_refused_at
  ON deliveries(handoff_refused_at)
  WHERE handoff_refused_at IS NOT NULL;
