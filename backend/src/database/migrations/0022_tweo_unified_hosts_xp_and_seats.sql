-- 0022_tweo_unified_hosts_xp_and_seats.sql
-- TWEO Unified Live Room, Multi-Host Constraint, Progressive Seat Unlocking,
-- Separate Profile & Space XP Ledgers, Listener Milestones & Mic/New-Tag Tracking.
-- Additive & non-destructive: preserves all existing users, wallets, gifts, spaces, and sessions.

-- =============================================================================
-- 1. Relax 0017 Fixed 10-Seat Checks to Support Level-Based Unlocking (5..10)
-- =============================================================================
ALTER TABLE spaces
  ALTER COLUMN default_max_speakers SET DEFAULT 5;

ALTER TABLE spaces
  DROP CONSTRAINT IF EXISTS spaces_default_max_speakers_check,
  ADD CONSTRAINT spaces_default_max_speakers_check CHECK (default_max_speakers BETWEEN 5 AND 10);

ALTER TABLE voice_sessions
  ALTER COLUMN max_speakers SET DEFAULT 5;

ALTER TABLE voice_sessions
  DROP CONSTRAINT IF EXISTS voice_sessions_max_speakers_check,
  ADD CONSTRAINT voice_sessions_max_speakers_check CHECK (max_speakers BETWEEN 5 AND 10);

ALTER TABLE rooms
  ALTER COLUMN max_speakers SET DEFAULT 5;

ALTER TABLE rooms
  DROP CONSTRAINT IF EXISTS rooms_max_speakers_check,
  ADD CONSTRAINT rooms_max_speakers_check CHECK (max_speakers BETWEEN 5 AND 10);

ALTER TABLE platform_settings
  ALTER COLUMN default_max_speakers SET DEFAULT 5;

ALTER TABLE platform_settings
  DROP CONSTRAINT IF EXISTS platform_settings_default_max_speakers_check,
  ADD CONSTRAINT platform_settings_default_max_speakers_check CHECK (default_max_speakers BETWEEN 5 AND 10);

