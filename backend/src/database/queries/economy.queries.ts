import type { Pool } from 'pg';
import {
  type GiftCatalogItem,
  type RoomChatMessage,
  type RoomGiftFeedItem,
  type WalletSummary,
  type WalletTransaction,
  resolveAvatarId,
} from '../../types/contracts.js';
import { AppError, mapPgError } from '../../utils/errors.js';
import {
  type SqlExecutor,
  decodeCursor,
  encodeCursor,
  query,
  withTransaction,
} from '../connection/pool.js';

export async function listActiveGifts(db: SqlExecutor): Promise<GiftCatalogItem[]> {
  const res = await query<{
    id: string;
    name: string;
    description: string;
    icon_key: string;
    coin_cost: number;
    tier: 'standard' | 'featured';
    active: boolean;
  }>(
    db,
    `SELECT id, name, description, icon_key, coin_cost, tier, active
     FROM gifts
     WHERE active = TRUE
     ORDER BY coin_cost ASC, name ASC`,
  );

  return res.rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    iconKey: r.icon_key,
    coinCost: r.coin_cost,
    tier: r.tier,
    active: r.active,
  }));
}

export async function getWalletSummary(
  db: SqlExecutor,
  userId: string,
): Promise<WalletSummary | null> {
  const res = await query<{
    coin_balance: number;
    last_demo_refill_at: Date | null;
    demo_refill_amount: number;
    demo_refill_cooldown_hours: number;
  }>(
    db,
    `SELECT
       wa.coin_balance,
       wa.last_demo_refill_at,
       ps.demo_refill_amount,
       ps.demo_refill_cooldown_hours
     FROM wallet_accounts wa
     CROSS JOIN platform_settings ps
     WHERE wa.user_id = $1 AND ps.id = 1`,
    [userId],
  );

  const row = res.rows[0];
  if (!row) return null;

  const cooldownMs = row.demo_refill_cooldown_hours * 3_600_000;
  const nextRefillMs = row.last_demo_refill_at ? row.last_demo_refill_at.getTime() + cooldownMs : 0;
  const cooldownExpired = Date.now() >= nextRefillMs;

  return {
    coinBalance: row.coin_balance,
    canClaimDemoRefill: cooldownExpired,
    nextRefillAt: cooldownExpired ? null : new Date(nextRefillMs).toISOString(),
    refillAmount: row.demo_refill_amount,
  };
}

export async function claimDemoRefill(pool: Pool, userId: string): Promise<WalletSummary> {
  return withTransaction(pool, async (client) => {
    const res = await client.query<{
      coin_balance: number;
      last_demo_refill_at: Date | null;
      demo_refill_amount: number;
      demo_refill_cooldown_hours: number;
    }>(
      `SELECT
         wa.coin_balance,
         wa.last_demo_refill_at,
         ps.demo_refill_amount,
         ps.demo_refill_cooldown_hours
       FROM wallet_accounts wa
       CROSS JOIN platform_settings ps
       WHERE wa.user_id = $1 AND ps.id = 1
       FOR UPDATE OF wa`,
      [userId],
    );

    const row = res.rows[0];
    if (!row) throw new AppError(404, 'WALLET_NOT_FOUND', 'Wallet account not found.');

    const cooldownMs = row.demo_refill_cooldown_hours * 3_600_000;
    const nextRefillMs = row.last_demo_refill_at
      ? row.last_demo_refill_at.getTime() + cooldownMs
      : 0;
    if (Date.now() < nextRefillMs) {
      throw new AppError(
        429,
        'REFILL_COOLDOWN',
        'Demo coin refill is still on cooldown. Try again later.',
      );
    }

    const nextBalance = row.coin_balance + row.demo_refill_amount;

    await client.query(
      `UPDATE wallet_accounts
       SET coin_balance = $1, last_demo_refill_at = now(), updated_at = now()
       WHERE user_id = $2`,
      [nextBalance, userId],
    );

    await client.query(
      `INSERT INTO wallet_transactions
         (user_id, entry_type, delta, balance_after, description, reference_id)
       VALUES ($1, 'demo_topup', $2, $3, 'Demo coin refill', $4)`,
      [userId, row.demo_refill_amount, nextBalance, userId],
    );

    const nextAllowedAt = new Date(Date.now() + cooldownMs).toISOString();
    return {
      coinBalance: nextBalance,
      canClaimDemoRefill: false,
      nextRefillAt: nextAllowedAt,
      refillAmount: row.demo_refill_amount,
    };
  });
}

