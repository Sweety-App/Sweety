import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { getSpaceDetail } from '../../database/queries/spaces.queries.js';
import { createRequireUserAuth } from '../../middleware/auth.middleware.js';
import type { RedisProvider } from '../../providers/redis.provider.js';
import { AppError } from '../../utils/errors.js';
import type { FirebaseTokenVerifier } from '../auth/auth.model.js';
import { okResponse } from '../room2/response.js';
import {
  getSpaceLevelProgression,
  getUserProfileXpSummary,
  listSpaceXpHistory,
} from './xp.service.js';

const spaceIdParamSchema = z.object({
  spaceId: z.string().uuid('Invalid Space ID.'),
});

const xpHistoryQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
});

export function registerXpRoutes(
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

  app.get('/api/v1/spaces/:spaceId/level', { preHandler: requireUserAuth }, async (request) => {
    const { spaceId } = spaceIdParamSchema.parse(request.params);
    const space = await getSpaceDetail(pool, spaceId, request.authUser!.userId);
    if (!space) {
      throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');
    }
    const levelInfo = await getSpaceLevelProgression(pool, spaceId);
    if (!levelInfo) {
      throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');
    }
    return okResponse('Space level progression loaded.', levelInfo);
  });

  app.get('/api/v1/spaces/:spaceId/xp-history', { preHandler: requireUserAuth }, async (request) => {
    const { spaceId } = spaceIdParamSchema.parse(request.params);
    const q = xpHistoryQuerySchema.parse(request.query);
    const space = await getSpaceDetail(pool, spaceId, request.authUser!.userId);
    if (!space) {
      throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');
    }
    const history = await listSpaceXpHistory(pool, spaceId, q.limit);
    return okResponse('Space XP history loaded.', history);
  });

  app.get('/api/v1/users/me/xp', { preHandler: requireUserAuth }, async (request) => {
    const q = xpHistoryQuerySchema.parse(request.query);
    const summary = await getUserProfileXpSummary(pool, request.authUser!.userId, q.limit);
    if (!summary) {
      throw new AppError(404, 'USER_NOT_FOUND', 'User account not found.');
    }
    return okResponse('Profile XP summary loaded.', summary);
  });
}
