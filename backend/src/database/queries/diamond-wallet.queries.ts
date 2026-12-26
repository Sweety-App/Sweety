import crypto from 'node:crypto';
import type { Pool } from 'pg';
import { AppError } from '../../utils/errors.js';
import { decodeCursor, encodeCursor, query, withTransaction, type SqlExecutor } from '../connection/pool.js';
import { recordVerifiedActivityEventTx } from '../../modules/tasks/tasks.queries.js';
import { recordCloseFriendSignalTx } from '../../modules/social/close-friends.service.js';
import { awardGiftXpTx } from '../../modules/xp/xp.service.js';

export interface DiamondWalletSummary {
  walletId: string;
  availableDiamonds: number;
  purchasedDiamonds: number;
  earnedDiamonds: number;
  totalPurchasedDiamonds: number;
  totalEarnedDiamonds: number;
  totalSpentDiamonds: number;
  walletDebt: number;
  createdAt: string;
  updatedAt: string;
}

export interface DiamondPackage {
  id: string;
  productId: string;
  name: string;
  diamondAmount: number;
  bonusAmount: number;
  displayOrder: number;
}

export interface UserGiftInventoryItem {
  giftId: string;
  giftName: string;
  description: string;
  iconKey: string;
  coinCost: number;
  tier: 'standard' | 'featured';
  category: string;
  ownedQuantity: number;
  receivedQuantity: number;
  purchasedQuantity: number;
  updatedAt: string;
}

interface WalletRowShape {
  wallet_id: string;
  coin_balance: number;
  purchased_diamonds: number;
  earned_diamonds: number;
  total_purchased_diamonds: string | number;
  total_earned_diamonds: string | number;
  total_spent_diamonds: string | number;
  wallet_debt: number;
  created_at: Date;
  updated_at: Date;
}

const WALLET_SELECT_COLUMNS =
  `wallet_id, coin_balance, purchased_diamonds, earned_diamonds,
   total_purchased_diamonds, total_earned_diamonds, total_spent_diamonds,
   wallet_debt, created_at, updated_at`;

