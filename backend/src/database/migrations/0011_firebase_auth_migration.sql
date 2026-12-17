-- Replace phone/OTP primary identity with Firebase Authentication identity & PostgreSQL user backup fields

ALTER TABLE users
  ALTER COLUMN phone_e164 DROP NOT NULL;

ALTER TABLE users
  DROP CONSTRAINT IF EXISTS chk_users_phone_e164;

ALTER TABLE users
  ADD CONSTRAINT chk_users_phone_e164
  CHECK (phone_e164 IS NULL OR phone_e164 ~ '^\+[1-9][0-9]{7,14}$');

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS firebase_uid TEXT,
  ADD COLUMN IF NOT EXISTS email TEXT,
  ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS auth_provider TEXT NOT NULL DEFAULT 'password',
  ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;

UPDATE users
  SET auth_provider = 'legacy_phone'
  WHERE firebase_uid IS NULL AND phone_e164 IS NOT NULL;

ALTER TABLE users
  DROP CONSTRAINT IF EXISTS chk_users_auth_provider;

ALTER TABLE users
  ADD CONSTRAINT chk_users_auth_provider
  CHECK (auth_provider IN ('password', 'google', 'facebook', 'legacy_phone'));

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'uq_users_firebase_uid'
  ) THEN
    ALTER TABLE users ADD CONSTRAINT uq_users_firebase_uid UNIQUE (firebase_uid);
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email_lower
  ON users (lower(email))
  WHERE email IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_users_provider_last_login
  ON users (auth_provider, last_login_at DESC NULLS LAST);

ALTER TABLE user_profiles
  ADD COLUMN IF NOT EXISTS profile_photo_url TEXT;

ALTER TABLE user_profiles
  DROP CONSTRAINT IF EXISTS chk_user_profiles_photo_url;

ALTER TABLE user_profiles
  ADD CONSTRAINT chk_user_profiles_photo_url
  CHECK (profile_photo_url IS NULL OR profile_photo_url ~ '^https?://');

DROP TABLE IF EXISTS auth_otp_challenges;
