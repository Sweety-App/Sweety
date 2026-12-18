import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { createRequireUserAuth } from '../../middleware/auth.middleware.js';
import { AppError } from '../../utils/errors.js';
import { generateRefreshToken, signAccessToken } from '../../utils/tokens.js';
import {
  type FirebaseTokenVerifier,
  firebaseAuthSchema,
  listActiveSessions,
  logoutSchema,
  refreshSessionSchema,
  revokeAllUserSessions,
  revokeRefreshSession,
  revokeSessionById,
  rotateRefreshSession,
  syncFirebaseUserAndCreateSession,
  verifyFirebaseIdTokenWithAdmin,
} from './auth.model.js';

export { type FirebaseTokenVerifier, verifyFirebaseIdTokenWithAdmin };

export interface AuthRoutesDeps {
  pool: Pool;
  env: AppEnv;
  verifyFirebaseToken?: FirebaseTokenVerifier;
}

const sessionIdParamSchema = z.object({
  sessionId: z.string().uuid('Invalid session ID.'),
});

export function registerAuthRoutes(app: FastifyInstance, deps: AuthRoutesDeps): void {
  const { pool, env } = deps;
  const requireUserAuth = createRequireUserAuth(pool, env, deps.verifyFirebaseToken);

  const refreshExpiresAt = () => new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 86_400_000);

  const authRateLimit =
    env.NODE_ENV === 'test'
      ? undefined
      : {
        rateLimit: {
          max: 20,
          timeWindow: '1 minute',
        },
      };

  const verifier: FirebaseTokenVerifier =
    deps.verifyFirebaseToken ?? ((token) => verifyFirebaseIdTokenWithAdmin(token, env));

  const firebaseAuthRequestSchema = firebaseAuthSchema.partial({ idToken: true });

  app.post('/api/v1/auth/firebase', { config: authRateLimit }, async (request) => {
    const body = firebaseAuthRequestSchema.parse(request.body ?? {});
    const authHeader = request.headers.authorization;
    const bearerMatch =
      typeof authHeader === 'string' ? authHeader.trim().match(/^Bearer\s+(.+)$/i) : null;
    const resolvedIdToken = body.idToken ?? bearerMatch?.[1]?.trim() ?? '';
    request.log.info(
      {
        tokenSource: body.idToken
          ? 'request-body'
          : bearerMatch
            ? 'authorization-header'
            : 'missing',
        tokenLength: resolvedIdToken.length,
      },
      'Firebase authentication token received',
    );

    if (resolvedIdToken.length < 20) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Valid Firebase ID token is required.', {
        idToken: 'Valid Firebase ID token is required.',
      });
    }

    const identity = await verifier(resolvedIdToken);
    const refreshToken = generateRefreshToken();

    const sessionResult = await syncFirebaseUserAndCreateSession(pool, {
      identity,
      refreshToken,
      sessionExpiresAt: refreshExpiresAt(),
      deviceLabel: body.deviceLabel,
    });

    const accessToken = await signAccessToken(
      { userId: sessionResult.user.id, sessionId: sessionResult.sessionId },
      env,
    );

    return {
      accessToken,
      refreshToken,
      isNewUser: sessionResult.isNewUser,
      user: sessionResult.user,
    };
  });

  app.post('/api/v1/auth/refresh', { config: authRateLimit }, async (request) => {
    const body = refreshSessionSchema.parse(request.body);
    const nextRefreshToken = generateRefreshToken();

    const rotated = await rotateRefreshSession(pool, {
      currentRefreshToken: body.refreshToken,
      nextRefreshToken,
      nextExpiresAt: refreshExpiresAt(),
    });

    const accessToken = await signAccessToken(
      { userId: rotated.userId, sessionId: rotated.sessionId },
      env,
    );

    return {
      accessToken,
      refreshToken: nextRefreshToken,
    };
  });

  app.post('/api/v1/auth/logout', async (request, reply) => {
    const body = logoutSchema.parse(request.body ?? {});

    if (body.refreshToken) {
      await revokeRefreshSession(pool, body.refreshToken);
    }

    const authHeader = request.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      try {
        await requireUserAuth(request);
        if (request.authUser) {
          await revokeSessionById(pool, request.authUser.userId, request.authUser.sessionId);
        }
      } catch {
        // Ignore expired/invalid access token on logout when refresh token revocation already ran
      }
    }

    return reply.code(204).send();
  });

  app.get('/api/v1/auth/sessions', { preHandler: requireUserAuth }, async (request) => {
    const auth = request.authUser!;
    const sessions = await listActiveSessions(pool, auth.userId, auth.sessionId);
    return { sessions };
  });

  app.delete(
    '/api/v1/auth/sessions/:sessionId',
    { preHandler: requireUserAuth },
    async (request, reply) => {
      const { sessionId } = sessionIdParamSchema.parse(request.params);
      const auth = request.authUser!;
      const revoked = await revokeSessionById(pool, auth.userId, sessionId);
      if (!revoked) {
        throw new AppError(404, 'SESSION_NOT_FOUND', 'Active session not found.');
      }
      return reply.code(204).send();
    },
  );

  app.post('/api/v1/auth/sessions/revoke-all', { preHandler: requireUserAuth }, async (request) => {
    const auth = request.authUser!;
    const revokedCount = await revokeAllUserSessions(pool, auth.userId);
    return { revokedCount };
  });
}
