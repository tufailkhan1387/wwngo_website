-- After both parties confirm, we clear otp_cipher so the code is no longer
-- displayable. The column must allow NULL for that wipe to succeed.
ALTER TABLE handover_otp_verifications
  ALTER COLUMN otp_cipher DROP NOT NULL;