export async function listWalletTransactions(
  db: SqlExecutor,
  userId: string,
  options: {
    filter?: 'all' | 'credits' | 'gifts' | 'admin';
    cursor?: string | null;
    limit?: number;
  } = {},
): Promise<{
  coinBalance: number;
  transactions: WalletTransaction[];
  nextCursor: string | null;
}> {
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 100);
  const cursor = decodeCursor(options.cursor);
  const filter = options.filter ?? 'all';

  const typeClause =
    filter === 'credits'
      ? `AND wt.entry_type IN ('welcome_grant', 'demo_topup')`
      : filter === 'gifts'
        ? `AND wt.entry_type = 'gift_sent'`
        : filter === 'admin'
          ? `AND wt.entry_type = 'admin_adjustment'`
          : '';

  const [balRes, txRes] = await Promise.all([
    query<{ coin_balance: number }>(
      db,
      `SELECT coin_balance FROM wallet_accounts WHERE user_id = $1`,
      [userId],
    ),
    query<{
      id: string;
      entry_type: WalletTransaction['entryType'];
      delta: number;
      balance_after: number;
      description: string;
      created_at: Date;
    }>(
      db,
      `SELECT wt.id, wt.entry_type, wt.delta, wt.balance_after, wt.description, wt.created_at
       FROM wallet_transactions wt
       WHERE wt.user_id = $1
         ${typeClause}
         AND ($2::TIMESTAMPTZ IS NULL OR (wt.created_at, wt.id) < ($2::TIMESTAMPTZ, $3::UUID))
       ORDER BY wt.created_at DESC, wt.id DESC
       LIMIT $4`,
      [userId, cursor?.ts ?? null, cursor?.id ?? null, limit + 1],
    ),
  ]);

  const hasMore = txRes.rows.length > limit;
  const slice = hasMore ? txRes.rows.slice(0, limit) : txRes.rows;
  const last = slice.at(-1);

  return {
    coinBalance: balRes.rows[0]?.coin_balance ?? 0,
    transactions: slice.map((r) => ({
      id: r.id,
      entryType: r.entry_type,
      delta: r.delta,
      balanceAfter: r.balance_after,
      description: r.description,
      createdAt: r.created_at.toISOString(),
    })),
    nextCursor:
      hasMore && last ? encodeCursor({ ts: last.created_at.toISOString(), id: last.id }) : null,
  };
}

