import type { Pool, PoolClient } from 'pg';
import type { SqlExecutor } from '../../database/connection/pool.js';
import { query, withTransaction } from '../../database/connection/pool.js';
import { AppError } from '../../utils/errors.js';
import { unlockedSeatsForLevel } from '../room2/capacity.js';
import {
  bumpSessionVersionTx,
  bumpSpaceVersionTx,
  enqueueRoom2OutboxTx,
} from '../room2/outbox.service.js';

export type ProfileXpEventType =
  | 'GIFT_SENT'
  | 'GIFT_RECEIVED'
  | 'XP_REVERSAL'
  | 'ADMIN_ADJUSTMENT';

export type SpaceXpEventType =
  | 'GIFT_SPACE_REWARD'
  | 'MIC_ACTIVATION'
  | 'ACTIVE_MIC_TIME'
  | 'NEW_USER_MIC_BONUS'
  | 'LISTENER_MILESTONE'
  | 'XP_REVERSAL'
  | 'ADMIN_ADJUSTMENT';

export interface XpRulesConfig {
  giftSenderXpBps: number;
  giftReceiverXpBps: number;
  giftSpaceXpBps: number;
  micActivationXp: number;
  activeMicXpPer5m: number;
  newUserMicBonusXp: number;
  newUserWindowDays: number;
  listenerMilestoneStep: number;
  listenerMilestoneXp: number;
  listenerMilestonePerSessionOnce: boolean;
  activeMicForegroundMutedCounts: boolean;
  giftInventoryAwardsXp: boolean;
}

export const DEFAULT_XP_CONFIG: XpRulesConfig = {
  giftSenderXpBps: 2000, // 20%
  giftReceiverXpBps: 1000, // 10%
  giftSpaceXpBps: 4000, // 40%
  micActivationXp: 5,
  activeMicXpPer5m: 1,
  newUserMicBonusXp: 10,
  newUserWindowDays: 7,
  listenerMilestoneStep: 10,
  listenerMilestoneXp: 5,
  listenerMilestonePerSessionOnce: true,
  activeMicForegroundMutedCounts: false,
  giftInventoryAwardsXp: false,
};

export interface LevelProgressionState {
  level: number;
  lifetimeXp: number;
  currentLevelXp: number;
  xpToNextLevel: number;
  progressPercent: number;
  unlockedSeats: number;
}

/**
 * Exact TWEO unlimited Space/Profile XP curve:
 *   XP_TO_NEXT_LEVEL(currentLevel) = 1000 * currentLevel + 500 * max(0, currentLevel - 5)
 * No maximum level ceiling.
 */
export function xpToNextLevel(currentLevel: number): number {
  const safeLevel = Number.isFinite(currentLevel) && currentLevel >= 1 ? Math.floor(currentLevel) : 1;
  return 1000 * safeLevel + 500 * Math.max(0, safeLevel - 5);
}

/**
 * Derives exact level, leftover progress within current level, XP required for next level,
 * and unlocked microphone seat count from cumulative lifetime XP (>= 0).
 * Supports multi-level-ups and safe level recalculation after XP reversals.
 */
export function calculateLevelStateFromLifetimeXp(lifetimeXpInput: number): LevelProgressionState {
  const lifetimeXp = Number.isFinite(lifetimeXpInput) && lifetimeXpInput > 0
    ? Math.floor(lifetimeXpInput)
    : 0;

  let level = 1;
  let remaining = lifetimeXp;

  while (true) {
    const needed = xpToNextLevel(level);
    if (remaining < needed) {
      const progressPercent = needed > 0
        ? Math.min(100, Math.max(0, Math.round((remaining / needed) * 100)))
        : 0;
      return {
        level,
        lifetimeXp,
        currentLevelXp: remaining,
        xpToNextLevel: needed,
        progressPercent,
        unlockedSeats: unlockedSeatsForLevel(level),
      };
    }
    remaining -= needed;
    level += 1;
  }
}

export async function loadXpRulesConfig(db: SqlExecutor): Promise<XpRulesConfig> {
  const res = await db.query<{
    gift_sender_xp_bps: number;
    gift_receiver_xp_bps: number;
    gift_space_xp_bps: number;
    mic_activation_xp: number;
    active_mic_xp_per_5m: number;
    new_user_mic_bonus_xp: number;
    new_user_window_days: number;
    listener_milestone_step: number;
    listener_milestone_xp: number;
    listener_milestone_per_session_once: boolean;
    active_mic_foreground_muted_counts: boolean;
    gift_inventory_awards_xp: boolean;
  }>(
    `SELECT
       gift_sender_xp_bps,
       gift_receiver_xp_bps,
       gift_space_xp_bps,
       mic_activation_xp,
       active_mic_xp_per_5m,
       new_user_mic_bonus_xp,
       new_user_window_days,
       listener_milestone_step,
       listener_milestone_xp,
       listener_milestone_per_session_once,
       active_mic_foreground_muted_counts,
       gift_inventory_awards_xp
     FROM platform_settings
     WHERE id = 1`,
  );
  const row = res.rows[0];
  if (!row) return { ...DEFAULT_XP_CONFIG };
  return {
    giftSenderXpBps: row.gift_sender_xp_bps ?? DEFAULT_XP_CONFIG.giftSenderXpBps,
    giftReceiverXpBps: row.gift_receiver_xp_bps ?? DEFAULT_XP_CONFIG.giftReceiverXpBps,
    giftSpaceXpBps: row.gift_space_xp_bps ?? DEFAULT_XP_CONFIG.giftSpaceXpBps,
    micActivationXp: row.mic_activation_xp ?? DEFAULT_XP_CONFIG.micActivationXp,
    activeMicXpPer5m: row.active_mic_xp_per_5m ?? DEFAULT_XP_CONFIG.activeMicXpPer5m,
    newUserMicBonusXp: row.new_user_mic_bonus_xp ?? DEFAULT_XP_CONFIG.newUserMicBonusXp,
    newUserWindowDays: row.new_user_window_days ?? DEFAULT_XP_CONFIG.newUserWindowDays,
    listenerMilestoneStep: row.listener_milestone_step ?? DEFAULT_XP_CONFIG.listenerMilestoneStep,
    listenerMilestoneXp: row.listener_milestone_xp ?? DEFAULT_XP_CONFIG.listenerMilestoneXp,
    listenerMilestonePerSessionOnce:
      row.listener_milestone_per_session_once ?? DEFAULT_XP_CONFIG.listenerMilestonePerSessionOnce,
    activeMicForegroundMutedCounts:
      row.active_mic_foreground_muted_counts ?? DEFAULT_XP_CONFIG.activeMicForegroundMutedCounts,
    giftInventoryAwardsXp:
      row.gift_inventory_awards_xp ?? DEFAULT_XP_CONFIG.giftInventoryAwardsXp,
  };
}

