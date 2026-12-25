-- 0020_hybrid_auth_and_device_sessions.sql
-- Forward-only schema evolution for multi-device session management, 30-day sliding inactivity,
-- refresh-token family replay protection, and auth security audit logging.
-- Preserves all existing users, Firebase UID mappings, and active auth_sessions rows.

ALTER TABLE auth_sessions
  ADD COLUMN IF NOT EXISTS device_id TEXT NOT NULL DEFAULT ('dev-' || gen_random_uuid()::TEXT),
  ADD COLUMN IF NOT EXISTS device_name TEXT,
  ADD COLUMN IF NOT EXISTS platform TEXT NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS install_id TEXT,
  ADD COLUMN IF NOT EXISTS token_family_id UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS last_rotated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS replaced_by_session_id UUID REFERENCES auth_sessions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS revoke_reason TEXT;

UPDATE auth_sessions
SET
  device_name = COALESCE(device_name, device_label),
  last_activity_at = COALESCE(last_used_at, created_at, now()),
  token_family_id = COALESCE(token_family_id, id)
WHERE device_name IS NULL
   OR last_used_at IS NOT NULL;

ALTER TABLE auth_sessions
  DROP CONSTRAINT IF EXISTS chk_auth_sessions_platform,
  ADD CONSTRAINT chk_auth_sessions_platform CHECK (
    platform IN ('android', 'ios', 'web', 'unknown')
  );

ALTER TABLE auth_sessions
  DROP CONSTRAINT IF EXISTS chk_auth_sessions_revoke_reason,
  ADD CONSTRAINT chk_auth_sessions_revoke_reason CHECK (
    revoke_reason IS NULL OR revoke_reason IN (
      'logout',
      'logout_all',
      'device_revoked',
      'device_replaced',
      'token_reuse',
      'expired',
      'admin_action',
      'account_deleted',
      'legacy_rotated'
    )
  );

CREATE INDEX IF NOT EXISTS idx_auth_sessions_user_activity
  ON auth_sessions (user_id, last_activity_at DESC)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires_at
  ON auth_sessions (expires_at)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_auth_sessions_family
  ON auth_sessions (token_family_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_user_device_active
  ON auth_sessions (user_id, device_id)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS auth_refresh_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_family_id UUID NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  rotated_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  replaced_by_token_id UUID REFERENCES auth_refresh_tokens(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_refresh_tokens_session
  ON auth_refresh_tokens (session_id, issued_at DESC);

CREATE INDEX IF NOT EXISTS idx_auth_refresh_tokens_family
  ON auth_refresh_tokens (token_family_id, issued_at DESC);

-- Backfill existing auth_sessions into auth_refresh_tokens without invalidating existing logins
INSERT INTO auth_refresh_tokens (
  session_id,
  user_id,
  token_family_id,
  token_hash,
  issued_at,
  expires_at,
  revoked_at
)
SELECT
  id,
  user_id,
  token_family_id,
  refresh_token_hash,
  created_at,
  expires_at,
  revoked_at
FROM auth_sessions
ON CONFLICT (token_hash) DO NOTHING;

CREATE TABLE IF NOT EXISTS auth_session_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID REFERENCES auth_sessions(id) ON DELETE SET NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (
    event_type IN (
      'session_created',
      'token_refreshed',
      'token_reuse_detected',
      'session_revoked',
      'logout',
      'logout_all',
      'expired_cleaned'
    )
  ),
  device_id TEXT,
  platform TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_auth_session_events_user_created
  ON auth_session_events (user_id, created_at DESC);

