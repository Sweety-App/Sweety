import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import {
  claimDemoRefill,
  getGiftById,
  getGiftTransactionById,
  getWalletSummary,
  getWalletTransactionById,
  listActiveGiftCategories,
  listActiveGifts,
  listReceivedGiftHistory,
  listRoomEligibleGiftRecipients,
  listRoomGiftFeed,
  listSentGiftHistory,
  listSessionEligibleGiftRecipients,
  listSessionGiftFeed,
  listWalletTransactions,
  processPendingGiftOutboxEvents,
  sendRoomGift,
  sendSessionGift,
} from '../../database/queries/economy.queries.js';
import { getSessionDetail } from '../../database/queries/sessions.queries.js';
import { getRoomDetail } from '../../database/queries/room-helpers.js';
import { createRequireUserAuth } from '../../middleware/auth.middleware.js';
import type { FirebaseTokenVerifier } from '../auth/auth.model.js';
import { okResponse, sendCreated } from '../room2/response.js';
import type { RealtimeEventPublisher } from '../room2/redis.services.js';
import { GIFT_CATEGORIES, sendGiftSchema } from '../../types/contracts.js';
import { AppError } from '../../utils/errors.js';
import type { MessagingRealtimeHub } from '../realtime/messaging.ws.js';
import type { RedisProvider } from '../../providers/redis.provider.js';

interface UserRoutesDeps {
  pool: Pool;
  env: AppEnv;
  redis: RedisProvider;
  verifyFirebaseToken?: FirebaseTokenVerifier;
}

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

const walletTransactionsQuerySchema = z.object({
  filter: z.enum(['all', 'credits', 'gifts', 'admin']).optional().default('all'),
  cursor: z.string().trim().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(30),
});

const cursorHistoryQuerySchema = z.object({
  cursor: z.string().trim().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
});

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

  // Demo Wallet & Ledger
  app.get('/api/v1/wallet', { preHandler: requireUserAuth }, async (request) => {
    const summary = await getWalletSummary(pool, request.authUser!.userId);
    if (!summary) {
      throw new AppError(404, 'WALLET_NOT_FOUND', 'Wallet account not found.');
    }
    return summary;
  });

  app.post(
    '/api/v1/wallet/demo-topup',
    {
      preHandler: requireUserAuth,
      config:
        env.NODE_ENV === 'test'
          ? undefined
          : {
            rateLimit: {
              max: 15,
              timeWindow: '1 minute',
            },
          },
    },
    async (request) => {
      return claimDemoRefill(pool, request.authUser!.userId);
    },
  );

  app.get('/api/v1/wallet/transactions', { preHandler: requireUserAuth }, async (request) => {
    const query = walletTransactionsQuerySchema.parse(request.query);
    return listWalletTransactions(pool, request.authUser!.userId, query);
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
