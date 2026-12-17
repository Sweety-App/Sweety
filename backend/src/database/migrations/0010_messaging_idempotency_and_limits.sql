-- Idempotency keys, cursor pagination indexes, and DM rate limiting for messaging

ALTER TABLE room_messages
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_room_messages_sender_idempotency
  ON room_messages (room_id, sender_user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_room_messages_room_created_id
  ON room_messages (room_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_room_messages_rate
  ON room_messages (room_id, sender_user_id, created_at DESC)
  WHERE kind = 'text';

ALTER TABLE direct_messages
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_direct_messages_sender_idempotency
  ON direct_messages (conversation_id, sender_user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_direct_messages_conv_created_id
  ON direct_messages (conversation_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_direct_messages_rate
  ON direct_messages (conversation_id, sender_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_conversation_members_user_conv
  ON conversation_members (user_id, conversation_id);

CREATE INDEX IF NOT EXISTS idx_conversations_activity
  ON conversations (last_message_at DESC NULLS LAST, created_at DESC);

ALTER TABLE platform_settings
  ADD COLUMN IF NOT EXISTS dm_messages_per_10s INTEGER NOT NULL DEFAULT 8
  CHECK (dm_messages_per_10s BETWEEN 1 AND 60);
