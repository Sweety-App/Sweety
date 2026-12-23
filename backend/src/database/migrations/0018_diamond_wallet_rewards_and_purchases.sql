-- Production diamond ledger, Google Play consumables, and configurable rewards.
-- Existing coin balances remain available as earned diamonds; historical rows are preserved.

ALTER TABLE wallet_accounts
  ADD COLUMN IF NOT EXISTS purchased_diamonds INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS earned_diamonds INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS wallet_debt INTEGER NOT NULL DEFAULT 0;

UPDATE wallet_accounts
SET earned_diamonds = coin_balance
WHERE purchased_diamonds = 0 AND earned_diamonds = 0 AND coin_balance > 0;

ALTER TABLE wallet_accounts
  DROP CONSTRAINT IF EXISTS chk_wallet_diamond_balance,
  ADD CONSTRAINT chk_wallet_purchased_diamonds_nonnegative CHECK (purchased_diamonds >= 0),
  ADD CONSTRAINT chk_wallet_earned_diamonds_nonnegative CHECK (earned_diamonds >= 0),
  ADD CONSTRAINT chk_wallet_debt_nonnegative CHECK (wallet_debt >= 0),
  ADD CONSTRAINT chk_wallet_diamond_balance CHECK (coin_balance = purchased_diamonds + earned_diamonds);

ALTER TABLE wallet_transactions
  ADD COLUMN IF NOT EXISTS purchased_delta INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS earned_delta INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS debt_delta INTEGER NOT NULL DEFAULT 0;

UPDATE wallet_transactions
SET earned_delta = delta
WHERE purchased_delta = 0 AND earned_delta = 0;

ALTER TABLE wallet_transactions
  DROP CONSTRAINT IF EXISTS chk_wallet_transaction_diamond_buckets,
  DROP CONSTRAINT IF EXISTS wallet_transactions_delta_check,
  ADD CONSTRAINT chk_wallet_transaction_diamond_buckets
    CHECK (
      delta = purchased_delta + earned_delta
      AND (delta <> 0 OR debt_delta <> 0)
    );

ALTER TABLE wallet_transactions
  DROP CONSTRAINT IF EXISTS wallet_transactions_entry_type_check,
  ADD CONSTRAINT wallet_transactions_entry_type_check CHECK (
    entry_type IN (
      'welcome_grant', 'demo_topup', 'gift_sent', 'admin_adjustment',
      'diamond_purchase', 'recharge_bonus', 'task_reward', 'daily_reward',
      'referral_reward', 'gift_received', 'refund', 'legacy_diamond_credit'
    )
  );

CREATE TABLE IF NOT EXISTS diamond_packages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id TEXT NOT NULL UNIQUE CHECK (char_length(product_id) BETWEEN 3 AND 150),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 2 AND 80),
  diamond_amount INTEGER NOT NULL CHECK (diamond_amount > 0),
  bonus_amount INTEGER NOT NULL DEFAULT 0 CHECK (bonus_amount >= 0),
  display_order INTEGER NOT NULL DEFAULT 100,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO diamond_packages (product_id, name, diamond_amount, bonus_amount, display_order) VALUES
  ('tweo_diamonds_100', '100 Diamonds', 100, 0, 10),
  ('tweo_diamonds_550', '550 Diamonds', 500, 50, 20),
  ('tweo_diamonds_1200', '1,200 Diamonds', 1000, 200, 30),
  ('tweo_diamonds_3000', '3,000 Diamonds', 2500, 500, 40),
  ('tweo_diamonds_6500', '6,500 Diamonds', 5000, 1500, 50),
  ('tweo_diamonds_14000', '14,000 Diamonds', 10000, 4000, 60)
