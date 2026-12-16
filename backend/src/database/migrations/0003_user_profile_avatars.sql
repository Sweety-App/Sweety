-- 0003_user_profile_avatars.sql
-- Store object storage key for custom user avatars directly on user_profiles (single source of truth).

ALTER TABLE user_profiles
  ADD COLUMN avatar_object_key TEXT,
  ADD CONSTRAINT chk_user_profiles_avatar_object_key CHECK (
    avatar_object_key IS NULL
    OR avatar_object_key ~ '^avatars/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'
  );
