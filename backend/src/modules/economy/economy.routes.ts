import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import {
  getGiftById,
  getGiftTransactionById,
  getWalletTransactionById,
  listActiveGiftCategories,
  listActiveGifts,
  listReceivedGiftHistory,
  listRoomEligibleGiftRecipients,
  listRoomGiftFeed,
  listSentGiftHistory,
  listSessionEligibleGiftRecipients,
  listSessionGiftFeed,
  processPendingGiftOutboxEvents,
  sendRoomGift,
  sendSessionGift,
} from '../../database/queries/economy.queries.js';
import {
  creditVerifiedPlayPurchase,
  getDiamondWallet,
  listDiamondPackages,
  listDiamondWalletTransactions,
  listUserGiftInventory,
  purchaseGiftIntoInventory,
  reversePurchase,
  sendProfileGift,
} from '../../database/queries/diamond-wallet.queries.js';
import {
  claimTaskOrMilestoneReward,
  listTaskAndMilestoneHistory,
  listUserTasksAndMilestones,
} from '../tasks/tasks.queries.js';
import { verifyGooglePlayProductPurchase } from './google-play.service.js';
import { getSessionDetail } from '../../database/queries/sessions.queries.js';
import { getRoomDetail } from '../../database/queries/room-helpers.js';
import { createRequireUserAuth } from '../../middleware/auth.middleware.js';
import type { FirebaseTokenVerifier } from '../auth/auth.model.js';
import { okResponse, sendCreated } from '../room2/response.js';
import { processRoom2OutboxEvents } from '../room2/outbox.service.js';
import type { RealtimeEventPublisher } from '../room2/redis.services.js';
import { GIFT_CATEGORIES, sendGiftSchema } from '../../types/contracts.js';
import { AppError } from '../../utils/errors.js';
import type { MessagingRealtimeHub } from '../realtime/messaging.ws.js';
import type { RedisProvider } from '../../providers/redis.provider.js';

const roomIdParamSchema = z.object({
  roomId: z.string().uuid('Invalid room ID.'),
});

const sessionIdParamSchema = z.object({
  sessionId: z.string().uuid('Invalid session ID.'),
});

const giftIdParamSchema = z.object({
  giftId: z.string().uuid('Invalid gift ID.'),
});

const giftTransactionIdParamSchema = z.object({
  giftTransactionId: z.string().uuid('Invalid gift transaction ID.'),
});

const walletTransactionIdParamSchema = z.object({
  transactionId: z.string().uuid('Invalid wallet transaction ID.'),
});

const giftCatalogQuerySchema = z.object({
  category: z.enum(GIFT_CATEGORIES).optional(),
});

const cursorHistoryQuerySchema = z.object({
  cursor: z.string().trim().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
});

const walletTransactionsQuerySchemaV2 = z.object({
  type: z.enum([
    'all', 'diamond_purchase', 'recharge_bonus', 'task_reward', 'milestone_reward',
    'daily_reward', 'referral_reward', 'gift_purchase', 'gift_sent', 'gift_received',
    'background_purchase', 'refund', 'admin_adjustment',
  ]).default('all'),
  cursor: z.string().trim().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

const purchaseVerifySchema = z.object({
  productId: z.string().trim().min(3).max(150),
  purchaseToken: z.string().trim().min(20).max(4096),
}).strict();

const rewardClaimSchema = z.object({
  taskCode: z.string().trim().min(2).max(80),
  idempotencyKey: z.string().trim().min(8).max(128),
}).strict();

const walletGiftPurchaseSchema = z.object({
  giftId: z.string().uuid(),
  quantity: z.number().int().min(1).max(99),
  idempotencyKey: z.string().trim().min(8).max(128),
}).strict();

const walletGiftSendSchema = z.object({
  recipientUserId: z.string().uuid(),
  giftId: z.string().uuid(),
  quantity: z.number().int().min(1).max(99),
  idempotencyKey: z.string().trim().min(8).max(128),
  contextType: z.enum(['direct', 'profile']).default('profile'),
  paymentSource: z.enum(['diamonds', 'inventory']).optional().default('diamonds'),
}).strict();

const rewardHistoryQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30) });