export async function sendRoomGift(
  pool: Pool,
  input: {
    roomId: string;
    senderUserId: string;
    recipientUserId: string;
    giftId: string;
    quantity: number;
    idempotencyKey: string;
  },
): Promise<{
  giftTransactionId: string;
  newBalance: number;
  giftName: string;
  totalCost: number;
  chatMessage?: RoomChatMessage;
}> {
  if (input.senderUserId === input.recipientUserId) {
    throw new AppError(400, 'SELF_GIFT', 'You cannot send a gift to yourself.');
  }

  try {
    return await withTransaction(pool, async (client) => {
        // Lock sender wallet row first so concurrent retries with the same idempotencyKey serialize safely
        const walletRes = await client.query<{ coin_balance: number }>(
          `SELECT coin_balance FROM wallet_accounts WHERE user_id = $1 FOR UPDATE`,
          [input.senderUserId],
        );
        const currentBalance = walletRes.rows[0]?.coin_balance;
        if (currentBalance === undefined) {
          throw new AppError(404, 'WALLET_NOT_FOUND', 'Wallet account not found.');
        }

        // Idempotency replay check while holding wallet row lock
        const existingGiftRes = await client.query<{
          id: string;
          total_coin_cost: number;
          gift_name: string;
        }>(
          `SELECT gt.id, gt.total_coin_cost, g.name AS gift_name
           FROM gift_transactions gt
           JOIN gifts g ON g.id = gt.gift_id
           WHERE gt.sender_user_id = $1 AND gt.idempotency_key = $2`,
          [input.senderUserId, input.idempotencyKey],
        );

        if (existingGiftRes.rows[0]) {
          return {
            giftTransactionId: existingGiftRes.rows[0].id,
            newBalance: currentBalance,
            giftName: existingGiftRes.rows[0].gift_name,
            totalCost: existingGiftRes.rows[0].total_coin_cost,
          };
        }

        const checkRes = await client.query<{
          room_live: boolean;
          sender_in_room: boolean;
          recipient_in_room: boolean;
          is_blocked: boolean;
          sender_username: string | null;
          sender_display_name: string;
          sender_avatar_id: string | null;
          recipient_display_name: string;
        }>(
          `SELECT
             EXISTS (SELECT 1 FROM rooms WHERE id = $1 AND status = 'live') AS room_live,
             EXISTS (SELECT 1 FROM room_participants WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL) AS sender_in_room,
             EXISTS (SELECT 1 FROM room_participants WHERE room_id = $1 AND user_id = $3 AND left_at IS NULL) AS recipient_in_room,
             EXISTS (
               SELECT 1 FROM user_blocks
               WHERE (blocker_user_id = $2 AND blocked_user_id = $3)
                  OR (blocker_user_id = $3 AND blocked_user_id = $2)
             ) AS is_blocked,
             (SELECT username FROM users WHERE id = $2) AS sender_username,
             (SELECT display_name FROM user_profiles WHERE user_id = $2) AS sender_display_name,
             (SELECT avatar_id FROM user_profiles WHERE user_id = $2) AS sender_avatar_id,
             (SELECT display_name FROM user_profiles WHERE user_id = $3) AS recipient_display_name`,
          [input.roomId, input.senderUserId, input.recipientUserId],
        );

        const flags = checkRes.rows[0];
        if (!flags?.room_live) throw new AppError(404, 'ROOM_NOT_LIVE', 'Live room not found.');
        if (!flags.sender_in_room) {
          throw new AppError(403, 'NOT_IN_ROOM', 'Join the room before sending a gift.');
        }
        if (!flags.recipient_in_room) {
          throw new AppError(409, 'RECIPIENT_LEFT', 'Recipient is no longer in this room.');
        }
        if (flags.is_blocked) {
          throw new AppError(403, 'USER_BLOCKED', 'Gifting is blocked between these users.');
        }

        const giftRes = await client.query<{ id: string; name: string; coin_cost: number }>(
          `SELECT id, name, coin_cost FROM gifts WHERE id = $1 AND active = TRUE`,
          [input.giftId],
        );
        const gift = giftRes.rows[0];
        if (!gift) throw new AppError(404, 'GIFT_NOT_FOUND', 'Virtual gift is unavailable.');

        const totalCost = gift.coin_cost * input.quantity;
        if (currentBalance < totalCost) {
          throw new AppError(409, 'INSUFFICIENT_COINS', 'Insufficient demo coin balance.');
        }

        const nextBalance = currentBalance - totalCost;

        await client.query(
          `UPDATE wallet_accounts SET coin_balance = $1, updated_at = now() WHERE user_id = $2`,
          [nextBalance, input.senderUserId],
        );

        const walletTxRes = await client.query<{ id: string }>(
          `INSERT INTO wallet_transactions
             (user_id, entry_type, delta, balance_after, description, reference_id, idempotency_key)
           VALUES ($1, 'gift_sent', $2, $3, $4, $5, $6)
           RETURNING id`,
          [
            input.senderUserId,
            -totalCost,
            nextBalance,
            `Sent ${input.quantity}x ${gift.name} to ${flags.recipient_display_name}`,
            input.roomId,
            input.idempotencyKey,
          ],
        );

        const giftTxRes = await client.query<{ id: string }>(
          `INSERT INTO gift_transactions
             (room_id, sender_user_id, recipient_user_id, gift_id, quantity, unit_coin_cost, total_coin_cost, wallet_transaction_id, idempotency_key)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING id`,
          [
            input.roomId,
            input.senderUserId,
            input.recipientUserId,
            gift.id,
            input.quantity,
            gift.coin_cost,
            totalCost,
            walletTxRes.rows[0]!.id,
            input.idempotencyKey,
          ],
        );

        await client.query(
          `UPDATE rooms SET last_activity_at = now(), updated_at = now() WHERE id = $1`,
          [input.roomId],
        );

        const chatBody = `sent ${input.quantity}x ${gift.name} to ${flags.recipient_display_name}`;
        const msgRes = await client.query<{ id: string; created_at: Date }>(
          `INSERT INTO room_messages (room_id, sender_user_id, kind, body)
           VALUES ($1, $2, 'gift', $3)
           RETURNING id, created_at`,
          [input.roomId, input.senderUserId, chatBody],
        );

        await client.query(
          `INSERT INTO notifications (user_id, type, title, body, target_route)
           VALUES ($1, 'gift_received', 'Virtual gift received', $2, $3)`,
          [
            input.recipientUserId,
            `${flags.sender_display_name} sent you ${input.quantity}x ${gift.name}.`,
            `/room/${input.roomId}`,
          ],
        );

        const chatRow = msgRes.rows[0]!;
        return {
          giftTransactionId: giftTxRes.rows[0]!.id,
          newBalance: nextBalance,
          giftName: gift.name,
          totalCost,
          chatMessage: {
            id: chatRow.id,
            roomId: input.roomId,
            kind: 'gift',
            sender: {
              id: input.senderUserId,
              username: flags.sender_username ?? '',
              displayName: flags.sender_display_name,
              avatarId: resolveAvatarId(flags.sender_avatar_id),
            },
            body: chatBody,
            createdAt: chatRow.created_at.toISOString(),
          },
        };
      });
  } catch (error) {
    mapPgError(error);
  }
}

