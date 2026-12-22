-- 0015_room_management_v2.sql
-- Phase 1 Room Management hardening:
--   - Monotonic room state version counter (`rooms.version`)
--   - Participant presence/disconnect grace & role-audit columns (`last_seen_at`, `role_updated_at`, `role_updated_by`, `disconnected_at`, `reconnect_grace_expires_at`)
--   - Single active host partial unique index (`uq_room_participants_one_host`)
--   - Canonical `room_events` subject/version/correlation columns
--   - Participant-targeted `room_outbox_events` columns & partial lookup index

ALTER TABLE rooms
  ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1 CHECK (version >= 1);

ALTER TABLE room_participants
  ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS role_updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS role_updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS disconnected_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reconnect_grace_expires_at TIMESTAMPTZ;

UPDATE room_participants
SET last_seen_at = COALESCE(last_seen_at, updated_at, joined_at)
WHERE left_at IS NULL
  AND last_seen_at IS NULL;

-- Normalize any hypothetical duplicate active host participant rows safely before adding unique partial index
WITH ranked_hosts AS (
  SELECT
    rp.id,
    rp.room_id,
    rp.user_id,
    r.host_user_id,
    ROW_NUMBER() OVER (
      PARTITION BY rp.room_id
      ORDER BY (rp.user_id = r.host_user_id) DESC, rp.joined_at ASC, rp.created_at ASC
    ) AS rn
  FROM room_participants rp
  JOIN rooms r ON r.id = rp.room_id
  WHERE rp.left_at IS NULL
    AND rp.role = 'host'
)
UPDATE room_participants rp
SET role = 'moderator',
    role_updated_at = COALESCE(rp.role_updated_at, now()),
    updated_at = now()
FROM ranked_hosts rh
WHERE rp.id = rh.id
  AND rh.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS uq_room_participants_one_host
  ON room_participants (room_id)
  WHERE left_at IS NULL AND role = 'host';

CREATE INDEX IF NOT EXISTS idx_room_participants_disconnect_grace
  ON room_participants (reconnect_grace_expires_at ASC)
  WHERE left_at IS NULL
    AND status IN ('pending', 'joined')
    AND reconnect_grace_expires_at IS NOT NULL;

ALTER TABLE room_events
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS room_version BIGINT,
  ADD COLUMN IF NOT EXISTS event_id TEXT;

CREATE INDEX IF NOT EXISTS idx_room_events_room_version
  ON room_events (room_id, room_version DESC)
  WHERE room_version IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_room_events_event_id
  ON room_events (event_id)
  WHERE event_id IS NOT NULL;

ALTER TABLE room_outbox_events
  ADD COLUMN IF NOT EXISTS target_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS target_identity TEXT,
  ADD COLUMN IF NOT EXISTS operation_key TEXT,
  ADD COLUMN IF NOT EXISTS max_attempts SMALLINT NOT NULL DEFAULT 5 CHECK (max_attempts >= 1);

CREATE INDEX IF NOT EXISTS idx_room_outbox_target
  ON room_outbox_events (room_id, event_type, target_user_id, target_identity)
  WHERE status = 'pending';

CREATE UNIQUE INDEX IF NOT EXISTS uq_room_outbox_operation_key
  ON room_outbox_events (operation_key)
  WHERE operation_key IS NOT NULL;
