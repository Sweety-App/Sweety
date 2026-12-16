-- 0007_room_status_timestamps_flex.sql
-- Ensure default status='live' inserts remain valid alongside explicit created/live/ended/expired lifecycle timestamps.

ALTER TABLE rooms
  DROP CONSTRAINT IF EXISTS chk_rooms_status_timestamps;

ALTER TABLE rooms
  ADD CONSTRAINT chk_rooms_status_timestamps CHECK (
    (status = 'created' AND activated_at IS NULL AND ended_at IS NULL)
    OR (status = 'live' AND ended_at IS NULL)
    OR (status IN ('ended', 'expired') AND ended_at IS NOT NULL)
  );
