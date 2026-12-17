import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import {
  claimDemoRefill,
  getWalletSummary,
  listActiveGifts,
  listRoomGiftFeed,
  listWalletTransactions,
  sendRoomGift,
} from '../../database/queries/economy.queries.js';
import { getRoomDetail } from '../../database/queries/room-helpers.js';
import { createRequireUserAuth } from '../../middleware/auth.middleware.js';
import { sendGiftSchema } from '../../types/contracts.js';
import { AppError } from '../../utils/errors.js';
import type { MessagingRealtimeHub } from '../realtime/messaging.ws.js';

const roomIdParamSchema = z.object({
  roomId: z.string().uuid('Invalid room ID.'),
});

const walletTransactionsQuerySchema = z.object({
  filter: z.enum(['all', 'credits', 'gifts', 'admin']).optional().default('all'),
  cursor: z.string().trim().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(30),
});

const roomGiftsQuerySchema = z.object({
  cursor: z.string().trim().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
});

export interface EconomyRoutesDeps {
  pool: Pool;
  env: AppEnv;
  realtimeHub?: MessagingRealtimeHub;
}

export function registerEconomyRoutes(app: FastifyInstance, deps: EconomyRoutesDeps): void {
  const { pool, env, realtimeHub } = deps;
  const requireUserAuth = createRequireUserAuth(pool, env);

  app.get('/api/v1/gifts', { preHandler: requireUserAuth }, async () => {
    const gifts = await listActiveGifts(pool);
    return { gifts };
  });

  app.get('/api/v1/wallet', { preHandler: requireUserAuth }, async (request) => {
    const summary = await getWalletSummary(pool, request.authUser!.userId);
    if (!summary) {
      throw new AppError(404, 'WALLET_NOT_FOUND', 'Wallet account not found.');
    }
    return summary;
  });

  app.post('/api/v1/wallet/demo-topup', { preHandler: requireUserAuth }, async (request) => {
    return claimDemoRefill(pool, request.authUser!.userId);
  });

  app.get('/api/v1/wallet/transactions', { preHandler: requireUserAuth }, async (request) => {
    const query = walletTransactionsQuerySchema.parse(request.query);
    return listWalletTransactions(pool, request.authUser!.userId, query);
  });

  app.get('/api/v1/rooms/:roomId/gifts', { preHandler: requireUserAuth }, async (request) => {
    const { roomId } = roomIdParamSchema.parse(request.params);
    const query = roomGiftsQuerySchema.parse(request.query);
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
    { preHandler: requireUserAuth },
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

      if (result.chatMessage && realtimeHub) {
        void realtimeHub.broadcastRoomMessage(roomId, result.chatMessage).catch(() => {});
      }

      return reply.code(201).send({
        giftTransactionId: result.giftTransactionId,
        newBalance: result.newBalance,
        giftName: result.giftName,
        totalCost: result.totalCost,
      });
    },
  );
}
