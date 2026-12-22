import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import {
  listDmMessages,
  listDmThreadsPage,
  markDmThreadRead,
  openOrGetDmThread,
  sendDmMessageResult,
} from '../../database/queries/social.queries.js';
import { createRequireUserAuth } from '../../middleware/auth.middleware.js';
import type { FirebaseTokenVerifier } from '../auth/auth.model.js';
import {
  messageHistoryQuerySchema,
  openDmThreadSchema,
  sendDmSchema,
} from '../../types/contracts.js';
import { AppError } from '../../utils/errors.js';
import type { MessagingRealtimeHub } from '../realtime/messaging.ws.js';
import type { RedisProvider } from '../../providers/redis.provider.js';

const threadIdParamSchema = z.object({
  threadId: z.string().uuid('Invalid conversation thread ID.'),
});

const dmThreadsQuerySchema = z.object({
  cursor: z.string().trim().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(30),
});

function readIdempotencyKey(request: FastifyRequest, bodyKey?: string): string | undefined {
  if (bodyKey) return bodyKey;
  const headerVal = request.headers['idempotency-key'];
  if (typeof headerVal !== 'string' || !headerVal.trim()) return undefined;
  const trimmed = headerVal.trim();
  if (trimmed.length < 8 || trimmed.length > 128) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Idempotency-Key header must be between 8 and 128 characters.',
    );
  }
  return trimmed;
}

export interface DmRoutesDeps {
  pool: Pool;
  env: AppEnv;
  redis: RedisProvider;
  realtimeHub?: MessagingRealtimeHub;
  verifyFirebaseToken?: FirebaseTokenVerifier;
}

export function registerDmRoutes(app: FastifyInstance, deps: DmRoutesDeps): void {
  const { pool, env, realtimeHub } = deps;
  const requireUserAuth = createRequireUserAuth(pool, env, deps.redis, deps.verifyFirebaseToken);

  app.get('/api/v1/dm/threads', { preHandler: requireUserAuth }, async (request) => {
    const query = dmThreadsQuerySchema.parse(request.query);
    return listDmThreadsPage(pool, request.authUser!.userId, query);
  });

  app.post('/api/v1/dm/threads', { preHandler: requireUserAuth }, async (request, reply) => {
    const body = openDmThreadSchema.parse(request.body);
    const thread = await openOrGetDmThread(pool, request.authUser!.userId, body.recipientId);
    return reply.code(200).send({ thread });
  });

  app.get(
    '/api/v1/dm/threads/:threadId/messages',
    { preHandler: requireUserAuth },
    async (request) => {
      const { threadId } = threadIdParamSchema.parse(request.params);
      const query = messageHistoryQuerySchema.parse(request.query);
      return listDmMessages(pool, threadId, request.authUser!.userId, query);
    },
  );

  app.post(
    '/api/v1/dm/threads/:threadId/messages',
    { preHandler: requireUserAuth },
    async (request, reply) => {
      const { threadId } = threadIdParamSchema.parse(request.params);
      const body = sendDmSchema.parse(request.body);
      const idempotencyKey = readIdempotencyKey(request, body.idempotencyKey);

      const result = await sendDmMessageResult(pool, {
        conversationId: threadId,
        senderUserId: request.authUser!.userId,
        body: body.body,
        idempotencyKey,
      });

      if (result.created && realtimeHub) {
        void realtimeHub
          .broadcastDmMessage({
            threadId,
            senderUserId: request.authUser!.userId,
            recipientUserId: result.recipientUserId,
            message: result.message,
            cursorOverride: result.cursor,
          })
          .catch(() => { });
      }

      return reply.code(result.created ? 201 : 200).send({ message: result.message });
    },
  );

  app.post(
    '/api/v1/dm/threads/:threadId/read',
    { preHandler: requireUserAuth },
    async (request, reply) => {
      const { threadId } = threadIdParamSchema.parse(request.params);
      const res = await markDmThreadRead(pool, threadId, request.authUser!.userId);

      if (realtimeHub) {
        void realtimeHub
          .broadcastDmRead({
            threadId,
            readerUserId: request.authUser!.userId,
            readAt: res.readAt,
          })
          .catch(() => { });
      }

      return reply.code(200).send({ readAt: res.readAt, unreadCount: 0 });
    },
  );
}
