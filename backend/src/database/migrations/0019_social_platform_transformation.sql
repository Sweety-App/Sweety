-- 0019_social_platform_transformation.sql
-- Complete Social Platform Transformation:
--   1. Transactional Wallet totals & Gift Inventory separation (`user_gift_inventory`)
--   2. Configurable Task Progress Engine, Milestones & Verified Active Speaker Time
--   3. One-way Follows, Moments & Validated Shares
--   4. Close Friends relationship progression & anti-spam rules
--   5. Room Background Customization (`room_backgrounds`, `user_backgrounds`)
--   6. Server-Authoritative Multiplayer Games (`games`, `game_sessions`, `game_participants`, `game_invitations`, `game_results`, achievements)
--   7. Configurable platform economics & notification types
-- Additive and idempotent across existing data.

-- =============================================================================
-- 1. Configurable Platform Settings
-- =============================================================================
ALTER TABLE platform_settings
  ADD COLUMN IF NOT EXISTS gift_recipient_diamond_commission_bps INTEGER NOT NULL DEFAULT 0
    CHECK (gift_recipient_diamond_commission_bps BETWEEN 0 AND 10000),
  ADD COLUMN IF NOT EXISTS daily_task_reset_timezone TEXT NOT NULL DEFAULT 'UTC',
  ADD COLUMN IF NOT EXISTS close_friend_daily_cap INTEGER NOT NULL DEFAULT 150
    CHECK (close_friend_daily_cap BETWEEN 10 AND 5000);

-- =============================================================================
-- 2. Wallet Totals, Immutable Categories & Gift Ownership Separation
-- =============================================================================
ALTER TABLE wallet_accounts
  ADD COLUMN IF NOT EXISTS total_purchased_diamonds BIGINT NOT NULL DEFAULT 0 CHECK (total_purchased_diamonds >= 0),
  ADD COLUMN IF NOT EXISTS total_earned_diamonds BIGINT NOT NULL DEFAULT 0 CHECK (total_earned_diamonds >= 0),
  ADD COLUMN IF NOT EXISTS total_spent_diamonds BIGINT NOT NULL DEFAULT 0 CHECK (total_spent_diamonds >= 0);

UPDATE wallet_accounts wa
SET
  total_purchased_diamonds = GREATEST(
    wa.total_purchased_diamonds,
    wa.purchased_diamonds,
    COALESCE((
      SELECT SUM(wt.purchased_delta)::BIGINT
      FROM wallet_transactions wt
      WHERE wt.user_id = wa.user_id AND wt.purchased_delta > 0 AND wt.status = 'completed'
    ), 0)
  ),
  total_earned_diamonds = GREATEST(
    wa.total_earned_diamonds,
    wa.earned_diamonds,
    COALESCE((
      SELECT SUM(wt.earned_delta)::BIGINT
      FROM wallet_transactions wt
      WHERE wt.user_id = wa.user_id AND wt.earned_delta > 0 AND wt.status = 'completed'
    ), 0)
  ),
  total_spent_diamonds = GREATEST(
    wa.total_spent_diamonds,
    COALESCE((
      SELECT ABS(SUM(wt.delta))::BIGINT
      FROM wallet_transactions wt
      WHERE wt.user_id = wa.user_id AND wt.delta < 0 AND wt.status = 'completed'
    ), 0)
  );

ALTER TABLE wallet_transactions
  DROP CONSTRAINT IF EXISTS wallet_transactions_entry_type_check,
  ADD CONSTRAINT wallet_transactions_entry_type_check CHECK (
    entry_type IN (
      'welcome_grant', 'demo_topup', 'gift_purchase', 'gift_sent', 'admin_adjustment',
      'diamond_purchase', 'recharge_bonus', 'task_reward', 'milestone_reward',
      'daily_reward', 'referral_reward', 'gift_received', 'background_purchase',
      'refund', 'legacy_diamond_credit'
    )
  );

