-- 0008_voice_room_full_lifecycle.sql
-- Production Voice Room schema: LiveKit opaque naming, generated visibility, host leave policies,
-- cached counts, participant pending/joined/left/removed states, SHA-256 invite links,
-- room bans, room event logs, transactional outbox, idempotency ledger, and webhook deduplication.

-- 1. Configurable event-host exception flag on users (duplicate active room policy)
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS is_event_host BOOLEAN NOT NULL DEFAULT FALSE;

-- 2. Extend canonical VoiceRoom table (`rooms`)
ALTER TABLE rooms
  DROP CONSTRAINT IF EXISTS rooms_title_check,
  DROP CONSTRAINT IF EXISTS rooms_category_check,
  DROP CONSTRAINT IF EXISTS rooms_topic_note_check;

DROP INDEX IF EXISTS uq_rooms_one_active_per_host;

ALTER TABLE rooms
  ADD COLUMN IF NOT EXISTS livekit_room_name TEXT,
  ADD COLUMN IF NOT EXISTS host_leave_policy TEXT NOT NULL DEFAULT 'transfer',
  ADD COLUMN IF NOT EXISTS cached_participant_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cover_image_id TEXT,
  ADD COLUMN IF NOT EXISTS enforce_single_active_room BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS host_disconnected_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

UPDATE rooms r
SET
  livekit_room_name = COALESCE(r.livekit_room_name, 'vr_' || replace(gen_random_uuid()::text, '-', '')),
  created_at = COALESCE(r.created_at, r.started_at, now()),
  updated_at = COALESCE(r.updated_at, r.last_activity_at, r.started_at, now()),
  cached_participant_count = (
    SELECT COUNT(*)::INT
    FROM room_participants rp
    WHERE rp.room_id = r.id AND rp.left_at IS NULL
  );

ALTER TABLE rooms
  ALTER COLUMN livekit_room_name SET NOT NULL,
  ALTER COLUMN livekit_room_name SET DEFAULT ('vr_' || replace(gen_random_uuid()::text, '-', ''));

ALTER TABLE rooms
  ADD COLUMN IF NOT EXISTS visibility TEXT GENERATED ALWAYS AS (
    CASE WHEN is_public THEN 'PUBLIC' ELSE 'PRIVATE' END
  ) STORED;

ALTER TABLE rooms
  ADD CONSTRAINT rooms_title_check CHECK (char_length(title) BETWEEN 3 AND 100),
  ADD CONSTRAINT rooms_category_check CHECK (
    category IN ('general', 'friendship', 'tech', 'music', 'languages', 'gaming', 'chill')
  ),
  ADD CONSTRAINT rooms_topic_note_check CHECK (
    topic_note IS NULL OR char_length(topic_note) <= 500
  ),
  ADD CONSTRAINT chk_rooms_host_leave_policy CHECK (
    host_leave_policy IN ('transfer', 'end')
  ),
  ADD CONSTRAINT chk_rooms_cached_participant_count CHECK (
    cached_participant_count >= 0
  ),
  ADD CONSTRAINT chk_rooms_cover_image_id CHECK (
    cover_image_id IS NULL OR cover_image_id IN ('cover_01', 'cover_02', 'cover_03', 'cover_04')
  );

CREATE UNIQUE INDEX IF NOT EXISTS uq_rooms_livekit_room_name
  ON rooms (livekit_room_name);

CREATE UNIQUE INDEX uq_rooms_one_active_per_host
  ON rooms (host_user_id)
  WHERE status IN ('created', 'live') AND enforce_single_active_room = TRUE;

CREATE INDEX IF NOT EXISTS idx_rooms_host_active
  ON rooms (host_user_id, status, started_at DESC)
  WHERE status IN ('created', 'live');

CREATE INDEX IF NOT EXISTS idx_rooms_discover_visibility_category
  ON rooms (is_public, status, category, last_activity_at DESC, started_at DESC, id DESC)
  WHERE status = 'live' AND is_public = TRUE;

