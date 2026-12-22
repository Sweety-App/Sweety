-- 0016_room_2_0_spaces_and_sessions.sql
-- Tweo Room 2.0: Separate Permanent Communities (`spaces`, `families`) from Temporary Live Audio (`voice_sessions`).
-- Completely additive & non-destructive: preserves all existing `rooms`, `room_*`, `gift_transactions`, `reports`,
-- and backfills legacy room history into Spaces & Voice Sessions cleanly.
--
-- Reversibility Notes (dev/staging only, never run destructively on production):
--   Rollback order: ALTER TABLE room_messages/gift_transactions/reports DROP bridged columns;
--   DROP TABLE IF EXISTS outbox_events, moderation_actions, session_events, space_events,
--   session_speaker_requests, session_seats, session_participants, voice_sessions,
--   family_announcements, family_invitations, family_members, families,
--   space_join_requests, space_invitations, space_members, spaces, api_idempotency_keys;

-- 1. Permanent Spaces (`spaces`)
CREATE TABLE IF NOT EXISTS spaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_room_id UUID UNIQUE REFERENCES rooms(id) ON DELETE SET NULL,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 3 AND 100),
  description TEXT CHECK (description IS NULL OR char_length(description) <= 500),
  category TEXT NOT NULL DEFAULT 'general' CHECK (
    category IN ('general', 'friendship', 'tech', 'music', 'languages', 'gaming', 'chill')
  ),
  language TEXT CHECK (language IS NULL OR char_length(btrim(language)) BETWEEN 2 AND 32),
  cover_image_id TEXT CHECK (
    cover_image_id IS NULL OR cover_image_id IN ('cover_01', 'cover_02', 'cover_03', 'cover_04')
  ),
  cover_image_url TEXT,
  space_type TEXT NOT NULL DEFAULT 'PUBLIC_PARTY' CHECK (
    space_type IN ('PUBLIC_PARTY', 'PRIVATE_PARTY', 'FAMILY')
  ),
  visibility TEXT NOT NULL DEFAULT 'PUBLIC' CHECK (
    visibility IN ('PUBLIC', 'PRIVATE', 'HIDDEN')
  ),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (
    status IN ('ACTIVE', 'SUSPENDED', 'ARCHIVED')
  ),
  owner_user_id UUID NOT NULL REFERENCES users(id),
  allow_multiple_active_sessions BOOLEAN NOT NULL DEFAULT FALSE,
  default_max_speakers SMALLINT NOT NULL DEFAULT 8 CHECK (default_max_speakers BETWEEN 2 AND 8),
  default_max_participants SMALLINT NOT NULL DEFAULT 50 CHECK (
    default_max_participants BETWEEN 2 AND 500 AND default_max_participants >= default_max_speakers
  ),
  default_host_leave_policy TEXT NOT NULL DEFAULT 'transfer' CHECK (
    default_host_leave_policy IN ('transfer', 'end')
  ),
  settings JSONB NOT NULL DEFAULT '{"joinPolicy":"OPEN","discoverable":true,"allowGuestSessionJoin":true,"emptySessionGraceSeconds":300}'::jsonb,
  member_count INTEGER NOT NULL DEFAULT 1 CHECK (member_count >= 0),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version >= 1),
  archived_at TIMESTAMPTZ,
  archived_by UUID REFERENCES users(id) ON DELETE SET NULL,
  suspended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_spaces_public_discovery
  ON spaces (space_type, category, updated_at DESC, id DESC)
  WHERE status = 'ACTIVE' AND visibility = 'PUBLIC';

