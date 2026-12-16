-- 0001_initial_schema.sql
-- Complete relational PostgreSQL schema for Cadence MVP (raw pg + SQL, zero ORM).
-- All timestamps use UTC TIMESTAMPTZ. All demo coin values use 32-bit signed INTEGER.

-- 1. Users & Phone OTP Verification
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_e164 TEXT NOT NULL UNIQUE,
  username TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'banned')),
  profile_completed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_users_phone_e164 CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  CONSTRAINT chk_users_username_format CHECK (username IS NULL OR username ~ '^[a-zA-Z0-9_]{3,24}$')
);

CREATE UNIQUE INDEX uq_users_username_lower ON users (lower(username)) WHERE username IS NOT NULL;
CREATE INDEX idx_users_status_created_at ON users (status, created_at DESC);

CREATE TABLE auth_otp_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_e164 TEXT NOT NULL CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  code_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  attempt_count SMALLINT NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 5),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_auth_otp_phone_created_at ON auth_otp_challenges (phone_e164, created_at DESC);

-- 2. User Profiles (1:1 with users; zero redundant identity columns)
CREATE TABLE user_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 40),
  bio TEXT NOT NULL DEFAULT '' CHECK (char_length(bio) <= 240),
  avatar_key TEXT NOT NULL DEFAULT 'indigo' CHECK (
    avatar_key IN ('slate', 'indigo', 'forest', 'amber', 'plum', 'stone')
  ),
  dm_policy TEXT NOT NULL DEFAULT 'everyone' CHECK (dm_policy IN ('everyone', 'friends')),
  room_invite_policy TEXT NOT NULL DEFAULT 'everyone' CHECK (
    room_invite_policy IN ('everyone', 'friends')
  ),
  show_active_status BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_user_profiles_display_name_lower ON user_profiles (lower(display_name));

-- 3. Authentication Sessions & 23. Push Notification Device Tokens
CREATE TABLE auth_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_hash TEXT NOT NULL UNIQUE,
  device_label TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_auth_sessions_active_user ON auth_sessions (user_id, expires_at)
  WHERE revoked_at IS NULL;

CREATE TABLE device_push_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('android', 'ios')),
  token TEXT NOT NULL UNIQUE,
  device_name TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_device_push_tokens_active_user ON device_push_tokens (user_id)
  WHERE is_active = TRUE;

-- 20. Admin Users, 21. Admin Permissions, Admin Sessions & Platform Settings
CREATE TABLE admin_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  username TEXT NOT NULL,
  display_name TEXT NOT NULL CHECK (char_length(display_name) BETWEEN 2 AND 40),
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'moderator')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_admin_users_email_lower ON admin_users (lower(email));
CREATE UNIQUE INDEX uq_admin_users_username_lower ON admin_users (lower(username));

CREATE TABLE admin_permissions (
  role TEXT NOT NULL CHECK (role IN ('admin', 'moderator')),
  permission TEXT NOT NULL,
  description TEXT NOT NULL,
  PRIMARY KEY (role, permission)
);

CREATE TABLE admin_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id UUID NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_admin_sessions_active ON admin_sessions (admin_user_id, expires_at)
  WHERE revoked_at IS NULL;

CREATE TABLE platform_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  welcome_demo_coins INTEGER NOT NULL CHECK (welcome_demo_coins BETWEEN 0 AND 50000),
  demo_refill_amount INTEGER NOT NULL CHECK (demo_refill_amount BETWEEN 50 AND 10000),
  demo_refill_cooldown_hours SMALLINT NOT NULL CHECK (demo_refill_cooldown_hours BETWEEN 1 AND 168),
  default_max_speakers SMALLINT NOT NULL CHECK (default_max_speakers BETWEEN 2 AND 8),
  room_chat_messages_per_10s SMALLINT NOT NULL CHECK (room_chat_messages_per_10s BETWEEN 1 AND 30),
  updated_by_admin_id UUID REFERENCES admin_users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. Rooms, 5. Room Participants/History, Speaker Requests, Invitations, 6. Moderation Events, 7. Messages
CREATE TABLE rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  host_user_id UUID NOT NULL REFERENCES users(id),
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 3 AND 80),
  category TEXT NOT NULL CHECK (
    category IN ('general', 'tech', 'music', 'languages', 'gaming', 'chill')
  ),
  topic_note TEXT CHECK (topic_note IS NULL OR char_length(topic_note) <= 160),
  status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'ended')),
  max_speakers SMALLINT NOT NULL DEFAULT 8 CHECK (max_speakers BETWEEN 2 AND 8),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ,
  ended_by_user_id UUID REFERENCES users(id),
  ended_by_admin_id UUID REFERENCES admin_users(id),
  CONSTRAINT chk_rooms_status_timestamps CHECK (
    (status = 'live' AND ended_at IS NULL) OR (status = 'ended' AND ended_at IS NOT NULL)
  )
);

