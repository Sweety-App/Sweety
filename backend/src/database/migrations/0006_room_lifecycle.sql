-- 0006_room_lifecycle.sql
-- Support full room lifecycle statuses (created, live, ended, expired), participant capacity, and activity tracking.

ALTER TABLE rooms
  DROP CONSTRAINT IF EXISTS rooms_status_check,
  DROP CONSTRAINT IF EXISTS chk_rooms_status_timestamps;

DROP INDEX IF EXISTS uq_rooms_one_live_per_host;

ALTER TABLE rooms
  ADD COLUMN IF NOT EXISTS max_participants SMALLINT NOT NULL DEFAULT 50 CHECK (
    max_participants BETWEEN 2 AND 500
  ),
  ADD COLUMN IF NOT EXISTS activated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now();

UPDATE rooms
SET activated_at = COALESCE(activated_at, started_at),
    last_activity_at = COALESCE(last_activity_at, ended_at, started_at)
WHERE status IN ('live', 'ended');

ALTER TABLE rooms
  ADD CONSTRAINT rooms_status_check CHECK (
    status IN ('created', 'live', 'ended', 'expired')
  ),
  ADD CONSTRAINT chk_rooms_capacity_order CHECK (
    max_participants >= max_speakers
  ),
  ADD CONSTRAINT chk_rooms_status_timestamps CHECK (
    (status = 'created' AND activated_at IS NULL AND ended_at IS NULL)
    OR (status = 'live' AND activated_at IS NOT NULL AND ended_at IS NULL)
    OR (status IN ('ended', 'expired') AND ended_at IS NOT NULL)
  );

CREATE UNIQUE INDEX uq_rooms_one_active_per_host
  ON rooms (host_user_id)
  WHERE status IN ('created', 'live');

CREATE INDEX IF NOT EXISTS idx_rooms_active_activity
  ON rooms (status, last_activity_at)
  WHERE status IN ('created', 'live');