-- =============================================================================
-- 2. Personal Profile XP, One-Time New-Tag Bonus & Permanent Space Leveling
-- =============================================================================
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS xp_total BIGINT NOT NULL DEFAULT 0 CHECK (xp_total >= 0),
  ADD COLUMN IF NOT EXISTS xp_level INTEGER NOT NULL DEFAULT 1 CHECK (xp_level >= 1),
  ADD COLUMN IF NOT EXISTS new_tag_mic_bonus_claimed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS new_tag_mic_bonus_space_id UUID REFERENCES spaces(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS new_tag_mic_bonus_session_id UUID REFERENCES voice_sessions(id) ON DELETE SET NULL;

ALTER TABLE spaces
  ADD COLUMN IF NOT EXISTS xp_total BIGINT NOT NULL DEFAULT 0 CHECK (xp_total >= 0),
  ADD COLUMN IF NOT EXISTS level INTEGER NOT NULL DEFAULT 1 CHECK (level >= 1),
  ADD COLUMN IF NOT EXISTS xp_updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

UPDATE spaces
SET default_max_speakers = LEAST(10, 5 + FLOOR((level - 1) * 5.0 / 11.0)::INT)
WHERE level = 1 AND default_max_speakers = 10;

-- =============================================================================
-- 3. Unified Live Discovery & Activity Types on Voice Sessions
-- =============================================================================
ALTER TABLE voice_sessions
  ADD COLUMN IF NOT EXISTS activity_type TEXT NOT NULL DEFAULT 'voice';

ALTER TABLE voice_sessions
  DROP CONSTRAINT IF EXISTS chk_voice_sessions_activity_type,
  ADD CONSTRAINT chk_voice_sessions_activity_type CHECK (
    activity_type IN ('voice', 'game', 'music', 'chill', 'community')
  );

CREATE INDEX IF NOT EXISTS idx_voice_sessions_live_discovery
  ON voice_sessions (status, activity_type, last_activity_at DESC, id DESC)
  WHERE status IN ('CREATED', 'OPEN', 'LIVE', 'EMPTY');

-- =============================================================================
-- 4. Multi-Host Cap (Max 4 Hosts = 1 Primary + Max 3 Co-Hosts) & Background State
-- =============================================================================
ALTER TABLE session_participants
  ADD COLUMN IF NOT EXISTS is_backgrounded BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS backgrounded_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION enforce_session_max_hosts()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  active_host_count INTEGER;
BEGIN
  IF NEW.left_at IS NULL
     AND NEW.status IN ('PENDING', 'JOINED', 'DISCONNECTED')
     AND NEW.role IN ('HOST', 'CO_HOST') THEN
    SELECT COUNT(*)::INT
    INTO active_host_count
    FROM session_participants
    WHERE session_id = NEW.session_id
      AND id <> NEW.id
      AND left_at IS NULL
      AND status IN ('PENDING', 'JOINED', 'DISCONNECTED')
      AND role IN ('HOST', 'CO_HOST');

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
  BEFORE INSERT OR UPDATE OF role, status, left_at
  ON session_participants
  FOR EACH ROW
  EXECUTE FUNCTION enforce_session_max_hosts();

-- =============================================================================
-- 5. Gift Refund Status, Mic Time Tracking & Configurable XP Rules
-- =============================================================================
ALTER TABLE gift_transactions
  ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS refund_reason TEXT;

ALTER TABLE gift_transactions
  DROP CONSTRAINT IF EXISTS chk_gift_tx_delivery_status,
  ADD CONSTRAINT chk_gift_tx_delivery_status CHECK (
    delivery_status IN ('pending', 'committed', 'delivered', 'failed', 'refunded', 'reversed')
  );

DO $$
BEGIN
  IF to_regclass('public.speaker_time_segments') IS NOT NULL THEN
    ALTER TABLE speaker_time_segments
      ADD COLUMN IF NOT EXISTS xp_credited_seconds INTEGER NOT NULL DEFAULT 0 CHECK (xp_credited_seconds >= 0);
  END IF;
END
$$;

ALTER TABLE platform_settings
  ADD COLUMN IF NOT EXISTS gift_sender_xp_bps INTEGER NOT NULL DEFAULT 2000 CHECK (gift_sender_xp_bps BETWEEN 0 AND 10000),
  ADD COLUMN IF NOT EXISTS gift_receiver_xp_bps INTEGER NOT NULL DEFAULT 1000 CHECK (gift_receiver_xp_bps BETWEEN 0 AND 10000),
  ADD COLUMN IF NOT EXISTS gift_space_xp_bps INTEGER NOT NULL DEFAULT 4000 CHECK (gift_space_xp_bps BETWEEN 0 AND 10000),
  ADD COLUMN IF NOT EXISTS mic_activation_xp INTEGER NOT NULL DEFAULT 5 CHECK (mic_activation_xp >= 0),
  ADD COLUMN IF NOT EXISTS active_mic_xp_per_5m INTEGER NOT NULL DEFAULT 1 CHECK (active_mic_xp_per_5m >= 0),
  ADD COLUMN IF NOT EXISTS new_user_mic_bonus_xp INTEGER NOT NULL DEFAULT 10 CHECK (new_user_mic_bonus_xp >= 0),
  ADD COLUMN IF NOT EXISTS new_user_window_days INTEGER NOT NULL DEFAULT 7 CHECK (new_user_window_days BETWEEN 1 AND 365),
  ADD COLUMN IF NOT EXISTS listener_milestone_step INTEGER NOT NULL DEFAULT 10 CHECK (listener_milestone_step >= 1),
  ADD COLUMN IF NOT EXISTS listener_milestone_xp INTEGER NOT NULL DEFAULT 5 CHECK (listener_milestone_xp >= 0),
  ADD COLUMN IF NOT EXISTS listener_milestone_per_session_once BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS active_mic_foreground_muted_counts BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS gift_inventory_awards_xp BOOLEAN NOT NULL DEFAULT FALSE;

-- =============================================================================
-- 6. Separate Immutable XP Ledgers & Session Milestone / Activation Deduplication
-- =============================================================================
CREATE TABLE IF NOT EXISTS profile_xp_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_type TEXT NOT NULL DEFAULT 'USER_PROFILE' CHECK (recipient_type = 'USER_PROFILE'),
  recipient_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  source_space_id UUID REFERENCES spaces(id) ON DELETE SET NULL,
  source_session_id UUID REFERENCES voice_sessions(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (
    event_type IN ('GIFT_SENT', 'GIFT_RECEIVED', 'XP_REVERSAL', 'ADMIN_ADJUSTMENT')
  ),
  xp_amount BIGINT NOT NULL,
  balance_before BIGINT NOT NULL CHECK (balance_before >= 0),
  balance_after BIGINT NOT NULL CHECK (balance_after >= 0),
  reference_entity_type TEXT,
  reference_entity_id UUID,
  reversal_of_id UUID REFERENCES profile_xp_ledger(id) ON DELETE RESTRICT,
  idempotency_key TEXT NOT NULL UNIQUE,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_profile_xp_balance_eq CHECK (balance_after = balance_before + xp_amount)
);

CREATE INDEX IF NOT EXISTS idx_profile_xp_ledger_user_time
  ON profile_xp_ledger (user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_profile_xp_ledger_ref
  ON profile_xp_ledger (reference_entity_type, reference_entity_id)
  WHERE reference_entity_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS space_xp_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_type TEXT NOT NULL DEFAULT 'SPACE' CHECK (recipient_type = 'SPACE'),
  recipient_id UUID NOT NULL REFERENCES spaces(id) ON DELETE RESTRICT,
  space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE RESTRICT,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  session_id UUID REFERENCES voice_sessions(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (
    event_type IN (
      'GIFT_SPACE_REWARD',
      'MIC_ACTIVATION',
      'ACTIVE_MIC_TIME',
      'NEW_USER_MIC_BONUS',
      'LISTENER_MILESTONE',
      'XP_REVERSAL',
      'ADMIN_ADJUSTMENT'
    )
  ),
  xp_amount BIGINT NOT NULL,
  balance_before BIGINT NOT NULL CHECK (balance_before >= 0),
  balance_after BIGINT NOT NULL CHECK (balance_after >= 0),
  level_before INTEGER NOT NULL CHECK (level_before >= 1),
  level_after INTEGER NOT NULL CHECK (level_after >= 1),
  reference_entity_type TEXT,
  reference_entity_id UUID,
  reversal_of_id UUID REFERENCES space_xp_ledger(id) ON DELETE RESTRICT,
  idempotency_key TEXT NOT NULL UNIQUE,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_space_xp_balance_eq CHECK (balance_after = balance_before + xp_amount)
);

CREATE INDEX IF NOT EXISTS idx_space_xp_ledger_space_time
  ON space_xp_ledger (space_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_space_xp_ledger_ref
  ON space_xp_ledger (reference_entity_type, reference_entity_id)
  WHERE reference_entity_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS session_listener_milestones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES voice_sessions(id) ON DELETE CASCADE,
  space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  milestone_threshold INTEGER NOT NULL CHECK (milestone_threshold >= 10),
  milestone_cycle INTEGER NOT NULL DEFAULT 1 CHECK (milestone_cycle >= 1),
  qualified_listener_count INTEGER NOT NULL CHECK (qualified_listener_count >= 10),
  xp_awarded BIGINT NOT NULL CHECK (xp_awarded > 0),
  space_xp_ledger_id UUID NOT NULL REFERENCES space_xp_ledger(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (session_id, milestone_threshold, milestone_cycle)
);

CREATE INDEX IF NOT EXISTS idx_session_listener_milestones_space
  ON session_listener_milestones (space_id, created_at DESC);

CREATE TABLE IF NOT EXISTS session_mic_activation_awards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES voice_sessions(id) ON DELETE CASCADE,
  space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  space_xp_ledger_id UUID NOT NULL REFERENCES space_xp_ledger(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (session_id, user_id)
);