ON CONFLICT (product_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS purchase_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  package_id UUID NOT NULL REFERENCES diamond_packages(id) ON DELETE RESTRICT,
  store TEXT NOT NULL CHECK (store IN ('google_play')),
  product_id TEXT NOT NULL,
  purchase_token TEXT NOT NULL UNIQUE,
  order_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'credited', 'refunded', 'revoked', 'failed')),
  purchased_at TIMESTAMPTZ,
  verified_at TIMESTAMPTZ,
  wallet_transaction_id UUID REFERENCES wallet_transactions(id),
  request_payload_hash TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_purchase_orders_user_created
  ON purchase_orders (user_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS reward_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_code TEXT NOT NULL UNIQUE CHECK (char_length(task_code) BETWEEN 2 AND 80),
  category TEXT NOT NULL CHECK (
    category IN ('daily_login', 'daily_task', 'profile_completion', 'referral', 'voice_participation', 'hosting', 'chat', 'engagement')
  ),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  reward_diamonds INTEGER NOT NULL CHECK (reward_diamonds > 0),
  cooldown_seconds INTEGER NOT NULL DEFAULT 0 CHECK (cooldown_seconds >= 0),
  daily_limit INTEGER NOT NULL DEFAULT 1 CHECK (daily_limit BETWEEN 1 AND 100),
  minimum_engagement_seconds INTEGER NOT NULL DEFAULT 0 CHECK (minimum_engagement_seconds >= 0),
  criteria JSONB NOT NULL DEFAULT '{}'::jsonb,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO reward_tasks (task_code, category, title, description, reward_diamonds, minimum_engagement_seconds) VALUES
  ('daily_check_in', 'daily_login', 'Daily check-in', 'Open Tweo and claim today’s reward.', 10, 0),
  ('complete_profile', 'profile_completion', 'Complete your profile', 'Add your profile details to Tweo.', 50, 0),
  ('voice_session_10m', 'voice_participation', 'Join a live room', 'Participate in a live room for at least 10 minutes.', 25, 600),
  ('host_session_20m', 'hosting', 'Host a live room', 'Host a live room for at least 20 minutes.', 50, 1200)
ON CONFLICT (task_code) DO NOTHING;

CREATE TABLE IF NOT EXISTS user_task_progress (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_id UUID NOT NULL REFERENCES reward_tasks(id) ON DELETE CASCADE,
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0),
  period_key TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, task_id, period_key)
);

CREATE TABLE IF NOT EXISTS reward_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  task_id UUID NOT NULL REFERENCES reward_tasks(id) ON DELETE RESTRICT,
  wallet_transaction_id UUID NOT NULL UNIQUE REFERENCES wallet_transactions(id),
  idempotency_key TEXT NOT NULL,
  period_key TEXT NOT NULL,
  reward_diamonds INTEGER NOT NULL CHECK (reward_diamonds > 0),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key),
  UNIQUE (user_id, task_id, period_key)
);

CREATE INDEX IF NOT EXISTS idx_reward_claims_user_created
  ON reward_claims (user_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS engagement_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_key TEXT NOT NULL UNIQUE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ,
  foreground_seconds INTEGER NOT NULL DEFAULT 0 CHECK (foreground_seconds >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'expired')),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_engagement_sessions_user_started
  ON engagement_sessions (user_id, started_at DESC);

ALTER TABLE gift_transactions
  ALTER COLUMN room_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS context_type TEXT NOT NULL DEFAULT 'room'
    CHECK (context_type IN ('room', 'session', 'direct', 'profile')),
  ADD COLUMN IF NOT EXISTS context_id UUID;

UPDATE gift_transactions SET context_id = room_id WHERE context_type = 'room' AND context_id IS NULL;
UPDATE gift_transactions
SET context_type = 'session', context_id = session_id
WHERE room_id IS NULL AND session_id IS NOT NULL;

ALTER TABLE gift_transactions
  DROP CONSTRAINT IF EXISTS chk_gift_transactions_target,
  ADD CONSTRAINT chk_gift_transactions_target CHECK (
    room_id IS NOT NULL OR session_id IS NOT NULL OR context_type IN ('direct', 'profile')
  );
