
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { createRequireUserAuth } from '../../middleware/auth.middleware.js';
import type { RedisProvider } from '../../providers/redis.provider.js';
import { AppError } from '../../utils/errors.js';
import { generateRefreshToken, signAccessToken } from '../../utils/tokens.js';
import {
  type FirebaseTokenVerifier,
  firebaseAuthSchema,
  isUuid,
  listActiveSessions,
  logoutSchema,
  refreshSessionSchema,
  revokeAccessSessionsInRedis,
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
  redis: RedisProvider;
  verifyFirebaseToken?: FirebaseTokenVerifier;
  onSessionsRevoked?: (userId: string, sessionIds: string[], reason: string) => void;
}

const sessionIdParamSchema = z.object({
  sessionId: z.string().uuid('Invalid session ID.'),
});

export function registerAuthRoutes(
  app: FastifyInstance,
  deps: AuthRoutesDeps,
): void {
  const { pool, env, redis, onSessionsRevoked } = deps;

  const requireUserAuth = createRequireUserAuth(
    pool,
    env,
    deps.redis,
    deps.verifyFirebaseToken,
  );

  const refreshExpiresAt = () =>
    new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 86_400_000);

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
    deps.verifyFirebaseToken ??
    ((token) => verifyFirebaseIdTokenWithAdmin(token, env));

  const firebaseAuthRequestSchema = firebaseAuthSchema.partial({
    idToken: true,
  });

  /**
   * Initial authentication (`POST /api/v1/auth/firebase` & `POST /api/v1/auth/session`).
   *
   * Firebase verifies the user's identity.
   * PostgreSQL creates or replaces the per-device session + refresh token family.
   * The backend issues its own 15-minute access JWT + opaque rotating refresh token.
   */
  const handleFirebaseSessionCreate = async (request: {
    body?: unknown;
    headers: { authorization?: string };
    log: { info: (obj: Record<string, unknown>, msg: string) => void };
  }) => {
    const body = firebaseAuthRequestSchema.parse(
      request.body ?? {},
    );

    const authHeader = request.headers.authorization;

    const bearerMatch =
      typeof authHeader === 'string'
        ? authHeader.trim().match(/^Bearer\s+(.+)$/i)
        : null;

    const resolvedIdToken =
      body.idToken ?? bearerMatch?.[1]?.trim() ?? '';

    request.log.info(
      {
        tokenSource: body.idToken
          ? 'request-body'
          : bearerMatch
            ? 'authorization-header'
            : 'missing',
        tokenLength: resolvedIdToken.length,
        hasDeviceId: Boolean(body.deviceId),
        platform: body.platform ?? 'unknown',
      },
      'Firebase authentication token received',
    );

    if (resolvedIdToken.length < 20) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Valid Firebase ID token is required.',
        {
          idToken: 'Valid Firebase ID token is required.',
        },
      );
    }

    const identity = await verifier(resolvedIdToken);

    const refreshToken = generateRefreshToken();

    const sessionResult = await syncFirebaseUserAndCreateSession(
      pool,
      {
        identity,
        refreshToken,
        sessionExpiresAt: refreshExpiresAt(),
        deviceLabel: body.deviceLabel,
        deviceId: body.deviceId,
        deviceName: body.deviceName,
        platform: body.platform,
        installId: body.installId,
      },
    );

    if (sessionResult.replacedSessionIds.length > 0) {
      await revokeAccessSessionsInRedis(redis, env, sessionResult.replacedSessionIds);
      onSessionsRevoked?.(
        sessionResult.user.id,
        sessionResult.replacedSessionIds,
        'device_replaced',
      );
    }

    const accessToken = await signAccessToken(
      {
        userId: sessionResult.user.id,
        sessionId: sessionResult.sessionId,
      },
      env,
    );

    return {
      accessToken,
      refreshToken,
      expiresInSeconds: env.JWT_ACCESS_TTL_SECONDS,
      sessionId: sessionResult.sessionId,
      isNewUser: sessionResult.isNewUser,
      user: sessionResult.user,
    };
  };

  app.post(
    '/api/v1/auth/firebase',
    { config: authRateLimit },
    handleFirebaseSessionCreate,
  );

  app.post(
    '/api/v1/auth/session',
    { config: authRateLimit },
    handleFirebaseSessionCreate,
  );

  /**
   * Refresh authentication.
   *
   * The refresh token is rotated in PostgreSQL in-place on the stable device session.
   * The old refresh token becomes invalid.
   * Replay revokes ONLY the compromised token family / device session, preserving other devices.
   */
  app.post(
    '/api/v1/auth/refresh',
    { config: authRateLimit },
    async (request) => {
      const body = refreshSessionSchema.parse(request.body);

      const nextRefreshToken = generateRefreshToken();

      let rotated: { userId: string; sessionId: string; role: 'user' | 'moderator' | 'admin' };
      try {
        rotated = await rotateRefreshSession(pool, {
          currentRefreshToken: body.refreshToken,
          nextRefreshToken,
          nextExpiresAt: refreshExpiresAt(),
          deviceName: body.deviceName,
          platform: body.platform,
        });
      } catch (error) {
        const err = error as AppError & { revokedSessionId?: string; userId?: string };
        if (err.revokedSessionId) {
          await revokeAccessSessionsInRedis(redis, env, [err.revokedSessionId]).catch(() => { });
          if (err.userId) {
            onSessionsRevoked?.(
              err.userId,
              [err.revokedSessionId],
              err.code === 'SESSION_EXPIRED' ? 'expired' : 'token_reuse',
            );
          }
        }
        throw error;
      }

      const accessToken = await signAccessToken(
        {
          userId: rotated.userId,
          sessionId: rotated.sessionId,
        },
        env,
      );

      return {
        accessToken,
        refreshToken: nextRefreshToken,
        expiresInSeconds: env.JWT_ACCESS_TTL_SECONDS,
        sessionId: rotated.sessionId,
      };
    },
  );

  /**
   * Logout current device session.
   */
  app.post(
    '/api/v1/auth/logout',
    async (request, reply) => {
      const body = logoutSchema.parse(request.body ?? {});

      if (body.refreshToken) {
        const revoked = await revokeRefreshSession(pool, body.refreshToken);
        if (revoked) {
          await revokeAccessSessionsInRedis(redis, env, [revoked.sessionId]);
          onSessionsRevoked?.(revoked.userId, [revoked.sessionId], 'logout');
        }
      }

      const authHeader = request.headers.authorization;

      if (
        typeof authHeader === 'string' &&
        /^Bearer\s+/i.test(authHeader)
      ) {
        try {
          await requireUserAuth(request);

          const auth = request.authUser;

          if (auth && isUuid(auth.sessionId)) {
            await revokeSessionById(
              pool,
              auth.userId,
              auth.sessionId,
              'logout',
            );

            await revokeAccessSessionsInRedis(
              redis,
              env,
              [auth.sessionId],
              { failOnUnavailable: true },
            );
            onSessionsRevoked?.(auth.userId, [auth.sessionId], 'logout');
          }
        } catch (error) {
          if (
            error instanceof AppError &&
            error.code === 'AUTH_REVOCATION_UNAVAILABLE'
          ) {
            throw error;
          }

          if (!body.refreshToken) {
            throw error;
          }
        }
      }

      return reply.code(204).send();
    },
  );

  /**
   * List active device sessions for the authenticated user.
   */
  app.get(
    '/api/v1/auth/sessions',
    { preHandler: requireUserAuth },
    async (request) => {
      const auth = request.authUser!;

      const sessions = await listActiveSessions(
        pool,
        auth.userId,
        auth.sessionId,
      );

      return { sessions };
    },
  );

  /**
   * Revoke a specific device/session.
   */
  app.delete(
    '/api/v1/auth/sessions/:sessionId',
    { preHandler: requireUserAuth },
    async (request, reply) => {
      const { sessionId } = sessionIdParamSchema.parse(
        request.params,
      );

      const auth = request.authUser!;

      const revoked = await revokeSessionById(
        pool,
        auth.userId,
        sessionId,
        'device_revoked',
      );

      if (!revoked) {
        throw new AppError(
          404,
          'SESSION_NOT_FOUND',
          'Active session not found.',
        );
      }

      await revokeAccessSessionsInRedis(
        redis,
        env,
        [sessionId],
        { failOnUnavailable: true },
      );
      onSessionsRevoked?.(auth.userId, [sessionId], 'device_revoked');

      return reply.code(204).send();
    },
  );

  /**
   * Revoke all sessions for the authenticated user (`POST /api/v1/auth/sessions/revoke-all` & `POST /api/v1/auth/logout-all`).
   */
  const handleRevokeAll = async (request: { authUser?: { userId: string } }) => {
    const auth = request.authUser!;

    const { revokedCount, revokedSessionIds } = await revokeAllUserSessions(
      pool,
      auth.userId,
    );

    await revokeAccessSessionsInRedis(
      redis,
      env,
      revokedSessionIds,
      { failOnUnavailable: true },
    );

    if (revokedSessionIds.length > 0) {
      onSessionsRevoked?.(auth.userId, revokedSessionIds, 'logout_all');
    }

    return { revokedCount };
  };

  app.post(
    '/api/v1/auth/sessions/revoke-all',
    { preHandler: requireUserAuth },
    handleRevokeAll,
  );

  app.post(
    '/api/v1/auth/logout-all',
    { preHandler: requireUserAuth },
    handleRevokeAll,
  );
}
