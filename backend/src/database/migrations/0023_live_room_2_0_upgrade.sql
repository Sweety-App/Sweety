-- 0023_live_room_2_0_upgrade.sql
-- Tweo Live Room 2.0 Upgrade:
-- 1. Atomic database-backed public Profile IDs (`YYHHUUUUU`) & permanent Space IDs (`28OOMMUUU`)
-- 2. Separated management authority (`management_role`) and stage position (`stage_position`)
-- 3. Granular Co-host chat moderation permissions & session-scoped Clear Room Chat state
-- 4. Independent `space_followers` relationship separated from `space_members`
-- Strictly additive & idempotent; preserves all existing UUID primary keys and data.

-- =============================================================================
-- 1. Atomic Public ID Bucket Allocator + DB Trigger Helpers
-- =============================================================================
CREATE TABLE IF NOT EXISTS public_id_allocators (
  scope TEXT NOT NULL CHECK (scope IN ('profile', 'space')),
  bucket_key TEXT NOT NULL,
  next_seq INTEGER NOT NULL DEFAULT 0 CHECK (next_seq >= 0),
  stride INTEGER NOT NULL CHECK (stride > 0),
  seed INTEGER NOT NULL CHECK (seed >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, bucket_key)
);

CREATE OR REPLACE FUNCTION allocate_public_profile_id_for_bucket(p_bucket TEXT)
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  v_seq INTEGER;
  v_stride INTEGER := 73129;
  v_seed INTEGER := floor(random() * 100000)::INTEGER;
  v_suffix TEXT;
  v_candidate TEXT;
  v_exists BOOLEAN;