CREATE TABLE IF NOT EXISTS user_gift_inventory (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  gift_id UUID NOT NULL REFERENCES gifts(id) ON DELETE RESTRICT,
  owned_quantity INTEGER NOT NULL DEFAULT 0 CHECK (owned_quantity >= 0),
  received_quantity INTEGER NOT NULL DEFAULT 0 CHECK (received_quantity >= 0),
  purchased_quantity INTEGER NOT NULL DEFAULT 0 CHECK (purchased_quantity >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, gift_id)
);

CREATE INDEX IF NOT EXISTS idx_user_gift_inventory_user_owned
  ON user_gift_inventory (user_id, owned_quantity DESC);

-- Backfill historical received gifts into inventory receipts
INSERT INTO user_gift_inventory (user_id, gift_id, received_quantity)
SELECT recipient_user_id, gift_id, SUM(quantity)::INT
FROM gift_transactions
WHERE delivery_status = 'delivered'
GROUP BY recipient_user_id, gift_id
ON CONFLICT (user_id, gift_id) DO UPDATE
SET received_quantity = GREATEST(user_gift_inventory.received_quantity, EXCLUDED.received_quantity);

ALTER TABLE gift_transactions
  ALTER COLUMN wallet_transaction_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS payment_source TEXT NOT NULL DEFAULT 'diamonds';

ALTER TABLE gift_transactions
  DROP CONSTRAINT IF EXISTS chk_gift_transactions_payment_source,
  ADD CONSTRAINT chk_gift_transactions_payment_source CHECK (
    payment_source IN ('diamonds', 'inventory')
    AND ((payment_source = 'diamonds' AND wallet_transaction_id IS NOT NULL) OR payment_source = 'inventory')
  );

-- =============================================================================
-- 3. Automatic Task Engine, Milestones & Verified Active Speaker Duration
-- =============================================================================
ALTER TABLE reward_tasks
  ADD COLUMN IF NOT EXISTS task_group TEXT NOT NULL DEFAULT 'daily' CHECK (task_group IN ('daily', 'special')),
  ADD COLUMN IF NOT EXISTS target_count INTEGER NOT NULL DEFAULT 1 CHECK (target_count >= 1),
  ADD COLUMN IF NOT EXISTS metric_type TEXT NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS reward_gift_id UUID REFERENCES gifts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reward_gift_qty INTEGER NOT NULL DEFAULT 0 CHECK (reward_gift_qty >= 0),
  ADD COLUMN IF NOT EXISTS go_route TEXT NOT NULL DEFAULT '/wallet',
  ADD COLUMN IF NOT EXISTS icon_key TEXT NOT NULL DEFAULT 'sparkles',
  ADD COLUMN IF NOT EXISTS display_order INTEGER NOT NULL DEFAULT 100;

UPDATE reward_tasks
SET active = FALSE, task_group = 'special'
WHERE task_code IN ('daily_check_in', 'complete_profile', 'voice_session_10m', 'host_session_20m');

