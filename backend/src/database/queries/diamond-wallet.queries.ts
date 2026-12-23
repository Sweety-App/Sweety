import crypto from 'node:crypto';
import type { Pool } from 'pg';
import { AppError } from '../../utils/errors.js';
import { decodeCursor, encodeCursor, query, withTransaction, type SqlExecutor } from '../connection/pool.js';

export interface DiamondWalletSummary {
  walletId: string;
  availableDiamonds: number;
  purchasedDiamonds: number;
  earnedDiamonds: number;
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

function mapWallet(row: {
  wallet_id: string;
  coin_balance: number;
  purchased_diamonds: number;
  earned_diamonds: number;
  wallet_debt: number;
  created_at: Date;
  updated_at: Date;
}): DiamondWalletSummary {
  return {
    walletId: row.wallet_id,
    availableDiamonds: row.coin_balance,
    purchasedDiamonds: row.purchased_diamonds,
    earnedDiamonds: row.earned_diamonds,
    walletDebt: row.wallet_debt,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export async function getDiamondWallet(db: SqlExecutor, userId: string): Promise<DiamondWalletSummary | null> {
  const result = await query<{
    wallet_id: string;
    coin_balance: number;
    purchased_diamonds: number;
    earned_diamonds: number;
    wallet_debt: number;
    created_at: Date;
    updated_at: Date;
  }>(db, `SELECT wallet_id, coin_balance, purchased_diamonds, earned_diamonds, wallet_debt, created_at, updated_at
          FROM wallet_accounts WHERE user_id = $1`, [userId]);
  return result.rows[0] ? mapWallet(result.rows[0]) : null;
}

export async function listDiamondPackages(db: SqlExecutor): Promise<DiamondPackage[]> {
  const result = await query<DiamondPackage>(db,
    `SELECT id, product_id AS "productId", name, diamond_amount AS "diamondAmount",
            bonus_amount AS "bonusAmount", display_order AS "displayOrder"
     FROM diamond_packages WHERE active = TRUE ORDER BY display_order, diamond_amount`);
  return result.rows;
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
        const walletRow = await client.query<Parameters<typeof mapWallet>[0]>(
          `SELECT wallet_id, coin_balance, purchased_diamonds, earned_diamonds, wallet_debt, created_at, updated_at
           FROM wallet_accounts WHERE user_id = $1`, [input.userId]);
        if (!walletRow.rows[0]) throw new AppError(404, 'WALLET_NOT_FOUND', 'Diamond wallet not found.');
        return { wallet: mapWallet(walletRow.rows[0]), idempotentReplay: true, purchaseOrderId: order.id };
      }
      if (order.status === 'revoked' || order.status === 'refunded') {
        throw new AppError(409, 'PURCHASE_REVOKED', 'This Google Play purchase was refunded or revoked.');
      }
      purchaseOrderId = order.id;
    }

    const walletResult = await client.query<{
      wallet_id: string; coin_balance: number; purchased_diamonds: number; earned_diamonds: number;
      wallet_debt: number; created_at: Date; updated_at: Date;
    }>(`SELECT wallet_id, coin_balance, purchased_diamonds, earned_diamonds, wallet_debt, created_at, updated_at
        FROM wallet_accounts WHERE user_id = $1 FOR UPDATE`, [input.userId]);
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
    await client.query(
      `UPDATE wallet_accounts SET coin_balance = $1, purchased_diamonds = purchased_diamonds + $2,
         earned_diamonds = earned_diamonds + $3, wallet_debt = $4, updated_at = now() WHERE user_id = $5`,
      [balanceAfter, purchasedCredit, earnedCredit, debt, input.userId],
    );
    await client.query(
      `UPDATE purchase_orders SET status = 'credited', wallet_transaction_id = $1, updated_at = now()
       WHERE id = $2`, [transaction.rows[0]!.id, purchaseOrderId],
    );

    const refreshed = await client.query<Parameters<typeof mapWallet>[0]>(
      `SELECT wallet_id, coin_balance, purchased_diamonds, earned_diamonds, wallet_debt, created_at, updated_at
       FROM wallet_accounts WHERE user_id = $1`, [input.userId]);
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

export async function listRewardTasks(db: SqlExecutor, userId: string): Promise<Array<Record<string, unknown>>> {
  const result = await query<{
    id: string; task_code: string; category: string; title: string; description: string;
    reward_diamonds: number; minimum_engagement_seconds: number; daily_limit: number;
    claims_today: number; completed: boolean;
  }>(db,
    `SELECT t.id, t.task_code, t.category, t.title, t.description, t.reward_diamonds,
            t.minimum_engagement_seconds, t.daily_limit,
            COUNT(rc.id) FILTER (WHERE rc.period_key = (now() AT TIME ZONE 'UTC')::DATE::TEXT)::INT AS claims_today,
            BOOL_OR(rc.user_id IS NOT NULL AND rc.period_key = (now() AT TIME ZONE 'UTC')::DATE::TEXT) AS completed
     FROM reward_tasks t LEFT JOIN reward_claims rc ON rc.task_id = t.id AND rc.user_id = $1
     WHERE t.active = TRUE AND (t.expires_at IS NULL OR t.expires_at > now())
     GROUP BY t.id ORDER BY t.category, t.title`, [userId]);
  return result.rows.map((row) => ({
    id: row.id, taskCode: row.task_code, category: row.category, title: row.title,
    description: row.description, rewardDiamonds: row.reward_diamonds,
    minimumEngagementSeconds: row.minimum_engagement_seconds,
    dailyLimit: row.daily_limit, claimsToday: row.claims_today, completed: Boolean(row.completed),
  }));
}

export async function claimDiamondReward(pool: Pool, userId: string, taskCode: string, idempotencyKey: string) {
  return withTransaction(pool, async (client) => {
    const taskResult = await client.query<{
      id: string; category: string; title: string; reward_diamonds: number;
      daily_limit: number; minimum_engagement_seconds: number;
    }>(`SELECT id, category, title, reward_diamonds, daily_limit, minimum_engagement_seconds
        FROM reward_tasks WHERE task_code = $1 AND active = TRUE AND (expires_at IS NULL OR expires_at > now()) FOR SHARE`, [taskCode]);
    const task = taskResult.rows[0];
    if (!task) throw new AppError(404, 'REWARD_TASK_NOT_FOUND', 'Reward task is unavailable.');
    const periodKey = new Date().toISOString().slice(0, 10);

    if (task.category === 'profile_completion') {
      const profile = await client.query<{ profile_completed: boolean }>(`SELECT profile_completed FROM users WHERE id = $1`, [userId]);
      if (!profile.rows[0]?.profile_completed) throw new AppError(409, 'REWARD_NOT_ELIGIBLE', 'Complete your profile before claiming this reward.');
    }
    if (task.category === 'voice_participation' || task.category === 'hosting') {
      const eligible = await client.query<{ eligible: boolean }>(
        task.category === 'hosting'
          ? `SELECT EXISTS (SELECT 1 FROM voice_sessions WHERE host_user_id = $1 AND started_at IS NOT NULL
                AND COALESCE(ended_at, now()) - started_at >= ($2::INT * interval '1 second')) AS eligible`
          : `SELECT EXISTS (SELECT 1 FROM session_participants WHERE user_id = $1 AND joined_at IS NOT NULL
                AND COALESCE(left_at, now()) - joined_at >= ($2::INT * interval '1 second')) AS eligible`,
        [userId, task.minimum_engagement_seconds]);
      if (!eligible.rows[0]?.eligible) throw new AppError(409, 'REWARD_NOT_ELIGIBLE', 'Verified room participation is not complete yet.');
    }

    const existing = await client.query<{ id: string; task_id: string }>(
      `SELECT id, task_id FROM reward_claims WHERE user_id = $1 AND idempotency_key = $2`, [userId, idempotencyKey]);
    if (existing.rows[0]) {
      if (existing.rows[0].task_id !== task.id) {
        throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Reward request key was already used for another task.');
      }
      const wallet = await client.query<Parameters<typeof mapWallet>[0]>(
        `SELECT wallet_id, coin_balance, purchased_diamonds, earned_diamonds, wallet_debt, created_at, updated_at
         FROM wallet_accounts WHERE user_id = $1`, [userId]);
      return { idempotentReplay: true, claimId: existing.rows[0].id, wallet: mapWallet(wallet.rows[0]!) };
    }

    const walletResult = await client.query<Parameters<typeof mapWallet>[0] & { user_id: string }>(
      `SELECT wallet_id, user_id, coin_balance, purchased_diamonds, earned_diamonds, wallet_debt, created_at, updated_at
       FROM wallet_accounts WHERE user_id = $1 FOR UPDATE`, [userId]);
    const wallet = walletResult.rows[0];
    if (!wallet) throw new AppError(404, 'WALLET_NOT_FOUND', 'Diamond wallet not found.');
    const claimCount = await client.query<{ count: number }>(
      `SELECT COUNT(*)::INT AS count FROM reward_claims WHERE user_id = $1 AND task_id = $2 AND period_key = $3`,
      [userId, task.id, periodKey]);
    if ((claimCount.rows[0]?.count ?? 0) >= task.daily_limit) throw new AppError(409, 'REWARD_ALREADY_CLAIMED', 'This reward has already been claimed for today.');

    const debtPaid = Math.min(wallet.wallet_debt, task.reward_diamonds);
    const credit = task.reward_diamonds - debtPaid;
    const balanceAfter = wallet.coin_balance + credit;
    const tx = await client.query<{ id: string }>(
      `INSERT INTO wallet_transactions
        (user_id, entry_type, status, delta, balance_before, balance_after, purchased_delta, earned_delta,
         debt_delta, description, idempotency_key, actor_user_id, metadata)
       VALUES ($1, $2, 'completed', $3, $4, $5, 0, $3, $6, $7, $8, $1, $9::jsonb) RETURNING id`,
      [userId, task.category === 'daily_login' ? 'daily_reward' : task.category === 'referral' ? 'referral_reward' : 'task_reward',
       credit, wallet.coin_balance, balanceAfter, -debtPaid, task.title, `reward:${userId}:${idempotencyKey}`,
       JSON.stringify({ taskCode, nominalDiamonds: task.reward_diamonds, debtPaid })]);
    await client.query(
      `UPDATE wallet_accounts SET coin_balance = $1, earned_diamonds = earned_diamonds + $2,
         wallet_debt = wallet_debt - $3, updated_at = now() WHERE user_id = $4`,
      [balanceAfter, credit, debtPaid, userId]);
    const claim = await client.query<{ id: string }>(
      `INSERT INTO reward_claims (user_id, task_id, wallet_transaction_id, idempotency_key, period_key,
         reward_diamonds, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb) RETURNING id`,
      [userId, task.id, tx.rows[0]!.id, idempotencyKey, periodKey, task.reward_diamonds, JSON.stringify({ category: task.category })]);
    const updated = await client.query<Parameters<typeof mapWallet>[0]>(
      `SELECT wallet_id, coin_balance, purchased_diamonds, earned_diamonds, wallet_debt, created_at, updated_at
       FROM wallet_accounts WHERE user_id = $1`, [userId]);
    return { idempotentReplay: false, claimId: claim.rows[0]!.id, wallet: mapWallet(updated.rows[0]!) };
  });
}

export async function listRewardHistory(db: SqlExecutor, userId: string, limit: number) {
  const result = await query<Record<string, unknown>>(db,
    `SELECT rc.id, t.task_code AS "taskCode", t.title, t.category, rc.reward_diamonds AS "rewardDiamonds",
            rc.created_at AS "createdAt", wt.id AS "walletTransactionId"
     FROM reward_claims rc JOIN reward_tasks t ON t.id = rc.task_id
     JOIN wallet_transactions wt ON wt.id = rc.wallet_transaction_id
     WHERE rc.user_id = $1 ORDER BY rc.created_at DESC, rc.id DESC LIMIT $2`, [userId, limit]);
  return result.rows;
}

export async function sendProfileGift(pool: Pool, input: {
  senderUserId: string;
  recipientUserId: string;
  giftId: string;
  quantity: number;
  idempotencyKey: string;
  contextType: 'direct' | 'profile';
}): Promise<{ giftTransactionId: string; newBalance: number; giftName: string; totalCost: number; idempotentReplay: boolean }> {
  if (input.senderUserId === input.recipientUserId) throw new AppError(400, 'SELF_GIFT', 'You cannot send a gift to yourself.');
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 99) {
    throw new AppError(400, 'INVALID_QUANTITY', 'Gift quantity must be between 1 and 99.');
  }
  const payloadHash = crypto.createHash('sha256').update(JSON.stringify({
    recipientUserId: input.recipientUserId, giftId: input.giftId, quantity: input.quantity, contextType: input.contextType,
  })).digest('hex');
  return withTransaction(pool, async (client) => {
    const walletResult = await client.query<{ coin_balance: number; purchased_diamonds: number; earned_diamonds: number; wallet_debt: number }>(
      `SELECT coin_balance, purchased_diamonds, earned_diamonds, wallet_debt FROM wallet_accounts
       WHERE user_id = $1 FOR UPDATE`, [input.senderUserId]);
    const wallet = walletResult.rows[0];
    if (!wallet) throw new AppError(404, 'WALLET_NOT_FOUND', 'Diamond wallet not found.');
    const replay = await client.query<{ id: string; recipient_user_id: string; gift_id: string; quantity: number; request_payload_hash: string | null; total_coin_cost: number; gift_name: string }>(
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
    const recipient = await client.query(`SELECT 1 FROM users WHERE id = $1`, [input.recipientUserId]);
    if (!recipient.rows[0]) throw new AppError(404, 'RECIPIENT_NOT_FOUND', 'Gift recipient was not found.');
    if (wallet.wallet_debt > 0) throw new AppError(409, 'WALLET_REVIEW_REQUIRED', 'New gifts are unavailable while a revoked purchase balance is being reconciled.');
    const cost = gift.coin_cost * input.quantity;
    if (wallet.coin_balance < cost) throw new AppError(409, 'INSUFFICIENT_DIAMONDS', 'Not enough diamonds for this gift.');
    const earnedSpent = Math.min(wallet.earned_diamonds, cost);
    const purchasedSpent = cost - earnedSpent;
    const nextBalance = wallet.coin_balance - cost;
    const tx = await client.query<{ id: string }>(
      `INSERT INTO wallet_transactions
        (user_id, entry_type, status, delta, balance_before, balance_after, purchased_delta, earned_delta,
         description, idempotency_key, actor_user_id, metadata)
       VALUES ($1, 'gift_sent', 'completed', $2, $3, $4, $5, $6, $7, $8, $1, $9::jsonb) RETURNING id`,
      [input.senderUserId, -cost, wallet.coin_balance, nextBalance, -purchasedSpent, -earnedSpent,
       `Gift: ${gift.name}`, `gift:${input.idempotencyKey}`, JSON.stringify({ giftId: input.giftId, recipientUserId: input.recipientUserId })]);
    const giftTx = await client.query<{ id: string }>(
      `INSERT INTO gift_transactions
        (room_id, context_type, sender_user_id, recipient_user_id, gift_id, quantity, unit_coin_cost,
         total_coin_cost, wallet_transaction_id, idempotency_key, request_payload_hash, delivery_status)
       VALUES (NULL, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'delivered') RETURNING id`,
      [input.contextType, input.senderUserId, input.recipientUserId, input.giftId, input.quantity,
       gift.coin_cost, cost, tx.rows[0]!.id, input.idempotencyKey, payloadHash]);
    await client.query(`UPDATE wallet_transactions SET gift_transaction_id = $1 WHERE id = $2`, [giftTx.rows[0]!.id, tx.rows[0]!.id]);
    await client.query(
      `UPDATE wallet_accounts SET coin_balance = $1, earned_diamonds = earned_diamonds - $2,
         purchased_diamonds = purchased_diamonds - $3, updated_at = now() WHERE user_id = $4`,
      [nextBalance, earnedSpent, purchasedSpent, input.senderUserId]);
    await client.query(
      `INSERT INTO notifications (user_id, type, title, body, target_route)
       VALUES ($1, 'gift_received', 'You received a gift', $2, $3)`,
      [input.recipientUserId, `Someone sent you ${input.quantity} ${gift.name}${input.quantity === 1 ? '' : 's'}.`,
       `/gifts?tab=received&giftTxId=${giftTx.rows[0]!.id}`]);
    return { giftTransactionId: giftTx.rows[0]!.id, newBalance: nextBalance, giftName: gift.name, totalCost: cost, idempotentReplay: false };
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
    const walletResult = await client.query<Parameters<typeof mapWallet>[0]>(
      `SELECT wallet_id, coin_balance, purchased_diamonds, earned_diamonds, wallet_debt, created_at, updated_at
       FROM wallet_accounts WHERE user_id = $1 FOR UPDATE`, [order.user_id]);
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
    await client.query(
      `UPDATE wallet_accounts SET coin_balance = $1, purchased_diamonds = purchased_diamonds - $2,
         earned_diamonds = earned_diamonds - $3, wallet_debt = wallet_debt + $4, updated_at = now()
       WHERE user_id = $5`, [balanceAfter, fromPurchased, fromEarned, missing, order.user_id]);
    await client.query(`UPDATE purchase_orders SET status = $1, wallet_transaction_id = $2, updated_at = now() WHERE id = $3`,
      [revoked ? 'revoked' : 'refunded', tx.rows[0]!.id, order.id]);
    return { reversed: true, wallet: mapWallet((await client.query<Parameters<typeof mapWallet>[0]>(
      `SELECT wallet_id, coin_balance, purchased_diamonds, earned_diamonds, wallet_debt, created_at, updated_at
       FROM wallet_accounts WHERE user_id = $1`, [order.user_id])).rows[0]!) };
  });
}