export async function creditProfileXpTx(
  client: PoolClient,
  input: {
    userId: string;
    eventType: ProfileXpEventType;
    xpDelta: number;
    idempotencyKey: string;
    sourceSpaceId?: string | null;
    sourceSessionId?: string | null;
    referenceEntityType?: string | null;
    referenceEntityId?: string | null;
    reversalOfId?: string | null;
    metadata?: Record<string, unknown>;
  },
): Promise<{
  applied: boolean;
  ledgerId: string | null;
  xpAmount: number;
  balanceBefore: number;
  balanceAfter: number;
  levelAfter: number;
}> {
  if (!Number.isInteger(input.xpDelta) || input.xpDelta === 0) {
    return {
      applied: false,
      ledgerId: null,
      xpAmount: 0,
      balanceBefore: 0,
      balanceAfter: 0,
      levelAfter: 1,
    };
  }

  const existingRes = await client.query<{
    id: string;
    xp_amount: string;
    balance_before: string;
    balance_after: string;
  }>(
    `SELECT id, xp_amount, balance_before, balance_after
     FROM profile_xp_ledger
     WHERE idempotency_key = $1`,
    [input.idempotencyKey],
  );
  if (existingRes.rows[0]) {
    const r = existingRes.rows[0];
    const balAfter = Number(r.balance_after);
    return {
      applied: false,
      ledgerId: r.id,
      xpAmount: Number(r.xp_amount),
      balanceBefore: Number(r.balance_before),
      balanceAfter: balAfter,
      levelAfter: calculateLevelStateFromLifetimeXp(balAfter).level,
    };
  }

  const userRes = await client.query<{ xp_total: string; xp_level: number }>(
    `SELECT xp_total, xp_level FROM users WHERE id = $1 FOR UPDATE`,
    [input.userId],
  );
  const userRow = userRes.rows[0];
  if (!userRow) {
    throw new AppError(404, 'USER_NOT_FOUND', 'Target user not found for profile XP.');
  }

  const balanceBefore = Math.max(0, Number(userRow.xp_total ?? 0));
  const rawAfter = balanceBefore + input.xpDelta;
  const balanceAfter = Math.max(0, rawAfter);
  const appliedDelta = balanceAfter - balanceBefore;
  const nextLevel = calculateLevelStateFromLifetimeXp(balanceAfter).level;

  if (appliedDelta === 0) {
    return {
      applied: false,
      ledgerId: null,
      xpAmount: 0,
      balanceBefore,
      balanceAfter,
      levelAfter: nextLevel,
    };
  }

  await client.query(
    `UPDATE users
     SET xp_total = $2,
         xp_level = $3,
         updated_at = now()
     WHERE id = $1`,
    [input.userId, balanceAfter, nextLevel],
  );

  const ledgerRes = await client.query<{ id: string }>(
    `INSERT INTO profile_xp_ledger (
       recipient_type, recipient_id, user_id, source_space_id, source_session_id,
       event_type, xp_amount, balance_before, balance_after,
       reference_entity_type, reference_entity_id, reversal_of_id,
       idempotency_key, metadata
     )
     VALUES ('USER_PROFILE', $1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)
     RETURNING id`,
    [
      input.userId,
      input.sourceSpaceId ?? null,
      input.sourceSessionId ?? null,
      input.eventType,
      appliedDelta,
      balanceBefore,
      balanceAfter,
      input.referenceEntityType ?? null,
      input.referenceEntityId ?? null,
      input.reversalOfId ?? null,
      input.idempotencyKey,
      JSON.stringify({
        ...(input.metadata ?? {}),
        ...(appliedDelta !== input.xpDelta ? { requestedDelta: input.xpDelta, flooredAtZero: true } : {}),
      }),
    ],
  );

  return {
    applied: true,
    ledgerId: ledgerRes.rows[0]!.id,
    xpAmount: appliedDelta,
    balanceBefore,
    balanceAfter,
    levelAfter: nextLevel,
  };
}