INSERT INTO reward_tasks (
  task_code, category, task_group, title, description,
  reward_diamonds, reward_gift_id, reward_gift_qty,
  target_count, metric_type, minimum_engagement_seconds,
  go_route, icon_key, display_order, daily_limit, active
) VALUES
  (
    'truth_or_dare_5', 'daily_task', 'daily',
    'Truth or Dare', 'Play 5 rounds of Truth or Dare',
    13, NULL, 0,
    5, 'game_rounds_truth_or_dare', 0,
    '/games?game=truth_or_dare', 'flame', 10, 1, TRUE
  ),
  (
    'receive_3_gifts', 'daily_task', 'daily',
    'Receive Gifts', 'Receive 3 diamond gifts from users',
    13, (SELECT id FROM gifts WHERE name = 'Applause' LIMIT 1), 1,
    3, 'receive_diamond_gifts', 0,
    '/(tabs)/party', 'gift', 20, 1, TRUE
  ),
  (
    'ludo_5', 'daily_task', 'daily',
    'Ludo', 'Play 5 rounds of Ludo',
    13, NULL, 0,
    5, 'game_rounds_ludo', 0,
    '/games?game=ludo', 'dice', 30, 1, TRUE
  ),
  (
    'take_mic_15m', 'voice_participation', 'daily',
    'Take the Mic', 'Spend 15 minutes as an active speaker',
    13, NULL, 0,
    900, 'speaker_seconds', 900,
    '/(tabs)/party?liveOnly=1', 'mic', 40, 1, TRUE
  ),
  (
    'send_gifts_3_friends', 'daily_task', 'daily',
    'Send Gifts to Friends', 'Send gifts to 3 distinct friends',
    13, (SELECT id FROM gifts WHERE name = 'Applause' LIMIT 1), 1,
    3, 'send_gifts_distinct_friends', 0,
    '/friends', 'heart', 50, 1, TRUE
  ),
  (
    'send_gift_in_room', 'daily_task', 'daily',
    'Send Gifts in Room', 'Send a gift inside a live voice room',
    13, (SELECT id FROM gifts WHERE name = 'Applause' LIMIT 1), 1,
    1, 'send_gift_in_room', 0,
    '/(tabs)', 'sparkles', 60, 1, TRUE
  ),
  (
    'like_moment', 'engagement', 'daily',
    'Like a Moment', 'Like a community moment post',
    13, (SELECT id FROM gifts WHERE name = 'Applause' LIMIT 1), 1,
    1, 'like_moment', 0,
    '/moments', 'thumbs_up', 70, 1, TRUE
  ),
  (
    'carrom_5', 'daily_task', 'daily',
    'Carrom', 'Play 5 rounds of Carrom',
    13, NULL, 0,
    5, 'game_rounds_carrom', 0,
    '/games?game=carrom', 'target', 80, 1, TRUE
  ),
  (
    'dominoes_5', 'daily_task', 'daily',
    'Dominoes', 'Play 5 rounds of Dominoes',
    13, NULL, 0,
    5, 'game_rounds_dominoes', 0,
    '/games?game=dominoes', 'grid', 90, 1, TRUE
  ),
  (
    'snakes_and_ladders_5', 'daily_task', 'daily',
    'Snakes and Ladders', 'Play 5 rounds of Snakes and Ladders',
    13, NULL, 0,
    5, 'game_rounds_snakes_and_ladders', 0,
    '/games?game=snakes_and_ladders', 'trending_up', 100, 1, TRUE
  ),
  (
    'share_with_friends', 'engagement', 'daily',
    'Share with Friends', 'Complete a valid share action',
    13, (SELECT id FROM gifts WHERE name = 'Applause' LIMIT 1), 1,
    1, 'valid_share', 0,
    '/friends?action=share', 'share', 110, 1, TRUE
  )
ON CONFLICT (task_code) DO UPDATE SET
  category = EXCLUDED.category,
  task_group = EXCLUDED.task_group,
  title = EXCLUDED.title,
  description = EXCLUDED.description,
  reward_diamonds = EXCLUDED.reward_diamonds,
  reward_gift_id = EXCLUDED.reward_gift_id,
  reward_gift_qty = EXCLUDED.reward_gift_qty,
  target_count = EXCLUDED.target_count,
  metric_type = EXCLUDED.metric_type,
  minimum_engagement_seconds = EXCLUDED.minimum_engagement_seconds,
  go_route = EXCLUDED.go_route,
  icon_key = EXCLUDED.icon_key,
  display_order = EXCLUDED.display_order,
  active = TRUE,
  updated_at = now();

ALTER TABLE user_task_progress
  ADD COLUMN IF NOT EXISTS state TEXT NOT NULL DEFAULT 'IN_PROGRESS'
    CHECK (state IN ('IN_PROGRESS', 'CLAIMABLE', 'CLAIMED')),
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ;

ALTER TABLE reward_claims
  ALTER COLUMN wallet_transaction_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS reward_gift_id UUID REFERENCES gifts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reward_gift_qty INTEGER NOT NULL DEFAULT 0 CHECK (reward_gift_qty >= 0);

