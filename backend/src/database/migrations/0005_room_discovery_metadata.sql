-- 0005_room_discovery_metadata.sql
-- Add public visibility flag and optional language metadata to rooms for Discover and Search.

ALTER TABLE rooms
  ADD COLUMN IF NOT EXISTS is_public BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS language TEXT CHECK (
    language IS NULL OR char_length(btrim(language)) BETWEEN 2 AND 32
  );

CREATE INDEX IF NOT EXISTS idx_rooms_live_public_feed
  ON rooms (category, started_at DESC, id DESC)
  WHERE status = 'live' AND is_public = TRUE;