CREATE INDEX IF NOT EXISTS idx_spaces_owner_status
  ON spaces (owner_user_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_spaces_legacy_room
  ON spaces (legacy_room_id)
  WHERE legacy_room_id IS NOT NULL;

-- 2. Permanent Space Memberships (`space_members`)
CREATE TABLE IF NOT EXISTS space_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'MEMBER' CHECK (
    role IN ('OWNER', 'ADMIN', 'MODERATOR', 'MEMBER', 'GUEST')
  ),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (
    status IN ('ACTIVE', 'LEFT', 'REMOVED', 'BANNED')
  ),
  ban_expires_at TIMESTAMPTZ,
  invited_by UUID REFERENCES users(id) ON DELETE SET NULL,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  left_at TIMESTAMPTZ,
  role_updated_at TIMESTAMPTZ,
  role_updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_space_members_active
  ON space_members (space_id, user_id)
  WHERE status = 'ACTIVE';

CREATE UNIQUE INDEX IF NOT EXISTS uq_space_members_one_owner
  ON space_members (space_id)
  WHERE status = 'ACTIVE' AND role = 'OWNER';

CREATE INDEX IF NOT EXISTS idx_space_members_user_active
  ON space_members (user_id, joined_at DESC)
  WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_space_members_space_role
  ON space_members (space_id, role, joined_at ASC)
  WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_space_members_ban_lookup
  ON space_members (space_id, user_id, ban_expires_at)
  WHERE status = 'BANNED';

-- 3. Space Invitations (`space_invitations`)
CREATE TABLE IF NOT EXISTS space_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  inviter_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invitee_user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE,
  proposed_role TEXT NOT NULL DEFAULT 'MEMBER' CHECK (
    proposed_role IN ('ADMIN', 'MODERATOR', 'MEMBER', 'GUEST')
  ),
  message TEXT CHECK (message IS NULL OR char_length(message) <= 300),
  max_uses INTEGER NOT NULL DEFAULT 1 CHECK (max_uses >= 1 AND max_uses <= 1000),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0 AND used_count <= max_uses),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    status IN ('PENDING', 'ACCEPTED', 'REJECTED', 'REVOKED', 'EXPIRED')
  ),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 days'),
  responded_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_space_invitations_target CHECK (invitee_user_id IS NOT NULL OR token_hash IS NOT NULL),
  CONSTRAINT chk_space_invitations_not_self CHECK (
    invitee_user_id IS NULL OR inviter_user_id <> invitee_user_id
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_space_invitations_pending_user
  ON space_invitations (space_id, invitee_user_id)
  WHERE status = 'PENDING' AND invitee_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_space_invitations_invitee_pending
  ON space_invitations (invitee_user_id, created_at DESC)
  WHERE status = 'PENDING' AND invitee_user_id IS NOT NULL;

-- 4. Space Join Requests (`space_join_requests`)
CREATE TABLE IF NOT EXISTS space_join_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message TEXT CHECK (message IS NULL OR char_length(message) <= 300),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')
  ),
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  rejection_reason TEXT CHECK (rejection_reason IS NULL OR char_length(rejection_reason) <= 300),
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_space_join_requests_pending
  ON space_join_requests (space_id, user_id)
  WHERE status = 'PENDING';

CREATE INDEX IF NOT EXISTS idx_space_join_requests_space_pending
  ON space_join_requests (space_id, created_at ASC)
  WHERE status = 'PENDING';

