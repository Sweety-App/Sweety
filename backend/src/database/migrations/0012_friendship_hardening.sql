-- Harden friendship schema: request updated_at tracking and paginated relationship indexes

ALTER TABLE friend_requests
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_friend_requests_sender_pending
  ON friend_requests (sender_user_id, created_at DESC)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_friendships_low_created_at
  ON friendships (user_low_id, created_at DESC, user_high_id DESC);

CREATE INDEX IF NOT EXISTS idx_friendships_high_created_at
  ON friendships (user_high_id, created_at DESC, user_low_id DESC);
