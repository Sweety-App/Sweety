-- Normalize permanent space authority and session participation roles.
-- Existing memberships, sessions and ownership rows are retained.

-- Space ownership remains anchored to spaces.owner_user_id. Legacy moderators
-- become administrators so existing moderation access is not silently lost.
UPDATE space_members sm
SET role = 'ADMIN', updated_at = now()
FROM spaces s
WHERE sm.space_id = s.id AND sm.role IN ('MODERATOR', 'OWNER')
  AND sm.user_id <> s.owner_user_id;
UPDATE space_members sm
SET role = 'OWNER', updated_at = now()
FROM spaces s
WHERE sm.space_id = s.id AND sm.user_id = s.owner_user_id;
INSERT INTO space_members (space_id, user_id, role, status)
SELECT s.id, s.owner_user_id, 'OWNER', 'ACTIVE'
FROM spaces s
WHERE NOT EXISTS (
  SELECT 1 FROM space_members sm
  WHERE sm.space_id = s.id AND sm.user_id = s.owner_user_id AND sm.status = 'ACTIVE'
);
ALTER TABLE space_members DROP CONSTRAINT IF EXISTS space_members_role_check;
ALTER TABLE space_members DROP CONSTRAINT IF EXISTS chk_space_members_role;
ALTER TABLE space_members ADD CONSTRAINT chk_space_members_role
  CHECK (role IN ('OWNER', 'ADMIN', 'MEMBER', 'GUEST'));

-- Keep management_role as a compatibility projection for existing APIs, but
-- store only permanent owner/admin authority (MEMBER means no management role).
ALTER TABLE session_participants DROP CONSTRAINT IF EXISTS chk_session_participants_management_role;
UPDATE session_participants sp
SET management_role = CASE
  WHEN EXISTS (SELECT 1 FROM spaces s WHERE s.id = sp.space_id AND s.owner_user_id = sp.user_id) THEN 'OWNER'
  WHEN EXISTS (SELECT 1 FROM space_members sm WHERE sm.space_id = sp.space_id AND sm.user_id = sp.user_id AND sm.role = 'ADMIN' AND sm.status = 'ACTIVE') THEN 'ADMIN'
  ELSE 'MEMBER'
END;
UPDATE session_participants sp
SET role = CASE WHEN EXISTS (
  SELECT 1 FROM session_seats ss
  WHERE ss.session_id = sp.session_id AND ss.occupant_user_id = sp.user_id
) THEN 'SPEAKER' ELSE 'LISTENER' END,
stage_position = CASE WHEN EXISTS (
  SELECT 1 FROM session_seats ss
  WHERE ss.session_id = sp.session_id AND ss.occupant_user_id = sp.user_id
) THEN 'SPEAKER' ELSE 'LISTENER' END
WHERE sp.left_at IS NULL AND sp.status IN ('PENDING', 'JOINED', 'DISCONNECTED');
UPDATE session_participants SET role = 'LISTENER', stage_position = 'LISTENER'
WHERE left_at IS NOT NULL OR status IN ('LEFT', 'REMOVED', 'ENDED');

ALTER TABLE session_participants DROP CONSTRAINT IF EXISTS chk_session_participants_role;
ALTER TABLE session_participants DROP CONSTRAINT IF EXISTS session_participants_role_check;
ALTER TABLE session_participants ADD CONSTRAINT chk_session_participants_role
  CHECK (role IN ('LISTENER', 'SPEAKER'));
ALTER TABLE session_participants ADD CONSTRAINT chk_session_participants_management_role
  CHECK (management_role IN ('OWNER', 'ADMIN', 'MEMBER'));
-- Retain the legacy JSON column for one compatibility window because existing
-- session serializers still select it. It is no longer used to authorize audio.

-- Seat rows cannot outlive active session participation.
UPDATE session_seats ss SET occupant_user_id = NULL, occupant_participant_id = NULL,
  released_at = COALESCE(released_at, now()), updated_at = now()
WHERE occupant_user_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM session_participants sp
  WHERE sp.session_id = ss.session_id AND sp.user_id = ss.occupant_user_id
    AND sp.left_at IS NULL AND sp.status IN ('JOINED', 'DISCONNECTED')
);

DROP TRIGGER IF EXISTS trg_session_participants_max_hosts ON session_participants;
DROP FUNCTION IF EXISTS enforce_session_max_hosts();
DROP INDEX IF EXISTS uq_session_participants_one_host;
DROP TRIGGER IF EXISTS trg_session_participant_owner_role ON session_participants;
DROP FUNCTION IF EXISTS enforce_session_participant_owner_role();
CREATE INDEX IF NOT EXISTS idx_session_participants_active_presence
  ON session_participants (session_id, status, last_seen_at)
  WHERE left_at IS NULL AND status IN ('JOINED', 'DISCONNECTED');