CREATE UNIQUE INDEX uq_rooms_one_live_per_host ON rooms (host_user_id) WHERE status = 'live';
CREATE INDEX idx_rooms_live_feed ON rooms (category, started_at DESC) WHERE status = 'live';

CREATE TABLE room_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('host', 'moderator', 'speaker', 'listener')),
  seat_index SMALLINT CHECK (seat_index IS NULL OR (seat_index >= 0 AND seat_index < 8)),
  is_muted BOOLEAN NOT NULL DEFAULT TRUE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  left_at TIMESTAMPTZ,
  CONSTRAINT chk_room_participants_listener_no_seat CHECK (
    role IN ('host', 'moderator', 'speaker') OR seat_index IS NULL
  ),
  CONSTRAINT chk_room_participants_leave_order CHECK (left_at IS NULL OR left_at >= joined_at)
);

CREATE UNIQUE INDEX uq_room_participants_active_user
  ON room_participants (room_id, user_id)
  WHERE left_at IS NULL;

CREATE UNIQUE INDEX uq_room_participants_active_seat
  ON room_participants (room_id, seat_index)
  WHERE left_at IS NULL AND seat_index IS NOT NULL;

CREATE INDEX idx_room_participants_user_history ON room_participants (user_id, joined_at DESC);

CREATE TABLE room_speaker_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'approved', 'rejected', 'cancelled')
  ),
  reviewed_by_user_id UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX uq_room_speaker_requests_pending
  ON room_speaker_requests (room_id, user_id)
  WHERE status = 'pending';

CREATE TABLE room_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  inviter_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invitee_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  responded_at TIMESTAMPTZ,
  CONSTRAINT chk_room_invitations_not_self CHECK (inviter_user_id <> invitee_user_id)
);

CREATE UNIQUE INDEX uq_room_invitations_pending
  ON room_invitations (room_id, invitee_user_id)
  WHERE status = 'pending';

CREATE INDEX idx_room_invitations_invitee ON room_invitations (invitee_user_id, created_at DESC)
  WHERE status = 'pending';

CREATE TABLE room_moderation_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES users(id),
  actor_admin_id UUID REFERENCES admin_users(id),
  target_user_id UUID REFERENCES users(id),
  action TEXT NOT NULL CHECK (
    action IN (
      'mute',
      'unmute',
      'promote_speaker',
      'demote_listener',
      'grant_moderator',
      'revoke_moderator',
      'kick',
      'room_ban',
      'room_unban',
      'force_close'
    )
  ),
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_room_mod_events_actor CHECK (
    actor_user_id IS NOT NULL OR actor_admin_id IS NOT NULL
  )
);

CREATE INDEX idx_room_mod_events_room_time ON room_moderation_events (room_id, created_at DESC);
CREATE INDEX idx_room_mod_events_ban_lookup
  ON room_moderation_events (room_id, target_user_id, created_at DESC)
  WHERE action IN ('room_ban', 'room_unban');

CREATE TABLE room_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  sender_user_id UUID NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'gift', 'system')),
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_room_messages_room_time ON room_messages (room_id, created_at DESC);

-- 8. Friend Requests & 9. Friendships
CREATE TABLE friend_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'accepted', 'declined', 'cancelled')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  responded_at TIMESTAMPTZ,
  CONSTRAINT chk_friend_requests_not_self CHECK (sender_user_id <> receiver_user_id)
);

CREATE UNIQUE INDEX uq_friend_requests_pending_pair
  ON friend_requests (LEAST(sender_user_id, receiver_user_id), GREATEST(sender_user_id, receiver_user_id))
  WHERE status = 'pending';

CREATE INDEX idx_friend_requests_receiver_pending
  ON friend_requests (receiver_user_id, created_at DESC)
  WHERE status = 'pending';

CREATE TABLE friendships (
  user_low_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_high_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_low_id, user_high_id),
  CONSTRAINT chk_friendships_canonical_order CHECK (user_low_id < user_high_id)
);

CREATE INDEX idx_friendships_high_user ON friendships (user_high_id);

-- 10. Conversations, 11. Conversation Members & 12. Direct Messages
CREATE TABLE conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  direct_pair_low UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  direct_pair_high UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_message_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_conversations_pair_order CHECK (direct_pair_low < direct_pair_high),
  CONSTRAINT uq_conversations_pair UNIQUE (direct_pair_low, direct_pair_high)
);

CREATE INDEX idx_conversations_last_message ON conversations (last_message_at DESC NULLS LAST);

CREATE TABLE conversation_members (
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read_at TIMESTAMPTZ,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, user_id)
);

CREATE INDEX idx_conversation_members_user ON conversation_members (user_id, conversation_id);

CREATE TABLE direct_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_user_id UUID NOT NULL REFERENCES users(id),
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_direct_messages_conv_time ON direct_messages (conversation_id, created_at DESC);

