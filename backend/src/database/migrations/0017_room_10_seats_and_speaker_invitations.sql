-- Expand each voice session to ten microphone seats, including seat zero for the host.
-- Existing seat rows and participant assignments are preserved.
ALTER TABLE spaces
  ALTER COLUMN default_max_speakers SET DEFAULT 10;

ALTER TABLE spaces
  DROP CONSTRAINT IF EXISTS spaces_default_max_speakers_check;
ALTER TABLE spaces
  ADD CONSTRAINT spaces_default_max_speakers_check
  CHECK (default_max_speakers BETWEEN 2 AND 10);

ALTER TABLE voice_sessions
  ALTER COLUMN max_speakers SET DEFAULT 10;
ALTER TABLE voice_sessions
  DROP CONSTRAINT IF EXISTS voice_sessions_max_speakers_check;
ALTER TABLE voice_sessions
  ADD CONSTRAINT voice_sessions_max_speakers_check
  CHECK (max_speakers BETWEEN 2 AND 10);

ALTER TABLE session_seats
  DROP CONSTRAINT IF EXISTS session_seats_seat_number_check;
ALTER TABLE session_seats
  ADD CONSTRAINT session_seats_seat_number_check
  CHECK (seat_number >= 0 AND seat_number < 10);

-- Keep legacy room joins on the same fixed policy while legacy clients are supported.
ALTER TABLE rooms
  ALTER COLUMN max_speakers SET DEFAULT 10;
ALTER TABLE rooms
  DROP CONSTRAINT IF EXISTS rooms_max_speakers_check;
ALTER TABLE rooms
  ADD CONSTRAINT rooms_max_speakers_check
  CHECK (max_speakers BETWEEN 2 AND 10);
ALTER TABLE room_participants
  DROP CONSTRAINT IF EXISTS room_participants_seat_index_check;
ALTER TABLE room_participants
  ADD CONSTRAINT room_participants_seat_index_check
  CHECK (seat_index IS NULL OR (seat_index >= 0 AND seat_index < 10));

-- Existing sessions gain the additional seats. Assignments in the original slots remain intact.
UPDATE spaces
SET default_max_speakers = 10,
    default_max_participants = 500
WHERE default_max_speakers <> 10 OR default_max_participants <> 500;
UPDATE voice_sessions
SET max_speakers = 10,
    max_participants = 500
WHERE max_speakers <> 10 OR max_participants <> 500;
ALTER TABLE spaces
  DROP CONSTRAINT spaces_default_max_speakers_check;
ALTER TABLE spaces
  ADD CONSTRAINT spaces_default_max_speakers_check CHECK (default_max_speakers = 10);
ALTER TABLE platform_settings
  DROP CONSTRAINT IF EXISTS platform_settings_default_max_speakers_check;
ALTER TABLE platform_settings
  ADD CONSTRAINT platform_settings_default_max_speakers_check
  CHECK (default_max_speakers BETWEEN 2 AND 10);
UPDATE platform_settings SET default_max_speakers = 10 WHERE default_max_speakers <> 10;
ALTER TABLE platform_settings
  DROP CONSTRAINT platform_settings_default_max_speakers_check;
ALTER TABLE platform_settings
  ADD CONSTRAINT platform_settings_default_max_speakers_check
  CHECK (default_max_speakers = 10);
ALTER TABLE voice_sessions
  DROP CONSTRAINT voice_sessions_max_speakers_check;
ALTER TABLE voice_sessions
  ADD CONSTRAINT voice_sessions_max_speakers_check CHECK (max_speakers = 10);
UPDATE rooms SET max_speakers = 10, max_participants = 500
WHERE max_speakers <> 10 OR max_participants <> 500;
ALTER TABLE rooms
  DROP CONSTRAINT rooms_max_speakers_check;
ALTER TABLE rooms
  ADD CONSTRAINT rooms_max_speakers_check CHECK (max_speakers = 10);

INSERT INTO session_seats (session_id, seat_number)
SELECT vs.id, seat_number
FROM voice_sessions vs
CROSS JOIN generate_series(0, 9) AS seats(seat_number)
ON CONFLICT (session_id, seat_number) DO NOTHING;
