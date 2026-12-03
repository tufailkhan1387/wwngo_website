-- Profile photo changes require Support Team approval before going live.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS pending_avatar_url VARCHAR(512);

CREATE INDEX IF NOT EXISTS idx_users_pending_avatar
  ON users (id)
  WHERE pending_avatar_url IS NOT NULL;