-- 5. Family Communities Built Over Spaces (`families`, `family_members`, `family_invitations`, `family_announcements`)
CREATE TABLE IF NOT EXISTS families (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id UUID NOT NULL UNIQUE REFERENCES spaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 3 AND 100),
  description TEXT CHECK (description IS NULL OR char_length(description) <= 500),
  tag TEXT CHECK (tag IS NULL OR char_length(btrim(tag)) BETWEEN 2 AND 12),
  cover_image_id TEXT CHECK (
    cover_image_id IS NULL OR cover_image_id IN ('cover_01', 'cover_02', 'cover_03', 'cover_04')
  ),
  owner_user_id UUID NOT NULL REFERENCES users(id),
  max_members INTEGER NOT NULL DEFAULT 200 CHECK (max_members BETWEEN 2 AND 1000),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED', 'ARCHIVED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_families_owner_active
  ON families (owner_user_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS family_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'MEMBER' CHECK (role IN ('OWNER', 'ADMIN', 'MODERATOR', 'MEMBER')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'LEFT', 'REMOVED', 'BANNED')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  left_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_family_members_active
  ON family_members (family_id, user_id)
  WHERE status = 'ACTIVE';

CREATE UNIQUE INDEX IF NOT EXISTS uq_family_members_one_owner
  ON family_members (family_id)
  WHERE status = 'ACTIVE' AND role = 'OWNER';

CREATE INDEX IF NOT EXISTS idx_family_members_user_active
  ON family_members (user_id, joined_at DESC)
  WHERE status = 'ACTIVE';

CREATE TABLE IF NOT EXISTS family_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  inviter_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invitee_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  proposed_role TEXT NOT NULL DEFAULT 'MEMBER' CHECK (
    proposed_role IN ('ADMIN', 'MODERATOR', 'MEMBER')
  ),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    status IN ('PENDING', 'ACCEPTED', 'REJECTED', 'REVOKED', 'EXPIRED')
  ),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 days'),
  responded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_family_invitations_not_self CHECK (inviter_user_id <> invitee_user_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_family_invitations_pending
  ON family_invitations (family_id, invitee_user_id)
  WHERE status = 'PENDING';

CREATE TABLE IF NOT EXISTS family_announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  author_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 120),
  body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 1000),
  is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_family_announcements_family_time
  ON family_announcements (family_id, is_pinned DESC, created_at DESC);