CREATE INDEX IF NOT EXISTS idx_rooms_expiry_lookup
  ON rooms (status, expires_at, last_activity_at)
  WHERE status IN ('created', 'live');

CREATE INDEX IF NOT EXISTS idx_rooms_host_disconnect_grace
  ON rooms (host_disconnected_at)
  WHERE status = 'live' AND host_disconnected_at IS NOT NULL;

-- 3. Extend canonical VoiceRoomParticipant table (`room_participants`)
ALTER TABLE room_participants
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'joined',
  ADD COLUMN IF NOT EXISTS pending_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

UPDATE room_participants
SET
  status = CASE WHEN left_at IS NULL THEN 'joined' ELSE 'left' END,
  created_at = COALESCE(created_at, joined_at, now()),
  updated_at = COALESCE(left_at, joined_at, now());

ALTER TABLE room_participants
  ADD CONSTRAINT chk_room_participants_status CHECK (
    status IN ('pending', 'joined', 'left', 'removed')
  ),
  ADD CONSTRAINT chk_room_participants_status_lifecycle CHECK (
    (status IN ('pending', 'joined') AND left_at IS NULL)
    OR (status IN ('left', 'removed') AND left_at IS NOT NULL)
  );

CREATE INDEX IF NOT EXISTS idx_room_participants_pending_expiry
  ON room_participants (pending_expires_at)
  WHERE status = 'pending' AND left_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_room_participants_room_active_status
  ON room_participants (room_id, status, joined_at ASC)
  WHERE left_at IS NULL;

-- 4. Cryptographic bearer invitation links (`room_invite_links`) + redemption grant history
CREATE TABLE IF NOT EXISTS room_invite_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  max_uses INTEGER NOT NULL DEFAULT 10 CHECK (max_uses >= 1 AND max_uses <= 1000),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0 AND used_count <= max_uses),
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_room_invite_links_room_active
  ON room_invite_links (room_id, created_at DESC)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_room_invite_links_expiry
  ON room_invite_links (expires_at)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS room_invite_link_redemptions (
  invitation_link_id UUID NOT NULL REFERENCES room_invite_links(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  redeemed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (invitation_link_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_room_invite_redemptions_room_user
  ON room_invite_link_redemptions (room_id, user_id);

-- 5. Structured VoiceRoomBan table (`room_bans`)
CREATE TABLE IF NOT EXISTS room_bans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  banned_by UUID NOT NULL REFERENCES users(id),
  reason TEXT CHECK (reason IS NULL OR char_length(reason) <= 300),
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_room_bans_active
  ON room_bans (room_id, user_id)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_room_bans_lookup
  ON room_bans (room_id, user_id, expires_at)
  WHERE revoked_at IS NULL;

-- 6. VoiceRoomEvent ledger, transactional outbox, idempotency keys, and LiveKit webhook deduplication
CREATE TABLE IF NOT EXISTS room_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_room_events_room_time
  ON room_events (room_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_room_events_type_time
  ON room_events (event_type, created_at DESC);

CREATE TABLE IF NOT EXISTS room_outbox_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processed', 'failed')),
  attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT,
  available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_room_outbox_pending
  ON room_outbox_events (available_at ASC, created_at ASC)
  WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS room_idempotency_keys (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (scope IN ('create_room', 'join_room')),
  idempotency_key TEXT NOT NULL CHECK (char_length(idempotency_key) BETWEEN 8 AND 128),
  room_id UUID REFERENCES rooms(id) ON DELETE CASCADE,
  response_payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, scope, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_room_idempotency_created_at
  ON room_idempotency_keys (created_at);

CREATE TABLE IF NOT EXISTS livekit_webhook_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  room_name TEXT,
  event_created_at TIMESTAMPTZ,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_livekit_webhook_room_time
  ON livekit_webhook_events (room_name, event_created_at DESC);
