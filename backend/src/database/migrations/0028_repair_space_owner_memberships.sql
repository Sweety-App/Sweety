-- Restore existing owner memberships, including inactive ones.
UPDATE space_members sm
SET
  role = 'OWNER',
  status = 'ACTIVE',
  left_at = NULL,
  updated_at = now()
FROM spaces s
WHERE sm.space_id = s.id
  AND sm.user_id = s.owner_user_id;

-- Insert an owner membership only if no membership row exists.
INSERT INTO space_members (space_id, user_id, role, status)
SELECT
  s.id,
  s.owner_user_id,
  'OWNER',
  'ACTIVE'
FROM spaces s
WHERE NOT EXISTS (
  SELECT 1
  FROM space_members sm
  WHERE sm.space_id = s.id
    AND sm.user_id = s.owner_user_id
);