CREATE TABLE IF NOT EXISTS milestones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  milestone_code TEXT NOT NULL UNIQUE CHECK (char_length(milestone_code) BETWEEN 2 AND 80),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  metric_type TEXT NOT NULL,
  target_count INTEGER NOT NULL CHECK (target_count >= 1),
  reward_diamonds INTEGER NOT NULL DEFAULT 0 CHECK (reward_diamonds >= 0),
  reward_gift_id UUID REFERENCES gifts(id) ON DELETE SET NULL,
  reward_gift_qty INTEGER NOT NULL DEFAULT 0 CHECK (reward_gift_qty >= 0),
  is_repeatable BOOLEAN NOT NULL DEFAULT FALSE,
  go_route TEXT NOT NULL DEFAULT '/wallet',
  icon_key TEXT NOT NULL DEFAULT 'award',
  display_order INTEGER NOT NULL DEFAULT 100,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (reward_diamonds > 0 OR reward_gift_qty > 0)
);

INSERT INTO milestones (
  milestone_code, title, description, metric_type, target_count,
  reward_diamonds, reward_gift_id, reward_gift_qty,
  is_repeatable, go_route, icon_key, display_order, active
) VALUES
  (
    'create_own_room', 'Create Your Own Room', 'Create a voice room or space',
    'room_created', 1, 10, NULL, 0,
    FALSE, '/party/create', 'radio', 10, TRUE
  ),
  (
    'follow_3_friends', 'Follow Friends', 'Follow 3 friends on Tweo',
    'users_followed', 3, 0, (SELECT id FROM gifts WHERE name = 'Rose Bouquet' LIMIT 1), 2,
    FALSE, '/friends', 'user_plus', 20, TRUE
  ),
  (
    'get_10_likes', 'Get Likes', 'Receive 10 likes on your moment posts',
    'moment_likes_received', 10, 0, (SELECT id FROM gifts WHERE name = 'Warm Coffee' LIMIT 1), 1,
    FALSE, '/moments', 'heart', 30, TRUE
  ),
  (
    'get_5_followers', 'Get Followers', 'Reach 5 followers on Tweo',
    'followers_gained', 5, 10, NULL, 0,
    FALSE, '/(tabs)/profile', 'users', 40, TRUE
  ),
  (
    'first_day', 'First Day', 'Complete your first-day onboarding milestone',
    'first_day_completed', 1, 10, NULL, 0,
    FALSE, '/(auth)/profile-setup', 'sparkles', 50, TRUE
  )
ON CONFLICT (milestone_code) DO UPDATE SET
  title = EXCLUDED.title,
  description = EXCLUDED.description,
  metric_type = EXCLUDED.metric_type,
  target_count = EXCLUDED.target_count,
  reward_diamonds = EXCLUDED.reward_diamonds,
  reward_gift_id = EXCLUDED.reward_gift_id,
  reward_gift_qty = EXCLUDED.reward_gift_qty,
  go_route = EXCLUDED.go_route,
  icon_key = EXCLUDED.icon_key,
  display_order = EXCLUDED.display_order,
  active = TRUE,
  updated_at = now();

CREATE TABLE IF NOT EXISTS user_milestone_progress (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  milestone_id UUID NOT NULL REFERENCES milestones(id) ON DELETE CASCADE,
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0),
  state TEXT NOT NULL DEFAULT 'IN_PROGRESS' CHECK (state IN ('IN_PROGRESS', 'CLAIMABLE', 'CLAIMED')),
  completed_at TIMESTAMPTZ,
  claimed_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, milestone_id)
);

CREATE TABLE IF NOT EXISTS milestone_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  milestone_id UUID NOT NULL REFERENCES milestones(id) ON DELETE RESTRICT,
  wallet_transaction_id UUID UNIQUE REFERENCES wallet_transactions(id),
  idempotency_key TEXT NOT NULL,
  reward_diamonds INTEGER NOT NULL DEFAULT 0 CHECK (reward_diamonds >= 0),
  reward_gift_id UUID REFERENCES gifts(id) ON DELETE SET NULL,
  reward_gift_qty INTEGER NOT NULL DEFAULT 0 CHECK (reward_gift_qty >= 0),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key),
  UNIQUE (user_id, milestone_id)
);

