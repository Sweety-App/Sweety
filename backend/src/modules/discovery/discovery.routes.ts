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
import { listGamesCatalog } from '../games/games.queries.js';
import { listMyCloseFriends } from '../social/close-friends.service.js';
import {
  listFriendsActiveRooms,
  listPopularRooms,
  listRecentlyActiveRooms,
  listRoomRankings,
  listUnifiedLiveRooms,
  listUserRankings,
} from './home-rankings.queries.js';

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

const rankingsQuerySchema = z.object({
  period: z.enum(['weekly', 'monthly', 'all_time']).optional().default('weekly'),
  limit: z.coerce.number().int().min(1).max(50).optional().default(25),
});

const liveRoomsQuerySchema = z.object({
  activityType: z.enum(['all', 'voice', 'game', 'music', 'chill', 'community']).optional(),
  category: z.string().trim().max(32).optional(),
  q: z.string().trim().max(64).optional(),
  cursor: z.string().trim().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(30).optional().default(20),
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

  app.get('/api/v1/discovery/popular', { preHandler: requireUserAuth }, async (request) => {
    const q = discoveryQuerySchema.parse(request.query);
    const data = await listPopularRooms(pool, request.authUser!.userId, q);
    return okResponse('Popular rooms fetched.', data);
  });

  app.get('/api/v1/discovery/friends-rooms', { preHandler: requireUserAuth }, async (request) => {
    const q = historyQuerySchema.parse(request.query);
    const data = await listFriendsActiveRooms(pool, request.authUser!.userId, q);
    return okResponse('Friends active rooms fetched.', data);
  });

  app.get('/api/v1/discovery/recent-rooms', { preHandler: requireUserAuth }, async (request) => {
    const q = historyQuerySchema.parse(request.query);
    const data = await listRecentlyActiveRooms(pool, request.authUser!.userId, q);
    return okResponse('Recently active rooms fetched.', data);
  });

  app.get('/api/v1/rankings/users', { preHandler: requireUserAuth }, async (request) => {
    const q = rankingsQuerySchema.parse(request.query);
    return listUserRankings(pool, request.authUser!.userId, q.period, q.limit, deps.redis);
  });

  app.get('/api/v1/rankings/rooms', { preHandler: requireUserAuth }, async (request) => {
    const q = rankingsQuerySchema.parse(request.query);
    return listRoomRankings(pool, request.authUser!.userId, q.period, q.limit, deps.redis);
  });

  app.get('/api/v1/rooms/live', { preHandler: requireUserAuth }, async (request) => {
    const q = liveRoomsQuerySchema.parse(request.query);
    const data = await listUnifiedLiveRooms(pool, request.authUser!.userId, q);
    return okResponse('Live voice and activity rooms fetched.', data);
  });

  app.get('/api/v1/home/feed', { preHandler: requireUserAuth }, async (request) => {
    const userId = request.authUser!.userId;
    const [recommended, popular, trending, friendsRooms, recentRooms, liveRooms, gamesCatalog, closeFriends] =
      await Promise.all([
        spacesService.listSpaces(userId, { sort: 'recommended', hasActiveSession: true, limit: 8 }),
        listPopularRooms(pool, userId, { hasActiveSession: true, limit: 8 }),
        spacesService.listSpaces(userId, { sort: 'trending', hasActiveSession: true, limit: 8 }),
        listFriendsActiveRooms(pool, userId, { limit: 8 }),
        listRecentlyActiveRooms(pool, userId, { limit: 8 }),
        listUnifiedLiveRooms(pool, userId, { limit: 12 }),
        listGamesCatalog(pool, userId),
        listMyCloseFriends(pool, userId, { limit: 6 }),
      ]);

    return {
      games: gamesCatalog.games,
      closeFriends: closeFriends.closeFriends,
      liveRooms: liveRooms.rooms,
      recommended: recommended.spaces,
      popular: popular.spaces,
      trending: trending.spaces,
      friendsRooms: friendsRooms.rooms,
      recentRooms: recentRooms.spaces,
    };
  });
}
