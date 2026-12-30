-- 0029_additional_features.sql
-- Adds structured metadata / session idempotency for room messages & @mentions,
-- interactive Moment comments + comment counts, and expanded notification/report constraints.

-- =============================================================================
-- 1. Room / Session Chat Metadata (@Mentions, System Event Details) & Dedup Index
-- =============================================================================
ALTER TABLE room_messages
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS uq_room_messages_session_idempotency
  ON room_messages (session_id, sender_user_id, idempotency_key)
  WHERE session_id IS NOT NULL AND idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_room_messages_metadata_gin
  ON room_messages USING GIN (metadata)
  WHERE deleted_at IS NULL;

-- =============================================================================
-- 2. Moments Comments & Counts
-- =============================================================================
ALTER TABLE moments
  ADD COLUMN IF NOT EXISTS comments_count INTEGER NOT NULL DEFAULT 0 CHECK (comments_count >= 0);

CREATE TABLE IF NOT EXISTS moment_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  moment_id UUID NOT NULL REFERENCES moments(id) ON DELETE CASCADE,
  author_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 300),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deleted')),
  deleted_at TIMESTAMPTZ,
  deleted_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_moment_comments_moment_active
  ON moment_comments (moment_id, created_at ASC, id ASC)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_moment_comments_author
  ON moment_comments (author_user_id, created_at DESC);

-- =============================================================================
-- 3. Notifications & Reports Check Constraints
-- =============================================================================
ALTER TABLE notifications
  DROP CONSTRAINT IF EXISTS notifications_type_check,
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
      'moderation_notice',
      'game_invitation',
      'close_friend_level_up',
      'task_reward_ready',
      'moment_like',
      'moment_comment',
      'new_follower'
    )
  );

ALTER TABLE reports
  DROP CONSTRAINT IF EXISTS reports_target_type_check,
  ADD CONSTRAINT reports_target_type_check CHECK (
    target_type IN ('user', 'room', 'space', 'session', 'room_message', 'dm_message', 'moment', 'moment_comment')
  );
