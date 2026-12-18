-- 0014_user_platform_role.sql
-- Persist platform roles on users table so administrative role assignments and queries are authoritative.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'user';

ALTER TABLE users
  DROP CONSTRAINT IF EXISTS chk_users_role,
  ADD CONSTRAINT chk_users_role CHECK (role IN ('user', 'moderator', 'admin'));

CREATE INDEX IF NOT EXISTS idx_users_role_status ON users (role, status);
