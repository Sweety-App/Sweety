import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { createRequireUserAuth } from '../../middleware/auth.middleware.js';
import type { RedisProvider } from '../../providers/redis.provider.js';
import type { LiveKitAdapter } from '../../providers/livekit.provider.js';
import type { FirebaseTokenVerifier } from '../auth/auth.model.js';
import { processRoom2OutboxEvents } from '../room2/outbox.service.js';
import type { RealtimeEventPublisher } from '../room2/redis.services.js';
import {
  listBackgroundCatalog,
  listUnlockedBackgrounds,
  purchaseRoomBackground,
  selectSessionBackground,
  selectSpaceBackground,
} from './backgrounds.queries.js';

const purchaseBackgroundSchema = z
  .object({
    backgroundCode: z.string().trim().min(3).max(64),
    idempotencyKey: z.string().trim().min(8).max(128),
  })
  .strict();

const selectBackgroundBodySchema = z
  .object({
    backgroundCode: z.string().trim().min(3).max(64),
  })
  .strict();

const sessionIdParamSchema = z.object({ sessionId: z.string().uuid('Invalid session ID.') });
const spaceIdParamSchema = z.object({ spaceId: z.string().uuid('Invalid space ID.') });

export function registerBackgroundRoutes(
  app: FastifyInstance,
  deps: {
    pool: Pool;
    env: AppEnv;
    redis: RedisProvider;
    livekitAdapter?: LiveKitAdapter;
    room2Events?: RealtimeEventPublisher;
    verifyFirebaseToken?: FirebaseTokenVerifier;
  },
): void {
  const { pool, env, redis, livekitAdapter, room2Events, verifyFirebaseToken } = deps;
  const requireUserAuth = createRequireUserAuth(pool, env, redis, verifyFirebaseToken);

  app.get('/api/v1/backgrounds', { preHandler: requireUserAuth }, async (request) => {
    const backgrounds = await listBackgroundCatalog(pool, request.authUser!.userId);
    return { backgrounds };
  });

  app.get('/api/v1/backgrounds/mine', { preHandler: requireUserAuth }, async (request) => {
    const backgrounds = await listUnlockedBackgrounds(pool, request.authUser!.userId);
    return { backgrounds };
  });

  app.post('/api/v1/backgrounds/purchase', { preHandler: requireUserAuth }, async (request, reply) => {
    const body = purchaseBackgroundSchema.parse(request.body);
    const result = await purchaseRoomBackground(
      pool,
      request.authUser!.userId,
      body.backgroundCode,
      body.idempotencyKey,
    );
    return reply.code(result.idempotentReplay ? 200 : 201).send(result);
  });

  app.patch(
    '/api/v1/sessions/:sessionId/background',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId } = sessionIdParamSchema.parse(request.params);
      const { backgroundCode } = selectBackgroundBodySchema.parse(request.body);
      const res = await selectSessionBackground(pool, {
        sessionId,
        actorUserId: request.authUser!.userId,
        backgroundCode,
      });
      await processRoom2OutboxEvents(pool, {
        livekitAdapter,
        publisher: room2Events,
      }).catch(() => {});
      return res;
    },
  );

  app.patch(
    '/api/v1/spaces/:spaceId/background',
    { preHandler: requireUserAuth },
    async (request) => {
      const { spaceId } = spaceIdParamSchema.parse(request.params);
      const { backgroundCode } = selectBackgroundBodySchema.parse(request.body);
      const res = await selectSpaceBackground(pool, {
        spaceId,
        actorUserId: request.authUser!.userId,
        backgroundCode,
      });
      await processRoom2OutboxEvents(pool, {
        livekitAdapter,
        publisher: room2Events,
      }).catch(() => {});
      return res;
    },
  );
}
