import crypto from 'node:crypto';
import type { Pool } from 'pg';
import {
  type GiftCatalogItem,
  type GiftCategory,
  type GiftCategoryItem,
  type GiftDeliveryStatus,
  type GiftHistoryItem,
  type ParticipantStatus,
  type RoomChatMessage,
  type RoomGiftDeliveredEvent,
  type RoomGiftFeedItem,
  type RoomParticipant,
  type RoomRole,
  type WalletTransaction,
  type WalletTransactionStatus,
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
import { enqueueOutboxEventTx, isUserBannedFromRoom } from './room-helpers.js';
import { bumpSessionVersionTx, enqueueRoom2OutboxTx, recordSessionEventTx } from '../../modules/room2/outbox.service.js';
import { recordVerifiedActivityEventTx } from '../../modules/tasks/tasks.queries.js';
import { recordCloseFriendSignalTx } from '../../modules/social/close-friends.service.js';
import { awardGiftXpTx } from '../../modules/xp/xp.service.js';

const GIFT_CATEGORY_META: Record<GiftCategory, { label: string; order: number }> = {
  appreciation: { label: 'Appreciation', order: 1 },
  celebration: { label: 'Celebration', order: 2 },
  spotlight: { label: 'Spotlight', order: 3 },
  vip: { label: 'VIP & Honours', order: 4 },
};

function computeGiftRequestDigest(input: {
  roomId: string;
  recipientUserId: string;
  giftId: string;
  quantity: number;
}): string {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        roomId: input.roomId,
        recipientUserId: input.recipientUserId,
        giftId: input.giftId,
        quantity: input.quantity,
      }),
    )
    .digest('hex');
}

export async function listActiveGiftCategories(db: SqlExecutor): Promise<GiftCategoryItem[]> {
  const res = await query<{ category: GiftCategory; gift_count: number }>(
    db,
    `SELECT category, COUNT(*)::INT AS gift_count
     FROM gifts
     WHERE active = TRUE
     GROUP BY category`,
  );

  return res.rows
    .map((r) => ({
      category: r.category,
      label: GIFT_CATEGORY_META[r.category]?.label ?? r.category,
      giftCount: r.gift_count,
      displayOrder: GIFT_CATEGORY_META[r.category]?.order ?? 99,
    }))
    .sort((a, b) => a.displayOrder - b.displayOrder);
}

export async function listActiveGifts(
  db: SqlExecutor,
  category?: GiftCategory,
): Promise<GiftCatalogItem[]> {
  const res = await query<{
    id: string;
    name: string;
    description: string;
    icon_key: string;
    coin_cost: number;
    tier: 'standard' | 'featured';
    category: GiftCategory;
    display_order: number;
    active: boolean;
  }>(
    db,
    `SELECT id, name, description, icon_key, coin_cost, tier, category, display_order, active
     FROM gifts
     WHERE active = TRUE
       AND ($1::TEXT IS NULL OR category = $1)
     ORDER BY display_order ASC, coin_cost ASC, name ASC`,
    [category ?? null],
  );

  return res.rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    iconKey: r.icon_key,
    coinCost: r.coin_cost,
    tier: r.tier,
    category: r.category,
    displayOrder: r.display_order,
    active: r.active,
  }));
}

export async function getGiftById(db: SqlExecutor, giftId: string): Promise<GiftCatalogItem> {
  const res = await query<{
    id: string;
    name: string;
    description: string;
    icon_key: string;
    coin_cost: number;
    tier: 'standard' | 'featured';
    category: GiftCategory;
    display_order: number;
    active: boolean;
  }>(
    db,
    `SELECT id, name, description, icon_key, coin_cost, tier, category, display_order, active
     FROM gifts
     WHERE id = $1 AND active = TRUE`,
    [giftId],
  );

  const r = res.rows[0];
  if (!r) {
    throw new AppError(404, 'GIFT_NOT_FOUND', 'Virtual gift is unavailable.');
  }
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    iconKey: r.icon_key,
    coinCost: r.coin_cost,
    tier: r.tier,
    category: r.category,
    displayOrder: r.display_order,
    active: r.active,
  };
}