function mapWallet(row: WalletRowShape): DiamondWalletSummary {
  return {
    walletId: row.wallet_id,
    availableDiamonds: row.coin_balance,
    purchasedDiamonds: row.purchased_diamonds,
    earnedDiamonds: row.earned_diamonds,
    totalPurchasedDiamonds: Number(row.total_purchased_diamonds ?? 0),
    totalEarnedDiamonds: Number(row.total_earned_diamonds ?? 0),
    totalSpentDiamonds: Number(row.total_spent_diamonds ?? 0),
    walletDebt: row.wallet_debt,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export async function getDiamondWallet(db: SqlExecutor, userId: string): Promise<DiamondWalletSummary | null> {
  const result = await query<WalletRowShape>(
    db,
    `SELECT ${WALLET_SELECT_COLUMNS} FROM wallet_accounts WHERE user_id = $1`,
    [userId],
  );
  return result.rows[0] ? mapWallet(result.rows[0]) : null;
}

export async function listDiamondPackages(db: SqlExecutor): Promise<DiamondPackage[]> {
  const result = await query<DiamondPackage>(
    db,
    `SELECT id, product_id AS "productId", name, diamond_amount AS "diamondAmount",
            bonus_amount AS "bonusAmount", display_order AS "displayOrder"
     FROM diamond_packages WHERE active = TRUE ORDER BY display_order, diamond_amount`,
  );
  return result.rows;
}

export async function listUserGiftInventory(db: SqlExecutor, userId: string): Promise<UserGiftInventoryItem[]> {
  const result = await query<{
    gift_id: string;
    name: string;
    description: string;
    icon_key: string;
    coin_cost: number;
    tier: 'standard' | 'featured';
    category: string;
    owned_quantity: number;
    received_quantity: number;
    purchased_quantity: number;
    updated_at: Date;
  }>(
    db,
    `SELECT ugi.gift_id, g.name, g.description, g.icon_key, g.coin_cost, g.tier, g.category,
            ugi.owned_quantity, ugi.received_quantity, ugi.purchased_quantity, ugi.updated_at
     FROM user_gift_inventory ugi
     JOIN gifts g ON g.id = ugi.gift_id
     WHERE ugi.user_id = $1
       AND (ugi.owned_quantity > 0 OR ugi.received_quantity > 0 OR ugi.purchased_quantity > 0)
     ORDER BY ugi.owned_quantity DESC, ugi.received_quantity DESC, g.display_order ASC`,
    [userId],
  );
  return result.rows.map((r) => ({
    giftId: r.gift_id,
    giftName: r.name,
    description: r.description,
    iconKey: r.icon_key,
    coinCost: r.coin_cost,
    tier: r.tier,
    category: r.category,
    ownedQuantity: r.owned_quantity,
    receivedQuantity: r.received_quantity,
    purchasedQuantity: r.purchased_quantity,
    updatedAt: r.updated_at.toISOString(),
  }));
}

export async function purchaseGiftIntoInventory(
  pool: Pool,
  input: {
    userId: string;
    giftId: string;
    quantity: number;
    idempotencyKey: string;
  },
): Promise<{
  walletTransactionId: string;
  wallet: DiamondWalletSummary;
  giftId: string;
  giftName: string;
  quantity: number;
  ownedQuantity: number;
  totalCost: number;
  idempotentReplay: boolean;
}> {
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 99) {
    throw new AppError(400, 'INVALID_QUANTITY', 'Gift quantity must be between 1 and 99.');
  }
  const payloadHash = crypto
    .createHash('sha256')
    .update(JSON.stringify({ giftId: input.giftId, quantity: input.quantity }))
    .digest('hex');

  return withTransaction(pool, async (client) => {
    const walletRes = await client.query<WalletRowShape>(
      `SELECT ${WALLET_SELECT_COLUMNS} FROM wallet_accounts WHERE user_id = $1 FOR UPDATE`,
      [input.userId],
    );
    const wallet = walletRes.rows[0];
    if (!wallet) throw new AppError(404, 'WALLET_NOT_FOUND', 'Diamond wallet not found.');

    const idemKey = `gift-buy:${input.idempotencyKey}`;
    const existingTx = await client.query<{
      id: string;
      request_payload_hash: string | null;
      delta: number;
      metadata: Record<string, unknown>;
    }>(
      `SELECT id, request_payload_hash, delta, metadata
       FROM wallet_transactions
       WHERE user_id = $1 AND idempotency_key = $2`,
      [input.userId, idemKey],
    );
    if (existingTx.rows[0]) {
      const prev = existingTx.rows[0];
      if (prev.request_payload_hash !== payloadHash) {
        throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Gift purchase idempotency key already used with different options.');
      }
      const invRes = await client.query<{ owned_quantity: number }>(
        `SELECT owned_quantity FROM user_gift_inventory WHERE user_id = $1 AND gift_id = $2`,
        [input.userId, input.giftId],
      );
      const giftMeta = await client.query<{ name: string }>(`SELECT name FROM gifts WHERE id = $1`, [input.giftId]);
      return {
        walletTransactionId: prev.id,
        wallet: mapWallet(wallet),
        giftId: input.giftId,
        giftName: giftMeta.rows[0]?.name ?? 'Gift',
        quantity: input.quantity,
        ownedQuantity: invRes.rows[0]?.owned_quantity ?? 0,
        totalCost: Math.abs(prev.delta),
        idempotentReplay: true,
      };
    }

    const giftRes = await client.query<{ id: string; name: string; coin_cost: number; active: boolean }>(
      `SELECT id, name, coin_cost, active FROM gifts WHERE id = $1 FOR SHARE`,
      [input.giftId],
    );
    const gift = giftRes.rows[0];
    if (!gift?.active) throw new AppError(404, 'GIFT_NOT_FOUND', 'Virtual gift is unavailable.');
    if (wallet.wallet_debt > 0) {
      throw new AppError(409, 'WALLET_REVIEW_REQUIRED', 'Purchases are paused while a revoked purchase is reconciled.');
    }

    const totalCost = gift.coin_cost * input.quantity;
    if (wallet.coin_balance < totalCost) {
      throw new AppError(409, 'INSUFFICIENT_DIAMONDS', 'Not enough diamonds to purchase this gift.');
    }
    const earnedSpent = Math.min(wallet.earned_diamonds, totalCost);
    const purchasedSpent = totalCost - earnedSpent;
    const nextBalance = wallet.coin_balance - totalCost;

    const txRes = await client.query<{ id: string }>(
      `INSERT INTO wallet_transactions
         (user_id, entry_type, status, delta, balance_before, balance_after,
          purchased_delta, earned_delta, description, reference_id,
          idempotency_key, request_payload_hash, actor_user_id, metadata)
       VALUES ($1, 'gift_purchase', 'completed', $2, $3, $4, $5, $6, $7, $8, $9, $10, $1, $11::jsonb)
       RETURNING id`,
      [
        input.userId,
        -totalCost,
        wallet.coin_balance,
        nextBalance,
        -purchasedSpent,
        -earnedSpent,
        `Purchased ${input.quantity}x ${gift.name} for inventory`,
        gift.id,
        idemKey,
        payloadHash,
        JSON.stringify({ giftId: gift.id, quantity: input.quantity, unitCoinCost: gift.coin_cost }),
      ],
    );

    const updatedWalletRes = await client.query<WalletRowShape>(
      `UPDATE wallet_accounts
       SET coin_balance = $1,
           earned_diamonds = earned_diamonds - $2,
           purchased_diamonds = purchased_diamonds - $3,
           total_spent_diamonds = total_spent_diamonds + $4,
           updated_at = now()
       WHERE user_id = $5
       RETURNING ${WALLET_SELECT_COLUMNS}`,
      [nextBalance, earnedSpent, purchasedSpent, totalCost, input.userId],
    );

    const invUpsert = await client.query<{ owned_quantity: number }>(
      `INSERT INTO user_gift_inventory (user_id, gift_id, owned_quantity, purchased_quantity)
       VALUES ($1, $2, $3, $3)
       ON CONFLICT (user_id, gift_id) DO UPDATE SET
         owned_quantity = user_gift_inventory.owned_quantity + EXCLUDED.owned_quantity,
         purchased_quantity = user_gift_inventory.purchased_quantity + EXCLUDED.purchased_quantity,
         updated_at = now()
       RETURNING owned_quantity`,
      [input.userId, gift.id, input.quantity],
    );

    return {
      walletTransactionId: txRes.rows[0]!.id,
      wallet: mapWallet(updatedWalletRes.rows[0]!),
      giftId: gift.id,
      giftName: gift.name,
      quantity: input.quantity,
      ownedQuantity: invUpsert.rows[0]!.owned_quantity,
      totalCost,
      idempotentReplay: false,
    };
  });
}

export async function creditVerifiedPlayPurchase(pool: Pool, input: {
  userId: string;
  productId: string;
  purchaseToken: string;
  orderId: string | null;
  purchasedAt: Date | null;
}): Promise<{ wallet: DiamondWalletSummary; idempotentReplay: boolean; purchaseOrderId: string }> {
  const payloadHash = crypto.createHash('sha256').update(`${input.productId}\n${input.purchaseToken}`).digest('hex');
  return withTransaction(pool, async (client) => {
    const packageResult = await client.query<{ id: string; diamond_amount: number; bonus_amount: number }>(
      `SELECT id, diamond_amount, bonus_amount FROM diamond_packages WHERE product_id = $1 AND active = TRUE FOR SHARE`,
      [input.productId],
    );
    const pack = packageResult.rows[0];
    if (!pack) throw new AppError(404, 'DIAMOND_PACKAGE_NOT_FOUND', 'This recharge package is unavailable.');

    const inserted = await client.query<{ id: string }>(
      `INSERT INTO purchase_orders
         (user_id, package_id, store, product_id, purchase_token, order_id, status, purchased_at,
          verified_at, request_payload_hash, metadata)
       VALUES ($1, $2, 'google_play', $3, $4, $5, 'pending', $6, now(), $7, '{}'::jsonb)
       ON CONFLICT (purchase_token) DO NOTHING RETURNING id`,
      [input.userId, pack.id, input.productId, input.purchaseToken, input.orderId, input.purchasedAt, payloadHash],
    );

    let purchaseOrderId = inserted.rows[0]?.id;
    if (!purchaseOrderId) {
      const existing = await client.query<{ id: string; user_id: string; product_id: string; request_payload_hash: string; status: string }>(
        `SELECT id, user_id, product_id, request_payload_hash, status FROM purchase_orders
         WHERE purchase_token = $1 FOR UPDATE`, [input.purchaseToken]);
      const order = existing.rows[0];
      if (!order || order.user_id !== input.userId || order.product_id !== input.productId || order.request_payload_hash !== payloadHash) {
        throw new AppError(409, 'PURCHASE_TOKEN_REUSED', 'This purchase token is already associated with another purchase.');
      }
      if (order.status === 'credited') {
        const walletRow = await client.query<WalletRowShape>(
          `SELECT ${WALLET_SELECT_COLUMNS} FROM wallet_accounts WHERE user_id = $1`, [input.userId]);
        if (!walletRow.rows[0]) throw new AppError(404, 'WALLET_NOT_FOUND', 'Diamond wallet not found.');
        return { wallet: mapWallet(walletRow.rows[0]), idempotentReplay: true, purchaseOrderId: order.id };
      }
      if (order.status === 'revoked' || order.status === 'refunded') {
        throw new AppError(409, 'PURCHASE_REVOKED', 'This Google Play purchase was refunded or revoked.');
      }
      purchaseOrderId = order.id;
    }

    const walletResult = await client.query<WalletRowShape>(
      `SELECT ${WALLET_SELECT_COLUMNS} FROM wallet_accounts WHERE user_id = $1 FOR UPDATE`, [input.userId]);
    const wallet = walletResult.rows[0];
    if (!wallet) throw new AppError(404, 'WALLET_NOT_FOUND', 'Diamond wallet not found.');

    let debt = wallet.wallet_debt;
    const debtPaidFromPurchased = Math.min(debt, pack.diamond_amount);
    debt -= debtPaidFromPurchased;
    const purchasedCredit = pack.diamond_amount - debtPaidFromPurchased;
    const debtPaidFromBonus = Math.min(debt, pack.bonus_amount);
    debt -= debtPaidFromBonus;
    const earnedCredit = pack.bonus_amount - debtPaidFromBonus;
    const balanceAfter = wallet.coin_balance + purchasedCredit + earnedCredit;
    const transaction = await client.query<{ id: string }>(
      `INSERT INTO wallet_transactions
         (user_id, entry_type, status, delta, balance_before, balance_after, purchased_delta, earned_delta,
          debt_delta, description, reference_id, idempotency_key, actor_user_id, metadata)
       VALUES ($1, 'diamond_purchase', 'completed', $2, $3, $4, $5, $6, $7,
          $8, $9, $10, $1, $11::jsonb) RETURNING id`,
      [input.userId, purchasedCredit + earnedCredit, wallet.coin_balance, balanceAfter,
       purchasedCredit, earnedCredit, -(debtPaidFromPurchased + debtPaidFromBonus),
       `${pack.diamond_amount.toLocaleString()} purchased diamonds`, purchaseOrderId,
       `play:${crypto.createHash('sha256').update(input.purchaseToken).digest('hex')}`,
       JSON.stringify({ productId: input.productId, purchasedDiamonds: pack.diamond_amount,
         bonusDiamonds: pack.bonus_amount, debtPaid: debtPaidFromPurchased + debtPaidFromBonus })],
    );
    const refreshed = await client.query<WalletRowShape>(
      `UPDATE wallet_accounts
       SET coin_balance = $1,
           purchased_diamonds = purchased_diamonds + $2,
           earned_diamonds = earned_diamonds + $3,
           total_purchased_diamonds = total_purchased_diamonds + $2,
           total_earned_diamonds = total_earned_diamonds + $3,
           wallet_debt = $4,
           updated_at = now()
       WHERE user_id = $5
       RETURNING ${WALLET_SELECT_COLUMNS}`,
      [balanceAfter, purchasedCredit, earnedCredit, debt, input.userId],
    );
    await client.query(
      `UPDATE purchase_orders SET status = 'credited', wallet_transaction_id = $1, updated_at = now()
       WHERE id = $2`, [transaction.rows[0]!.id, purchaseOrderId],
    );

    return { wallet: mapWallet(refreshed.rows[0]!), idempotentReplay: false, purchaseOrderId };
  });
}

export async function listDiamondWalletTransactions(db: SqlExecutor, userId: string, options: {
  cursor?: string; limit: number; type?: string;
}): Promise<{ transactions: Array<Record<string, unknown>>; nextCursor: string | null; wallet: DiamondWalletSummary }> {
  const decoded = options.cursor ? decodeCursor(options.cursor) : null;
  const result = await query<{
    id: string; entry_type: string; status: string; delta: number; balance_before: number; balance_after: number;
    purchased_delta: number; earned_delta: number; description: string; reference_id: string | null;
    gift_transaction_id: string | null; metadata: Record<string, unknown>; created_at: Date;
  }>(db,
    `SELECT id, entry_type, status, delta, balance_before, balance_after, purchased_delta, earned_delta,
            description, reference_id, gift_transaction_id, metadata, created_at
     FROM wallet_transactions
     WHERE user_id = $1
       AND ($2::TEXT IS NULL OR entry_type = $2)
       AND ($3::TIMESTAMPTZ IS NULL OR (created_at, id) < ($3, $4::UUID))
     ORDER BY created_at DESC, id DESC LIMIT $5`,
    [userId, options.type ?? null, decoded?.ts ?? null, decoded?.id ?? null, options.limit + 1]);
  const page = result.rows.slice(0, options.limit);
  const wallet = await getDiamondWallet(db, userId);
  if (!wallet) throw new AppError(404, 'WALLET_NOT_FOUND', 'Diamond wallet not found.');
  return {
    transactions: page.map((row) => ({
      id: row.id, entryType: row.entry_type, status: row.status, delta: row.delta,
      balanceBefore: row.balance_before, balanceAfter: row.balance_after,
      purchasedDelta: row.purchased_delta, earnedDelta: row.earned_delta,
      description: row.description, referenceId: row.reference_id,
      giftTransactionId: row.gift_transaction_id, metadata: row.metadata,
      createdAt: row.created_at.toISOString(),
    })),
    nextCursor: result.rows.length > options.limit && page.length
      ? encodeCursor({ ts: page[page.length - 1]!.created_at.toISOString(), id: page[page.length - 1]!.id }) : null,
    wallet,
  };
}

export async function sendProfileGift(pool: Pool, input: {
  senderUserId: string;
  recipientUserId: string;
  giftId: string;
  quantity: number;
  idempotencyKey: string;
  contextType: 'direct' | 'profile';
  paymentSource?: 'diamonds' | 'inventory';
}): Promise<{ giftTransactionId: string; newBalance: number; giftName: string; totalCost: number; idempotentReplay: boolean }> {
  if (input.senderUserId === input.recipientUserId) throw new AppError(400, 'SELF_GIFT', 'You cannot send a gift to yourself.');
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 99) {
    throw new AppError(400, 'INVALID_QUANTITY', 'Gift quantity must be between 1 and 99.');
  }
  const paymentSource = input.paymentSource ?? 'diamonds';
  const payloadHash = crypto.createHash('sha256').update(JSON.stringify({
    recipientUserId: input.recipientUserId,
    giftId: input.giftId,
    quantity: input.quantity,
    contextType: input.contextType,
    paymentSource,
  })).digest('hex');

  return withTransaction(pool, async (client) => {
    const walletResult = await client.query<{ coin_balance: number; purchased_diamonds: number; earned_diamonds: number; wallet_debt: number }>(
      `SELECT coin_balance, purchased_diamonds, earned_diamonds, wallet_debt FROM wallet_accounts
       WHERE user_id = $1 FOR UPDATE`, [input.senderUserId]);
    const wallet = walletResult.rows[0];
    if (!wallet) throw new AppError(404, 'WALLET_NOT_FOUND', 'Diamond wallet not found.');

    const replay = await client.query<{
      id: string; recipient_user_id: string; gift_id: string; quantity: number;
      request_payload_hash: string | null; total_coin_cost: number; gift_name: string;
    }>(
      `SELECT gt.id, gt.recipient_user_id, gt.gift_id, gt.quantity, gt.request_payload_hash,
              gt.total_coin_cost, g.name AS gift_name
       FROM gift_transactions gt JOIN gifts g ON g.id = gt.gift_id
       WHERE gt.sender_user_id = $1 AND gt.idempotency_key = $2`, [input.senderUserId, input.idempotencyKey]);
    if (replay.rows[0]) {
      const row = replay.rows[0];
      if (row.recipient_user_id !== input.recipientUserId || row.gift_id !== input.giftId || row.quantity !== input.quantity || row.request_payload_hash !== payloadHash) {
        throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Gift request key was already used with different details.');
      }
      return { giftTransactionId: row.id, newBalance: wallet.coin_balance, giftName: row.gift_name, totalCost: row.total_coin_cost, idempotentReplay: true };
    }

    const giftResult = await client.query<{ name: string; coin_cost: number; active: boolean }>(
      `SELECT name, coin_cost, active FROM gifts WHERE id = $1`, [input.giftId]);
    const gift = giftResult.rows[0];
    if (!gift?.active) throw new AppError(404, 'GIFT_NOT_FOUND', 'Virtual gift is unavailable.');
    const recipient = await client.query<{ blocked: boolean; exists_active: boolean }>(
      `SELECT
         EXISTS (SELECT 1 FROM users WHERE id = $2 AND status = 'active') AS exists_active,
         EXISTS (
           SELECT 1 FROM user_blocks
           WHERE (blocker_user_id = $1 AND blocked_user_id = $2)
              OR (blocker_user_id = $2 AND blocked_user_id = $1)
         ) AS blocked`,
      [input.senderUserId, input.recipientUserId],
    );
    if (!recipient.rows[0]?.exists_active) throw new AppError(404, 'RECIPIENT_NOT_FOUND', 'Gift recipient was not found.');
    if (recipient.rows[0].blocked) throw new AppError(403, 'USER_BLOCKED', 'Gifting is blocked between these users.');

    const cost = gift.coin_cost * input.quantity;
    let nextBalance = wallet.coin_balance;
    let walletTxId: string | null = null;

    if (paymentSource === 'inventory') {
      const invRes = await client.query<{ id: string; owned_quantity: number }>(
        `SELECT id, owned_quantity FROM user_gift_inventory
         WHERE user_id = $1 AND gift_id = $2 FOR UPDATE`,
        [input.senderUserId, input.giftId],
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
      if (wallet.wallet_debt > 0) throw new AppError(409, 'WALLET_REVIEW_REQUIRED', 'New gifts are unavailable while a revoked purchase balance is being reconciled.');
      if (wallet.coin_balance < cost) throw new AppError(409, 'INSUFFICIENT_DIAMONDS', 'Not enough diamonds for this gift.');
      const earnedSpent = Math.min(wallet.earned_diamonds, cost);
      const purchasedSpent = cost - earnedSpent;
      nextBalance = wallet.coin_balance - cost;
      const tx = await client.query<{ id: string }>(
        `INSERT INTO wallet_transactions
          (user_id, entry_type, status, delta, balance_before, balance_after, purchased_delta, earned_delta,
           description, idempotency_key, actor_user_id, metadata)
         VALUES ($1, 'gift_sent', 'completed', $2, $3, $4, $5, $6, $7, $8, $1, $9::jsonb) RETURNING id`,
        [input.senderUserId, -cost, wallet.coin_balance, nextBalance, -purchasedSpent, -earnedSpent,
         `Gift: ${gift.name}`, `gift:${input.idempotencyKey}`, JSON.stringify({ giftId: input.giftId, recipientUserId: input.recipientUserId })]);
      walletTxId = tx.rows[0]!.id;

      await client.query(
        `UPDATE wallet_accounts
         SET coin_balance = $1,
             earned_diamonds = earned_diamonds - $2,
             purchased_diamonds = purchased_diamonds - $3,
             total_spent_diamonds = total_spent_diamonds + $4,
             updated_at = now()
         WHERE user_id = $5`,
        [nextBalance, earnedSpent, purchasedSpent, cost, input.senderUserId]);
    }

    const giftTx = await client.query<{ id: string }>(
      `INSERT INTO gift_transactions
        (room_id, context_type, sender_user_id, recipient_user_id, gift_id, quantity, unit_coin_cost,
         total_coin_cost, wallet_transaction_id, payment_source, idempotency_key, request_payload_hash, delivery_status)
       VALUES (NULL, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'delivered') RETURNING id`,
      [input.contextType, input.senderUserId, input.recipientUserId, input.giftId, input.quantity,
       gift.coin_cost, cost, walletTxId, paymentSource, input.idempotencyKey, payloadHash]);
    const giftTxId = giftTx.rows[0]!.id;

    if (walletTxId) {
      await client.query(`UPDATE wallet_transactions SET gift_transaction_id = $1 WHERE id = $2`, [giftTxId, walletTxId]);
    }

    // Credit recipient gift receipt inventory (and configurable optional diamond commission if enabled)
    await client.query(
      `INSERT INTO user_gift_inventory (user_id, gift_id, received_quantity)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, gift_id) DO UPDATE SET
         received_quantity = user_gift_inventory.received_quantity + EXCLUDED.received_quantity,
         updated_at = now()`,
      [input.recipientUserId, input.giftId, input.quantity],
    );

    const commissionRes = await client.query<{ bps: number }>(
      `SELECT gift_recipient_diamond_commission_bps AS bps FROM platform_settings WHERE id = 1`,
    );
    const commissionBps = commissionRes.rows[0]?.bps ?? 0;
    const recipientDiamonds = paymentSource === 'diamonds' && commissionBps > 0
      ? Math.floor((cost * commissionBps) / 10000)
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
           `Creator reward from ${gift.name}`, giftTxId, `gift-rcpt:${giftTxId}`,
           JSON.stringify({ giftId: input.giftId, commissionBps })],
        );
        await client.query(
          `UPDATE wallet_accounts SET coin_balance = $1, earned_diamonds = earned_diamonds + $2,
              total_earned_diamonds = total_earned_diamonds + $2, updated_at = now()
           WHERE user_id = $3`,
          [rwNext, recipientDiamonds, input.recipientUserId],
        );
      }
    }

    const senderRes = await client.query<{ display_name: string }>(
      `SELECT display_name FROM user_profiles WHERE user_id = $1`,
      [input.senderUserId],
    );
    const senderName = senderRes.rows[0]?.display_name ?? 'Someone';

    await client.query(
      `INSERT INTO notifications (user_id, type, title, body, target_route)
       VALUES ($1, 'gift_received', 'You received a gift', $2, $3)`,
      [input.recipientUserId, `${senderName} sent you ${input.quantity}x ${gift.name}.`,
       `/gifts?tab=received&giftTxId=${giftTxId}`]);

    // Trigger Task Engine & Close Friends progression
    await recordVerifiedActivityEventTx(client, {
      userId: input.senderUserId,
      eventType: 'GIFT_SENT',
      idempotencyKey: `gift_sent:${giftTxId}`,
      payload: { contextType: input.contextType, recipientUserId: input.recipientUserId, totalCoinCost: cost },
    });
    await recordVerifiedActivityEventTx(client, {
      userId: input.recipientUserId,
      eventType: 'GIFT_RECEIVED',
      idempotencyKey: `gift_received:${giftTxId}`,
      payload: { contextType: input.contextType, senderUserId: input.senderUserId, totalCoinCost: cost },
    });
    await recordVerifiedActivityEventTx(client, {
      userId: input.senderUserId,
      eventType: 'FIRST_DAY_COMPLETED',
      idempotencyKey: `first_day:${input.senderUserId}`,
      payload: { source: 'gift_sent' },
    });
    await recordCloseFriendSignalTx(client, {
      actorUserId: input.senderUserId,
      targetUserId: input.recipientUserId,
      signalType: 'gift_sent',
      dedupKey: `gift:${giftTxId}`,
      points: Math.min(40, Math.max(5, Math.floor(cost / 10))),
      metadata: { giftId: input.giftId, cost },
    });

    await awardGiftXpTx(client, {
      giftTransactionId: giftTxId,
      senderUserId: input.senderUserId,
      recipientUserId: input.recipientUserId,
      spaceId: null,
      sessionId: null,
      giftDiamondValue: cost,
      paymentSource,
      deliveryStatus: 'delivered',
    });

    return { giftTransactionId: giftTxId, newBalance: nextBalance, giftName: gift.name, totalCost: cost, idempotentReplay: false };
  });
}

