-- 0009_livekit_opaque_identities.sql
-- Store opaque per-room LiveKit participant identities (`lk_...`) so internal user UUIDs
-- are never exposed in LiveKit RTC tokens, SFU participant state, or webhook identities.

ALTER TABLE room_participants
  ADD COLUMN IF NOT EXISTS livekit_identity TEXT;

UPDATE room_participants
SET livekit_identity = COALESCE(
  livekit_identity,
  'lk_' || replace(gen_random_uuid()::text, '-', '')
)
WHERE livekit_identity IS NULL;

ALTER TABLE room_participants
  ALTER COLUMN livekit_identity SET NOT NULL,
  ALTER COLUMN livekit_identity SET DEFAULT ('lk_' || replace(gen_random_uuid()::text, '-', ''));

CREATE UNIQUE INDEX IF NOT EXISTS uq_room_participants_room_lk_identity
  ON room_participants (room_id, livekit_identity);

CREATE INDEX IF NOT EXISTS idx_room_participants_lk_identity_active
  ON room_participants (room_id, livekit_identity)
  WHERE left_at IS NULL;
