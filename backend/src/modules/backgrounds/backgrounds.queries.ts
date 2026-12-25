import type { Pool } from 'pg';
import { AppError, mapPgError } from '../../utils/errors.js';
import { type SqlExecutor, query, withTransaction } from '../../database/connection/pool.js';
import { getDiamondWallet, type DiamondWalletSummary } from '../../database/queries/diamond-wallet.queries.js';
import { bumpSessionVersionTx, bumpSpaceVersionTx, enqueueRoom2OutboxTx, recordSessionEventTx, recordSpaceEventTx } from '../room2/outbox.service.js';
import { assertSessionPermission, assertSpacePermission, combineSpaceAndSessionPermissions } from '../room2/permissions.service.js';
import type { SpaceRole, VoiceSessionRole } from '../room2/room2.types.js';

export interface RoomBackgroundCatalogItem {
  id: string;
  code: string;
  title: string;
  description: string;
  tier: 'free' | 'premium';
  priceDiamonds: number;
  previewConfig: {
    gradient?: string[];
    auraColor?: string;
    accentColor?: string;
    usesTexture?: boolean;
    sparkles?: boolean;
  };
  displayOrder: number;
  owned: boolean;
  purchasedAt: string | null;
}

export async function listBackgroundCatalog(
  db: SqlExecutor,
  userId: string,
): Promise<RoomBackgroundCatalogItem[]> {
  const res = await query<{
    id: string;
    code: string;
    title: string;
    description: string;
    tier: 'free' | 'premium';
    price_diamonds: number;
    preview_config: RoomBackgroundCatalogItem['previewConfig'];
    display_order: number;
    purchased_at: Date | null;
  }>(
    db,
    `SELECT rb.id, rb.code, rb.title, rb.description, rb.tier, rb.price_diamonds,
            rb.preview_config, rb.display_order, ub.purchased_at
     FROM room_backgrounds rb
     LEFT JOIN user_backgrounds ub ON ub.background_id = rb.id AND ub.user_id = $1
     WHERE rb.active = TRUE
     ORDER BY rb.display_order ASC, rb.price_diamonds ASC`,
    [userId],
  );

  return res.rows.map((r) => ({
    id: r.id,
    code: r.code,
    title: r.title,
    description: r.description,
    tier: r.tier,
    priceDiamonds: r.price_diamonds,
    previewConfig: r.preview_config ?? {},
    displayOrder: r.display_order,
    owned: r.tier === 'free' || Boolean(r.purchased_at),
    purchasedAt: r.purchased_at ? r.purchased_at.toISOString() : null,
  }));
}

export async function listUnlockedBackgrounds(
  db: SqlExecutor,
  userId: string,
): Promise<RoomBackgroundCatalogItem[]> {
  const all = await listBackgroundCatalog(db, userId);
  return all.filter((bg) => bg.owned);
}