-- 13. Gifts, 14. Wallet Accounts, 15. Wallet Transactions & 16. Gift Transactions
CREATE TABLE gifts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE CHECK (char_length(name) BETWEEN 2 AND 40),
  description TEXT NOT NULL CHECK (char_length(description) BETWEEN 3 AND 120),
  icon_key TEXT NOT NULL CHECK (char_length(icon_key) BETWEEN 1 AND 32),
  coin_cost INTEGER NOT NULL CHECK (coin_cost > 0),
  tier TEXT NOT NULL DEFAULT 'standard' CHECK (tier IN ('standard', 'featured')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_gifts_active_tier ON gifts (active, tier, coin_cost);

CREATE TABLE wallet_accounts (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  coin_balance INTEGER NOT NULL DEFAULT 0 CHECK (coin_balance >= 0),
  last_demo_refill_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE wallet_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES wallet_accounts(user_id) ON DELETE RESTRICT,
  entry_type TEXT NOT NULL CHECK (
    entry_type IN ('welcome_grant', 'demo_topup', 'gift_sent', 'admin_adjustment')
  ),
  delta INTEGER NOT NULL CHECK (delta <> 0),
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  description TEXT NOT NULL,
  reference_id TEXT,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_wallet_transactions_idempotency
  ON wallet_transactions (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX idx_wallet_transactions_user_time ON wallet_transactions (user_id, created_at DESC);
CREATE INDEX idx_wallet_transactions_type_time ON wallet_transactions (entry_type, created_at DESC);

CREATE TABLE gift_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES rooms(id),
  sender_user_id UUID NOT NULL REFERENCES users(id),
  recipient_user_id UUID NOT NULL REFERENCES users(id),
  gift_id UUID NOT NULL REFERENCES gifts(id),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  unit_coin_cost INTEGER NOT NULL CHECK (unit_coin_cost > 0),
  total_coin_cost INTEGER NOT NULL CHECK (total_coin_cost = quantity * unit_coin_cost),
  wallet_transaction_id UUID NOT NULL UNIQUE REFERENCES wallet_transactions(id),
  idempotency_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_gift_transactions_not_self CHECK (sender_user_id <> recipient_user_id),
  CONSTRAINT uq_gift_transactions_idempotency UNIQUE (sender_user_id, idempotency_key)
);

CREATE INDEX idx_gift_transactions_room_time ON gift_transactions (room_id, created_at DESC);
CREATE INDEX idx_gift_transactions_recipient_time ON gift_transactions (recipient_user_id, created_at DESC);

-- 17. Notifications
CREATE TABLE notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (
    type IN (
      'friend_request',
      'friend_accepted',
      'gift_received',
      'speaker_approved',
      'room_invitation',
      'moderation_notice'
    )
  ),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  target_route TEXT,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_notifications_user_time ON notifications (user_id, created_at DESC);
CREATE INDEX idx_notifications_user_unread ON notifications (user_id) WHERE read_at IS NULL;

-- 18. User Blocks
CREATE TABLE user_blocks (
  blocker_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_user_id, blocked_user_id),
  CONSTRAINT chk_user_blocks_not_self CHECK (blocker_user_id <> blocked_user_id)
);

CREATE INDEX idx_user_blocks_reverse ON user_blocks (blocked_user_id, blocker_user_id);

-- 19. Reports
CREATE TABLE reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_user_id UUID NOT NULL REFERENCES users(id),
  target_type TEXT NOT NULL CHECK (
    target_type IN ('user', 'room', 'room_message', 'dm_message')
  ),
  target_id UUID NOT NULL,
  target_user_id UUID REFERENCES users(id),
  target_room_id UUID REFERENCES rooms(id),
  target_preview TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (
    reason IN (
      'harassment',
      'hate_speech',
      'spam',
      'inappropriate_audio',
      'impersonation',
      'other'
    )
  ),
  details TEXT CHECK (details IS NULL OR char_length(details) <= 500),
  status TEXT NOT NULL DEFAULT 'open' CHECK (
    status IN ('open', 'under_review', 'resolved', 'dismissed')
  ),
  reviewed_by_admin_id UUID REFERENCES admin_users(id),
  resolution_note TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_reports_active_duplicate
  ON reports (reporter_user_id, target_type, target_id)
  WHERE status IN ('open', 'under_review');

CREATE INDEX idx_reports_status_created_at ON reports (status, created_at DESC);
CREATE INDEX idx_reports_target_user ON reports (target_user_id) WHERE target_user_id IS NOT NULL;
CREATE INDEX idx_reports_target_room ON reports (target_room_id) WHERE target_room_id IS NOT NULL;

-- 22. Admin Audit Logs
CREATE TABLE admin_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_admin_id UUID NOT NULL REFERENCES admin_users(id),
  actor_role TEXT NOT NULL CHECK (actor_role IN ('admin', 'moderator')),
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (char_length(reason) >= 5),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_admin_audit_logs_created_at ON admin_audit_logs (created_at DESC);
CREATE INDEX idx_admin_audit_logs_actor ON admin_audit_logs (actor_admin_id, created_at DESC);
CREATE INDEX idx_admin_audit_logs_target ON admin_audit_logs (target_type, target_id);
