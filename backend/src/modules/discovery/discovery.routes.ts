import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { listDiscoveryPeople } from '../../database/queries/users.queries.js';
import { createRequireUserAuth } from '../../middleware/auth.middleware.js';
import type { FirebaseTokenVerifier } from '../auth/auth.model.js';
import { okResponse } from '../room2/response.js';
import { SPACE_TYPES } from '../room2/room2.types.js';
import type { SessionsService } from '../sessions/sessions.service.js';
import type { SpacesService } from '../spaces/spaces.service.js';
import type { RedisProvider } from '../../providers/redis.provider.js';

interface UserRoutesDeps {
  pool: Pool;
  env: AppEnv;
  redis: RedisProvider;
  verifyFirebaseToken?: FirebaseTokenVerifier;
}

const discoveryQuerySchema = z.object({
  category: z.string().trim().max(32).optional(),
  spaceType: z.enum([...SPACE_TYPES, 'ALL'] as const).optional(),
  q: z.string().trim().max(64).optional(),
  hasActiveSession: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  cursor: z.string().trim().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(30).optional().default(15),
});

const historyQuerySchema = z.object({
  cursor: z.string().trim().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(30).optional().default(15),
});

const peopleDiscoveryQuerySchema = z.object({
  tab: z.enum(['for_you', 'online', 'following', 'new', 'suggested']).optional().default('for_you'),
  cursor: z.string().trim().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(30).optional().default(15),
});

export function registerDiscoveryRoutes(
  app: FastifyInstance,
  deps: {
    pool: Pool;
    env: AppEnv;
    redis: RedisProvider;
    spacesService: SpacesService;
    sessionsService: SessionsService;
    verifyFirebaseToken?: FirebaseTokenVerifier;
  },
): void {
  const { pool, env, spacesService, sessionsService } = deps;
  const requireUserAuth = createRequireUserAuth(
    pool,
    env,
    deps.redis,
    deps.verifyFirebaseToken,
  );

  app.get('/api/v1/discovery/spaces', { preHandler: requireUserAuth }, async (request) => {
    const q = discoveryQuerySchema.parse(request.query);
    const data = await spacesService.listSpaces(request.authUser!.userId, {
      ...q,
      sort: 'active',
    });
    return okResponse('Discovery Spaces fetched.', data);
  });

  app.get('/api/v1/discovery/trending', { preHandler: requireUserAuth }, async (request) => {
    const q = discoveryQuerySchema.parse(request.query);
    const data = await spacesService.listSpaces(request.authUser!.userId, {
      ...q,
      sort: 'trending',
    });
    return okResponse('Trending Spaces fetched.', data);
  });

  app.get('/api/v1/discovery/recommended', { preHandler: requireUserAuth }, async (request) => {
    const q = discoveryQuerySchema.parse(request.query);
    const data = await spacesService.listSpaces(request.authUser!.userId, {
      ...q,
      sort: 'recommended',
    });
    return okResponse('Recommended Spaces fetched.', data);
  });

  app.get('/api/v1/users/me/spaces', { preHandler: requireUserAuth }, async (request) => {
    const q = historyQuerySchema.parse(request.query);
    const data = await spacesService.listSpaces(request.authUser!.userId, {
      mineOnly: true,
      sort: 'recent',
      cursor: q.cursor,
      limit: q.limit,
    });
    return okResponse('Your Spaces fetched.', data);
  });

  app.get('/api/v1/users/me/invitations', { preHandler: requireUserAuth }, async (request) => {
    const invitations = await spacesService.listMyInvitations(request.authUser!.userId);
    return okResponse('Your Space invitations fetched.', { invitations });
  });

  app.get('/api/v1/users/me/active-sessions', { preHandler: requireUserAuth }, async (request) => {
    const q = historyQuerySchema.parse(request.query);
    const data = await sessionsService.listMySessions(request.authUser!.userId, true, q);
    return okResponse('Your active voice sessions fetched.', data);
  });

  app.get('/api/v1/users/me/room-history', { preHandler: requireUserAuth }, async (request) => {
    const q = historyQuerySchema.parse(request.query);
    const data = await sessionsService.listMySessions(request.authUser!.userId, false, q);
    return okResponse('Your session history fetched.', data);
  });

  app.get('/api/v1/discovery/people', { preHandler: requireUserAuth }, async (request) => {
    const q = peopleDiscoveryQuerySchema.parse(request.query);
    const data = await listDiscoveryPeople(pool, request.authUser!.userId, q);
    return okResponse('Discovery people fetched.', data);
  });
}