export async function purchaseRoomBackground(
  pool: Pool,
  userId: string,
  backgroundCode: string,
  idempotencyKey: string,
): Promise<{
  background: RoomBackgroundCatalogItem;
  wallet: DiamondWalletSummary;
  idempotentReplay: boolean;
}> {
  try {
    return await withTransaction(pool, async (client) => {
      const bgRes = await client.query<{
        id: string;
        code: string;
        title: string;
        description: string;
        tier: 'free' | 'premium';
        price_diamonds: number;
        preview_config: RoomBackgroundCatalogItem['previewConfig'];
        display_order: number;
      }>(
        `SELECT id, code, title, description, tier, price_diamonds, preview_config, display_order
         FROM room_backgrounds
         WHERE code = $1 AND active = TRUE
         FOR SHARE`,
        [backgroundCode],
      );
      const bg = bgRes.rows[0];
      if (!bg) {
        throw new AppError(404, 'BACKGROUND_NOT_FOUND', 'Room background is unavailable.');
      }

      const walletRes = await client.query<{
        coin_balance: number;
        purchased_diamonds: number;
        earned_diamonds: number;
        wallet_debt: number;
      }>(
        `SELECT coin_balance, purchased_diamonds, earned_diamonds, wallet_debt
         FROM wallet_accounts
         WHERE user_id = $1
         FOR UPDATE`,
        [userId],
      );
      const wallet = walletRes.rows[0];
      if (!wallet) {
        throw new AppError(404, 'WALLET_NOT_FOUND', 'Diamond wallet not found.');
      }

      const idemCheck = await client.query<{ id: string; background_id: string; purchased_at: Date }>(
        `SELECT id, background_id, purchased_at
         FROM user_backgrounds
         WHERE user_id = $1 AND idempotency_key = $2`,
        [userId, idempotencyKey],
      );
      if (idemCheck.rows[0]) {
        if (idemCheck.rows[0].background_id !== bg.id) {
          throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Purchase key already used for another background.');
        }
        const currentWallet = (await getDiamondWallet(client, userId))!;
        return {
          background: {
            id: bg.id,
            code: bg.code,
            title: bg.title,
            description: bg.description,
            tier: bg.tier,
            priceDiamonds: bg.price_diamonds,
            previewConfig: bg.preview_config ?? {},
            displayOrder: bg.display_order,
            owned: true,
            purchasedAt: idemCheck.rows[0].purchased_at.toISOString(),
          },
          wallet: currentWallet,
          idempotentReplay: true,
        };
      }

      if (bg.tier === 'free' || bg.price_diamonds === 0) {
        throw new AppError(409, 'BACKGROUND_ALREADY_FREE', 'Free backgrounds are unlocked automatically.');
      }

      const ownedCheck = await client.query<{ id: string }>(
        `SELECT id FROM user_backgrounds WHERE user_id = $1 AND background_id = $2`,
        [userId, bg.id],
      );
      if (ownedCheck.rows[0]) {
        throw new AppError(409, 'BACKGROUND_ALREADY_OWNED', 'You already own this room background.');
      }

      if (wallet.wallet_debt > 0) {
        throw new AppError(409, 'WALLET_REVIEW_REQUIRED', 'Background purchases are unavailable while a purchase reversal is reconciled.');
      }
      if (wallet.coin_balance < bg.price_diamonds) {
        throw new AppError(409, 'INSUFFICIENT_DIAMONDS', 'Not enough diamonds to unlock this room background.');
      }

      const nextBalance = wallet.coin_balance - bg.price_diamonds;
      const earnedSpent = Math.min(wallet.earned_diamonds, bg.price_diamonds);
      const purchasedSpent = bg.price_diamonds - earnedSpent;

      const txRes = await client.query<{ id: string }>(
        `INSERT INTO wallet_transactions (
           user_id, entry_type, status, delta, balance_before, balance_after,
           purchased_delta, earned_delta, description, reference_id,
           idempotency_key, actor_user_id, metadata
         )
         VALUES ($1, 'background_purchase', 'completed', $2, $3, $4, $5, $6, $7, $8, $9, $1, $10::jsonb)
         RETURNING id`,
        [
          userId,
          -bg.price_diamonds,
          wallet.coin_balance,
          nextBalance,
          -purchasedSpent,
          -earnedSpent,
          `Unlocked background: ${bg.title}`,
          bg.id,
          `bg:${userId}:${idempotencyKey}`,
          JSON.stringify({ backgroundCode: bg.code, title: bg.title }),
        ],
      );

      await client.query(
        `UPDATE wallet_accounts
         SET coin_balance = $1,
             earned_diamonds = earned_diamonds - $2,
             purchased_diamonds = purchased_diamonds - $3,
             total_spent_diamonds = total_spent_diamonds + $4,
             updated_at = now()
         WHERE user_id = $5`,
        [nextBalance, earnedSpent, purchasedSpent, bg.price_diamonds, userId],
      );

      const unlockRes = await client.query<{ purchased_at: Date }>(
        `INSERT INTO user_backgrounds (
           user_id, background_id, purchase_price_diamonds, wallet_transaction_id, idempotency_key
         )
         VALUES ($1, $2, $3, $4, $5)
         RETURNING purchased_at`,
        [userId, bg.id, bg.price_diamonds, txRes.rows[0]!.id, idempotencyKey],
      );

      const updatedWallet = (await getDiamondWallet(client, userId))!;
      return {
        background: {
          id: bg.id,
          code: bg.code,
          title: bg.title,
          description: bg.description,
          tier: bg.tier,
          priceDiamonds: bg.price_diamonds,
          previewConfig: bg.preview_config ?? {},
          displayOrder: bg.display_order,
          owned: true,
          purchasedAt: unlockRes.rows[0]!.purchased_at.toISOString(),
        },
        wallet: updatedWallet,
        idempotentReplay: false,
      };
    });
  } catch (error) {
    mapPgError(error, {
      user_backgrounds_user_id_background_id_key: {
        code: 'BACKGROUND_ALREADY_OWNED',
        message: 'You already own this room background.',
      },
      user_backgrounds_user_id_idempotency_key_key: {
        code: 'IDEMPOTENCY_CONFLICT',
        message: 'Duplicate purchase request.',
      },
    });
  }
}