export interface EconomyRoutesDeps {
  pool: Pool;
  env: AppEnv;
  redis: RedisProvider;
  realtimeHub?: MessagingRealtimeHub;
  room2Events?: RealtimeEventPublisher;
  verifyFirebaseToken?: FirebaseTokenVerifier;
}

export function registerEconomyRoutes(app: FastifyInstance, deps: EconomyRoutesDeps): void {
  const { pool, env, realtimeHub, room2Events } = deps;
  const requireUserAuth = createRequireUserAuth(pool, env, deps.redis, deps.verifyFirebaseToken);

  // Gift Catalogue & Categories
  app.get('/api/v1/gifts/categories', { preHandler: requireUserAuth }, async () => {
    const categories = await listActiveGiftCategories(pool);
    return { categories };
  });

  app.get('/api/v1/gifts/history/sent', { preHandler: requireUserAuth }, async (request) => {
    const query = cursorHistoryQuerySchema.parse(request.query);
    return listSentGiftHistory(pool, request.authUser!.userId, query);
  });

  app.get('/api/v1/gifts/history/received', { preHandler: requireUserAuth }, async (request) => {
    const query = cursorHistoryQuerySchema.parse(request.query);
    return listReceivedGiftHistory(pool, request.authUser!.userId, query);
  });

  app.get(
    '/api/v1/gifts/transactions/:giftTransactionId',
    { preHandler: requireUserAuth },
    async (request) => {
      const { giftTransactionId } = giftTransactionIdParamSchema.parse(request.params);
      const gift = await getGiftTransactionById(pool, request.authUser!.userId, giftTransactionId);
      return { gift };
    },
  );

  app.get('/api/v1/gifts', { preHandler: requireUserAuth }, async (request) => {
    const query = giftCatalogQuerySchema.parse(request.query);
    const gifts = await listActiveGifts(pool, query.category);
    return { gifts };
  });

  app.get('/api/v1/gifts/:giftId', { preHandler: requireUserAuth }, async (request) => {
    const { giftId } = giftIdParamSchema.parse(request.params);
    const gift = await getGiftById(pool, giftId);
    return { gift };
  });

  // Diamond wallet and immutable ledger
  app.get('/api/v1/wallet', { preHandler: requireUserAuth }, async (request) => {
    const summary = await getDiamondWallet(pool, request.authUser!.userId);
    if (!summary) {
      throw new AppError(404, 'WALLET_NOT_FOUND', 'Wallet account not found.');
    }
    return summary;
  });

  app.get('/api/v1/wallet/packages', { preHandler: requireUserAuth }, async () => ({ packages: await listDiamondPackages(pool) }));

  app.post('/api/v1/wallet/purchases/verify', { preHandler: requireUserAuth }, async (request) => {
    const body = purchaseVerifySchema.parse(request.body);
    const verified = await verifyGooglePlayProductPurchase(env, body.productId, body.purchaseToken, request.authUser!.userId);
    if (verified.purchaseState === 1) {
      return { ...(await reversePurchase(pool, body.purchaseToken, true)), status: 'revoked' };
    }
    if (verified.purchaseState !== 0) throw new AppError(409, 'PURCHASE_PENDING', 'Google Play has not completed this purchase yet.');
    const result = await creditVerifiedPlayPurchase(pool, {
      userId: request.authUser!.userId,
      productId: body.productId,
      purchaseToken: body.purchaseToken,
      orderId: verified.orderId,
      purchasedAt: verified.purchasedAt,
    });
    return { ...result, status: 'credited' };
  });

  app.get('/api/v1/wallet/transactions', { preHandler: requireUserAuth }, async (request) => {
    const query = walletTransactionsQuerySchemaV2.parse(request.query);
    return listDiamondWalletTransactions(pool, request.authUser!.userId, {
      ...query,
      type: query.type === 'all' ? undefined : query.type,
    });
  });

  app.get(
    '/api/v1/wallet/transactions/:transactionId',
    { preHandler: requireUserAuth },
    async (request) => {
      const { transactionId } = walletTransactionIdParamSchema.parse(request.params);
      const transaction = await getWalletTransactionById(
        pool,
        request.authUser!.userId,
        transactionId,
      );
      return { transaction };
    },
  );

  app.get('/api/v1/wallet/gifts', { preHandler: requireUserAuth }, async (request) => {
    const query = giftCatalogQuerySchema.parse(request.query);
    return { gifts: await listActiveGifts(pool, query.category) };
  });

  app.get('/api/v1/wallet/gifts/inventory', { preHandler: requireUserAuth }, async (request) => {
    const items = await listUserGiftInventory(pool, request.authUser!.userId);
    return { inventory: items };
  });

  app.post('/api/v1/wallet/gifts/purchase', { preHandler: requireUserAuth }, async (request, reply) => {
    const body = walletGiftPurchaseSchema.parse(request.body);
    const result = await purchaseGiftIntoInventory(pool, {
      ...body,
      userId: request.authUser!.userId,
    });
    return reply.code(result.idempotentReplay ? 200 : 201).send(result);
  });

  app.post('/api/v1/wallet/gifts/send', { preHandler: requireUserAuth }, async (request, reply) => {
    const body = walletGiftSendSchema.parse(request.body);
    const result = await sendProfileGift(pool, {
      ...body,
      senderUserId: request.authUser!.userId,
    });
    return reply.code(result.idempotentReplay ? 200 : 201).send(result);
  });

  app.get('/api/v1/wallet/gifts/history', { preHandler: requireUserAuth }, async (request) => {
    const query = cursorHistoryQuerySchema.parse(request.query);
    const userId = request.authUser!.userId;
    const [sent, received] = await Promise.all([
      listSentGiftHistory(pool, userId, query),
      listReceivedGiftHistory(pool, userId, query),
    ]);
    return { sent: sent.gifts, received: received.gifts, sentNextCursor: sent.nextCursor, receivedNextCursor: received.nextCursor };
  });

  app.get('/api/v1/wallet/rewards/tasks', { preHandler: requireUserAuth }, async (request) => {
    const overview = await listUserTasksAndMilestones(pool, request.authUser!.userId);
    return { tasks: overview.dailyTasks, milestones: overview.milestones, summary: overview.summary };
  });

  app.post('/api/v1/wallet/rewards/claim', { preHandler: requireUserAuth }, async (request, reply) => {
    const body = rewardClaimSchema.parse(request.body);
    const result = await claimTaskOrMilestoneReward(pool, request.authUser!.userId, {
      kind: 'daily',
      code: body.taskCode,
      idempotencyKey: body.idempotencyKey,
    });
    return reply.code(result.idempotentReplay ? 200 : 201).send(result);
  });

  app.get('/api/v1/wallet/rewards/history', { preHandler: requireUserAuth }, async (request) => {
    const query = rewardHistoryQuerySchema.parse(request.query);
    return { rewards: await listTaskAndMilestoneHistory(pool, request.authUser!.userId, query.limit) };
  });

  // Google Play Real-Time Developer Notifications (Pub/Sub push webhook)
  app.post('/api/v1/webhooks/google-play/rtdn', async (request, reply) => {
    if (env.GOOGLE_PLAY_RTDN_TOKEN) {
      const provided =
        (typeof request.headers['x-rtdn-token'] === 'string' && request.headers['x-rtdn-token']) ||
        (request.query && typeof (request.query as Record<string, unknown>).token === 'string'
          ? String((request.query as Record<string, unknown>).token)
          : '');
      if (provided !== env.GOOGLE_PLAY_RTDN_TOKEN) {
        throw new AppError(401, 'INVALID_WEBHOOK_TOKEN', 'Invalid Google Play RTDN verification token.');
      }
    }
    const envelope = (request.body ?? {}) as { message?: { data?: string } };
    const encoded = envelope.message?.data;
    if (!encoded) {
      return reply.code(202).send({ received: true, processed: false });
    }
    let decoded: {
      packageName?: string;
      oneTimeProductNotification?: { notificationType?: number; purchaseToken?: string; sku?: string };
      voidedPurchaseNotification?: { purchaseToken?: string; productType?: number };
    };
    try {
      decoded = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
    } catch {
      throw new AppError(400, 'INVALID_RTDN_PAYLOAD', 'Malformed Google Play RTDN payload.');
    }
    if (decoded.packageName && decoded.packageName !== env.GOOGLE_PLAY_PACKAGE_NAME) {
      return reply.code(202).send({ received: true, ignored: true });
    }
    const purchaseToken =
      decoded.voidedPurchaseNotification?.purchaseToken ??
      decoded.oneTimeProductNotification?.purchaseToken;
    const notifType = decoded.oneTimeProductNotification?.notificationType;
    if (purchaseToken && (decoded.voidedPurchaseNotification || notifType === 2)) {
      const orderRow = await pool.query<{ user_id: string; product_id: string }>(
        `SELECT user_id, product_id FROM purchase_orders WHERE purchase_token = $1`,
        [purchaseToken],
      );
      if (orderRow.rows[0]) {
        const verified = await verifyGooglePlayProductPurchase(
          env,
          orderRow.rows[0].product_id,
          purchaseToken,
          orderRow.rows[0].user_id,
        );
        if (verified.purchaseState === 1) {
          await reversePurchase(pool, purchaseToken, true);
        }
      }
    }
    return reply.code(200).send({ received: true, processed: true });
  });

  // Room Gift Recipients, Feed & Atomic Gift Sending
  app.get(
    '/api/v1/rooms/:roomId/gift-recipients',
    { preHandler: requireUserAuth },
    async (request) => {
      const { roomId } = roomIdParamSchema.parse(request.params);
      const viewerId = request.authUser!.userId;
      const room = await getRoomDetail(pool, roomId, viewerId);
      if (!room) {
        throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
      }
      if (room.isBannedFromRoom) {
        throw new AppError(403, 'ROOM_BANNED', 'You have been removed from this room.');
      }
      if (room.myRole === null) {
        throw new AppError(403, 'NOT_IN_ROOM', 'Join the room to inspect eligible recipients.');
      }
      const recipients = await listRoomEligibleGiftRecipients(pool, roomId, viewerId);
      return { recipients };
    },
  );

  app.get('/api/v1/rooms/:roomId/gifts', { preHandler: requireUserAuth }, async (request) => {
    const { roomId } = roomIdParamSchema.parse(request.params);
    const query = cursorHistoryQuerySchema.parse(request.query);
    const userId = request.authUser!.userId;
    const room = await getRoomDetail(pool, roomId, userId);
    if (!room) {
      throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
    }
    if (room.isBannedFromRoom) {
      throw new AppError(403, 'ROOM_BANNED', 'You have been removed from this room.');
    }
    return listRoomGiftFeed(pool, roomId, userId, query);
  });

  app.post(
    '/api/v1/rooms/:roomId/gifts',
    {
      preHandler: requireUserAuth,
      config:
        env.NODE_ENV === 'test'
          ? undefined
          : {
            rateLimit: {
              max: 30,
              timeWindow: '1 minute',
            },
          },
    },
    async (request, reply) => {
      const { roomId } = roomIdParamSchema.parse(request.params);
      const body = sendGiftSchema.parse(request.body);
      const senderUserId = request.authUser!.userId;

      const room = await getRoomDetail(pool, roomId, senderUserId);
      if (!room || room.status !== 'live') {
        throw new AppError(404, 'ROOM_NOT_FOUND', 'Live room not found.');
      }
      if (room.isBannedFromRoom) {
        throw new AppError(403, 'ROOM_BANNED', 'You have been removed from this room.');
      }

      const result = await sendRoomGift(pool, {
        roomId,
        senderUserId,
        recipientUserId: body.recipientUserId,
        giftId: body.giftId,
        quantity: body.quantity,
        idempotencyKey: body.idempotencyKey,
      });

      if (!result.idempotentReplay && realtimeHub) {
        await processPendingGiftOutboxEvents(pool, realtimeHub).catch(() => { });
      }

      return reply.code(201).send({
        giftTransactionId: result.giftTransactionId,
        walletTransactionId: result.walletTransactionId,
        balanceBefore: result.balanceBefore,
        newBalance: result.newBalance,
        giftName: result.giftName,
        iconKey: result.iconKey,
        category: result.category,
        unitCoinCost: result.unitCoinCost,
        totalCost: result.totalCost,
        idempotentReplay: result.idempotentReplay,
        deliveryStatus: result.deliveryStatus,
      });
    },
  );

  // Room 2.0 Voice Session Gift Recipients, Feed & Sending
  app.get(
    '/api/v1/sessions/:sessionId/gift-recipients',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId } = sessionIdParamSchema.parse(request.params);
      const viewerId = request.authUser!.userId;
      const session = await getSessionDetail(pool, sessionId, viewerId);
      if (!session) throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
      if (!session.myRole) {
        throw new AppError(403, 'NOT_SESSION_PARTICIPANT', 'Join the voice session to inspect recipients.');
      }
      const recipients = await listSessionEligibleGiftRecipients(pool, sessionId, viewerId);
      return okResponse('Eligible session gift recipients loaded.', { recipients });
    },
  );

  app.get(
    '/api/v1/sessions/:sessionId/gifts',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId } = sessionIdParamSchema.parse(request.params);
      const query = cursorHistoryQuerySchema.parse(request.query);
      const viewerId = request.authUser!.userId;
      const session = await getSessionDetail(pool, sessionId, viewerId);
      if (!session) throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
      const feed = await listSessionGiftFeed(pool, sessionId, viewerId, query);
      return okResponse('Session gifts loaded.', feed);
    },
  );

  app.post(
    '/api/v1/sessions/:sessionId/gifts',
    {
      preHandler: requireUserAuth,
      config:
        env.NODE_ENV === 'test'
          ? undefined
          : {
            rateLimit: {
              max: 30,
              timeWindow: '1 minute',
            },
          },
    },
    async (request, reply) => {
      const { sessionId } = sessionIdParamSchema.parse(request.params);
      const body = sendGiftSchema.parse(request.body);
      const senderUserId = request.authUser!.userId;

      const result = await sendSessionGift(pool, {
        sessionId,
        senderUserId,
        recipientUserId: body.recipientUserId,
        giftId: body.giftId,
        quantity: body.quantity,
        idempotencyKey: body.idempotencyKey,
        paymentSource: body.paymentSource,
      });

      if (!result.idempotentReplay && room2Events) {
        if (result.deliveryEvent) {
          await room2Events
            .publish({
              event: 'session.gift.delivered',
              spaceId: result.spaceId,
              sessionId,
              actorId: senderUserId,
              version: result.sessionVersion,
              payload: {
                deliveryEvent: result.deliveryEvent,
                chatMessage: result.chatMessage,
              },
            })
            .catch(() => { });
        }
        if (result.chatMessage) {
          await room2Events
            .publish({
              event: 'session.chat.message_created',
              spaceId: result.spaceId,
              sessionId,
              actorId: senderUserId,
              version: result.sessionVersion,
              payload: { message: result.chatMessage },
            })
            .catch(() => { });
        }
        await processRoom2OutboxEvents(pool, { publisher: room2Events }).catch(() => { });
      }

      return sendCreated(reply, 'Virtual gift sent successfully.', {
        giftTransactionId: result.giftTransactionId,
        walletTransactionId: result.walletTransactionId,
        balanceBefore: result.balanceBefore,
        newBalance: result.newBalance,
        giftName: result.giftName,
        iconKey: result.iconKey,
        category: result.category,
        unitCoinCost: result.unitCoinCost,
        totalCost: result.totalCost,
        idempotentReplay: result.idempotentReplay,
        deliveryStatus: result.deliveryStatus,
      });
    },
  );
}