export async function creditSpaceXpTx(
  client: PoolClient,
  input: {
    spaceId: string;
    eventType: SpaceXpEventType;
    xpDelta: number;
    idempotencyKey: string;
    sessionId?: string | null;
    userId?: string | null;
    referenceEntityType?: string | null;
    referenceEntityId?: string | null;
    reversalOfId?: string | null;
    metadata?: Record<string, unknown>;
  },
): Promise<{
  applied: boolean;
  ledgerId: string | null;
  xpAmount: number;
  balanceBefore: number;
  balanceAfter: number;
  levelBefore: number;
  levelAfter: number;
  unlockedSeatsBefore: number;
  unlockedSeatsAfter: number;
  progression: LevelProgressionState;
}> {
  if (!Number.isInteger(input.xpDelta) || input.xpDelta === 0) {
    const cur = await client.query<{ xp_total: string }>(
      `SELECT xp_total FROM spaces WHERE id = $1`,
      [input.spaceId],
    );
    const prog = calculateLevelStateFromLifetimeXp(Number(cur.rows[0]?.xp_total ?? 0));
    return {
      applied: false,
      ledgerId: null,
      xpAmount: 0,
      balanceBefore: prog.lifetimeXp,
      balanceAfter: prog.lifetimeXp,
      levelBefore: prog.level,
      levelAfter: prog.level,
      unlockedSeatsBefore: prog.unlockedSeats,
      unlockedSeatsAfter: prog.unlockedSeats,
      progression: prog,
    };
  }

  const existingRes = await client.query<{
    id: string;
    xp_amount: string;
    balance_before: string;
    balance_after: string;
    level_before: number;
    level_after: number;
  }>(
    `SELECT id, xp_amount, balance_before, balance_after, level_before, level_after
     FROM space_xp_ledger
     WHERE idempotency_key = $1`,
    [input.idempotencyKey],
  );
  if (existingRes.rows[0]) {
    const r = existingRes.rows[0];
    const balAfter = Number(r.balance_after);
    const prog = calculateLevelStateFromLifetimeXp(balAfter);
    return {
      applied: false,
      ledgerId: r.id,
      xpAmount: Number(r.xp_amount),
      balanceBefore: Number(r.balance_before),
      balanceAfter: balAfter,
      levelBefore: r.level_before,
      levelAfter: r.level_after,
      unlockedSeatsBefore: unlockedSeatsForLevel(r.level_before),
      unlockedSeatsAfter: prog.unlockedSeats,
      progression: prog,
    };
  }

  const spaceRes = await client.query<{ xp_total: string; level: number }>(
    `SELECT xp_total, level FROM spaces WHERE id = $1 FOR UPDATE`,
    [input.spaceId],
  );
  const spaceRow = spaceRes.rows[0];
  if (!spaceRow) {
    throw new AppError(404, 'SPACE_NOT_FOUND', 'Permanent Space not found for Space XP.');
  }

  const balanceBefore = Math.max(0, Number(spaceRow.xp_total ?? 0));
  const levelBefore = Math.max(1, Number(spaceRow.level ?? 1));
  const balanceAfter = Math.max(0, balanceBefore + input.xpDelta);
  const appliedDelta = balanceAfter - balanceBefore;
  const progAfter = calculateLevelStateFromLifetimeXp(balanceAfter);
  const levelAfter = progAfter.level;
  const unlockedBefore = unlockedSeatsForLevel(levelBefore);
  const unlockedAfter = progAfter.unlockedSeats;

  if (appliedDelta === 0) {
    return {
      applied: false,
      ledgerId: null,
      xpAmount: 0,
      balanceBefore,
      balanceAfter,
      levelBefore,
      levelAfter,
      unlockedSeatsBefore: unlockedBefore,
      unlockedSeatsAfter: unlockedAfter,
      progression: progAfter,
    };
  }

  await client.query(
    `UPDATE spaces
     SET xp_total = $2,
         level = $3,
         default_max_speakers = $4,
         xp_updated_at = now(),
         updated_at = now()
     WHERE id = $1`,
    [input.spaceId, balanceAfter, levelAfter, unlockedAfter],
  );

  // Sync unlocked seats on any currently active session inside this Space
  const activeSessionsRes = await client.query<{ id: string }>(
    `SELECT id FROM voice_sessions
     WHERE space_id = $1 AND status IN ('CREATED', 'OPEN', 'LIVE', 'EMPTY', 'SUSPENDED')
     FOR UPDATE`,
    [input.spaceId],
  );
  for (const activeSess of activeSessionsRes.rows) {
    await client.query(
      `UPDATE voice_sessions SET max_speakers = $2, updated_at = now() WHERE id = $1`,
      [activeSess.id, unlockedAfter],
    );
    await client.query(
      `UPDATE session_seats
       SET is_locked = CASE
         WHEN seat_number < $2 THEN FALSE
         WHEN occupant_user_id IS NULL THEN TRUE
         ELSE FALSE
       END,
       updated_at = now()
       WHERE session_id = $1`,
      [activeSess.id, unlockedAfter],
    );
  }

  const ledgerRes = await client.query<{ id: string }>(
    `INSERT INTO space_xp_ledger (
       recipient_type, recipient_id, space_id, user_id, session_id,
       event_type, xp_amount, balance_before, balance_after,
       level_before, level_after, reference_entity_type, reference_entity_id,
       reversal_of_id, idempotency_key, metadata
     )
     VALUES ('SPACE', $1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb)
     RETURNING id`,
    [
      input.spaceId,
      input.userId ?? null,
      input.sessionId ?? null,
      input.eventType,
      appliedDelta,
      balanceBefore,
      balanceAfter,
      levelBefore,
      levelAfter,
      input.referenceEntityType ?? null,
      input.referenceEntityId ?? null,
      input.reversalOfId ?? null,
      input.idempotencyKey,
      JSON.stringify({
        ...(input.metadata ?? {}),
        ...(appliedDelta !== input.xpDelta ? { requestedDelta: input.xpDelta, flooredAtZero: true } : {}),
      }),
    ],
  );
  const ledgerId = ledgerRes.rows[0]!.id;

  const spaceVer = await bumpSpaceVersionTx(client, input.spaceId);
  await enqueueRoom2OutboxTx(client, {
    aggregateType: 'SPACE',
    aggregateId: input.spaceId,
    spaceId: input.spaceId,
    sessionId: input.sessionId ?? null,
    eventType: 'ws.space.xp.updated',
    targetUserId: input.userId ?? null,
    payload: {
      spaceId: input.spaceId,
      sessionId: input.sessionId ?? null,
      eventType: input.eventType,
      xpDelta: appliedDelta,
      xpTotal: balanceAfter,
      level: levelAfter,
      currentLevelXp: progAfter.currentLevelXp,
      xpToNextLevel: progAfter.xpToNextLevel,
      progressPercent: progAfter.progressPercent,
      unlockedSeats: unlockedAfter,
      version: spaceVer,
    },
  });

  if (levelAfter > levelBefore) {
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SPACE',
      aggregateId: input.spaceId,
      spaceId: input.spaceId,
      sessionId: input.sessionId ?? null,
      eventType: 'ws.space.level.up',
      payload: {
        spaceId: input.spaceId,
        previousLevel: levelBefore,
        level: levelAfter,
        xpTotal: balanceAfter,
        unlockedSeats: unlockedAfter,
        version: spaceVer,
      },
    });
  }

  if (unlockedAfter !== unlockedBefore) {
    for (const activeSess of activeSessionsRes.rows) {
      const sessVer = await bumpSessionVersionTx(client, activeSess.id);
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: activeSess.id,
        spaceId: input.spaceId,
        sessionId: activeSess.id,
        eventType: 'ws.space.seats.unlocked',
        payload: {
          spaceId: input.spaceId,
          sessionId: activeSess.id,
          level: levelAfter,
          unlockedSeats: unlockedAfter,
          previousUnlockedSeats: unlockedBefore,
          version: sessVer,
        },
      });
    }
  }

  return {
    applied: true,
    ledgerId,
    xpAmount: appliedDelta,
    balanceBefore,
    balanceAfter,
    levelBefore,
    levelAfter,
    unlockedSeatsBefore: unlockedBefore,
    unlockedSeatsAfter: unlockedAfter,
    progression: progAfter,
  };
}