CREATE TABLE IF NOT EXISTS task_activity_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (
    event_type IN (
      'GAME_COMPLETED',
      'GIFT_SENT',
      'GIFT_RECEIVED',
      'USER_FOLLOWED',
      'FOLLOWER_GAINED',
      'POST_LIKED',
      'POST_LIKE_RECEIVED',
      'ROOM_CREATED',
      'ROOM_SPEAKER_TIME_RECORDED',
      'VALID_SHARE_COMPLETED',
      'USER_JOINED_ROOM',
      'USER_LEFT_ROOM',
      'FIRST_DAY_COMPLETED'
    )
  ),
  idempotency_key TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, event_type, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_task_activity_events_user_created
  ON task_activity_events (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS speaker_time_segments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES voice_sessions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_at_segment TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ,
  counted_seconds INTEGER NOT NULL DEFAULT 0 CHECK (counted_seconds >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_speaker_time_active_user_session
  ON speaker_time_segments (user_id, session_id)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_speaker_time_user_started
  ON speaker_time_segments (user_id, started_at DESC);

-- =============================================================================
-- 4. One-Way Follows, Moments & Validated Shares
-- =============================================================================
CREATE TABLE IF NOT EXISTS user_follows (
  follower_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  followed_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_user_id, followed_user_id),
  CHECK (follower_user_id <> followed_user_id)
);

CREATE INDEX IF NOT EXISTS idx_user_follows_followed_time
  ON user_follows (followed_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS moments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  author_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 500),
  category TEXT NOT NULL DEFAULT 'general',
  space_id UUID REFERENCES spaces(id) ON DELETE SET NULL,
  likes_count INTEGER NOT NULL DEFAULT 0 CHECK (likes_count >= 0),
  visibility TEXT NOT NULL DEFAULT 'PUBLIC' CHECK (visibility IN ('PUBLIC', 'FRIENDS')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deleted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_moments_feed_active
  ON moments (created_at DESC, id DESC)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_moments_author_active
  ON moments (author_user_id, created_at DESC, id DESC)
  WHERE status = 'active';

CREATE TABLE IF NOT EXISTS moment_likes (
  moment_id UUID NOT NULL REFERENCES moments(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (moment_id, user_id)
);

CREATE TABLE IF NOT EXISTS share_actions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('space', 'session', 'game', 'profile', 'app')),
  target_id TEXT,
  recipient_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  channel TEXT NOT NULL DEFAULT 'in_app',
  idempotency_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)
);

-- =============================================================================
-- 5. Close Friends Mutual Relationship System
-- =============================================================================
CREATE TABLE IF NOT EXISTS close_friend_levels (
  level SMALLINT PRIMARY KEY CHECK (level BETWEEN 1 AND 10),
  level_name TEXT NOT NULL UNIQUE,
  min_score INTEGER NOT NULL CHECK (min_score >= 0),
  badge_color TEXT NOT NULL,
  perks_description TEXT NOT NULL
);

INSERT INTO close_friend_levels (level, level_name, min_score, badge_color, perks_description) VALUES
  (1, 'New Connection', 0, '#9C8894', 'You just started interacting with each other.'),
  (2, 'Good Friend', 100, '#10B981', 'Regular conversations, rooms, or games together.'),
  (3, 'Close Friend', 350, '#D9385A', 'Strong mutual bond across Tweo activities.'),
  (4, 'Best Friend', 800, '#F59E0B', 'Top inner-circle bond with exclusive flair.')
ON CONFLICT (level) DO UPDATE SET
  level_name = EXCLUDED.level_name,
  min_score = EXCLUDED.min_score,
  badge_color = EXCLUDED.badge_color,
  perks_description = EXCLUDED.perks_description;