export async function listRoomGiftFeed(
  db: SqlExecutor,
  roomId: string,
  viewerUserId: string,
  options: { cursor?: string | null; limit?: number } = {},
): Promise<{ gifts: RoomGiftFeedItem[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 100);
  const cursor = decodeCursor(options.cursor);

  const res = await query<{
    id: string;
    room_id: string;
    gift_id: string;
    gift_name: string;
    icon_key: string;
    quantity: number;
    unit_coin_cost: number;
    total_coin_cost: number;
    created_at: Date;
    sender_id: string;
    sender_username: string | null;
    sender_display_name: string;
    sender_avatar_id: string | null;
    recipient_id: string;
    recipient_username: string | null;
    recipient_display_name: string;
    recipient_avatar_id: string | null;
  }>(
    db,
    `SELECT
       gt.id,
       gt.room_id,
       gt.gift_id,
       g.name AS gift_name,
       g.icon_key,
       gt.quantity,
       gt.unit_coin_cost,
       gt.total_coin_cost,
       gt.created_at,
       su.id AS sender_id,
       su.username AS sender_username,
       sp.display_name AS sender_display_name,
       sp.avatar_id AS sender_avatar_id,
       ru.id AS recipient_id,
       ru.username AS recipient_username,
       rp.display_name AS recipient_display_name,
       rp.avatar_id AS recipient_avatar_id
     FROM gift_transactions gt
     JOIN gifts g ON g.id = gt.gift_id
     JOIN users su ON su.id = gt.sender_user_id
     JOIN user_profiles sp ON sp.user_id = su.id
     JOIN users ru ON ru.id = gt.recipient_user_id
     JOIN user_profiles rp ON rp.user_id = ru.id
     WHERE gt.room_id = $1
       AND NOT EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE (b.blocker_user_id = $2 AND b.blocked_user_id = gt.sender_user_id)
            OR (b.blocker_user_id = gt.sender_user_id AND b.blocked_user_id = $2)
       )
       AND ($3::TIMESTAMPTZ IS NULL OR (gt.created_at, gt.id) < ($3::TIMESTAMPTZ, $4::UUID))
     ORDER BY gt.created_at DESC, gt.id DESC
     LIMIT $5`,
    [roomId, viewerUserId, cursor?.ts ?? null, cursor?.id ?? null, limit + 1],
  );

  const hasMore = res.rows.length > limit;
  const slice = hasMore ? res.rows.slice(0, limit) : res.rows;
  const last = slice.at(-1);

  return {
    gifts: slice.map((r) => ({
      id: r.id,
      roomId: r.room_id,
      giftId: r.gift_id,
      giftName: r.gift_name,
      iconKey: r.icon_key,
      quantity: r.quantity,
      unitCoinCost: r.unit_coin_cost,
      totalCoinCost: r.total_coin_cost,
      sender: {
        id: r.sender_id,
        username: r.sender_username ?? '',
        displayName: r.sender_display_name,
        avatarId: resolveAvatarId(r.sender_avatar_id),
      },
      recipient: {
        id: r.recipient_id,
        username: r.recipient_username ?? '',
        displayName: r.recipient_display_name,
        avatarId: resolveAvatarId(r.recipient_avatar_id),
      },
      createdAt: r.created_at.toISOString(),
    })),
    nextCursor:
      hasMore && last ? encodeCursor({ ts: last.created_at.toISOString(), id: last.id }) : null,
  };
}