/**
 * Credits independent & idempotent Gift XP rewards inside the verified gift transaction:
 * - Sender personal profile: floor(giftDiamondValue * 0.20)
 * - Receiver personal profile: floor(giftDiamondValue * 0.10)
 * - Associated permanent Space: floor(giftDiamondValue * 0.40)
 */
export async function awardGiftXpTx(
  client: PoolClient,
  input: {
    giftTransactionId: string;
    senderUserId: string;
    recipientUserId: string;
    spaceId?: string | null;
    sessionId?: string | null;
    giftDiamondValue: number;
    paymentSource: 'diamonds' | 'inventory';
    deliveryStatus: string;
  },
): Promise<{
  senderXp: number;
  receiverXp: number;
  spaceXp: number;
  spaceProgression: LevelProgressionState | null;
}> {
  if (input.deliveryStatus !== 'delivered' && input.deliveryStatus !== 'committed') {
    return { senderXp: 0, receiverXp: 0, spaceXp: 0, spaceProgression: null };
  }
  const cfg = await loadXpRulesConfig(client);
  if (input.paymentSource === 'inventory' && !cfg.giftInventoryAwardsXp) {
    return { senderXp: 0, receiverXp: 0, spaceXp: 0, spaceProgression: null };
  }
  const value = Math.max(0, Math.floor(input.giftDiamondValue));
  if (value <= 0) {
    return { senderXp: 0, receiverXp: 0, spaceXp: 0, spaceProgression: null };
  }

  const senderDelta = Math.floor((value * cfg.giftSenderXpBps) / 10000);
  const receiverDelta = Math.floor((value * cfg.giftReceiverXpBps) / 10000);
  const spaceDelta = input.spaceId ? Math.floor((value * cfg.giftSpaceXpBps) / 10000) : 0;

  const senderRes = await creditProfileXpTx(client, {
    userId: input.senderUserId,
    eventType: 'GIFT_SENT',
    xpDelta: senderDelta,
    idempotencyKey: `gift_sender_xp:${input.giftTransactionId}`,
    sourceSpaceId: input.spaceId ?? null,
    sourceSessionId: input.sessionId ?? null,
    referenceEntityType: 'gift_transaction',
    referenceEntityId: input.giftTransactionId,
    metadata: { diamondValue: value, rateBps: cfg.giftSenderXpBps },
  });

  const receiverRes = await creditProfileXpTx(client, {
    userId: input.recipientUserId,
    eventType: 'GIFT_RECEIVED',
    xpDelta: receiverDelta,
    idempotencyKey: `gift_receiver_xp:${input.giftTransactionId}`,
    sourceSpaceId: input.spaceId ?? null,
    sourceSessionId: input.sessionId ?? null,
    referenceEntityType: 'gift_transaction',
    referenceEntityId: input.giftTransactionId,
    metadata: { diamondValue: value, rateBps: cfg.giftReceiverXpBps },
  });

  let spaceProgression: LevelProgressionState | null = null;
  let awardedSpaceXp = 0;
  if (input.spaceId && spaceDelta > 0) {
    const spaceRes = await creditSpaceXpTx(client, {
      spaceId: input.spaceId,
      eventType: 'GIFT_SPACE_REWARD',
      xpDelta: spaceDelta,
      idempotencyKey: `gift_space_xp:${input.giftTransactionId}`,
      sessionId: input.sessionId ?? null,
      userId: input.senderUserId,
      referenceEntityType: 'gift_transaction',
      referenceEntityId: input.giftTransactionId,
      metadata: {
        diamondValue: value,
        rateBps: cfg.giftSpaceXpBps,
        recipientUserId: input.recipientUserId,
      },
    });
    awardedSpaceXp = spaceRes.xpAmount;
    spaceProgression = spaceRes.progression;

    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SPACE',
      aggregateId: input.spaceId,
      spaceId: input.spaceId,
      sessionId: input.sessionId ?? null,
      eventType: 'ws.profile.xp.updated',
      targetUserId: input.senderUserId,
      payload: {
        userId: input.senderUserId,
        xpDelta: senderRes.xpAmount,
        xpTotal: senderRes.balanceAfter,
        xpLevel: senderRes.levelAfter,
        eventType: 'GIFT_SENT',
        giftTransactionId: input.giftTransactionId,
      },
    });
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SPACE',
      aggregateId: input.spaceId,
      spaceId: input.spaceId,
      sessionId: input.sessionId ?? null,
      eventType: 'ws.profile.xp.updated',
      targetUserId: input.recipientUserId,
      payload: {
        userId: input.recipientUserId,
        xpDelta: receiverRes.xpAmount,
        xpTotal: receiverRes.balanceAfter,
        xpLevel: receiverRes.levelAfter,
        eventType: 'GIFT_RECEIVED',
        giftTransactionId: input.giftTransactionId,
      },
    });
  }

  return {
    senderXp: senderRes.xpAmount,
    receiverXp: receiverRes.xpAmount,
    spaceXp: awardedSpaceXp,
    spaceProgression,
  };
}