CREATE TABLE IF NOT EXISTS close_friend_scores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_low_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_high_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  score INTEGER NOT NULL DEFAULT 0 CHECK (score >= 0),
  level SMALLINT NOT NULL DEFAULT 1 REFERENCES close_friend_levels(level),
  chat_points INTEGER NOT NULL DEFAULT 0 CHECK (chat_points >= 0),
  voice_points INTEGER NOT NULL DEFAULT 0 CHECK (voice_points >= 0),
  gift_points INTEGER NOT NULL DEFAULT 0 CHECK (gift_points >= 0),
  game_points INTEGER NOT NULL DEFAULT 0 CHECK (game_points >= 0),
  other_points INTEGER NOT NULL DEFAULT 0 CHECK (other_points >= 0),
  last_interaction_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (user_low_id < user_high_id),
  UNIQUE (user_low_id, user_high_id)
);

CREATE INDEX IF NOT EXISTS idx_close_friend_scores_low_score
  ON close_friend_scores (user_low_id, score DESC, last_interaction_at DESC);

CREATE INDEX IF NOT EXISTS idx_close_friend_scores_high_score
  ON close_friend_scores (user_high_id, score DESC, last_interaction_at DESC);

CREATE TABLE IF NOT EXISTS close_friend_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_low_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_high_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  signal_type TEXT NOT NULL CHECK (
    signal_type IN (
      'dm_message',
      'voice_co_presence',
      'voice_interaction',
      'gift_sent',
      'game_played',
      'friend_milestone'
    )
  ),
  points INTEGER NOT NULL CHECK (points > 0),
  dedup_key TEXT NOT NULL,
  period_day TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_low_id, user_high_id, signal_type, dedup_key)
);

CREATE INDEX IF NOT EXISTS idx_close_friend_events_daily_cap
  ON close_friend_events (user_low_id, user_high_id, period_day, signal_type);

-- =============================================================================
-- 6. Room Background Customization
-- =============================================================================
CREATE TABLE IF NOT EXISTS room_backgrounds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE CHECK (char_length(code) BETWEEN 3 AND 64),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('free', 'premium')),
  price_diamonds INTEGER NOT NULL DEFAULT 0 CHECK (
    (tier = 'free' AND price_diamonds = 0) OR (tier = 'premium' AND price_diamonds > 0)
  ),
  preview_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  display_order INTEGER NOT NULL DEFAULT 100,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO room_backgrounds (code, title, description, tier, price_diamonds, preview_config, display_order) VALUES
  (
    'bg_free_01', 'Free Background 1', 'Velvet Midnight — Deep plum studio backdrop with rose aura.',
    'free', 0,
    '{"gradient":["#2A0B1B","#140B12","#0E060D"],"auraColor":"#B80D48","accentColor":"#F5C75E","usesTexture":true}'::jsonb,
    10
  ),
  (
    'bg_free_02', 'Free Background 2', 'Berry Horizon — Warm sunset crimson glow for lively hangouts.',
    'free', 0,
    '{"gradient":["#461029","#240B1A","#140B12"],"auraColor":"#D9385A","accentColor":"#E86A4A","usesTexture":false}'::jsonb,
    20
  ),
  (
    'bg_premium_01', 'Premium Background 1', 'Crimson Crown Aurora — Regal ruby shimmer and golden stage halo.',
    'premium', 120,
    '{"gradient":["#5C0B2C","#2E091E","#120711"],"auraColor":"#FF3B7F","accentColor":"#FFD166","usesTexture":false,"sparkles":true}'::jsonb,
    30
  ),
  (
    'bg_premium_02', 'Premium Background 2', 'Celestial Velvet Galaxy — Electric violet nebula with starlit accents.',
    'premium', 250,
    '{"gradient":["#3E1042","#1F092A","#100617"],"auraColor":"#E056FD","accentColor":"#70DDB0","usesTexture":false,"sparkles":true}'::jsonb,
    40
  )