function mapWalletTransactionRow(r: {
  id: string;
  wallet_id: string;
  entry_type: WalletTransaction['entryType'];
  status: WalletTransactionStatus;
  delta: number;
  balance_before: number;
  balance_after: number;
  description: string;
  reference_id: string | null;
  gift_transaction_id: string | null;
  metadata: Record<string, unknown> | null;
  actor_user_id: string | null;
  actor_admin_id: string | null;
  created_at: Date;
}): WalletTransaction {
  return {
    id: r.id,
    walletId: r.wallet_id,
    entryType: r.entry_type,
    status: r.status,
    delta: r.delta,
    balanceBefore: r.balance_before,
    balanceAfter: r.balance_after,
    description: r.description,
    referenceId: r.reference_id,
    giftTransactionId: r.gift_transaction_id,
    metadata: r.metadata ?? {},
    actorUserId: r.actor_user_id,
    actorAdminId: r.actor_admin_id,
    createdAt: r.created_at.toISOString(),
  };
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
      wallet_id: string;
      entry_type: WalletTransaction['entryType'];
      status: WalletTransactionStatus;
      delta: number;
      balance_before: number;
      balance_after: number;
      description: string;
      reference_id: string | null;
      gift_transaction_id: string | null;
      metadata: Record<string, unknown> | null;
      actor_user_id: string | null;
      actor_admin_id: string | null;
      created_at: Date;
    }>(
      db,
      `SELECT
         wt.id,
         wa.wallet_id,
         wt.entry_type,
         wt.status,
         wt.delta,
         wt.balance_before,
         wt.balance_after,
         wt.description,
         wt.reference_id,
         wt.gift_transaction_id,
         wt.metadata,
         wt.actor_user_id,
         wt.actor_admin_id,
         wt.created_at
       FROM wallet_transactions wt
       JOIN wallet_accounts wa ON wa.user_id = wt.user_id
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
    transactions: slice.map(mapWalletTransactionRow),
    nextCursor:
      hasMore && last ? encodeCursor({ ts: last.created_at.toISOString(), id: last.id }) : null,
  };
}

export async function getWalletTransactionById(
  db: SqlExecutor,
  userId: string,
  transactionId: string,
): Promise<WalletTransaction> {
  const res = await query<{
    id: string;
    wallet_id: string;
    entry_type: WalletTransaction['entryType'];
    status: WalletTransactionStatus;
    delta: number;
    balance_before: number;
    balance_after: number;
    description: string;
    reference_id: string | null;
    gift_transaction_id: string | null;
    metadata: Record<string, unknown> | null;
    actor_user_id: string | null;
    actor_admin_id: string | null;
    created_at: Date;
  }>(
    db,
    `SELECT
       wt.id,
       wa.wallet_id,
       wt.entry_type,
       wt.status,
       wt.delta,
       wt.balance_before,
       wt.balance_after,
       wt.description,
       wt.reference_id,
       wt.gift_transaction_id,
       wt.metadata,
       wt.actor_user_id,
       wt.actor_admin_id,
       wt.created_at
     FROM wallet_transactions wt
     JOIN wallet_accounts wa ON wa.user_id = wt.user_id
     WHERE wt.id = $1 AND wt.user_id = $2`,
    [transactionId, userId],
  );

  const row = res.rows[0];
  if (!row) {
    throw new AppError(404, 'WALLET_TRANSACTION_NOT_FOUND', 'Wallet transaction not found.');
  }
  return mapWalletTransactionRow(row);
}

export async function listRoomEligibleGiftRecipients(
  db: SqlExecutor,
  roomId: string,
  viewerUserId: string,
): Promise<RoomParticipant[]> {
  const res = await query<{
    user_id: string;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
    role: RoomRole;
    status: ParticipantStatus;
    seat_index: number | null;
    is_muted: boolean;
    livekit_identity: string | null;
    joined_at: Date;
  }>(
    db,
    `SELECT
       u.id AS user_id,
       u.username,
       up.display_name,
       up.avatar_id,
       rp.role,
       rp.status,
       rp.seat_index,
       rp.is_muted,
       rp.livekit_identity,
       rp.joined_at
     FROM room_participants rp
     JOIN users u ON u.id = rp.user_id
     JOIN user_profiles up ON up.user_id = u.id
     WHERE rp.room_id = $1
       AND rp.left_at IS NULL
       AND rp.status IN ('pending', 'joined')
       AND rp.user_id <> $2
       AND u.status = 'active'
       AND NOT EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE (b.blocker_user_id = $2 AND b.blocked_user_id = rp.user_id)
            OR (b.blocker_user_id = rp.user_id AND b.blocked_user_id = $2)
       )
       AND NOT EXISTS (
         SELECT 1 FROM room_bans rb
         WHERE rb.room_id = $1
           AND rb.user_id = rp.user_id
           AND rb.revoked_at IS NULL
           AND (rb.expires_at IS NULL OR rb.expires_at > now())
       )
     ORDER BY
       CASE rp.role
         WHEN 'host' THEN 0
         WHEN 'moderator' THEN 1
         WHEN 'speaker' THEN 2
         ELSE 3
       END ASC,
       rp.seat_index ASC NULLS LAST,
       rp.joined_at ASC`,
    [roomId, viewerUserId],
  );

  return res.rows.map((r) => ({
    userId: r.user_id,
    username: r.username ?? '',
    displayName: r.display_name,
    avatarId: resolveAvatarId(r.avatar_id),
    role: r.role,
    status: r.status,
    seatIndex: r.seat_index,
    isMuted: r.is_muted,
    isSpeaking: false,
    joinedAt: r.joined_at.toISOString(),
    livekitIdentity: r.livekit_identity ?? undefined,
  }));
}

export interface SendRoomGiftResult {
  giftTransactionId: string;
  walletTransactionId: string;
  balanceBefore: number;
  newBalance: number;
  giftName: string;
  iconKey: string;
  category: GiftCategory;
  unitCoinCost: number;
  totalCost: number;
  idempotentReplay: boolean;
  deliveryStatus: GiftDeliveryStatus;
  deliveryEvent?: RoomGiftDeliveredEvent;
  chatMessage?: RoomChatMessage;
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
  testHooks?: {
    beforeCommitForTest?: () => Promise<void> | void;
  },
): Promise<SendRoomGiftResult> {
  if (input.senderUserId === input.recipientUserId) {
    throw new AppError(400, 'SELF_GIFT', 'You cannot send a gift to yourself.');
  }
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 99) {
    throw new AppError(400, 'INVALID_QUANTITY', 'Gift quantity must be an integer between 1 and 99.');
  }

  const payloadDigest = computeGiftRequestDigest({
    roomId: input.roomId,
    recipientUserId: input.recipientUserId,
    giftId: input.giftId,
    quantity: input.quantity,
  });

  try {
    return await withTransaction(pool, async (client) => {
      // Lock sender wallet row first so concurrent retries & debits serialize cleanly
      const walletRes = await client.query<{ coin_balance: number; purchased_diamonds: number; earned_diamonds: number; wallet_debt: number }>(
        `SELECT coin_balance, purchased_diamonds, earned_diamonds, wallet_debt FROM wallet_accounts WHERE user_id = $1 FOR UPDATE`,
        [input.senderUserId],
      );
      const currentBalance = walletRes.rows[0]?.coin_balance;
      if (currentBalance === undefined) {
        throw new AppError(404, 'WALLET_NOT_FOUND', 'Wallet account not found.');
      }

      // Idempotency replay check while holding wallet row lock
      const existingGiftRes = await client.query<{
        id: string;
        room_id: string;
        recipient_user_id: string;
        gift_id: string;
        quantity: number;
        unit_coin_cost: number;
        total_coin_cost: number;
        wallet_transaction_id: string;
        delivery_status: GiftDeliveryStatus;
        request_payload_hash: string | null;
        gift_name: string;
        icon_key: string;
        category: GiftCategory;
        balance_before: number;
        balance_after: number;
      }>(
        `SELECT
           gt.id,
           gt.room_id,
           gt.recipient_user_id,
           gt.gift_id,
           gt.quantity,
           gt.unit_coin_cost,
           gt.total_coin_cost,
           gt.wallet_transaction_id,
           gt.delivery_status,
           gt.request_payload_hash,
           g.name AS gift_name,
           g.icon_key,
           g.category,
           wt.balance_before,
           wt.balance_after
         FROM gift_transactions gt
         JOIN gifts g ON g.id = gt.gift_id
         JOIN wallet_transactions wt ON wt.id = gt.wallet_transaction_id
         WHERE gt.sender_user_id = $1 AND gt.idempotency_key = $2`,
        [input.senderUserId, input.idempotencyKey],
      );

      if (existingGiftRes.rows[0]) {
        const prev = existingGiftRes.rows[0];
        const prevMatches =
          prev.request_payload_hash !== null
            ? prev.request_payload_hash === payloadDigest
            : prev.room_id === input.roomId &&
              prev.recipient_user_id === input.recipientUserId &&
              prev.gift_id === input.giftId &&
              prev.quantity === input.quantity;
        if (!prevMatches) {
          throw new AppError(
            409,
            'IDEMPOTENCY_CONFLICT',
            'Idempotency key was already used with a different gift payload.',
          );
        }
        return {
          giftTransactionId: prev.id,
          walletTransactionId: prev.wallet_transaction_id,
          balanceBefore: prev.balance_before,
          newBalance: currentBalance,
          giftName: prev.gift_name,
          iconKey: prev.icon_key,
          category: prev.category,
          unitCoinCost: prev.unit_coin_cost,
          totalCost: prev.total_coin_cost,
          idempotentReplay: true,
          deliveryStatus: prev.delivery_status,
        };
      }

      // Guard against reusing a wallet idempotency key from another operation type
      const existingWalletKeyRes = await client.query<{ id: string }>(
        `SELECT id FROM wallet_transactions WHERE user_id = $1 AND idempotency_key = $2`,
        [input.senderUserId, input.idempotencyKey],
      );
      if (existingWalletKeyRes.rows[0]) {
        throw new AppError(
          409,
          'IDEMPOTENCY_CONFLICT',
          'Idempotency key was already used for another wallet operation.',
        );
      }

      const checkRes = await client.query<{
        room_live: boolean;
        sender_active: boolean;
        sender_in_room: boolean;
        recipient_exists: boolean;
        recipient_active: boolean;
        recipient_in_room: boolean;
        is_blocked: boolean;
        sender_username: string | null;
        sender_display_name: string | null;
        sender_avatar_id: string | null;
        recipient_username: string | null;
        recipient_display_name: string | null;
        recipient_avatar_id: string | null;
      }>(
        `SELECT
           EXISTS (SELECT 1 FROM rooms WHERE id = $1 AND status = 'live') AS room_live,
           EXISTS (SELECT 1 FROM users WHERE id = $2 AND status = 'active') AS sender_active,
           EXISTS (
             SELECT 1 FROM room_participants
             WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL AND status IN ('pending', 'joined')
           ) AS sender_in_room,
           EXISTS (SELECT 1 FROM users WHERE id = $3) AS recipient_exists,
           EXISTS (SELECT 1 FROM users WHERE id = $3 AND status = 'active') AS recipient_active,
           EXISTS (
             SELECT 1 FROM room_participants
             WHERE room_id = $1 AND user_id = $3 AND left_at IS NULL AND status IN ('pending', 'joined')
           ) AS recipient_in_room,
           EXISTS (
             SELECT 1 FROM user_blocks
             WHERE (blocker_user_id = $2 AND blocked_user_id = $3)
                OR (blocker_user_id = $3 AND blocked_user_id = $2)
           ) AS is_blocked,
           (SELECT username FROM users WHERE id = $2) AS sender_username,
           (SELECT display_name FROM user_profiles WHERE user_id = $2) AS sender_display_name,
           (SELECT avatar_id FROM user_profiles WHERE user_id = $2) AS sender_avatar_id,
           (SELECT username FROM users WHERE id = $3) AS recipient_username,
           (SELECT display_name FROM user_profiles WHERE user_id = $3) AS recipient_display_name,
           (SELECT avatar_id FROM user_profiles WHERE user_id = $3) AS recipient_avatar_id`,
        [input.roomId, input.senderUserId, input.recipientUserId],
      );

      const flags = checkRes.rows[0];
      if (!flags?.room_live) throw new AppError(404, 'ROOM_NOT_LIVE', 'Live room not found.');
      if (!flags.sender_active) {
        throw new AppError(403, 'ACCOUNT_RESTRICTED', 'Your account cannot send virtual gifts.');
      }
      if (!flags.sender_in_room) {
        throw new AppError(403, 'NOT_IN_ROOM', 'Join the room before sending a gift.');
      }
      if (await isUserBannedFromRoom(client, input.roomId, input.senderUserId)) {
        throw new AppError(403, 'ROOM_BANNED', 'You have been removed from this room.');
      }
      if (!flags.recipient_exists) {
        throw new AppError(404, 'RECIPIENT_NOT_FOUND', 'Selected gift recipient does not exist.');
      }
      if (!flags.recipient_active) {
        throw new AppError(403, 'RECIPIENT_INELIGIBLE', 'This participant cannot receive gifts.');
      }
      if (!flags.recipient_in_room) {
        throw new AppError(409, 'RECIPIENT_LEFT', 'Recipient is no longer in this room.');
      }
      if (await isUserBannedFromRoom(client, input.roomId, input.recipientUserId)) {
        throw new AppError(403, 'RECIPIENT_INELIGIBLE', 'Recipient is no longer eligible in this room.');
      }
      if (flags.is_blocked) {
        throw new AppError(403, 'USER_BLOCKED', 'Gifting is blocked between these users.');
      }

      const giftRes = await client.query<{
        id: string;
        name: string;
        icon_key: string;
        category: GiftCategory;
        coin_cost: number;
        active: boolean;
      }>(
        `SELECT id, name, icon_key, category, coin_cost, active
         FROM gifts
         WHERE id = $1
         FOR SHARE`,
        [input.giftId],
      );
      const gift = giftRes.rows[0];
      if (!gift) throw new AppError(404, 'GIFT_NOT_FOUND', 'Virtual gift is unavailable.');
      if (!gift.active) {
        throw new AppError(409, 'GIFT_INACTIVE', 'This virtual gift is currently inactive.');
      }

      const totalCost = gift.coin_cost * input.quantity;
      if (!Number.isSafeInteger(totalCost) || totalCost <= 0) {
        throw new AppError(400, 'INVALID_TOTAL_COST', 'Calculated coin cost is invalid.');
      }
      if (currentBalance < totalCost) {
        throw new AppError(409, 'INSUFFICIENT_DIAMONDS', 'Insufficient diamond balance.');
      }
      if (walletRes.rows[0]!.wallet_debt > 0) throw new AppError(409, 'WALLET_REVIEW_REQUIRED', 'Gift sending is unavailable while a purchase reversal is reconciled.');

      const nextBalance = currentBalance - totalCost;
      const earnedSpent = Math.min(walletRes.rows[0]!.earned_diamonds, totalCost);
      const purchasedSpent = totalCost - earnedSpent;
      const recipientDisplayName = flags.recipient_display_name ?? 'Member';
      const senderDisplayName = flags.sender_display_name ?? 'Member';

      await client.query(
        `UPDATE wallet_accounts
         SET coin_balance = $1,
             earned_diamonds = earned_diamonds - $2,
             purchased_diamonds = purchased_diamonds - $3,
             total_spent_diamonds = total_spent_diamonds + $4,
             updated_at = now()
         WHERE user_id = $5`,
        [nextBalance, earnedSpent, purchasedSpent, totalCost, input.senderUserId],
      );

      const walletTxRes = await client.query<{ id: string }>(
        `INSERT INTO wallet_transactions
           (user_id, entry_type, status, delta, balance_before, balance_after, purchased_delta, earned_delta, description, reference_id, idempotency_key, actor_user_id, request_payload_hash, metadata)
         VALUES ($1, 'gift_sent', 'completed', $2, $3, $4, $5, $6, $7, $8, $9, $1, $10, $11::jsonb)
         RETURNING id`,
        [
          input.senderUserId,
          -totalCost,
          currentBalance,
          nextBalance,
          -purchasedSpent,
          -earnedSpent,
          `Sent ${input.quantity}x ${gift.name} to ${recipientDisplayName}`,
          input.roomId,
          input.idempotencyKey,
          payloadDigest,
          JSON.stringify({
            roomId: input.roomId,
            recipientUserId: input.recipientUserId,
            giftId: gift.id,
            giftName: gift.name,
            quantity: input.quantity,
            unitCoinCost: gift.coin_cost,
            totalCoinCost: totalCost,
          }),
        ],
      );
      const walletTransactionId = walletTxRes.rows[0]!.id;

      const giftTxRes = await client.query<{ id: string; created_at: Date }>(
        `INSERT INTO gift_transactions
           (room_id, sender_user_id, recipient_user_id, gift_id, quantity, unit_coin_cost, total_coin_cost, wallet_transaction_id, idempotency_key, delivery_status, request_payload_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'committed', $10)
         RETURNING id, created_at`,
        [
          input.roomId,
          input.senderUserId,
          input.recipientUserId,
          gift.id,
          input.quantity,
          gift.coin_cost,
          totalCost,
          walletTransactionId,
          input.idempotencyKey,
          payloadDigest,
        ],
      );
      const giftTxRow = giftTxRes.rows[0]!;

      await client.query(
        `UPDATE wallet_transactions SET gift_transaction_id = $1 WHERE id = $2`,
        [giftTxRow.id, walletTransactionId],
      );

      await client.query(
        `UPDATE rooms SET last_activity_at = now(), updated_at = now() WHERE id = $1`,
        [input.roomId],
      );

      const chatBody = `sent ${input.quantity}x ${gift.name} to ${recipientDisplayName}`;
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
          `${senderDisplayName} sent you ${input.quantity}x ${gift.name}.`,
          `/room/${input.roomId}`,
        ],
      );

      await client.query(
        `INSERT INTO user_gift_inventory (user_id, gift_id, received_quantity)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id, gift_id) DO UPDATE SET
           received_quantity = user_gift_inventory.received_quantity + EXCLUDED.received_quantity,
           updated_at = now()`,
        [input.recipientUserId, gift.id, input.quantity],
      );

      await recordVerifiedActivityEventTx(client, {
        userId: input.senderUserId,
        eventType: 'GIFT_SENT',
        idempotencyKey: `gift_sent:${giftTxRow.id}`,
        payload: { contextType: 'room', roomId: input.roomId, recipientUserId: input.recipientUserId, totalCoinCost: totalCost },
      });
      await recordVerifiedActivityEventTx(client, {
        userId: input.recipientUserId,
        eventType: 'GIFT_RECEIVED',
        idempotencyKey: `gift_received:${giftTxRow.id}`,
        payload: { contextType: 'room', roomId: input.roomId, senderUserId: input.senderUserId, totalCoinCost: totalCost },
      });
      await recordVerifiedActivityEventTx(client, {
        userId: input.senderUserId,
        eventType: 'FIRST_DAY_COMPLETED',
        idempotencyKey: `first_day:${input.senderUserId}`,
        payload: { source: 'room_gift_sent' },
      });
      await recordCloseFriendSignalTx(client, {
        actorUserId: input.senderUserId,
        targetUserId: input.recipientUserId,
        signalType: 'gift_sent',
        dedupKey: `gift:${giftTxRow.id}`,
        points: Math.min(40, Math.max(5, Math.floor(totalCost / 10))),
        metadata: { roomId: input.roomId, giftId: gift.id, totalCost },
      });

      const linkedSpaceRes = await client.query<{ space_id: string | null; session_id: string | null }>(
        `SELECT s.id AS space_id, vs.id AS session_id
         FROM spaces s
         LEFT JOIN voice_sessions vs ON vs.space_id = s.id AND vs.status <> 'CLOSED'
         WHERE s.legacy_room_id = $1
         LIMIT 1`,
        [input.roomId],
      );
      await awardGiftXpTx(client, {
        giftTransactionId: giftTxRow.id,
        senderUserId: input.senderUserId,
        recipientUserId: input.recipientUserId,
        spaceId: linkedSpaceRes.rows[0]?.space_id ?? null,
        sessionId: linkedSpaceRes.rows[0]?.session_id ?? null,
        giftDiamondValue: totalCost,
        paymentSource: 'diamonds',
        deliveryStatus: 'delivered',
      });

      const chatRow = msgRes.rows[0]!;
      const chatMessage: RoomChatMessage = {
        id: chatRow.id,
        roomId: input.roomId,
        kind: 'gift',
        sender: {
          id: input.senderUserId,
          username: flags.sender_username ?? '',
          displayName: senderDisplayName,
          avatarId: resolveAvatarId(flags.sender_avatar_id),
        },
        body: chatBody,
        createdAt: chatRow.created_at.toISOString(),
      };

      const deliveryEvent: RoomGiftDeliveredEvent = {
        giftTransactionId: giftTxRow.id,
        roomId: input.roomId,
        giftId: gift.id,
        giftName: gift.name,
        iconKey: gift.icon_key,
        category: gift.category,
        quantity: input.quantity,
        unitCoinCost: gift.coin_cost,
        totalCoinCost: totalCost,
        sender: {
          id: input.senderUserId,
          username: flags.sender_username ?? '',
          displayName: senderDisplayName,
          avatarId: resolveAvatarId(flags.sender_avatar_id),
        },
        recipient: {
          id: input.recipientUserId,
          username: flags.recipient_username ?? '',
          displayName: recipientDisplayName,
          avatarId: resolveAvatarId(flags.recipient_avatar_id),
        },
        deliveredAt: giftTxRow.created_at.toISOString(),
      };

      await enqueueOutboxEventTx(client, {
        roomId: input.roomId,
        eventType: 'room.gift.delivered',
        payload: {
          deliveryEvent,
          chatMessage,
        },
      });

      if (testHooks?.beforeCommitForTest) {
        await testHooks.beforeCommitForTest();
      }

      return {
        giftTransactionId: giftTxRow.id,
        walletTransactionId,
        balanceBefore: currentBalance,
        newBalance: nextBalance,
        giftName: gift.name,
        iconKey: gift.icon_key,
        category: gift.category,
        unitCoinCost: gift.coin_cost,
        totalCost,
        idempotentReplay: false,
        deliveryStatus: 'committed',
        deliveryEvent,
        chatMessage,
      };
    });
  } catch (error) {
    mapPgError(error, {
      uq_gift_transactions_idempotency: {
        code: 'IDEMPOTENCY_CONFLICT',
        message: 'Duplicate gift transaction rejected.',
      },
      uq_wallet_transactions_idempotency: {
        code: 'IDEMPOTENCY_CONFLICT',
        message: 'Duplicate wallet transaction rejected.',
      },
    });
  }
}

export interface GiftOutboxPublisher {
  broadcastRoomGiftDelivered: (roomId: string, gift: RoomGiftDeliveredEvent) => Promise<void>;
  broadcastRoomMessage: (
    roomId: string,
    message: RoomChatMessage,
    cursorOverride?: string,
  ) => Promise<void>;
}

/**
 * Flush committed-but-undelivered `room.gift.delivered` outbox events through the realtime hub.
 * Publishing failures mark the retry attempt cleanly in `room_outbox_events` without ever
 * rolling back or altering committed wallet/gift database records.
 */
export async function processPendingGiftOutboxEvents(
  pool: Pool,
  publisher: GiftOutboxPublisher,
  limit = 50,
): Promise<{ processed: number; failed: number }> {
  const claimed = await withTransaction(pool, async (client) => {
    const res = await client.query<{
      id: string;
      room_id: string;
      attempts: number;
      payload: {
        deliveryEvent?: RoomGiftDeliveredEvent;
        chatMessage?: RoomChatMessage;
      };
    }>(
      `SELECT id, room_id, attempts, payload
       FROM room_outbox_events
       WHERE event_type = 'room.gift.delivered'
         AND status = 'pending'
         AND available_at <= now()
       ORDER BY created_at ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED`,
      [Math.min(Math.max(limit, 1), 200)],
    );
    return res.rows;
  });

  let processed = 0;
  let failed = 0;

  for (const row of claimed) {
    const deliveryEvent = row.payload?.deliveryEvent;
    const chatMessage = row.payload?.chatMessage;
    try {
      if (deliveryEvent) {
        await publisher.broadcastRoomGiftDelivered(row.room_id, deliveryEvent);
      }
      if (chatMessage) {
        await publisher.broadcastRoomMessage(row.room_id, chatMessage);
      }
      await withTransaction(pool, async (client) => {
        await client.query(
          `UPDATE room_outbox_events
           SET status = 'processed', processed_at = now(), last_error = NULL
           WHERE id = $1`,
          [row.id],
        );
        if (deliveryEvent?.giftTransactionId) {
          await client.query(
            `UPDATE gift_transactions
             SET delivery_status = 'delivered'
             WHERE id = $1 AND delivery_status IN ('pending', 'committed')`,
            [deliveryEvent.giftTransactionId],
          );
        }
      });
      processed += 1;
    } catch (err) {
      failed += 1;
      const msg = err instanceof Error ? err.message : 'Realtime gift delivery failed';
      const nextAttempts = row.attempts + 1;
      const nextStatus = nextAttempts >= 10 ? 'failed' : 'pending';
      await query(
        pool,
        `UPDATE room_outbox_events
         SET status = $2,
             attempts = $3,
             last_error = $4,
             available_at = now() + make_interval(secs => LEAST(60, $3 * 5))
         WHERE id = $1`,
        [row.id, nextStatus, nextAttempts, msg.slice(0, 500)],
      ).catch(() => {});
    }
  }

  return { processed, failed };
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
    category: GiftCategory;
    quantity: number;
    unit_coin_cost: number;
    total_coin_cost: number;
    delivery_status: GiftDeliveryStatus;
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
       g.category,
       gt.quantity,
       gt.unit_coin_cost,
       gt.total_coin_cost,
       gt.delivery_status,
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
      category: r.category,
      quantity: r.quantity,
      unitCoinCost: r.unit_coin_cost,
      totalCoinCost: r.total_coin_cost,
      deliveryStatus: r.delivery_status,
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

async function listGiftHistoryByRole(
  db: SqlExecutor,
  userId: string,
  direction: 'sent' | 'received',
  options: { cursor?: string | null; limit?: number } = {},
): Promise<{ gifts: GiftHistoryItem[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 100);
  const cursor = decodeCursor(options.cursor);
  const filterCol = direction === 'sent' ? 'gt.sender_user_id' : 'gt.recipient_user_id';

  const res = await query<{
    id: string;
    room_id: string;
    room_title: string;
    gift_id: string;
    gift_name: string;
    gift_description: string;
    icon_key: string;
    category: GiftCategory;
    quantity: number;
    unit_coin_cost: number;
    total_coin_cost: number;
    delivery_status: GiftDeliveryStatus;
    wallet_transaction_id: string;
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
       COALESCE(gt.room_id, gt.session_id, gt.context_id, gt.id) AS room_id,
       COALESCE(r.title, vs.title, sp2.name,
         CASE gt.context_type WHEN 'direct' THEN 'Direct gift' WHEN 'profile' THEN 'Profile gift' END,
         'Voice Session') AS room_title,
       gt.gift_id,
       g.name AS gift_name,
       g.description AS gift_description,
       g.icon_key,
       g.category,
       gt.quantity,
       gt.unit_coin_cost,
       gt.total_coin_cost,
       gt.delivery_status,
       gt.wallet_transaction_id,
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
     LEFT JOIN rooms r ON r.id = gt.room_id
     LEFT JOIN voice_sessions vs ON vs.id = gt.session_id
     LEFT JOIN spaces sp2 ON sp2.id = vs.space_id
     JOIN gifts g ON g.id = gt.gift_id
     JOIN users su ON su.id = gt.sender_user_id
     JOIN user_profiles sp ON sp.user_id = su.id
     JOIN users ru ON ru.id = gt.recipient_user_id
     JOIN user_profiles rp ON rp.user_id = ru.id
     WHERE ${filterCol} = $1
       AND ($2::TIMESTAMPTZ IS NULL OR (gt.created_at, gt.id) < ($2::TIMESTAMPTZ, $3::UUID))
     ORDER BY gt.created_at DESC, gt.id DESC
     LIMIT $4`,
    [userId, cursor?.ts ?? null, cursor?.id ?? null, limit + 1],
  );

  const hasMore = res.rows.length > limit;
  const slice = hasMore ? res.rows.slice(0, limit) : res.rows;
  const last = slice.at(-1);

  return {
    gifts: slice.map((r) => ({
      id: r.id,
      roomId: r.room_id,
      roomTitle: r.room_title,
      giftId: r.gift_id,
      giftName: r.gift_name,
      giftDescription: r.gift_description,
      iconKey: r.icon_key,
      category: r.category,
      quantity: r.quantity,
      unitCoinCost: r.unit_coin_cost,
      totalCoinCost: r.total_coin_cost,
      deliveryStatus: r.delivery_status,
      ...(direction === 'sent' ? { walletTransactionId: r.wallet_transaction_id } : {}),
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

export async function listSentGiftHistory(
  db: SqlExecutor,
  userId: string,
  options: { cursor?: string | null; limit?: number } = {},
): Promise<{ gifts: GiftHistoryItem[]; nextCursor: string | null }> {
  return listGiftHistoryByRole(db, userId, 'sent', options);
}

export async function listReceivedGiftHistory(
  db: SqlExecutor,
  userId: string,
  options: { cursor?: string | null; limit?: number } = {},
): Promise<{ gifts: GiftHistoryItem[]; nextCursor: string | null }> {
  return listGiftHistoryByRole(db, userId, 'received', options);
}

export async function getGiftTransactionById(
  db: SqlExecutor,
  viewerUserId: string,
  giftTransactionId: string,
): Promise<GiftHistoryItem> {
  const res = await query<{
    id: string;
    room_id: string;
    room_title: string;
    gift_id: string;
    gift_name: string;
    gift_description: string;
    icon_key: string;
    category: GiftCategory;
    quantity: number;
    unit_coin_cost: number;
    total_coin_cost: number;
    delivery_status: GiftDeliveryStatus;
    wallet_transaction_id: string;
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
       COALESCE(gt.room_id, gt.session_id, gt.context_id, gt.id) AS room_id,
       COALESCE(r.title, vs.title, sp2.name,
         CASE gt.context_type WHEN 'direct' THEN 'Direct gift' WHEN 'profile' THEN 'Profile gift' END,
         'Voice Session') AS room_title,
       gt.gift_id,
       g.name AS gift_name,
       g.description AS gift_description,
       g.icon_key,
       g.category,
       gt.quantity,
       gt.unit_coin_cost,
       gt.total_coin_cost,
       gt.delivery_status,
       gt.wallet_transaction_id,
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
     LEFT JOIN rooms r ON r.id = gt.room_id
     LEFT JOIN voice_sessions vs ON vs.id = gt.session_id
     LEFT JOIN spaces sp2 ON sp2.id = vs.space_id
     JOIN gifts g ON g.id = gt.gift_id
     JOIN users su ON su.id = gt.sender_user_id
     JOIN user_profiles sp ON sp.user_id = su.id
     JOIN users ru ON ru.id = gt.recipient_user_id
     JOIN user_profiles rp ON rp.user_id = ru.id
     WHERE gt.id = $1
       AND (gt.sender_user_id = $2 OR gt.recipient_user_id = $2)`,
    [giftTransactionId, viewerUserId],
  );

  const r = res.rows[0];
  if (!r) {
    throw new AppError(404, 'GIFT_TRANSACTION_NOT_FOUND', 'Gift transaction not found.');
  }

  return {
    id: r.id,
    roomId: r.room_id,
    roomTitle: r.room_title,
    giftId: r.gift_id,
    giftName: r.gift_name,
    giftDescription: r.gift_description,
    iconKey: r.icon_key,
    category: r.category,
    quantity: r.quantity,
    unitCoinCost: r.unit_coin_cost,
    totalCoinCost: r.total_coin_cost,
    deliveryStatus: r.delivery_status,
    ...(r.sender_id === viewerUserId ? { walletTransactionId: r.wallet_transaction_id } : {}),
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
  };
}

export async function listSessionEligibleGiftRecipients(
  db: SqlExecutor,
  sessionId: string,
  viewerUserId: string,
): Promise<Array<{
  userId: string;
  username: string;
  displayName: string;
  avatarId: ReturnType<typeof resolveAvatarId>;
  role: string;
  seatNumber: number | null;
  isMuted: boolean;
  livekitIdentity: string;
}>> {
  const res = await query<{
    user_id: string;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
    role: string;
    seat_number: number | null;
    is_muted: boolean;
    livekit_identity: string;
  }>(
    db,
    `SELECT
       u.id AS user_id,
       u.username,
       COALESCE(up.display_name, u.username, 'User') AS display_name,
       up.avatar_id,
       sp.role,
       ss.seat_number,
       sp.is_muted,
       sp.livekit_identity
     FROM session_participants sp
     JOIN users u ON u.id = sp.user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     LEFT JOIN session_seats ss ON ss.session_id = sp.session_id AND ss.occupant_user_id = sp.user_id
     WHERE sp.session_id = $1
       AND sp.left_at IS NULL
       AND sp.status IN ('PENDING', 'JOINED', 'DISCONNECTED')
       AND sp.user_id <> $2
       AND u.status = 'active'
       AND NOT EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE (b.blocker_user_id = $2 AND b.blocked_user_id = sp.user_id)
            OR (b.blocker_user_id = sp.user_id AND b.blocked_user_id = $2)
       )
       AND NOT EXISTS (
         SELECT 1 FROM space_members sm
         WHERE sm.space_id = sp.space_id
           AND sm.user_id = sp.user_id
           AND sm.status = 'BANNED'
           AND (sm.ban_expires_at IS NULL OR sm.ban_expires_at > now())
       )
     ORDER BY
       CASE sp.role WHEN 'HOST' THEN 0 WHEN 'CO_HOST' THEN 1 WHEN 'MODERATOR' THEN 2 WHEN 'SPEAKER' THEN 3 ELSE 4 END ASC,
       COALESCE(ss.seat_number, 99) ASC,
       sp.joined_at ASC`,
    [sessionId, viewerUserId],
  );

  return res.rows.map((r) => ({
    userId: r.user_id,
    username: r.username ?? '',
    displayName: r.display_name,
    avatarId: resolveAvatarId(r.avatar_id),
    role: r.role,
    seatNumber: r.seat_number,
    isMuted: r.is_muted,
    livekitIdentity: r.livekit_identity,
  }));
}

export async function listSessionGiftFeed(
  db: SqlExecutor,
  sessionId: string,
  viewerUserId: string,
  options: { cursor?: string | null; limit?: number } = {},
): Promise<{ gifts: RoomGiftFeedItem[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 100);
  const cursor = decodeCursor(options.cursor);

  const res = await query<{
    id: string;
    target_room_id: string;
    gift_id: string;
    gift_name: string;
    icon_key: string;
    category: GiftCategory;
    quantity: number;
    unit_coin_cost: number;
    total_coin_cost: number;
    delivery_status: GiftDeliveryStatus;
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
       COALESCE(gt.session_id, gt.room_id) AS target_room_id,
       gt.gift_id,
       g.name AS gift_name,
       g.icon_key,
       g.category,
       gt.quantity,
       gt.unit_coin_cost,
       gt.total_coin_cost,
       gt.delivery_status,
       gt.created_at,
       su.id AS sender_id,
       su.username AS sender_username,
       COALESCE(sp.display_name, su.username, 'User') AS sender_display_name,
       sp.avatar_id AS sender_avatar_id,
       ru.id AS recipient_id,
       ru.username AS recipient_username,
       COALESCE(rp.display_name, ru.username, 'User') AS recipient_display_name,
       rp.avatar_id AS recipient_avatar_id
     FROM gift_transactions gt
     JOIN gifts g ON g.id = gt.gift_id
     JOIN users su ON su.id = gt.sender_user_id
     LEFT JOIN user_profiles sp ON sp.user_id = su.id
     JOIN users ru ON ru.id = gt.recipient_user_id
     LEFT JOIN user_profiles rp ON rp.user_id = ru.id
     WHERE gt.session_id = $1
       AND NOT EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE (b.blocker_user_id = $2 AND b.blocked_user_id = gt.sender_user_id)
            OR (b.blocker_user_id = gt.sender_user_id AND b.blocked_user_id = $2)
       )
       AND ($3::TIMESTAMPTZ IS NULL OR (gt.created_at, gt.id) < ($3::TIMESTAMPTZ, $4::UUID))
     ORDER BY gt.created_at DESC, gt.id DESC
     LIMIT $5`,
    [sessionId, viewerUserId, cursor?.ts ?? null, cursor?.id ?? null, limit + 1],
  );

  const hasMore = res.rows.length > limit;
  const slice = hasMore ? res.rows.slice(0, limit) : res.rows;
  const last = slice.at(-1);

  return {
    gifts: slice.map((r) => ({
      id: r.id,
      roomId: r.target_room_id,
      giftId: r.gift_id,
      giftName: r.gift_name,
      iconKey: r.icon_key,
      category: r.category,
      quantity: r.quantity,
      unitCoinCost: r.unit_coin_cost,
      totalCoinCost: r.total_coin_cost,
      deliveryStatus: r.delivery_status,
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

export async function sendSessionGift(
  pool: Pool,
  input: {
    sessionId: string;
    senderUserId: string;
    recipientUserId: string;
    giftId: string;
    quantity: number;
    idempotencyKey: string;
    paymentSource?: 'diamonds' | 'inventory';
  },
): Promise<Omit<SendRoomGiftResult, 'walletTransactionId'> & { walletTransactionId: string | null; spaceId: string; sessionVersion: number }> {
  if (input.senderUserId === input.recipientUserId) {
    throw new AppError(400, 'SELF_GIFT', 'You cannot send a gift to yourself.');
  }
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 99) {
    throw new AppError(400, 'INVALID_QUANTITY', 'Gift quantity must be an integer between 1 and 99.');
  }
  const paymentSource = input.paymentSource ?? 'diamonds';

  const payloadDigest = computeGiftRequestDigest({
    roomId: input.sessionId,
    recipientUserId: input.recipientUserId,
    giftId: input.giftId,
    quantity: input.quantity,
  });

  try {
    return await withTransaction(pool, async (client) => {
      const walletRes = await client.query<{ coin_balance: number; purchased_diamonds: number; earned_diamonds: number; wallet_debt: number }>(
        `SELECT coin_balance, purchased_diamonds, earned_diamonds, wallet_debt FROM wallet_accounts WHERE user_id = $1 FOR UPDATE`,
        [input.senderUserId],
      );
      const currentBalance = walletRes.rows[0]?.coin_balance;
      if (currentBalance === undefined) {
        throw new AppError(404, 'WALLET_NOT_FOUND', 'Wallet account not found.');
      }

      const sessMeta = await client.query<{ space_id: string; legacy_room_id: string | null; status: string }>(
        `SELECT space_id, legacy_room_id, status FROM voice_sessions WHERE id = $1 FOR UPDATE`,
        [input.sessionId],
      );
      const session = sessMeta.rows[0];
      if (!session) throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
      if (session.status === 'CLOSED') {
        throw new AppError(410, 'SESSION_ENDED', 'This voice session has ended.');
      }

      const existingGiftRes = await client.query<{
        id: string;
        session_id: string | null;
        recipient_user_id: string;
        gift_id: string;
        quantity: number;
        unit_coin_cost: number;
        total_coin_cost: number;
        wallet_transaction_id: string | null;
        delivery_status: GiftDeliveryStatus;
        request_payload_hash: string | null;
        gift_name: string;
        icon_key: string;
        category: GiftCategory;
        balance_before: number | null;
        balance_after: number | null;
      }>(
        `SELECT gt.id, gt.session_id, gt.recipient_user_id, gt.gift_id, gt.quantity,
                gt.unit_coin_cost, gt.total_coin_cost, gt.wallet_transaction_id, gt.delivery_status,
                gt.request_payload_hash, g.name AS gift_name, g.icon_key, g.category,
                wt.balance_before, wt.balance_after
         FROM gift_transactions gt
         JOIN gifts g ON g.id = gt.gift_id
         LEFT JOIN wallet_transactions wt ON wt.id = gt.wallet_transaction_id
         WHERE gt.sender_user_id = $1 AND gt.idempotency_key = $2`,
        [input.senderUserId, input.idempotencyKey],
      );

      if (existingGiftRes.rows[0]) {
        const prev = existingGiftRes.rows[0];
        const prevMatches =
          prev.request_payload_hash !== null
            ? prev.request_payload_hash === payloadDigest
            : prev.session_id === input.sessionId &&
              prev.recipient_user_id === input.recipientUserId &&
              prev.gift_id === input.giftId &&
              prev.quantity === input.quantity;
        if (!prevMatches) {
          throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key already used with another payload.');
        }
        return {
          giftTransactionId: prev.id,
          walletTransactionId: prev.wallet_transaction_id,
          balanceBefore: prev.balance_before ?? currentBalance,
          newBalance: currentBalance,
          giftName: prev.gift_name,
          iconKey: prev.icon_key,
          category: prev.category,
          unitCoinCost: prev.unit_coin_cost,
          totalCost: prev.total_coin_cost,
          idempotentReplay: true,
          deliveryStatus: prev.delivery_status,
          spaceId: session.space_id,
          sessionVersion: 1,
        };
      }

      const checkRes = await client.query<{
        sender_active: boolean;
        sender_in_sess: boolean;
        sender_banned: boolean;
        recipient_exists: boolean;
        recipient_active: boolean;
        recipient_in_sess: boolean;
        recipient_banned: boolean;
        is_blocked: boolean;
        sender_username: string | null;
        sender_display_name: string | null;
        sender_avatar_id: string | null;
        recipient_username: string | null;
        recipient_display_name: string | null;
        recipient_avatar_id: string | null;
      }>(
        `SELECT
           EXISTS (SELECT 1 FROM users WHERE id = $2 AND status = 'active') AS sender_active,
           EXISTS (
             SELECT 1 FROM session_participants
             WHERE session_id = $1 AND user_id = $2 AND left_at IS NULL AND status IN ('PENDING', 'JOINED', 'DISCONNECTED')
           ) AS sender_in_sess,
           EXISTS (
             SELECT 1 FROM space_members
             WHERE space_id = $4 AND user_id = $2 AND status = 'BANNED' AND (ban_expires_at IS NULL OR ban_expires_at > now())
           ) AS sender_banned,
           EXISTS (SELECT 1 FROM users WHERE id = $3) AS recipient_exists,
           EXISTS (SELECT 1 FROM users WHERE id = $3 AND status = 'active') AS recipient_active,
           EXISTS (
             SELECT 1 FROM session_participants
             WHERE session_id = $1 AND user_id = $3 AND left_at IS NULL AND status IN ('PENDING', 'JOINED', 'DISCONNECTED')
           ) AS recipient_in_sess,
           EXISTS (
             SELECT 1 FROM space_members
             WHERE space_id = $4 AND user_id = $3 AND status = 'BANNED' AND (ban_expires_at IS NULL OR ban_expires_at > now())
           ) AS recipient_banned,
           EXISTS (
             SELECT 1 FROM user_blocks
             WHERE (blocker_user_id = $2 AND blocked_user_id = $3)
                OR (blocker_user_id = $3 AND blocked_user_id = $2)
           ) AS is_blocked,
           (SELECT username FROM users WHERE id = $2) AS sender_username,
           (SELECT display_name FROM user_profiles WHERE user_id = $2) AS sender_display_name,
           (SELECT avatar_id FROM user_profiles WHERE user_id = $2) AS sender_avatar_id,
           (SELECT username FROM users WHERE id = $3) AS recipient_username,
           (SELECT display_name FROM user_profiles WHERE user_id = $3) AS recipient_display_name,
           (SELECT avatar_id FROM user_profiles WHERE user_id = $3) AS recipient_avatar_id`,
        [input.sessionId, input.senderUserId, input.recipientUserId, session.space_id],
      );

      const flags = checkRes.rows[0]!;
      if (!flags.sender_active) throw new AppError(403, 'ACCOUNT_RESTRICTED', 'Your account cannot send virtual gifts.');
      if (!flags.sender_in_sess) throw new AppError(403, 'NOT_SESSION_PARTICIPANT', 'Join the voice session before sending a gift.');
      if (flags.sender_banned) throw new AppError(403, 'SPACE_BANNED', 'You have been removed from this Space.');
      if (!flags.recipient_exists) throw new AppError(404, 'RECIPIENT_NOT_FOUND', 'Selected gift recipient does not exist.');
      if (!flags.recipient_active || flags.recipient_banned) {
        throw new AppError(403, 'RECIPIENT_INELIGIBLE', 'This participant cannot receive gifts.');
      }
      if (!flags.recipient_in_sess) throw new AppError(409, 'RECIPIENT_LEFT', 'Recipient is no longer in this session.');
      if (flags.is_blocked) throw new AppError(403, 'USER_BLOCKED', 'Gifting is blocked between these users.');

      const giftRes = await client.query<{
        id: string;
        name: string;
        icon_key: string;
        category: GiftCategory;
        coin_cost: number;
        active: boolean;
      }>(`SELECT id, name, icon_key, category, coin_cost, active FROM gifts WHERE id = $1 FOR SHARE`, [input.giftId]);
      const gift = giftRes.rows[0];
      if (!gift) throw new AppError(404, 'GIFT_NOT_FOUND', 'Virtual gift is unavailable.');
      if (!gift.active) throw new AppError(409, 'GIFT_INACTIVE', 'This virtual gift is currently inactive.');

      const totalCost = gift.coin_cost * input.quantity;
      if (!Number.isSafeInteger(totalCost) || totalCost <= 0) {
        throw new AppError(400, 'INVALID_TOTAL_COST', 'Calculated coin cost is invalid.');
      }

      const recipientDisplayName = flags.recipient_display_name ?? flags.recipient_username ?? 'Member';
      const senderDisplayName = flags.sender_display_name ?? flags.sender_username ?? 'Member';
      let nextBalance = currentBalance;
      let walletTransactionId: string | null = null;

      if (paymentSource === 'inventory') {
        const invRes = await client.query<{ id: string; owned_quantity: number }>(
          `SELECT id, owned_quantity FROM user_gift_inventory
           WHERE user_id = $1 AND gift_id = $2 FOR UPDATE`,
          [input.senderUserId, gift.id],
        );
        const owned = invRes.rows[0]?.owned_quantity ?? 0;
        if (owned < input.quantity) {
          throw new AppError(409, 'INSUFFICIENT_GIFT_INVENTORY', 'You do not own enough copies of this gift.');
        }
        await client.query(
          `UPDATE user_gift_inventory SET owned_quantity = owned_quantity - $1, updated_at = now()
           WHERE id = $2`,
          [input.quantity, invRes.rows[0]!.id],
        );
      } else {
        if (currentBalance < totalCost) {
          throw new AppError(409, 'INSUFFICIENT_DIAMONDS', 'Insufficient diamond balance.');
        }
        if (walletRes.rows[0]!.wallet_debt > 0) throw new AppError(409, 'WALLET_REVIEW_REQUIRED', 'Gift sending is unavailable while a purchase reversal is reconciled.');

        nextBalance = currentBalance - totalCost;
        const earnedSpent = Math.min(walletRes.rows[0]!.earned_diamonds, totalCost);
        const purchasedSpent = totalCost - earnedSpent;

        await client.query(
          `UPDATE wallet_accounts
           SET coin_balance = $1,
               earned_diamonds = earned_diamonds - $2,
               purchased_diamonds = purchased_diamonds - $3,
               total_spent_diamonds = total_spent_diamonds + $4,
               updated_at = now()
           WHERE user_id = $5`,
          [nextBalance, earnedSpent, purchasedSpent, totalCost, input.senderUserId],
        );

        const walletTxRes = await client.query<{ id: string }>(
          `INSERT INTO wallet_transactions
             (user_id, entry_type, status, delta, balance_before, balance_after, purchased_delta, earned_delta, description, reference_id, idempotency_key, actor_user_id, request_payload_hash, metadata)
           VALUES ($1, 'gift_sent', 'completed', $2, $3, $4, $5, $6, $7, $8, $9, $1, $10, $11::jsonb)
           RETURNING id`,
          [
            input.senderUserId,
            -totalCost,
            currentBalance,
            nextBalance,
            -purchasedSpent,
            -earnedSpent,
            `Sent ${input.quantity}x ${gift.name} to ${recipientDisplayName}`,
            input.sessionId,
            input.idempotencyKey,
            payloadDigest,
            JSON.stringify({
              sessionId: input.sessionId,
              spaceId: session.space_id,
              recipientUserId: input.recipientUserId,
              giftId: gift.id,
              giftName: gift.name,
              quantity: input.quantity,
              unitCoinCost: gift.coin_cost,
              totalCoinCost: totalCost,
            }),
          ],
        );
        walletTransactionId = walletTxRes.rows[0]!.id;
      }

      const giftTxRes = await client.query<{ id: string; created_at: Date }>(
        `INSERT INTO gift_transactions
           (room_id, space_id, session_id, context_type, context_id, sender_user_id, recipient_user_id, gift_id, quantity, unit_coin_cost, total_coin_cost, wallet_transaction_id, payment_source, idempotency_key, delivery_status, request_payload_hash)
         VALUES ($1, $2, $3, 'session', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'delivered', $13)
         RETURNING id, created_at`,
        [
          session.legacy_room_id,
          session.space_id,
          input.sessionId,
          input.senderUserId,
          input.recipientUserId,
          gift.id,
          input.quantity,
          gift.coin_cost,
          totalCost,
          walletTransactionId,
          paymentSource,
          input.idempotencyKey,
          payloadDigest,
        ],
      );
      const giftTxRow = giftTxRes.rows[0]!;

      if (walletTransactionId) {
        await client.query(`UPDATE wallet_transactions SET gift_transaction_id = $1 WHERE id = $2`, [
          giftTxRow.id,
          walletTransactionId,
        ]);
      }

      await client.query(
        `INSERT INTO user_gift_inventory (user_id, gift_id, received_quantity)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id, gift_id) DO UPDATE SET
           received_quantity = user_gift_inventory.received_quantity + EXCLUDED.received_quantity,
           updated_at = now()`,
        [input.recipientUserId, gift.id, input.quantity],
      );

      const commissionRes = await client.query<{ bps: number }>(
        `SELECT gift_recipient_diamond_commission_bps AS bps FROM platform_settings WHERE id = 1`,
      );
      const commissionBps = commissionRes.rows[0]?.bps ?? 0;
      const recipientDiamonds = paymentSource === 'diamonds' && commissionBps > 0
        ? Math.floor((totalCost * commissionBps) / 10000)
        : 0;
      if (recipientDiamonds > 0) {
        const rwRes = await client.query<{ coin_balance: number }>(
          `SELECT coin_balance FROM wallet_accounts WHERE user_id = $1 FOR UPDATE`,
          [input.recipientUserId],
        );
        const rw = rwRes.rows[0];
        if (rw) {
          const rwNext = rw.coin_balance + recipientDiamonds;
          await client.query(
            `INSERT INTO wallet_transactions
               (user_id, entry_type, status, delta, balance_before, balance_after, earned_delta,
                description, gift_transaction_id, idempotency_key, metadata)
             VALUES ($1, 'gift_received', 'completed', $2, $3, $4, $2, $5, $6, $7, $8::jsonb)`,
            [input.recipientUserId, recipientDiamonds, rw.coin_balance, rwNext,
             `Creator reward from ${gift.name}`, giftTxRow.id, `gift-rcpt:${giftTxRow.id}`,
             JSON.stringify({ sessionId: input.sessionId, commissionBps })],
          );
          await client.query(
            `UPDATE wallet_accounts SET coin_balance = $1, earned_diamonds = earned_diamonds + $2,
               total_earned_diamonds = total_earned_diamonds + $2, updated_at = now() WHERE user_id = $3`,
            [rwNext, recipientDiamonds, input.recipientUserId],
          );
        }
      }

      await recordVerifiedActivityEventTx(client, {
        userId: input.senderUserId,
        eventType: 'GIFT_SENT',
        idempotencyKey: `gift_sent:${giftTxRow.id}`,
        payload: { contextType: 'session', sessionId: input.sessionId, recipientUserId: input.recipientUserId, totalCoinCost: totalCost },
      });
      await recordVerifiedActivityEventTx(client, {
        userId: input.recipientUserId,
        eventType: 'GIFT_RECEIVED',
        idempotencyKey: `gift_received:${giftTxRow.id}`,
        payload: { contextType: 'session', sessionId: input.sessionId, senderUserId: input.senderUserId, totalCoinCost: totalCost },
      });
      await recordVerifiedActivityEventTx(client, {
        userId: input.senderUserId,
        eventType: 'FIRST_DAY_COMPLETED',
        idempotencyKey: `first_day:${input.senderUserId}`,
        payload: { source: 'session_gift_sent' },
      });
      await recordCloseFriendSignalTx(client, {
        actorUserId: input.senderUserId,
        targetUserId: input.recipientUserId,
        signalType: 'gift_sent',
        dedupKey: `gift:${giftTxRow.id}`,
        points: Math.min(40, Math.max(5, Math.floor(totalCost / 10))),
        metadata: { sessionId: input.sessionId, giftId: gift.id, totalCost },
      });

      await awardGiftXpTx(client, {
        giftTransactionId: giftTxRow.id,
        senderUserId: input.senderUserId,
        recipientUserId: input.recipientUserId,
        spaceId: session.space_id,
        sessionId: input.sessionId,
        giftDiamondValue: totalCost,
        paymentSource,
        deliveryStatus: 'delivered',
      });

      const chatBody = `sent ${input.quantity}x ${gift.name} to ${recipientDisplayName}`;
      const msgRes = await client.query<{ id: string; created_at: Date }>(
        `INSERT INTO room_messages (room_id, space_id, session_id, sender_user_id, kind, body)
         VALUES ($1, $2, $3, $4, 'gift', $5)
         RETURNING id, created_at`,
        [session.legacy_room_id, session.space_id, input.sessionId, input.senderUserId, chatBody],
      );

      await client.query(
        `INSERT INTO notifications (user_id, type, title, body, target_route)
         VALUES ($1, 'gift_received', 'Virtual gift received', $2, $3)`,
        [
          input.recipientUserId,
          `${senderDisplayName} sent you ${input.quantity}x ${gift.name}.`,
          `/room/${input.sessionId}`,
        ],
      );

      const sessionVersion = await bumpSessionVersionTx(client, input.sessionId);
      const chatRow = msgRes.rows[0]!;
      const chatMessage: RoomChatMessage = {
        id: chatRow.id,
        roomId: input.sessionId,
        kind: 'gift',
        sender: {
          id: input.senderUserId,
          username: flags.sender_username ?? '',
          displayName: senderDisplayName,
          avatarId: resolveAvatarId(flags.sender_avatar_id),
        },
        body: chatBody,
        createdAt: chatRow.created_at.toISOString(),
      };

      const deliveryEvent: RoomGiftDeliveredEvent = {
        giftTransactionId: giftTxRow.id,
        roomId: input.sessionId,
        giftId: gift.id,
        giftName: gift.name,
        iconKey: gift.icon_key,
        category: gift.category,
        quantity: input.quantity,
        unitCoinCost: gift.coin_cost,
        totalCoinCost: totalCost,
        sender: {
          id: input.senderUserId,
          username: flags.sender_username ?? '',
          displayName: senderDisplayName,
          avatarId: resolveAvatarId(flags.sender_avatar_id),
        },
        recipient: {
          id: input.recipientUserId,
          username: flags.recipient_username ?? '',
          displayName: recipientDisplayName,
          avatarId: resolveAvatarId(flags.recipient_avatar_id),
        },
        deliveredAt: giftTxRow.created_at.toISOString(),
      };

      const evtId = await recordSessionEventTx(client, {
        sessionId: input.sessionId,
        spaceId: session.space_id,
        actorId: input.senderUserId,
        targetUserId: input.recipientUserId,
        eventType: 'session.gift.delivered',
        sessionVersion,
        metadata: { giftTransactionId: giftTxRow.id, giftName: gift.name, totalCost },
      });

      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: input.sessionId,
        spaceId: session.space_id,
        sessionId: input.sessionId,
        eventType: 'ws.session.gift.delivered',
        targetUserId: input.recipientUserId,
        payload: { eventId: evtId, actorId: input.senderUserId, version: sessionVersion, deliveryEvent, chatMessage },
      });

      return {
        giftTransactionId: giftTxRow.id,
        walletTransactionId,
        balanceBefore: currentBalance,
        newBalance: nextBalance,
        giftName: gift.name,
        iconKey: gift.icon_key,
        category: gift.category,
        unitCoinCost: gift.coin_cost,
        totalCost,
        idempotentReplay: false,
        deliveryStatus: 'delivered',
        deliveryEvent,
        chatMessage,
        spaceId: session.space_id,
        sessionVersion,
      };
    });
  } catch (error) {
    mapPgError(error, {
      uq_gift_transactions_idempotency: { code: 'IDEMPOTENCY_CONFLICT', message: 'Duplicate gift transaction rejected.' },
      uq_wallet_transactions_idempotency: { code: 'IDEMPOTENCY_CONFLICT', message: 'Duplicate wallet transaction rejected.' },
    });
  }
}