/**
 * Reverses a gift transaction's XP rewards without deleting original ledger entries.
 * Generates linked negative XP_REVERSAL records for sender, receiver, and Space, and
 * safely recalculates Space/profile levels cleanly.
 */
export async function reverseGiftXpTx(
  client: PoolClient,
  input: {
    giftTransactionId: string;
    reason?: string;
  },
): Promise<{
  senderReversedXp: number;
  receiverReversedXp: number;
  spaceReversedXp: number;
  alreadyReversed: boolean;
}> {
  const giftRes = await client.query<{
    id: string;
    delivery_status: string;
    space_id: string | null;
    session_id: string | null;
    sender_user_id: string;
    recipient_user_id: string;
  }>(
    `SELECT id, delivery_status, space_id, session_id, sender_user_id, recipient_user_id
     FROM gift_transactions
     WHERE id = $1
     FOR UPDATE`,
    [input.giftTransactionId],
  );
  const gift = giftRes.rows[0];
  if (!gift) {
    throw new AppError(404, 'GIFT_TRANSACTION_NOT_FOUND', 'Gift transaction not found.');
  }

  const alreadyReversed =
    gift.delivery_status === 'refunded' || gift.delivery_status === 'reversed';

  if (!alreadyReversed) {
    await client.query(
      `UPDATE gift_transactions
       SET delivery_status = 'refunded',
           refunded_at = COALESCE(refunded_at, now()),
           refund_reason = COALESCE(refund_reason, $2)
       WHERE id = $1`,
      [gift.id, input.reason ?? 'Gift refunded'],
    );
  }

  const profileOriginals = await client.query<{
    id: string;
    user_id: string;
    xp_amount: string;
    source_space_id: string | null;
    source_session_id: string | null;
  }>(
    `SELECT id, user_id, xp_amount, source_space_id, source_session_id
     FROM profile_xp_ledger
     WHERE reference_entity_type = 'gift_transaction'
       AND reference_entity_id = $1
       AND event_type IN ('GIFT_SENT', 'GIFT_RECEIVED')
       AND xp_amount > 0`,
    [gift.id],
  );

  let senderReversedXp = 0;
  let receiverReversedXp = 0;
  for (const row of profileOriginals.rows) {
    const rev = await creditProfileXpTx(client, {
      userId: row.user_id,
      eventType: 'XP_REVERSAL',
      xpDelta: -Math.abs(Number(row.xp_amount)),
      idempotencyKey: `gift_xp_rev:profile:${row.id}`,
      sourceSpaceId: row.source_space_id,
      sourceSessionId: row.source_session_id,
      referenceEntityType: 'gift_transaction',
      referenceEntityId: gift.id,
      reversalOfId: row.id,
      metadata: { reason: input.reason ?? 'Gift refunded' },
    });
    if (row.user_id === gift.sender_user_id) senderReversedXp += rev.xpAmount;
    if (row.user_id === gift.recipient_user_id) receiverReversedXp += rev.xpAmount;
  }

  const spaceOriginals = await client.query<{
    id: string;
    space_id: string;
    session_id: string | null;
    user_id: string | null;
    xp_amount: string;
  }>(
    `SELECT id, space_id, session_id, user_id, xp_amount
     FROM space_xp_ledger
     WHERE reference_entity_type = 'gift_transaction'
       AND reference_entity_id = $1
       AND event_type = 'GIFT_SPACE_REWARD'
       AND xp_amount > 0`,
    [gift.id],
  );

  let spaceReversedXp = 0;
  for (const row of spaceOriginals.rows) {
    const rev = await creditSpaceXpTx(client, {
      spaceId: row.space_id,
      eventType: 'XP_REVERSAL',
      xpDelta: -Math.abs(Number(row.xp_amount)),
      idempotencyKey: `gift_xp_rev:space:${row.id}`,
      sessionId: row.session_id,
      userId: row.user_id,
      referenceEntityType: 'gift_transaction',
      referenceEntityId: gift.id,
      reversalOfId: row.id,
      metadata: { reason: input.reason ?? 'Gift refunded' },
    });
    spaceReversedXp += rev.xpAmount;
  }

  return {
    senderReversedXp,
    receiverReversedXp,
    spaceReversedXp,
    alreadyReversed,
  };
}