async function assertUserOwnsBackgroundTx(
  db: SqlExecutor,
  userId: string,
  backgroundCode: string,
): Promise<RoomBackgroundCatalogItem> {
  const res = await query<{
    id: string;
    code: string;
    title: string;
    description: string;
    tier: 'free' | 'premium';
    price_diamonds: number;
    preview_config: RoomBackgroundCatalogItem['previewConfig'];
    display_order: number;
    purchased_at: Date | null;
  }>(
    db,
    `SELECT rb.id, rb.code, rb.title, rb.description, rb.tier, rb.price_diamonds,
            rb.preview_config, rb.display_order, ub.purchased_at
     FROM room_backgrounds rb
     LEFT JOIN user_backgrounds ub ON ub.background_id = rb.id AND ub.user_id = $1
     WHERE rb.code = $2 AND rb.active = TRUE`,
    [userId, backgroundCode],
  );
  const bg = res.rows[0];
  if (!bg) {
    throw new AppError(404, 'BACKGROUND_NOT_FOUND', 'Room background not found.');
  }
  if (bg.tier === 'premium' && !bg.purchased_at) {
    throw new AppError(403, 'BACKGROUND_NOT_OWNED', 'Unlock this premium background with diamonds before selecting it.');
  }
  return {
    id: bg.id,
    code: bg.code,
    title: bg.title,
    description: bg.description,
    tier: bg.tier,
    priceDiamonds: bg.price_diamonds,
    previewConfig: bg.preview_config ?? {},
    displayOrder: bg.display_order,
    owned: true,
    purchasedAt: bg.purchased_at ? bg.purchased_at.toISOString() : null,
  };
}

export async function selectSpaceBackground(
  pool: Pool,
  input: { spaceId: string; actorUserId: string; backgroundCode: string },
): Promise<{ spaceId: string; background: RoomBackgroundCatalogItem }> {
  return withTransaction(pool, async (client) => {
    const spaceRes = await client.query<{
      id: string;
      status: string;
      legacy_room_id: string | null;
      my_role: SpaceRole | null;
    }>(
      `SELECT s.id, s.status, s.legacy_room_id, sm.role AS my_role
       FROM spaces s
       LEFT JOIN space_members sm ON sm.space_id = s.id AND sm.user_id = $2 AND sm.status = 'ACTIVE'
       WHERE s.id = $1
       FOR UPDATE OF s`,
      [input.spaceId, input.actorUserId],
    );
    const space = spaceRes.rows[0];
    if (!space) throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');
    if (space.status !== 'ACTIVE') throw new AppError(409, 'SPACE_ARCHIVED', 'Archived Spaces cannot be modified.');
    assertSpacePermission(space.my_role, 'space.update', undefined, 'Only Space owners and admins can change Space background.');

    const background = await assertUserOwnsBackgroundTx(client, input.actorUserId, input.backgroundCode);

    await client.query(`UPDATE spaces SET background_code = $1, updated_at = now() WHERE id = $2`, [
      background.code,
      input.spaceId,
    ]);
    await client.query(
      `UPDATE voice_sessions SET background_code = $1, updated_at = now()
       WHERE space_id = $2 AND status <> 'CLOSED'`,
      [background.code, input.spaceId],
    );
    if (space.legacy_room_id) {
      await client.query(`UPDATE rooms SET background_code = $1, updated_at = now() WHERE id = $2`, [
        background.code,
        space.legacy_room_id,
      ]);
    }

    const spaceVersion = await bumpSpaceVersionTx(client, input.spaceId);
    const evtId = await recordSpaceEventTx(client, {
      spaceId: input.spaceId,
      actorId: input.actorUserId,
      eventType: 'space.updated',
      spaceVersion,
      metadata: { backgroundCode: background.code },
    });
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SPACE',
      aggregateId: input.spaceId,
      spaceId: input.spaceId,
      eventType: 'ws.space.updated',
      payload: {
        eventId: evtId,
        actorId: input.actorUserId,
        version: spaceVersion,
        backgroundCode: background.code,
        backgroundConfig: background,
      },
    });

    return { spaceId: input.spaceId, background };
  });
}