ON CONFLICT (code) DO UPDATE SET
  title = EXCLUDED.title,
  description = EXCLUDED.description,
  tier = EXCLUDED.tier,
  price_diamonds = EXCLUDED.price_diamonds,
  preview_config = EXCLUDED.preview_config,
  display_order = EXCLUDED.display_order,
  active = TRUE;

CREATE TABLE IF NOT EXISTS user_backgrounds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  background_id UUID NOT NULL REFERENCES room_backgrounds(id) ON DELETE RESTRICT,
  purchase_price_diamonds INTEGER NOT NULL DEFAULT 0 CHECK (purchase_price_diamonds >= 0),
  wallet_transaction_id UUID REFERENCES wallet_transactions(id) ON DELETE RESTRICT,
  idempotency_key TEXT NOT NULL,
  purchased_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, background_id),
  UNIQUE (user_id, idempotency_key)
);

ALTER TABLE spaces
  ADD COLUMN IF NOT EXISTS background_code TEXT NOT NULL DEFAULT 'bg_free_01' REFERENCES room_backgrounds(code);
ALTER TABLE voice_sessions
  ADD COLUMN IF NOT EXISTS background_code TEXT NOT NULL DEFAULT 'bg_free_01' REFERENCES room_backgrounds(code);
ALTER TABLE rooms
  ADD COLUMN IF NOT EXISTS background_code TEXT NOT NULL DEFAULT 'bg_free_01' REFERENCES room_backgrounds(code);

-- =============================================================================
-- 7. Multiplayer Games System
-- =============================================================================
CREATE TABLE IF NOT EXISTS games (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  min_players INTEGER NOT NULL CHECK (min_players >= 2),
  max_players INTEGER NOT NULL CHECK (max_players >= min_players AND max_players <= 8),
  default_rounds INTEGER NOT NULL DEFAULT 5 CHECK (default_rounds BETWEEN 1 AND 20),
  icon_key TEXT NOT NULL,
  accent_color TEXT NOT NULL,
  display_order INTEGER NOT NULL DEFAULT 100,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  config JSONB NOT NULL DEFAULT '{}'::jsonb
);

INSERT INTO games (code, name, description, category, min_players, max_players, default_rounds, icon_key, accent_color, display_order) VALUES
  (
    'truth_or_dare', 'Truth or Dare',
    'Spin the bottle and answer bold truths or playful voice dares with friends.',
    'party', 2, 8, 5, 'flame', '#D9385A', 10
  ),
  (
    'ludo', 'Ludo',
    'Roll server-verified dice, advance your token home, and challenge rivals.',
    'board', 2, 4, 5, 'dice', '#B80D48', 20
  ),
  (
    'dominoes', 'Dominoes',
    'Match numbered tiles along both chain ends in strategic turn-based rounds.',
    'table', 2, 4, 5, 'grid', '#9C0A3D', 30
  ),
  (
    'carrom', 'Carrom',
    'Aim your striker shot, sink coins and the queen across dynamic rounds.',
    'arcade', 2, 4, 5, 'target', '#E86A4A', 40
  ),
  (
    'snakes_and_ladders', 'Snakes and Ladders',
    'Race to square 100 climbing lucky ladders while dodging tricky snakes.',
    'board', 2, 4, 5, 'trending_up', '#7C3AED', 50
  )
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  category = EXCLUDED.category,
  min_players = EXCLUDED.min_players,
  max_players = EXCLUDED.max_players,
  default_rounds = EXCLUDED.default_rounds,
  icon_key = EXCLUDED.icon_key,
  accent_color = EXCLUDED.accent_color,
  display_order = EXCLUDED.display_order,
  active = TRUE;