export async function reverseGiftTransaction(
  pool: Pool,
  giftTransactionId: string,
  reason = 'Gift refunded',
) {
  return withTransaction(pool, (client) =>
    reverseGiftXpTx(client, { giftTransactionId, reason }),
  );
}

/**
 * Awards MIC_ACTIVATION (+5 Space XP once per session activation) and, if eligible,
 * the permanent one-time NEW_USER_MIC_BONUS (+10 Space XP) only after backend
 * seat allocation, role transition, and LiveKit permission sync succeed.
 */
export async function awardMicActivationAndNewTagBonusTx(
  client: PoolClient,
  input: {
    sessionId: string;
    spaceId: string;
    userId: string;
    referenceId?: string | null;
  },
): Promise<{
  micActivationXp: number;
  newUserBonusXp: number;
}> {
  const cfg = await loadXpRulesConfig(client);

  // Deduplicate activation per session per user via unique constraint
  const existingAct = await client.query<{ id: string }>(
    `SELECT id FROM session_mic_activation_awards WHERE session_id = $1 AND user_id = $2`,
    [input.sessionId, input.userId],
  );

  let micActivationXp = 0;
  if (!existingAct.rows[0] && cfg.micActivationXp > 0) {
    const res = await creditSpaceXpTx(client, {
      spaceId: input.spaceId,
      eventType: 'MIC_ACTIVATION',
      xpDelta: cfg.micActivationXp,
      idempotencyKey: `mic_act:${input.sessionId}:${input.userId}`,
      sessionId: input.sessionId,
      userId: input.userId,
      referenceEntityType: 'session_participant',
      referenceEntityId: input.referenceId ?? null,
    });
    if (res.ledgerId) {
      await client.query(
        `INSERT INTO session_mic_activation_awards (session_id, space_id, user_id, space_xp_ledger_id)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (session_id, user_id) DO NOTHING`,
        [input.sessionId, input.spaceId, input.userId, res.ledgerId],
      );
      micActivationXp = res.xpAmount;
    }
  }

  // One-time New-tag bonus: lock user row atomically and claim permanently at most once
  let newUserBonusXp = 0;
  if (cfg.newUserMicBonusXp > 0) {
    const claimRes = await client.query<{ id: string }>(
      `UPDATE users
       SET new_tag_mic_bonus_claimed_at = now(),
           new_tag_mic_bonus_space_id = $2,
           new_tag_mic_bonus_session_id = $3,
           updated_at = now()
       WHERE id = $1
         AND status = 'active'
         AND new_tag_mic_bonus_claimed_at IS NULL
         AND created_at >= now() - make_interval(days => $4)
       RETURNING id`,
      [input.userId, input.spaceId, input.sessionId, cfg.newUserWindowDays],
    );
    if (claimRes.rows[0]) {
      const bonusRes = await creditSpaceXpTx(client, {
        spaceId: input.spaceId,
        eventType: 'NEW_USER_MIC_BONUS',
        xpDelta: cfg.newUserMicBonusXp,
        idempotencyKey: `new_user_mic_bonus:${input.userId}`,
        sessionId: input.sessionId,
        userId: input.userId,
        referenceEntityType: 'user',
        referenceEntityId: input.userId,
        metadata: { newUserWindowDays: cfg.newUserWindowDays },
      });
      newUserBonusXp = bonusRes.xpAmount;
    }
  }

  return { micActivationXp, newUserBonusXp };
}

/**
 * Credits 1 Space XP per 5 verified active foreground microphone minutes (`300` seconds)
 * inside a session, idempotently checkpointed against `speaker_time_segments.xp_credited_seconds`.
 */
export async function awardVerifiedActiveMicTimeXpTx(
  client: PoolClient,
  input: {
    sessionId: string;
    spaceId: string;
    userId: string;
  },
): Promise<{ xpAwarded: number; creditedMinutes: number }> {
  const cfg = await loadXpRulesConfig(client);
  if (cfg.activeMicXpPer5m <= 0) {
    return { xpAwarded: 0, creditedMinutes: 0 };
  }

  const segRes = await client.query<{
    total_seconds: string;
    credited_seconds: string;
  }>(
    `SELECT
       COALESCE(SUM(counted_seconds), 0)::BIGINT AS total_seconds,
       COALESCE(SUM(xp_credited_seconds), 0)::BIGINT AS credited_seconds
     FROM speaker_time_segments
     WHERE session_id = $1 AND user_id = $2`,
    [input.sessionId, input.userId],
  );
  const totalSeconds = Number(segRes.rows[0]?.total_seconds ?? 0);
  const alreadyCreditedSeconds = Number(segRes.rows[0]?.credited_seconds ?? 0);
  const totalBlocks = Math.floor(totalSeconds / 300);
  const creditedBlocks = Math.floor(alreadyCreditedSeconds / 300);
  const newBlocks = Math.max(0, totalBlocks - creditedBlocks);

  if (newBlocks <= 0) {
    return { xpAwarded: 0, creditedMinutes: 0 };
  }

  const targetCreditedSeconds = totalBlocks * 300;
  let remainingToMark = targetCreditedSeconds - alreadyCreditedSeconds;

  const segmentsForUpdate = await client.query<{
    id: string;
    counted_seconds: number;
    xp_credited_seconds: number;
  }>(
    `SELECT id, counted_seconds, xp_credited_seconds
     FROM speaker_time_segments
     WHERE session_id = $1 AND user_id = $2 AND counted_seconds > xp_credited_seconds
     ORDER BY started_at ASC
     FOR UPDATE`,
    [input.sessionId, input.userId],
  );
  for (const seg of segmentsForUpdate.rows) {
    if (remainingToMark <= 0) break;
    const roomInSeg = Math.max(0, seg.counted_seconds - seg.xp_credited_seconds);
    const inc = Math.min(roomInSeg, remainingToMark);
    if (inc > 0) {
      await client.query(
        `UPDATE speaker_time_segments SET xp_credited_seconds = xp_credited_seconds + $2 WHERE id = $1`,
        [seg.id, inc],
      );
      remainingToMark -= inc;
    }
  }

  const xpDelta = newBlocks * cfg.activeMicXpPer5m;
  const award = await creditSpaceXpTx(client, {
    spaceId: input.spaceId,
    eventType: 'ACTIVE_MIC_TIME',
    xpDelta,
    idempotencyKey: `active_mic:${input.sessionId}:${input.userId}:b${totalBlocks}`,
    sessionId: input.sessionId,
    userId: input.userId,
    referenceEntityType: 'voice_session',
    referenceEntityId: input.sessionId,
    metadata: {
      blocksCredited: newBlocks,
      totalBlocks,
      verifiedSeconds: totalSeconds,
    },
  });

  return { xpAwarded: award.xpAmount, creditedMinutes: newBlocks * 5 };
}