export async function selectSessionBackground(
  pool: Pool,
  input: { sessionId: string; actorUserId: string; backgroundCode: string },
): Promise<{ sessionId: string; spaceId: string; background: RoomBackgroundCatalogItem }> {
  return withTransaction(pool, async (client) => {
    const sessRes = await client.query<{
      id: string;
      space_id: string;
      legacy_room_id: string | null;
      status: string;
      session_role: VoiceSessionRole | null;
      space_role: SpaceRole | null;
    }>(
      `SELECT vs.id, vs.space_id, vs.legacy_room_id, vs.status,
              sp.role AS session_role, sm.role AS space_role
       FROM voice_sessions vs
       LEFT JOIN session_participants sp
         ON sp.session_id = vs.id AND sp.user_id = $2
        AND sp.left_at IS NULL AND sp.status IN ('PENDING', 'JOINED', 'DISCONNECTED')
       LEFT JOIN space_members sm
         ON sm.space_id = vs.space_id AND sm.user_id = $2 AND sm.status = 'ACTIVE'
       WHERE vs.id = $1
       FOR UPDATE OF vs`,
      [input.sessionId, input.actorUserId],
    );
    const sess = sessRes.rows[0];
    if (!sess) throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
    if (sess.status === 'CLOSED') throw new AppError(410, 'SESSION_ENDED', 'This voice session has ended.');

    const permissions = combineSpaceAndSessionPermissions(sess.space_role, sess.session_role);
    const canChangeBackground =
      permissions.includes('space.session.manage') ||
      permissions.includes('session.participants.mute') ||
      sess.session_role === 'HOST' ||
      sess.session_role === 'CO_HOST' ||
      sess.session_role === 'MODERATOR';
    if (!canChangeBackground) {
      assertSessionPermission(
        sess.session_role,
        sess.space_role,
        'space.session.manage',
        'Only Host, Co-Host, or Moderators can change room background.',
      );
    }

    const background = await assertUserOwnsBackgroundTx(client, input.actorUserId, input.backgroundCode);

    await client.query(`UPDATE voice_sessions SET background_code = $1, updated_at = now() WHERE id = $2`, [
      background.code,
      input.sessionId,
    ]);
    await client.query(`UPDATE spaces SET background_code = $1, updated_at = now() WHERE id = $2`, [
      background.code,
      sess.space_id,
    ]);
    if (sess.legacy_room_id) {
      await client.query(`UPDATE rooms SET background_code = $1, updated_at = now() WHERE id = $2`, [
        background.code,
        sess.legacy_room_id,
      ]);
    }

    const sessionVersion = await bumpSessionVersionTx(client, input.sessionId);
    const evtId = await recordSessionEventTx(client, {
      sessionId: input.sessionId,
      spaceId: sess.space_id,
      actorId: input.actorUserId,
      eventType: 'session.background_changed',
      sessionVersion,
      metadata: { backgroundCode: background.code },
    });
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SESSION',
      aggregateId: input.sessionId,
      spaceId: sess.space_id,
      sessionId: input.sessionId,
      eventType: 'ws.session.background_changed',
      payload: {
        eventId: evtId,
        actorId: input.actorUserId,
        version: sessionVersion,
        backgroundCode: background.code,
        backgroundConfig: background,
      },
    });

    return { sessionId: input.sessionId, spaceId: sess.space_id, background };
  });
}