CREATE TABLE IF NOT EXISTS game_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  game_code TEXT NOT NULL REFERENCES games(code) ON DELETE RESTRICT,
  creator_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  voice_session_id UUID REFERENCES voice_sessions(id) ON DELETE SET NULL,
  space_id UUID REFERENCES spaces(id) ON DELETE SET NULL,
  title TEXT,
  status TEXT NOT NULL DEFAULT 'WAITING' CHECK (status IN ('WAITING', 'ACTIVE', 'COMPLETED', 'CANCELLED')),
  visibility TEXT NOT NULL DEFAULT 'PUBLIC' CHECK (visibility IN ('PUBLIC', 'FRIENDS', 'PRIVATE')),
  max_players INTEGER NOT NULL DEFAULT 4 CHECK (max_players BETWEEN 2 AND 8),
  current_turn_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  round_number INTEGER NOT NULL DEFAULT 0 CHECK (round_number >= 0),
  target_rounds INTEGER NOT NULL DEFAULT 5 CHECK (target_rounds BETWEEN 1 AND 20),
  state_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  state_version INTEGER NOT NULL DEFAULT 1 CHECK (state_version >= 1),
  winner_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  idempotency_key TEXT,
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (creator_user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_game_sessions_active
  ON game_sessions (status, game_code, created_at DESC)
  WHERE status IN ('WAITING', 'ACTIVE');

CREATE INDEX IF NOT EXISTS idx_game_sessions_voice_session
  ON game_sessions (voice_session_id)
  WHERE voice_session_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS game_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  game_session_id UUID NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seat_index INTEGER NOT NULL CHECK (seat_index >= 0 AND seat_index < 8),
  status TEXT NOT NULL DEFAULT 'JOINED' CHECK (status IN ('JOINED', 'LEFT')),
  score INTEGER NOT NULL DEFAULT 0,
  rounds_completed INTEGER NOT NULL DEFAULT 0,
  is_winner BOOLEAN NOT NULL DEFAULT FALSE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  left_at TIMESTAMPTZ,
  UNIQUE (game_session_id, user_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_game_participants_active_seat
  ON game_participants (game_session_id, seat_index)
  WHERE status = 'JOINED';

CREATE TABLE IF NOT EXISTS game_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  game_session_id UUID NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
  sender_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED', 'EXPIRED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  responded_at TIMESTAMPTZ,
  CHECK (sender_user_id <> recipient_user_id),
  UNIQUE (game_session_id, recipient_user_id)
);

CREATE INDEX IF NOT EXISTS idx_game_invitations_recipient
  ON game_invitations (recipient_user_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS game_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  game_session_id UUID NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
  game_code TEXT NOT NULL REFERENCES games(code) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  outcome TEXT NOT NULL CHECK (outcome IN ('win', 'loss', 'draw', 'completed')),
  rank INTEGER NOT NULL CHECK (rank >= 1),
  score INTEGER NOT NULL DEFAULT 0,
  rounds_completed INTEGER NOT NULL DEFAULT 1,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (game_session_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_game_results_user_time
  ON game_results (user_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS game_achievements (
  code TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  game_code TEXT REFERENCES games(code) ON DELETE SET NULL,
  threshold INTEGER NOT NULL DEFAULT 1 CHECK (threshold >= 1),
  icon_key TEXT NOT NULL
);

INSERT INTO game_achievements (code, title, description, game_code, threshold, icon_key) VALUES
  ('first_match_win', 'First Victory', 'Win your first multiplayer game match.', NULL, 1, 'award'),
  ('five_matches_played', 'Social Gamer', 'Complete 5 multiplayer game matches.', NULL, 5, 'sparkles'),
  ('truth_dare_star', 'Truth or Dare Star', 'Complete 3 Truth or Dare sessions.', 'truth_or_dare', 3, 'flame'),
  ('ludo_champion', 'Ludo Strategist', 'Win 3 Ludo matches.', 'ludo', 3, 'dice'),
  ('carrom_striker', 'Carrom Striker', 'Win 3 Carrom matches.', 'carrom', 3, 'target')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS user_game_achievements (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  achievement_code TEXT NOT NULL REFERENCES game_achievements(code) ON DELETE CASCADE,
  unlocked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, achievement_code)
);

-- =============================================================================
-- 8. Expand Notifications Types for Social Platform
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
      'new_follower'
    )
  );