/**
 * Computes authoritative active LISTENER count (status = 'JOINED', excluding HOST/CO_HOST/MODERATOR/SPEAKER
 * and optionally filtering against active non-stale presence user IDs) and idempotently awards
 * `floor(qualifiedListenerCount / 10) * 5` Space XP in 10-listener milestones.
 */
export async function reconcileListenerMilestonesTx(
  client: PoolClient,
  input: {
    sessionId: string;
    spaceId: string;
    onlinePresenceUserIds?: ReadonlySet<string> | null;
  },
): Promise<{
  qualifiedListenerCount: number;
  awardedXp: number;
  newlyAwardedThresholds: number[];
}> {
  const cfg = await loadXpRulesConfig(client);
  const step = Math.max(1, cfg.listenerMilestoneStep);
  const xpPerStep = Math.max(0, cfg.listenerMilestoneXp);

  const listenersRes = await client.query<{ user_id: string }>(
    `SELECT sp.user_id
     FROM session_participants sp
     JOIN users u ON u.id = sp.user_id
     WHERE sp.session_id = $1
       AND sp.role = 'LISTENER'
       AND sp.status = 'JOINED'
       AND sp.left_at IS NULL
       AND u.status = 'active'
       AND (sp.last_seen_at IS NULL OR sp.last_seen_at >= now() - interval '90 seconds')`,
    [input.sessionId],
  );

  let qualifiedListeners = listenersRes.rows.map((r) => r.user_id);
  if (input.onlinePresenceUserIds) {
    // When Redis presence is healthy, require non-stale presence in addition to PG JOINED state
    qualifiedListeners = qualifiedListeners.filter((uid) => input.onlinePresenceUserIds!.has(uid));
  }

  const qualifiedCount = qualifiedListeners.length;
  const targetMilestoneBuckets = Math.floor(qualifiedCount / step);
  if (targetMilestoneBuckets <= 0 || xpPerStep <= 0) {
    return {
      qualifiedListenerCount: qualifiedCount,
      awardedXp: 0,
      newlyAwardedThresholds: [],
    };
  }

  let awardedXp = 0;
  const newlyAwardedThresholds: number[] = [];

  for (let b = 1; b <= targetMilestoneBuckets; b += 1) {
    const threshold = b * step;
    const cycle = 1;

    const existing = await client.query<{ id: string }>(
      `SELECT id FROM session_listener_milestones
       WHERE session_id = $1 AND milestone_threshold = $2 AND milestone_cycle = $3`,
      [input.sessionId, threshold, cycle],
    );
    if (existing.rows[0]) continue;

    const res = await creditSpaceXpTx(client, {
      spaceId: input.spaceId,
      eventType: 'LISTENER_MILESTONE',
      xpDelta: xpPerStep,
      idempotencyKey: `listener_milestone:${input.sessionId}:${threshold}:c${cycle}`,
      sessionId: input.sessionId,
      referenceEntityType: 'voice_session',
      referenceEntityId: input.sessionId,
      metadata: {
        milestoneThreshold: threshold,
        milestoneCycle: cycle,
        qualifiedListenerCount: qualifiedCount,
      },
    });
    if (res.ledgerId) {
      await client.query(
        `INSERT INTO session_listener_milestones (
           session_id, space_id, milestone_threshold, milestone_cycle,
           qualified_listener_count, xp_awarded, space_xp_ledger_id
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (session_id, milestone_threshold, milestone_cycle) DO NOTHING`,
        [input.sessionId, input.spaceId, threshold, cycle, qualifiedCount, res.xpAmount, res.ledgerId],
      );
      awardedXp += res.xpAmount;
      newlyAwardedThresholds.push(threshold);

      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: input.sessionId,
        spaceId: input.spaceId,
        sessionId: input.sessionId,
        eventType: 'ws.session.listener_milestone.awarded',
        payload: {
          sessionId: input.sessionId,
          spaceId: input.spaceId,
          milestoneThreshold: threshold,
          qualifiedListenerCount: qualifiedCount,
          xpAwarded: res.xpAmount,
          spaceLevel: res.progression.level,
          spaceXpTotal: res.progression.lifetimeXp,
        },
      });
    }
  }

  return {
    qualifiedListenerCount: qualifiedCount,
    awardedXp,
    newlyAwardedThresholds,
  };
}

