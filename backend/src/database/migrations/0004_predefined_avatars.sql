-- 0004_predefined_avatars.sql
-- Migrate user_profiles from legacy color presets / custom object-storage keys to five predefined avatar IDs.

ALTER TABLE user_profiles
  DROP CONSTRAINT IF EXISTS user_profiles_avatar_key_check,
  DROP CONSTRAINT IF EXISTS chk_user_profiles_avatar_object_key,
  DROP COLUMN IF EXISTS avatar_object_key;

ALTER TABLE user_profiles
  RENAME COLUMN avatar_key TO avatar_id;

UPDATE user_profiles
SET avatar_id = CASE avatar_id
  WHEN 'indigo' THEN 'avatar_01'
  WHEN 'forest' THEN 'avatar_02'
  WHEN 'amber' THEN 'avatar_03'
  WHEN 'plum' THEN 'avatar_04'
  WHEN 'slate' THEN 'avatar_05'
  WHEN 'stone' THEN 'avatar_01'
  WHEN 'avatar_01' THEN 'avatar_01'
  WHEN 'avatar_02' THEN 'avatar_02'
  WHEN 'avatar_03' THEN 'avatar_03'
  WHEN 'avatar_04' THEN 'avatar_04'
  WHEN 'avatar_05' THEN 'avatar_05'
  ELSE 'avatar_01'
END;

ALTER TABLE user_profiles
  ALTER COLUMN avatar_id SET DEFAULT 'avatar_01',
  ALTER COLUMN avatar_id SET NOT NULL,
  ADD CONSTRAINT chk_user_profiles_avatar_id CHECK (
    avatar_id IN ('avatar_01', 'avatar_02', 'avatar_03', 'avatar_04', 'avatar_05')
  );
