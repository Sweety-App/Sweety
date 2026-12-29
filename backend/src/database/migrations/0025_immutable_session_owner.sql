
BEGIN;

-- Restore the original creator as the permanent session owner.
UPDATE voice_sessions
SET host_user_id = started_by_user_id,
    updated_at = now()
WHERE host_user_id IS DISTINCT FROM started_by_user_id;

-- Normalize active session participation based on seat occupancy.
-- Seated users become SPEAKER; everyone else becomes LISTENER.
UPDATE session_participants sp
SET role = CASE
      WHEN EXISTS (
        SELECT 1
        FROM session_seats ss
        WHERE ss.session_id = sp.session_id
          AND ss.occupant_user_id = sp.user_id
      ) THEN 'SPEAKER'
      ELSE 'LISTENER'
    END,
    stage_position = CASE
      WHEN EXISTS (
        SELECT 1
        FROM session_seats ss
        WHERE ss.session_id = sp.session_id
          AND ss.occupant_user_id = sp.user_id
      ) THEN 'SPEAKER'
      ELSE 'LISTENER'
    END,
    role_updated_at = now(),
    updated_at = now()
WHERE sp.left_at IS NULL
  AND sp.status IN ('PENDING', 'JOINED', 'DISCONNECTED');

-- Prevent changing the permanent owner.
CREATE OR REPLACE FUNCTION enforce_voice_session_owner_immutable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.started_by_user_id IS DISTINCT FROM OLD.started_by_user_id THEN
    RAISE EXCEPTION 'Original session owner cannot be changed';
  END IF;

  IF NEW.host_user_id IS DISTINCT FROM NEW.started_by_user_id THEN
    RAISE EXCEPTION 'Session ownership is permanent';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_voice_session_owner_immutable
ON voice_sessions;

CREATE TRIGGER trg_voice_session_owner_immutable
BEFORE INSERT OR UPDATE OF host_user_id, started_by_user_id
ON voice_sessions
FOR EACH ROW
EXECUTE FUNCTION enforce_voice_session_owner_immutable();

COMMIT;