export async function reversePurchase(pool: Pool, purchaseToken: string, revoked: boolean) {
  return withTransaction(pool, async (client) => {
    const orderResult = await client.query<{
      id: string; user_id: string; status: string; diamond_amount: number; bonus_amount: number;
    }>(`SELECT po.id, po.user_id, po.status, dp.diamond_amount, dp.bonus_amount
        FROM purchase_orders po JOIN diamond_packages dp ON dp.id = po.package_id
        WHERE po.purchase_token = $1 FOR UPDATE OF po`, [purchaseToken]);
    const order = orderResult.rows[0];
    if (!order || order.status !== 'credited') return { reversed: false };
    const walletResult = await client.query<WalletRowShape>(
      `SELECT ${WALLET_SELECT_COLUMNS} FROM wallet_accounts WHERE user_id = $1 FOR UPDATE`, [order.user_id]);
    const wallet = walletResult.rows[0]!;
    const total = order.diamond_amount + order.bonus_amount;
    const fromPurchased = Math.min(wallet.purchased_diamonds, order.diamond_amount);
    const fromEarned = Math.min(wallet.earned_diamonds, total - fromPurchased);
    const missing = total - fromPurchased - fromEarned;
    const balanceAfter = wallet.coin_balance - fromPurchased - fromEarned;
    const tx = await client.query<{ id: string }>(
      `INSERT INTO wallet_transactions
        (user_id, entry_type, status, delta, balance_before, balance_after, purchased_delta, earned_delta,
         debt_delta, description, reference_id, idempotency_key, metadata)
       VALUES ($1, 'refund', 'reversed', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb) RETURNING id`,
      [order.user_id, -fromPurchased - fromEarned, wallet.coin_balance, balanceAfter,
       -fromPurchased, -fromEarned, missing, 'Google Play purchase reversal', order.id,
       `purchase-reversal:${order.id}`, JSON.stringify({ revoked, debtAdded: missing })]);
    const updated = await client.query<WalletRowShape>(
      `UPDATE wallet_accounts SET coin_balance = $1, purchased_diamonds = purchased_diamonds - $2,
         earned_diamonds = earned_diamonds - $3, wallet_debt = wallet_debt + $4, updated_at = now()
       WHERE user_id = $5 RETURNING ${WALLET_SELECT_COLUMNS}`,
      [balanceAfter, fromPurchased, fromEarned, missing, order.user_id]);
    await client.query(`UPDATE purchase_orders SET status = $1, wallet_transaction_id = $2, updated_at = now() WHERE id = $3`,
      [revoked ? 'revoked' : 'refunded', tx.rows[0]!.id, order.id]);
    return { reversed: true, wallet: mapWallet(updated.rows[0]!) };
  });
}
