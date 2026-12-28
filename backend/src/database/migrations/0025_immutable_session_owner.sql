BEGIN;

-- Restore the original creator as the permanent session owner.
UPDATE voice_sessions
SET host_user_id = started_by_user_id,
    updated_at = now()
WHERE host_user_id IS DISTINCT FROM started_by_user_id;

-- Any previously transferred active HOST becomes CO_HOST.
UPDATE session_participants sp
SET role = 'CO_HOST',
    role_updated_at = now(),
    updated_at = now()
FROM voice_sessions vs
WHERE sp.session_id = vs.id
  AND sp.role = 'HOST'
  AND sp.user_id <> vs.started_by_user_id
  AND sp.left_at IS NULL
  AND sp.status IN ('PENDING', 'JOINED', 'DISCONNECTED');

-- Restore the original creator's HOST role if they are currently active.
UPDATE session_participants sp
SET role = 'HOST',
    role_updated_at = now(),
    updated_at = now()
FROM voice_sessions vs
WHERE sp.session_id = vs.id
  AND sp.user_id = vs.started_by_user_id
  AND sp.left_at IS NULL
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

-- Only the original creator may ever have the HOST role.
CREATE OR REPLACE FUNCTION enforce_session_participant_owner_role()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  owner_id uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.role::text = 'HOST' THEN
    SELECT started_by_user_id
    INTO owner_id
    FROM voice_sessions
    WHERE id = OLD.session_id;

    IF OLD.user_id = owner_id
       AND (
         NEW.role::text <> 'HOST'
         OR NEW.user_id IS DISTINCT FROM owner_id
         OR NEW.session_id IS DISTINCT FROM OLD.session_id
       ) THEN
      RAISE EXCEPTION 'Permanent Owner role cannot be changed';
    END IF;
  END IF;

  SELECT started_by_user_id
  INTO owner_id
  FROM voice_sessions
  WHERE id = NEW.session_id;

  IF NEW.role::text = 'HOST'
     AND NEW.user_id IS DISTINCT FROM owner_id THEN
    RAISE EXCEPTION 'Only the original session owner can have HOST role';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_session_participant_owner_role
ON session_participants;

CREATE TRIGGER trg_session_participant_owner_role
BEFORE INSERT OR UPDATE OF session_id, user_id, role
ON session_participants
FOR EACH ROW
EXECUTE FUNCTION enforce_session_participant_owner_role();

COMMIT;
