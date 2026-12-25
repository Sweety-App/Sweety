import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { createRequireUserAuth } from '../../middleware/auth.middleware.js';
import type { RedisProvider } from '../../providers/redis.provider.js';
import type { FirebaseTokenVerifier } from '../auth/auth.model.js';
import {
  claimTaskOrMilestoneReward,
  listTaskAndMilestoneHistory,
  listUserTasksAndMilestones,
} from './tasks.queries.js';

const claimCodeParamSchema = z.object({
  code: z.string().trim().min(2).max(80),
});

const claimBodySchema = z
  .object({
    idempotencyKey: z.string().trim().min(8).max(128),
  })
  .strict();

const historyQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export function registerTaskRoutes(
  app: FastifyInstance,
  deps: {
    pool: Pool;
    env: AppEnv;
    redis: RedisProvider;
    verifyFirebaseToken?: FirebaseTokenVerifier;
  },
): void {
  const { pool, env, redis, verifyFirebaseToken } = deps;
  const requireUserAuth = createRequireUserAuth(pool, env, redis, verifyFirebaseToken);

  app.get('/api/v1/tasks', { preHandler: requireUserAuth }, async (request) => {
    return listUserTasksAndMilestones(pool, request.authUser!.userId);
  });

  app.get('/api/v1/tasks/history', { preHandler: requireUserAuth }, async (request) => {
    const query = historyQuerySchema.parse(request.query);
    const claims = await listTaskAndMilestoneHistory(pool, request.authUser!.userId, query.limit);
    return { claims };
  });

  app.post('/api/v1/tasks/:code/claim', { preHandler: requireUserAuth }, async (request, reply) => {
    const { code } = claimCodeParamSchema.parse(request.params);
    const body = claimBodySchema.parse(request.body);
    const result = await claimTaskOrMilestoneReward(pool, request.authUser!.userId, {
      kind: 'daily',
      code,
      idempotencyKey: body.idempotencyKey,
    });
    return reply.code(result.idempotentReplay ? 200 : 201).send(result);
  });

  app.post(
    '/api/v1/milestones/:code/claim',
    { preHandler: requireUserAuth },
    async (request, reply) => {
      const { code } = claimCodeParamSchema.parse(request.params);
      const body = claimBodySchema.parse(request.body);
      const result = await claimTaskOrMilestoneReward(pool, request.authUser!.userId, {
        kind: 'milestone',
        code,
        idempotencyKey: body.idempotencyKey,
      });
      return reply.code(result.idempotentReplay ? 200 : 201).send(result);
    },
  );
}
