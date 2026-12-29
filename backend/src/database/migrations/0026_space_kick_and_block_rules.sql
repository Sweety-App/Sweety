-- 0026_space_kick_and_block_rules.sql
-- Adds explicit permanent vs 24-hour temporary kick/block tracking on space_members.

ALTER TABLE space_members
  ADD COLUMN IF NOT EXISTS ban_is_permanent BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS ban_reason TEXT CHECK (ban_reason IS NULL OR char_length(ban_reason) <= 300),
  ADD COLUMN IF NOT EXISTS banned_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS banned_at TIMESTAMPTZ;

UPDATE space_members
SET
  ban_is_permanent = TRUE,
  banned_at = COALESCE(banned_at, updated_at, now())
WHERE status = 'BANNED'
  AND ban_expires_at IS NULL
  AND ban_is_permanent = FALSE;

ALTER TABLE space_members
  DROP CONSTRAINT IF EXISTS chk_space_members_ban_consistency;

ALTER TABLE space_members
  ADD CONSTRAINT chk_space_members_ban_consistency CHECK (
    status <> 'BANNED'
    OR (ban_is_permanent = TRUE AND ban_expires_at IS NULL)
    OR (ban_is_permanent = FALSE AND ban_expires_at IS NOT NULL)
  );

CREATE INDEX IF NOT EXISTS idx_space_members_banned_list
  ON space_members (space_id, banned_at DESC NULLS LAST, updated_at DESC)
  WHERE status = 'BANNED';
