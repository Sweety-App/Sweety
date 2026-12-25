import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { patchProfileSchema, privacySettingsSchema } from '../../types/contracts.js';
import type { AppEnv } from '../../config/env.js';
import { AppError } from '../../utils/errors.js';
import { createRequireUserAuth } from '../../middleware/auth.middleware.js';
import {
  type FirebaseTokenVerifier,
  deleteUserAccount,
  revokeAccessSessionsInRedis,
} from '../auth/auth.model.js';
import {
  getPrivacySettings,
  getPublicUserProfile,
  getUserMe,
  updateMyProfile,
  updatePrivacySettings,
} from '../../database/queries/users.queries.js';
import { RedisProvider } from '../../providers/redis.provider.js';

const userIdParamSchema = z.object({
  userId: z.string().uuid('Invalid user ID.'),
});

export interface UserRoutesDeps {
  pool: Pool;
  env: AppEnv;
  redis: RedisProvider;
  verifyFirebaseToken?: FirebaseTokenVerifier;
  onSessionsRevoked?: (userId: string, sessionIds: string[], reason: string) => void;
}

export function registerUserRoutes(app: FastifyInstance, deps: UserRoutesDeps): void {
  const { pool, env, onSessionsRevoked } = deps;
  const requireUserAuth = createRequireUserAuth(pool, env, deps.redis, deps.verifyFirebaseToken);

  app.get('/api/v1/users/me', { preHandler: requireUserAuth }, async (request) => {
    const user = await getUserMe(pool, request.authUser!.userId);
    if (!user) {
      throw new AppError(404, 'USER_NOT_FOUND', 'User profile not found.');
    }
    return user;
  });

  app.patch('/api/v1/users/me', { preHandler: requireUserAuth }, async (request) => {
    const body = patchProfileSchema.parse(request.body);
    return updateMyProfile(pool, request.authUser!.userId, body);
  });

  app.delete('/api/v1/users/me', { preHandler: requireUserAuth }, async (request, reply) => {
    const userId = request.authUser!.userId;
    const revokedSessionIds = await deleteUserAccount(pool, userId);
    await revokeAccessSessionsInRedis(deps.redis, env, revokedSessionIds);
    if (revokedSessionIds.length > 0) {
      onSessionsRevoked?.(userId, revokedSessionIds, 'account_deleted');
    }
    return reply.code(204).send();
  });

  // Custom avatar file uploads are deferred to a future phase; predefined avatars are updated via PATCH /api/v1/users/me.
  app.post('/api/v1/users/me/avatar', { preHandler: requireUserAuth }, async () => {
    throw new AppError(
      410,
      'AVATAR_UPLOAD_DISABLED',
      'Custom avatar uploads are disabled in MVP. Select one of the predefined avatars via PATCH /api/v1/users/me.',
    );
  });

  app.delete('/api/v1/users/me/avatar', { preHandler: requireUserAuth }, async () => {
    throw new AppError(
      410,
      'AVATAR_UPLOAD_DISABLED',
      'Custom avatar uploads are disabled in MVP. Select one of the predefined avatars via PATCH /api/v1/users/me.',
    );
  });

  app.get('/api/v1/users/me/privacy', { preHandler: requireUserAuth }, async (request) => {
    const settings = await getPrivacySettings(pool, request.authUser!.userId);
    if (!settings) {
      throw new AppError(404, 'USER_NOT_FOUND', 'User profile not found.');
    }
    return settings;
  });

  app.patch('/api/v1/users/me/privacy', { preHandler: requireUserAuth }, async (request) => {
    const body = privacySettingsSchema.parse(request.body);
    return updatePrivacySettings(pool, request.authUser!.userId, body);
  });

  app.get('/api/v1/users/:userId', { preHandler: requireUserAuth }, async (request) => {
    const { userId } = userIdParamSchema.parse(request.params);
    const profile = await getPublicUserProfile(pool, request.authUser!.userId, userId);
    if (!profile) {
      throw new AppError(404, 'USER_NOT_FOUND', 'User profile not found.');
    }
    return profile;
  });
}
