-- Track profile photo review state for Edit Profile → Admin approval.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS avatar_review_status VARCHAR(20) NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS pending_avatar_submitted_at TIMESTAMPTZ;

DO $$
BEGIN
  ALTER TABLE users
    ADD CONSTRAINT users_avatar_review_status_check
    CHECK (avatar_review_status IN ('none', 'pending', 'approved', 'rejected'));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- Existing live avatars count as approved.
UPDATE users
SET avatar_review_status = 'approved'
WHERE avatar_url IS NOT NULL
  AND pending_avatar_url IS NULL
  AND avatar_review_status = 'none';

-- Existing pending uploads stay pending.
UPDATE users
SET avatar_review_status = 'pending',
    pending_avatar_submitted_at = COALESCE(pending_avatar_submitted_at, updated_at, NOW())
WHERE pending_avatar_url IS NOT NULL
  AND avatar_review_status <> 'pending';

CREATE INDEX IF NOT EXISTS idx_users_avatar_review_pending
  ON users (pending_avatar_submitted_at DESC NULLS LAST)
  WHERE avatar_review_status = 'pending' AND pending_avatar_url IS NOT NULL;
