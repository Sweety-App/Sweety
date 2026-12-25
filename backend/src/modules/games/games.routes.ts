import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { createRequireUserAuth } from '../../middleware/auth.middleware.js';
import type { RedisProvider } from '../../providers/redis.provider.js';
import type { FirebaseTokenVerifier } from '../auth/auth.model.js';
import {
  createGameSession,
  getGameSession,
  inviteToGameSession,
  joinGameSession,
  leaveGameSession,
  listGameSessions,
  listGamesCatalog,
  listMyGameInvitations,
  respondToGameInvitation,
  startGameSession,
  submitGameMove,
} from './games.queries.js';

const GAME_CODE_ENUM = z.enum([
  'truth_or_dare',
  'ludo',
  'dominoes',
  'carrom',
  'snakes_and_ladders',
]);

const sessionIdParamSchema = z.object({ gameSessionId: z.string().uuid('Invalid game session ID.') });
const invitationIdParamSchema = z.object({ invitationId: z.string().uuid('Invalid invitation ID.') });

const listSessionsQuerySchema = z.object({
  gameCode: GAME_CODE_ENUM.optional(),
  voiceSessionId: z.string().uuid().optional(),
  mine: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
});

const createGameSessionSchema = z
  .object({
    gameCode: GAME_CODE_ENUM,
    title: z.string().trim().min(2).max(80).optional(),
    visibility: z.enum(['PUBLIC', 'FRIENDS', 'PRIVATE']).default('PUBLIC'),
    maxPlayers: z.number().int().min(2).max(8).optional(),
    targetRounds: z.number().int().min(1).max(20).optional(),
    voiceSessionId: z.string().uuid().optional(),
    spaceId: z.string().uuid().optional(),
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
  })
  .strict();

const moveBodySchema = z
  .object({
    action: z.string().trim().min(2).max(40),
    tokenIndex: z.number().int().min(0).max(3).optional(),
    tileIndex: z.number().int().min(0).max(28).optional(),
    side: z.enum(['left', 'right']).optional(),
    choice: z.enum(['truth', 'dare']).optional(),
    pocket: z.enum(['tl', 'tr', 'bl', 'br']).optional(),
    aimAngle: z.number().min(0).max(360).optional(),
    power: z.number().min(10).max(100).optional(),
  })
  .strict();

const inviteBodySchema = z
  .object({
    recipientUserId: z.string().uuid('Invalid recipient user ID.'),
  })
  .strict();

export function registerGameRoutes(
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

  app.get('/api/v1/games', { preHandler: requireUserAuth }, async (request) => {
    return listGamesCatalog(pool, request.authUser!.userId);
  });

  app.get('/api/v1/games/sessions', { preHandler: requireUserAuth }, async (request) => {
    const q = listSessionsQuerySchema.parse(request.query);
    const sessions = await listGameSessions(pool, request.authUser!.userId, q);
    return { sessions };
  });

  app.post('/api/v1/games/sessions', { preHandler: requireUserAuth }, async (request, reply) => {
    const body = createGameSessionSchema.parse(request.body);
    const session = await createGameSession(pool, {
      ...body,
      creatorUserId: request.authUser!.userId,
    });
    return reply.code(201).send({ session });
  });

  app.get('/api/v1/games/invitations', { preHandler: requireUserAuth }, async (request) => {
    const invitations = await listMyGameInvitations(pool, request.authUser!.userId);
    return { invitations };
  });

  app.post(
    '/api/v1/games/invitations/:invitationId/accept',
    { preHandler: requireUserAuth },
    async (request) => {
      const { invitationId } = invitationIdParamSchema.parse(request.params);
      const res = await respondToGameInvitation(pool, invitationId, request.authUser!.userId, 'accept');
      const session = await joinGameSession(pool, res.gameSessionId, request.authUser!.userId);
      return { session };
    },
  );

  app.post(
    '/api/v1/games/invitations/:invitationId/decline',
    { preHandler: requireUserAuth },
    async (request, reply) => {
      const { invitationId } = invitationIdParamSchema.parse(request.params);
      await respondToGameInvitation(pool, invitationId, request.authUser!.userId, 'decline');
      return reply.code(204).send();
    },
  );

  app.get('/api/v1/games/sessions/:gameSessionId', { preHandler: requireUserAuth }, async (request) => {
    const { gameSessionId } = sessionIdParamSchema.parse(request.params);
    const session = await getGameSession(pool, gameSessionId, request.authUser!.userId);
    return { session };
  });

  app.post(
    '/api/v1/games/sessions/:gameSessionId/join',
    { preHandler: requireUserAuth },
    async (request) => {
      const { gameSessionId } = sessionIdParamSchema.parse(request.params);
      const session = await joinGameSession(pool, gameSessionId, request.authUser!.userId);
      return { session };
    },
  );

  app.post(
    '/api/v1/games/sessions/:gameSessionId/leave',
    { preHandler: requireUserAuth },
    async (request) => {
      const { gameSessionId } = sessionIdParamSchema.parse(request.params);
      const session = await leaveGameSession(pool, gameSessionId, request.authUser!.userId);
      return { session };
    },
  );

  app.post(
    '/api/v1/games/sessions/:gameSessionId/start',
    { preHandler: requireUserAuth },
    async (request) => {
      const { gameSessionId } = sessionIdParamSchema.parse(request.params);
      const session = await startGameSession(pool, gameSessionId, request.authUser!.userId);
      return { session };
    },
  );

  app.post(
    '/api/v1/games/sessions/:gameSessionId/move',
    { preHandler: requireUserAuth },
    async (request) => {
      const { gameSessionId } = sessionIdParamSchema.parse(request.params);
      const move = moveBodySchema.parse(request.body);
      return submitGameMove(pool, {
        gameSessionId,
        actorUserId: request.authUser!.userId,
        move,
      });
    },
  );

  app.post(
    '/api/v1/games/sessions/:gameSessionId/invite',
    { preHandler: requireUserAuth },
    async (request, reply) => {
      const { gameSessionId } = sessionIdParamSchema.parse(request.params);
      const body = inviteBodySchema.parse(request.body);
      const result = await inviteToGameSession(pool, {
        gameSessionId,
        senderUserId: request.authUser!.userId,
        recipientUserId: body.recipientUserId,
      });
      return reply.code(201).send(result);
    },
  );
}