-- 6. Temporary Live Voice Sessions Inside Spaces (`voice_sessions`)
CREATE TABLE IF NOT EXISTS voice_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  legacy_room_id UUID UNIQUE REFERENCES rooms(id) ON DELETE SET NULL,
  host_user_id UUID NOT NULL REFERENCES users(id),
  started_by_user_id UUID NOT NULL REFERENCES users(id),
  title TEXT CHECK (title IS NULL OR char_length(btrim(title)) BETWEEN 1 AND 120),
  status TEXT NOT NULL DEFAULT 'CREATED' CHECK (
    status IN ('CREATED', 'OPEN', 'LIVE', 'EMPTY', 'SUSPENDED', 'CLOSED')
  ),
  livekit_room_name TEXT NOT NULL UNIQUE DEFAULT ('vs_' || replace(gen_random_uuid()::text, '-', '')),
  max_speakers SMALLINT NOT NULL DEFAULT 8 CHECK (max_speakers BETWEEN 2 AND 8),
  max_participants SMALLINT NOT NULL DEFAULT 50 CHECK (
    max_participants BETWEEN 2 AND 500 AND max_participants >= max_speakers
  ),
  host_leave_policy TEXT NOT NULL DEFAULT 'transfer' CHECK (host_leave_policy IN ('transfer', 'end')),
  single_active_enforce BOOLEAN NOT NULL DEFAULT TRUE,
  participant_count INTEGER NOT NULL DEFAULT 0 CHECK (participant_count >= 0),
  host_disconnected_at TIMESTAMPTZ,
  empty_since_at TIMESTAMPTZ,
  suspended_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  live_at TIMESTAMPTZ,
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ,
  ended_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  ended_reason TEXT,
  version BIGINT NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_voice_sessions_end_timestamps CHECK (
    (status = 'CLOSED' AND ended_at IS NOT NULL)
    OR (status <> 'CLOSED' AND ended_at IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_voice_sessions_one_active_per_space
  ON voice_sessions (space_id)
  WHERE status IN ('CREATED', 'OPEN', 'LIVE', 'EMPTY', 'SUSPENDED') AND single_active_enforce = TRUE;

CREATE INDEX IF NOT EXISTS idx_voice_sessions_space_history
  ON voice_sessions (space_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_voice_sessions_active_status
  ON voice_sessions (status, last_activity_at DESC)
  WHERE status IN ('CREATED', 'OPEN', 'LIVE', 'EMPTY', 'SUSPENDED');

CREATE INDEX IF NOT EXISTS idx_voice_sessions_host_active
  ON voice_sessions (host_user_id, status)
  WHERE status <> 'CLOSED';

-- 7. Ephemeral Session Participants (`session_participants`)
CREATE TABLE IF NOT EXISTS session_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES voice_sessions(id) ON DELETE CASCADE,
  space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'LISTENER' CHECK (
    role IN ('HOST', 'CO_HOST', 'MODERATOR', 'SPEAKER', 'LISTENER')
  ),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    status IN ('PENDING', 'JOINED', 'DISCONNECTED', 'LEFT', 'REMOVED', 'ENDED')
  ),
  connection_state TEXT NOT NULL DEFAULT 'CONNECTING' CHECK (
    connection_state IN ('CONNECTING', 'CONNECTED', 'RECONNECTING', 'DISCONNECTED')
  ),
  livekit_identity TEXT NOT NULL DEFAULT ('lk_' || replace(gen_random_uuid()::text, '-', '')),
  is_muted BOOLEAN NOT NULL DEFAULT TRUE,
  pending_expires_at TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ,
  disconnected_at TIMESTAMPTZ,
  reconnect_grace_expires_at TIMESTAMPTZ,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  left_at TIMESTAMPTZ,
  role_updated_at TIMESTAMPTZ,
  role_updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_session_participants_lifecycle CHECK (
    (status IN ('PENDING', 'JOINED', 'DISCONNECTED') AND left_at IS NULL)
    OR (status IN ('LEFT', 'REMOVED', 'ENDED') AND left_at IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_session_participants_active_user
  ON session_participants (session_id, user_id)
  WHERE left_at IS NULL AND status IN ('PENDING', 'JOINED', 'DISCONNECTED');

CREATE UNIQUE INDEX IF NOT EXISTS uq_session_participants_one_host
  ON session_participants (session_id)
  WHERE left_at IS NULL AND role = 'HOST';

CREATE UNIQUE INDEX IF NOT EXISTS uq_session_participants_lk_identity
  ON session_participants (session_id, livekit_identity);

CREATE INDEX IF NOT EXISTS idx_session_participants_session_active
  ON session_participants (session_id, role, joined_at ASC)
  WHERE left_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_session_participants_user_history
  ON session_participants (user_id, joined_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_session_participants_grace_expiry
  ON session_participants (reconnect_grace_expires_at ASC)
  WHERE left_at IS NULL AND reconnect_grace_expires_at IS NOT NULL;

-- 8. Atomic Speaker Seats (`session_seats`)
CREATE TABLE IF NOT EXISTS session_seats (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES voice_sessions(id) ON DELETE CASCADE,
  seat_number SMALLINT NOT NULL CHECK (seat_number >= 0 AND seat_number < 8),
  occupant_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  occupant_participant_id UUID REFERENCES session_participants(id) ON DELETE SET NULL,
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  assigned_at TIMESTAMPTZ,
  released_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_session_seats_slot UNIQUE (session_id, seat_number)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_session_seats_one_user_per_session
  ON session_seats (session_id, occupant_user_id)
  WHERE occupant_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_session_seats_open
  ON session_seats (session_id, seat_number ASC)
  WHERE occupant_user_id IS NULL AND is_locked = FALSE;

-- 9. Session Speaker Requests (`session_speaker_requests`)
CREATE TABLE IF NOT EXISTS session_speaker_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES voice_sessions(id) ON DELETE CASCADE,
  space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  participant_id UUID REFERENCES session_participants(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED')
  ),
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_session_speaker_requests_pending
  ON session_speaker_requests (session_id, user_id)
  WHERE status = 'PENDING';

CREATE INDEX IF NOT EXISTS idx_session_speaker_requests_queue
  ON session_speaker_requests (session_id, created_at ASC)
  WHERE status = 'PENDING';

-- 10. Event Audit Logs, Moderation Actions, Transactional Outbox & API Idempotency
CREATE TABLE IF NOT EXISTS space_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  target_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  space_version BIGINT,
  event_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_space_events_space_time
  ON space_events (space_id, created_at DESC, id DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_space_events_event_id
  ON space_events (event_id)
  WHERE event_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS session_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES voice_sessions(id) ON DELETE CASCADE,
  space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  target_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  session_version BIGINT,
  event_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_session_events_session_time
  ON session_events (session_id, created_at DESC, id DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_session_events_event_id
  ON session_events (event_id)
  WHERE event_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS moderation_actions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_type TEXT NOT NULL CHECK (scope_type IN ('SPACE', 'FAMILY', 'SESSION')),
  space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  session_id UUID REFERENCES voice_sessions(id) ON DELETE CASCADE,
  family_id UUID REFERENCES families(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_admin_id UUID REFERENCES admin_users(id) ON DELETE SET NULL,
  target_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  reason TEXT,
  expires_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_moderation_actions_actor CHECK (
    actor_user_id IS NOT NULL OR actor_admin_id IS NOT NULL
  )
);

CREATE INDEX IF NOT EXISTS idx_moderation_actions_space_time
  ON moderation_actions (space_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_moderation_actions_session_time
  ON moderation_actions (session_id, created_at DESC)
  WHERE session_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS outbox_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  aggregate_type TEXT NOT NULL CHECK (aggregate_type IN ('SPACE', 'FAMILY', 'SESSION', 'ROOM')),
  aggregate_id UUID NOT NULL,
  space_id UUID REFERENCES spaces(id) ON DELETE CASCADE,
  session_id UUID REFERENCES voice_sessions(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  target_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  target_identity TEXT,
  operation_key TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processed', 'failed')),
  attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts SMALLINT NOT NULL DEFAULT 5 CHECK (max_attempts >= 1),
  last_error TEXT,
  available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_outbox_events_pending
  ON outbox_events (available_at ASC, created_at ASC)
  WHERE status = 'pending';

CREATE UNIQUE INDEX IF NOT EXISTS uq_outbox_events_operation_key
  ON outbox_events (operation_key)
  WHERE operation_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS api_idempotency_keys (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  idempotency_key TEXT NOT NULL CHECK (char_length(idempotency_key) BETWEEN 8 AND 128),
  resource_id UUID,
  response_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, scope, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_api_idempotency_created_at
  ON api_idempotency_keys (created_at);

-- 11. Non-Destructive Bridges on Existing Chat, Gift, Report & Notification Tables
ALTER TABLE room_messages
  ALTER COLUMN room_id DROP NOT NULL;

ALTER TABLE room_messages
  ADD COLUMN IF NOT EXISTS space_id UUID REFERENCES spaces(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS session_id UUID REFERENCES voice_sessions(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE room_messages
  DROP CONSTRAINT IF EXISTS chk_room_messages_target;

ALTER TABLE room_messages
  ADD CONSTRAINT chk_room_messages_target CHECK (room_id IS NOT NULL OR session_id IS NOT NULL);

CREATE INDEX IF NOT EXISTS idx_room_messages_session_created
  ON room_messages (session_id, created_at DESC, id DESC)
  WHERE session_id IS NOT NULL AND deleted_at IS NULL;

ALTER TABLE gift_transactions
  ALTER COLUMN room_id DROP NOT NULL;

ALTER TABLE gift_transactions
  ADD COLUMN IF NOT EXISTS space_id UUID REFERENCES spaces(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS session_id UUID REFERENCES voice_sessions(id) ON DELETE SET NULL;

ALTER TABLE gift_transactions
  DROP CONSTRAINT IF EXISTS chk_gift_transactions_target;

ALTER TABLE gift_transactions
  ADD CONSTRAINT chk_gift_transactions_target CHECK (room_id IS NOT NULL OR session_id IS NOT NULL);

ALTER TABLE reports
  ADD COLUMN IF NOT EXISTS target_space_id UUID REFERENCES spaces(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS target_session_id UUID REFERENCES voice_sessions(id) ON DELETE SET NULL;

ALTER TABLE reports
  DROP CONSTRAINT IF EXISTS reports_target_type_check;

ALTER TABLE reports
  ADD CONSTRAINT reports_target_type_check CHECK (
    target_type IN ('user', 'room', 'space', 'session', 'room_message', 'dm_message')
  );

ALTER TABLE notifications
  DROP CONSTRAINT IF EXISTS notifications_type_check;

ALTER TABLE notifications
  ADD CONSTRAINT notifications_type_check CHECK (
    type IN (
      'friend_request',
      'friend_accepted',
      'gift_received',
      'speaker_approved',
      'room_invitation',
      'space_invitation',
      'space_join_approved',
      'space_join_rejected',
      'family_invitation',
      'moderation_notice'
    )
  );

-- 12. Backfill Legacy `rooms` Data into `spaces`, `space_members`, `voice_sessions`, `session_participants`, `session_seats`
INSERT INTO spaces (
  legacy_room_id,
  name,
  description,
  category,
  language,
  cover_image_id,
  space_type,
  visibility,
  status,
  owner_user_id,
  allow_multiple_active_sessions,
  default_max_speakers,
  default_max_participants,
  default_host_leave_policy,
  created_at,
  updated_at
)
SELECT
  r.id,
  r.title,
  r.topic_note,
  r.category,
  r.language,
  r.cover_image_id,
  CASE WHEN r.is_public THEN 'PUBLIC_PARTY' ELSE 'PRIVATE_PARTY' END,
  CASE WHEN r.is_public THEN 'PUBLIC' ELSE 'PRIVATE' END,
  'ACTIVE',
  r.host_user_id,
  FALSE,
  r.max_speakers,
  r.max_participants,
  r.host_leave_policy,
  COALESCE(r.created_at, r.started_at, now()),
  COALESCE(r.updated_at, r.last_activity_at, r.started_at, now())
FROM rooms r
ON CONFLICT (legacy_room_id) DO NOTHING;

-- Backfill space owners as permanent OWNER
INSERT INTO space_members (space_id, user_id, role, status, joined_at, created_at, updated_at)
SELECT
  s.id,
  s.owner_user_id,
  'OWNER',
  'ACTIVE',
  s.created_at,
  s.created_at,
  s.updated_at
FROM spaces s
ON CONFLICT (space_id, user_id) WHERE status = 'ACTIVE' DO NOTHING;

-- Backfill non-owner room participants as permanent Space MEMBER/MODERATOR
INSERT INTO space_members (space_id, user_id, role, status, joined_at, created_at, updated_at)
SELECT DISTINCT ON (s.id, rp.user_id)
  s.id,
  rp.user_id,
  CASE WHEN rp.left_at IS NULL AND rp.role = 'moderator' THEN 'MODERATOR' ELSE 'MEMBER' END,
  'ACTIVE',
  rp.joined_at,
  COALESCE(rp.created_at, rp.joined_at),
  COALESCE(rp.updated_at, rp.joined_at)
FROM room_participants rp
JOIN spaces s ON s.legacy_room_id = rp.room_id
WHERE rp.user_id <> s.owner_user_id
ORDER BY s.id, rp.user_id, (rp.left_at IS NULL) DESC, rp.joined_at DESC
ON CONFLICT (space_id, user_id) WHERE status = 'ACTIVE' DO NOTHING;

-- Refresh space cached member counts
UPDATE spaces s
SET member_count = COALESCE((
  SELECT COUNT(*)::INT
  FROM space_members sm
  WHERE sm.space_id = s.id AND sm.status = 'ACTIVE'
), 0);

-- Backfill legacy `rooms` into `voice_sessions`
INSERT INTO voice_sessions (
  space_id,
  legacy_room_id,
  host_user_id,
  started_by_user_id,
  title,
  status,
  livekit_room_name,
  max_speakers,
  max_participants,
  host_leave_policy,
  single_active_enforce,
  participant_count,
  host_disconnected_at,
  started_at,
  live_at,
  last_activity_at,
  ended_at,
  ended_by_user_id,
  ended_reason,
  version,
  created_at,
  updated_at
)
SELECT
  s.id,
  r.id,
  r.host_user_id,
  r.host_user_id,
  r.title,
  CASE r.status
    WHEN 'created' THEN 'CREATED'
    WHEN 'live' THEN 'LIVE'
    ELSE 'CLOSED'
  END,
  r.livekit_room_name,
  r.max_speakers,
  r.max_participants,
  r.host_leave_policy,
  r.enforce_single_active_room,
  r.cached_participant_count,
  r.host_disconnected_at,
  r.started_at,
  r.activated_at,
  r.last_activity_at,
  CASE WHEN r.status IN ('ended', 'expired') THEN COALESCE(r.ended_at, now()) ELSE NULL END,
  r.ended_by_user_id,
  CASE WHEN r.status = 'expired' THEN 'expired' WHEN r.status = 'ended' THEN 'ended' ELSE NULL END,
  r.version,
  COALESCE(r.created_at, r.started_at, now()),
  COALESCE(r.updated_at, now())
FROM rooms r
JOIN spaces s ON s.legacy_room_id = r.id
ON CONFLICT (legacy_room_id) DO NOTHING;

-- Backfill active legacy participants into `session_participants`
INSERT INTO session_participants (
  session_id,
  space_id,
  user_id,
  role,
  status,
  connection_state,
  livekit_identity,
  is_muted,
  pending_expires_at,
  last_seen_at,
  disconnected_at,
  reconnect_grace_expires_at,
  joined_at,
  left_at,
  role_updated_at,
  role_updated_by,
  created_at,
  updated_at
)
SELECT
  vs.id,
  vs.space_id,
  rp.user_id,
  UPPER(rp.role),
  CASE
    WHEN rp.left_at IS NOT NULL AND rp.status = 'removed' THEN 'REMOVED'
    WHEN rp.left_at IS NOT NULL THEN 'LEFT'
    WHEN rp.disconnected_at IS NOT NULL THEN 'DISCONNECTED'
    WHEN rp.status = 'pending' THEN 'PENDING'
    ELSE 'JOINED'
  END,
  CASE
    WHEN rp.left_at IS NOT NULL THEN 'DISCONNECTED'
    WHEN rp.disconnected_at IS NOT NULL THEN 'RECONNECTING'
    WHEN rp.status = 'pending' THEN 'CONNECTING'
    ELSE 'CONNECTED'
  END,
  rp.livekit_identity,
  rp.is_muted,
  rp.pending_expires_at,
  rp.last_seen_at,
  rp.disconnected_at,
  rp.reconnect_grace_expires_at,
  rp.joined_at,
  rp.left_at,
  rp.role_updated_at,
  rp.role_updated_by,
  COALESCE(rp.created_at, rp.joined_at),
  COALESCE(rp.updated_at, rp.joined_at)
FROM room_participants rp
JOIN voice_sessions vs ON vs.legacy_room_id = rp.room_id
ON CONFLICT (session_id, livekit_identity) DO NOTHING;

-- Materialize `session_seats` slots (0 .. max_speakers - 1) for active backfilled sessions and bind occupants
INSERT INTO session_seats (
  session_id,
  seat_number,
  occupant_user_id,
  occupant_participant_id,
  assigned_at
)
SELECT
  vs.id,
  gs.seat_num::SMALLINT,
  occ.user_id,
  occ.id,
  CASE WHEN occ.id IS NOT NULL THEN occ.joined_at ELSE NULL END
FROM voice_sessions vs
CROSS JOIN LATERAL generate_series(0, vs.max_speakers - 1) AS gs(seat_num)
LEFT JOIN room_participants legacy_occ
  ON legacy_occ.room_id = vs.legacy_room_id
 AND legacy_occ.left_at IS NULL
 AND legacy_occ.seat_index = gs.seat_num
LEFT JOIN session_participants occ
  ON occ.session_id = vs.id
 AND occ.livekit_identity = legacy_occ.livekit_identity
WHERE vs.status <> 'CLOSED'
ON CONFLICT (session_id, seat_number) DO NOTHING;

-- Backfill room_messages & gift_transactions links to backfilled voice_sessions/spaces
UPDATE room_messages rm
SET space_id = vs.space_id,
    session_id = vs.id
FROM voice_sessions vs
WHERE rm.room_id = vs.legacy_room_id
  AND rm.session_id IS NULL;

UPDATE gift_transactions gt
SET space_id = vs.space_id,
    session_id = vs.id
FROM voice_sessions vs
WHERE gt.room_id = vs.legacy_room_id
  AND gt.session_id IS NULL;
