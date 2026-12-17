-- 0013_wallet_gift_hardening.sql
-- Harden Virtual Gift System and Demo Wallet ledger invariants, gift categories & ordering,
-- idempotency payload digests, delivery status tracking, and transactional gift outbox support.

-- 1. Gift catalogue categories & deterministic display ordering
ALTER TABLE gifts
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'appreciation',
  ADD COLUMN IF NOT EXISTS display_order INTEGER NOT NULL DEFAULT 100;

UPDATE gifts SET category = 'appreciation', display_order = 10 WHERE name = 'Applause';
UPDATE gifts SET category = 'appreciation', display_order = 20 WHERE name = 'Warm Coffee';
UPDATE gifts SET category = 'spotlight', display_order = 30 WHERE name = 'Spotlight';
UPDATE gifts SET category = 'celebration', display_order = 40 WHERE name = 'Studio Mic';
UPDATE gifts SET category = 'vip', display_order = 50 WHERE name = 'Encore Trophy';

ALTER TABLE gifts
  DROP CONSTRAINT IF EXISTS chk_gifts_category,
  ADD CONSTRAINT chk_gifts_category CHECK (
    category IN ('appreciation', 'celebration', 'spotlight', 'vip')
  );

INSERT INTO gifts (name, description, icon_key, coin_cost, tier, category, display_order, active) VALUES
  ('Rose Bouquet', 'Send warm roses to bright voices', 'heart', 35, 'standard', 'appreciation', 25, TRUE),
  ('Confetti Burst', 'Celebrate a memorable room moment', 'flame', 75, 'standard', 'celebration', 35, TRUE),
  ('Royal Crown', 'Top-tier honor for an extraordinary host', 'crown', 500, 'featured', 'vip', 60, TRUE)
ON CONFLICT (name) DO NOTHING;

CREATE INDEX IF NOT EXISTS idx_gifts_active_category_order
  ON gifts (active, category, display_order ASC, coin_cost ASC, name ASC);

-- 2. Wallet accounts identity & creation timestamps
ALTER TABLE wallet_accounts
  ADD COLUMN IF NOT EXISTS wallet_id UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();

UPDATE wallet_accounts wa
SET created_at = LEAST(
  wa.created_at,
  COALESCE(
    (SELECT MIN(wt.created_at) FROM wallet_transactions wt WHERE wt.user_id = wa.user_id),
    wa.updated_at,
    now()
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_wallet_accounts_wallet_id
  ON wallet_accounts (wallet_id);

-- 3. Gift transaction delivery lifecycle & idempotency payload digests
ALTER TABLE gift_transactions
  ADD COLUMN IF NOT EXISTS delivery_status TEXT NOT NULL DEFAULT 'delivered',
  ADD COLUMN IF NOT EXISTS request_payload_hash TEXT;

ALTER TABLE gift_transactions
  DROP CONSTRAINT IF EXISTS chk_gift_tx_delivery_status,
  ADD CONSTRAINT chk_gift_tx_delivery_status CHECK (
    delivery_status IN ('pending', 'committed', 'delivered', 'failed')
  );

CREATE INDEX IF NOT EXISTS idx_gift_transactions_sender_created_id
  ON gift_transactions (sender_user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_gift_transactions_recipient_created_id
  ON gift_transactions (recipient_user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_gift_transactions_room_created_id
  ON gift_transactions (room_id, created_at DESC, id DESC);

-- 4. Wallet ledger integrity: balance_before, status, metadata, actor, gift link & payload digest
ALTER TABLE wallet_transactions
  ADD COLUMN IF NOT EXISTS balance_before INTEGER,
  ADD COLUMN IF NOT EXISTS gift_transaction_id UUID REFERENCES gift_transactions(id),
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'completed',
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS actor_admin_id UUID REFERENCES admin_users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS request_payload_hash TEXT;

UPDATE wallet_transactions
SET balance_before = balance_after - delta
WHERE balance_before IS NULL;

UPDATE wallet_transactions wt
SET gift_transaction_id = gt.id
FROM gift_transactions gt
WHERE gt.wallet_transaction_id = wt.id
  AND wt.gift_transaction_id IS NULL;

UPDATE wallet_transactions
SET actor_user_id = user_id
WHERE actor_user_id IS NULL
  AND entry_type IN ('welcome_grant', 'demo_topup', 'gift_sent');

ALTER TABLE wallet_transactions
  ALTER COLUMN balance_before SET NOT NULL;

ALTER TABLE wallet_transactions
  DROP CONSTRAINT IF EXISTS chk_wallet_tx_balance_before_nonneg,
  DROP CONSTRAINT IF EXISTS chk_wallet_tx_balance_equation,
  DROP CONSTRAINT IF EXISTS chk_wallet_tx_status,
  ADD CONSTRAINT chk_wallet_tx_balance_before_nonneg CHECK (balance_before >= 0),
  ADD CONSTRAINT chk_wallet_tx_balance_equation CHECK (balance_after = balance_before + delta),
  ADD CONSTRAINT chk_wallet_tx_status CHECK (status IN ('pending', 'completed', 'failed', 'reversed'));

CREATE INDEX IF NOT EXISTS idx_wallet_transactions_user_created_id
  ON wallet_transactions (user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_wallet_transactions_gift_tx
  ON wallet_transactions (gift_transaction_id)
  WHERE gift_transaction_id IS NOT NULL;
