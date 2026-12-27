-- ============================================================================
-- Migration 0024: Independent Open Seating & Strict Seat/Role Decoupling
-- ============================================================================
-- Adds composite uniqueness guarantees on session_seats so every seat record
-- belongs to a single session slot, active occupants are uniquely bound per
-- session, and orphaned seat occupancy from ended/left participants is cleaned.

UPDATE session_seats ss
SET occupant_user_id = NULL,
    occupant_participant_id = NULL,
    released_at = COALESCE(ss.released_at, now()),
    updated_at = now()
WHERE ss.occupant_user_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM session_participants sp
    WHERE sp.session_id = ss.session_id
      AND sp.user_id = ss.occupant_user_id
      AND sp.status IN ('ACTIVE', 'DISCONNECTED')
  );

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'uq_session_seats_session_id_id'
      AND conrelid = 'session_seats'::regclass
  ) THEN
    ALTER TABLE session_seats
      ADD CONSTRAINT uq_session_seats_session_id_id UNIQUE (session_id, id);
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_session_seats_active_seat_id
  ON session_seats (session_id, id)
  WHERE occupant_user_id IS NOT NULL;