export async function getSpaceLevelProgression(
  db: SqlExecutor,
  spaceId: string,
): Promise<(LevelProgressionState & { spaceId: string; recentEvents: Array<Record<string, unknown>> }) | null> {
  const spaceRes = await db.query<{ id: string; xp_total: string; level: number }>(
    `SELECT id, xp_total, level FROM spaces WHERE id = $1`,
    [spaceId],
  );
  const space = spaceRes.rows[0];
  if (!space) return null;

  const progression = calculateLevelStateFromLifetimeXp(Number(space.xp_total ?? 0));
  const recentRes = await query<{
    id: string;
    event_type: string;
    xp_amount: string;
    level_before: number;
    level_after: number;
    session_id: string | null;
    user_id: string | null;
    created_at: Date;
    metadata: Record<string, unknown>;
  }>(
    db,
    `SELECT id, event_type, xp_amount, level_before, level_after, session_id, user_id, created_at, metadata
     FROM space_xp_ledger
     WHERE space_id = $1
     ORDER BY created_at DESC, id DESC
     LIMIT 10`,
    [spaceId],
  );

  return {
    spaceId,
    ...progression,
    recentEvents: recentRes.rows.map((r) => ({
      id: r.id,
      eventType: r.event_type,
      xpAmount: Number(r.xp_amount),
      levelBefore: r.level_before,
      levelAfter: r.level_after,
      sessionId: r.session_id,
      userId: r.user_id,
      metadata: r.metadata ?? {},
      createdAt: r.created_at.toISOString(),
    })),
  };
}

export async function listSpaceXpHistory(
  db: SqlExecutor,
  spaceId: string,
  limit = 25,
) {
  const safeLimit = Math.min(Math.max(limit, 1), 100);
  const res = await query<{
    id: string;
    recipient_type: string;
    recipient_id: string;
    space_id: string;
    user_id: string | null;
    session_id: string | null;
    event_type: string;
    xp_amount: string;
    balance_before: string;
    balance_after: string;
    level_before: number;
    level_after: number;
    reference_entity_type: string | null;
    reference_entity_id: string | null;
    reversal_of_id: string | null;
    idempotency_key: string;
    metadata: Record<string, unknown>;
    created_at: Date;
  }>(
    db,
    `SELECT
       id, recipient_type, recipient_id, space_id, user_id, session_id,
       event_type, xp_amount, balance_before, balance_after, level_before, level_after,
       reference_entity_type, reference_entity_id, reversal_of_id, idempotency_key,
       metadata, created_at
     FROM space_xp_ledger
     WHERE space_id = $1
     ORDER BY created_at DESC, id DESC
     LIMIT $2`,
    [spaceId, safeLimit],
  );

  return {
    events: res.rows.map((r) => ({
      id: r.id,
      recipientType: r.recipient_type,
      recipientId: r.recipient_id,
      spaceId: r.space_id,
      userId: r.user_id,
      sessionId: r.session_id,
      eventType: r.event_type,
      xpAmount: Number(r.xp_amount),
      balanceBefore: Number(r.balance_before),
      balanceAfter: Number(r.balance_after),
      levelBefore: r.level_before,
      levelAfter: r.level_after,
      referenceEntityType: r.reference_entity_type,
      referenceEntityId: r.reference_entity_id,
      reversalOfId: r.reversal_of_id,
      idempotencyKey: r.idempotency_key,
      metadata: r.metadata ?? {},
      createdAt: r.created_at.toISOString(),
    })),
  };
}

export async function getUserProfileXpSummary(db: SqlExecutor, userId: string, limit = 25) {
  const safeLimit = Math.min(Math.max(limit, 1), 100);
  const [userRes, ledgerRes] = await Promise.all([
    db.query<{ xp_total: string; xp_level: number; new_tag_mic_bonus_claimed_at: Date | null }>(
      `SELECT xp_total, xp_level, new_tag_mic_bonus_claimed_at FROM users WHERE id = $1`,
      [userId],
    ),
    query<{
      id: string;
      event_type: string;
      xp_amount: string;
      balance_before: string;
      balance_after: string;
      source_space_id: string | null;
      source_session_id: string | null;
      reference_entity_type: string | null;
      reference_entity_id: string | null;
      reversal_of_id: string | null;
      idempotency_key: string;
      metadata: Record<string, unknown>;
      created_at: Date;
    }>(
      db,
      `SELECT
         id, event_type, xp_amount, balance_before, balance_after,
         source_space_id, source_session_id, reference_entity_type,
         reference_entity_id, reversal_of_id, idempotency_key, metadata, created_at
       FROM profile_xp_ledger
       WHERE user_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT $2`,
      [userId, safeLimit],
    ),
  ]);

  const user = userRes.rows[0];
  if (!user) return null;
  const prog = calculateLevelStateFromLifetimeXp(Number(user.xp_total ?? 0));

  return {
    userId,
    xpTotal: prog.lifetimeXp,
    xpLevel: prog.level,
    currentLevelXp: prog.currentLevelXp,
    xpToNextLevel: prog.xpToNextLevel,
    progressPercent: prog.progressPercent,
    newTagMicBonusClaimed: Boolean(user.new_tag_mic_bonus_claimed_at),
    transactions: ledgerRes.rows.map((r) => ({
      id: r.id,
      eventType: r.event_type,
      xpAmount: Number(r.xp_amount),
      balanceBefore: Number(r.balance_before),
      balanceAfter: Number(r.balance_after),
      sourceSpaceId: r.source_space_id,
      sourceSessionId: r.source_session_id,
      referenceEntityType: r.reference_entity_type,
      referenceEntityId: r.reference_entity_id,
      reversalOfId: r.reversal_of_id,
      idempotencyKey: r.idempotency_key,
      metadata: r.metadata ?? {},
      createdAt: r.created_at.toISOString(),
    })),
  };
}