BEGIN
  INSERT INTO public_id_allocators (scope, bucket_key, next_seq, stride, seed)
  VALUES ('profile', p_bucket, 0, v_stride, v_seed)
  ON CONFLICT (scope, bucket_key) DO NOTHING;

  LOOP
    UPDATE public_id_allocators
    SET next_seq = next_seq + 1
    WHERE scope = 'profile' AND bucket_key = p_bucket
    RETURNING next_seq - 1, stride, seed INTO v_seq, v_stride, v_seed;

    IF v_seq >= 100000 THEN
      RAISE EXCEPTION 'Public profile ID capacity (100000) exhausted for UTC hour bucket %', p_bucket
        USING ERRCODE = 'P0001';
    END IF;

    v_suffix := LPAD((((v_seq::BIGINT * v_stride + v_seed) % 100000)::INT)::TEXT, 5, '0');
    v_candidate := p_bucket || v_suffix;

    SELECT EXISTS (
      SELECT 1 FROM users WHERE public_profile_id = v_candidate
    ) INTO v_exists;

    IF NOT v_exists THEN
      RETURN v_candidate;
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION trg_fn_users_assign_public_profile_id()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.public_profile_id IS NULL THEN
    NEW.public_profile_id := allocate_public_profile_id_for_bucket(
      to_char(COALESCE(NEW.created_at, now()) AT TIME ZONE 'UTC', 'YYHH24')
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION allocate_public_space_id_for_owner(
  p_owner_user_id UUID,
  p_created_at TIMESTAMPTZ
)
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  v_owner_profile_id TEXT;
  v_oo TEXT;
  v_mm TEXT;
  v_bucket TEXT;
  v_seq INTEGER;
  v_stride INTEGER := 613;
  v_seed INTEGER := floor(random() * 1000)::INTEGER;
  v_suffix TEXT;
  v_candidate TEXT;
  v_exists BOOLEAN;
BEGIN
  SELECT public_profile_id INTO v_owner_profile_id
  FROM users
  WHERE id = p_owner_user_id
  FOR UPDATE;

  IF v_owner_profile_id IS NULL THEN
    RETURN NULL;
  END IF;

  v_oo := RIGHT(v_owner_profile_id, 2);
  v_mm := to_char(COALESCE(p_created_at, now()) AT TIME ZONE 'UTC', 'MI');
  v_bucket := '28' || v_oo || v_mm;

  INSERT INTO public_id_allocators (scope, bucket_key, next_seq, stride, seed)
  VALUES ('space', v_bucket, 0, v_stride, v_seed)
  ON CONFLICT (scope, bucket_key) DO NOTHING;

  LOOP
    UPDATE public_id_allocators
    SET next_seq = next_seq + 1
    WHERE scope = 'space' AND bucket_key = v_bucket
    RETURNING next_seq - 1, stride, seed INTO v_seq, v_stride, v_seed;

    IF v_seq >= 1000 THEN
      RAISE EXCEPTION 'Public space ID capacity (1000) exhausted for prefix bucket %', v_bucket
        USING ERRCODE = 'P0001';
    END IF;

    v_suffix := LPAD((((v_seq::BIGINT * v_stride + v_seed) % 1000)::INT)::TEXT, 3, '0');
    v_candidate := v_bucket || v_suffix;

    SELECT EXISTS (
      SELECT 1 FROM spaces WHERE public_space_id = v_candidate
    ) INTO v_exists;

    IF NOT v_exists THEN
      RETURN v_candidate;
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION trg_fn_spaces_assign_public_space_id()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.public_space_id IS NULL THEN
    NEW.public_space_id := allocate_public_space_id_for_owner(NEW.owner_user_id, NEW.created_at);
  END IF;
  RETURN NEW;
END;
$$;

-- =============================================================================
-- 2. Permanent Public Profile ID (`YYHHUUUUU` UTC)
-- =============================================================================
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS public_profile_id TEXT;

UPDATE users u
SET public_profile_id = allocate_public_profile_id_for_bucket(
  to_char(COALESCE(u.created_at, now()) AT TIME ZONE 'UTC', 'YYHH24')
)
WHERE u.public_profile_id IS NULL;

ALTER TABLE users
  ALTER COLUMN public_profile_id SET NOT NULL;

ALTER TABLE users
  DROP CONSTRAINT IF EXISTS chk_users_public_profile_id_format,
  ADD CONSTRAINT chk_users_public_profile_id_format CHECK (public_profile_id ~ '^[0-9]{9}$');

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_public_profile_id
  ON users (public_profile_id);

DROP TRIGGER IF EXISTS trg_users_assign_public_profile_id ON users;
CREATE TRIGGER trg_users_assign_public_profile_id
  BEFORE INSERT ON users
  FOR EACH ROW
  EXECUTE FUNCTION trg_fn_users_assign_public_profile_id();

-- =============================================================================
-- 3. Permanent Public Space ID (`28OOMMUUU` UTC)
-- =============================================================================
ALTER TABLE spaces
  ADD COLUMN IF NOT EXISTS public_space_id TEXT;

UPDATE spaces s
SET public_space_id = allocate_public_space_id_for_owner(s.owner_user_id, s.created_at)
WHERE s.public_space_id IS NULL;

ALTER TABLE spaces
  ALTER COLUMN public_space_id SET NOT NULL;

ALTER TABLE spaces
  DROP CONSTRAINT IF EXISTS chk_spaces_public_space_id_format,
  ADD CONSTRAINT chk_spaces_public_space_id_format CHECK (public_space_id ~ '^28[0-9]{7}$');

CREATE UNIQUE INDEX IF NOT EXISTS uq_spaces_public_space_id
  ON spaces (public_space_id);

DROP TRIGGER IF EXISTS trg_spaces_assign_public_space_id ON spaces;
CREATE TRIGGER trg_spaces_assign_public_space_id
  BEFORE INSERT ON spaces
  FOR EACH ROW
  EXECUTE FUNCTION trg_fn_spaces_assign_public_space_id();

-- =============================================================================
-- 4. Separation of Management Authority & Stage Position
-- =============================================================================
ALTER TABLE session_participants
  ADD COLUMN IF NOT EXISTS management_role TEXT NOT NULL DEFAULT 'MEMBER',
  ADD COLUMN IF NOT EXISTS stage_position TEXT NOT NULL DEFAULT 'LISTENER',
  ADD COLUMN IF NOT EXISTS co_host_permissions JSONB NOT NULL DEFAULT '{"canClearChat":false}'::jsonb;

ALTER TABLE session_participants
  DROP CONSTRAINT IF EXISTS chk_session_participants_management_role,
  ADD CONSTRAINT chk_session_participants_management_role CHECK (
    management_role IN ('HOST', 'CO_HOST', 'MODERATOR', 'MEMBER')
  );

ALTER TABLE session_participants
  DROP CONSTRAINT IF EXISTS chk_session_participants_stage_position,
  ADD CONSTRAINT chk_session_participants_stage_position CHECK (
    stage_position IN ('SPEAKER', 'LISTENER')
  );

UPDATE session_participants sp
SET
  management_role = CASE
    WHEN sp.role IN ('HOST', 'CO_HOST', 'MODERATOR') THEN sp.role
    ELSE 'MEMBER'
  END,
  stage_position = CASE
    WHEN sp.role IN ('HOST', 'CO_HOST', 'MODERATOR', 'SPEAKER')
      OR EXISTS (
        SELECT 1
        FROM session_seats ss
        WHERE ss.session_id = sp.session_id
          AND ss.occupant_user_id = sp.user_id
      )
      THEN 'SPEAKER'
    ELSE 'LISTENER'
  END;

DROP INDEX IF EXISTS uq_session_participants_one_host;
CREATE UNIQUE INDEX IF NOT EXISTS uq_session_participants_one_host
  ON session_participants (session_id)
  WHERE left_at IS NULL AND management_role = 'HOST';

CREATE INDEX IF NOT EXISTS idx_session_participants_stage
  ON session_participants (session_id, stage_position, management_role, joined_at ASC)
  WHERE left_at IS NULL;

CREATE OR REPLACE FUNCTION enforce_session_max_hosts()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  active_host_count INTEGER;
BEGIN
  IF NEW.left_at IS NULL
     AND NEW.status IN ('PENDING', 'JOINED', 'DISCONNECTED')
     AND (
       NEW.management_role IN ('HOST', 'CO_HOST')
       OR NEW.role IN ('HOST', 'CO_HOST')
     ) THEN
    SELECT COUNT(*)::INT
    INTO active_host_count
    FROM session_participants
    WHERE session_id = NEW.session_id
      AND id <> NEW.id
      AND left_at IS NULL
      AND status IN ('PENDING', 'JOINED', 'DISCONNECTED')
      AND (
        management_role IN ('HOST', 'CO_HOST')
        OR role IN ('HOST', 'CO_HOST')
      );

    IF active_host_count >= 4 THEN
      RAISE EXCEPTION 'Maximum four concurrent hosts per voice session exceeded'
        USING ERRCODE = '23514', CONSTRAINT = 'chk_session_max_four_hosts';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_session_participants_max_hosts ON session_participants;
CREATE TRIGGER trg_session_participants_max_hosts
  BEFORE INSERT OR UPDATE OF management_role, role, status, left_at
  ON session_participants
  FOR EACH ROW
  EXECUTE FUNCTION enforce_session_max_hosts();

-- =============================================================================
-- 5. Session-Scoped Clear Room Chat Boundary
-- =============================================================================
ALTER TABLE voice_sessions
  ADD COLUMN IF NOT EXISTS chat_clear_version INTEGER NOT NULL DEFAULT 0 CHECK (chat_clear_version >= 0),
  ADD COLUMN IF NOT EXISTS chat_cleared_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS chat_cleared_by UUID REFERENCES users(id) ON DELETE SET NULL;

-- =============================================================================
-- 6. Independent Permanent Space Following (`space_followers`)
-- =============================================================================
CREATE TABLE IF NOT EXISTS space_followers (
  space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_space_followers_space_created
  ON space_followers (space_id, created_at DESC, user_id);

CREATE INDEX IF NOT EXISTS idx_space_followers_user_created
  ON space_followers (user_id, created_at DESC);
