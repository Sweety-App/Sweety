import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { searchQuerySchema } from '../../types/contracts.js';
import type { AppEnv } from '../../config/env.js';
import { createRequireUserAuth } from '../../middleware/auth.middleware.js';
import type { FirebaseTokenVerifier } from '../auth/auth.model.js';
import { searchLiveRooms } from '../../database/queries/rooms.queries.js';
import { searchUsers } from '../../database/queries/users.queries.js';
import { RedisProvider } from '../../providers/redis.provider.js';

export interface SearchRoutesDeps {
  pool: Pool;
  env: AppEnv;
  redis: RedisProvider;
  verifyFirebaseToken?: FirebaseTokenVerifier;
}

export function registerSearchRoutes(app: FastifyInstance, deps: SearchRoutesDeps): void {
  const { pool, env } = deps;
  const requireUserAuth = createRequireUserAuth(pool, env, deps.redis, deps.verifyFirebaseToken);

  app.get('/api/v1/search', { preHandler: requireUserAuth }, async (request) => {
    const query = searchQuerySchema.parse(request.query);

    if (query.type === 'rooms') {
      return searchLiveRooms(pool, request.authUser!.userId, query.q, {
        cursor: query.cursor,
        limit: query.limit,
      });
    }

    return searchUsers(pool, request.authUser!.userId, query.q, {
      cursor: query.cursor,
      limit: query.limit,
    });
  });
}
