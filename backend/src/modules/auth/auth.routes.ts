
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
  redis: RedisProvider;
  verifyFirebaseToken?: FirebaseTokenVerifier;
}

const sessionIdParamSchema = z.object({
  sessionId: z.string().uuid('Invalid session ID.'),
});

/**
 * Access tokens are valid for 15 minutes.
 *
 * Redis revocation entries only need to live until the corresponding
 * access tokens expire.
 */
const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;

function getSessionRevocationKey(
  redis: RedisProvider,
  sessionId: string,
): string {
  const prefix = redis.keyPrefix.replace(/:+$/, '');

  return `${prefix}:auth:revoked-session:${sessionId}`;
}

/**
 * Redis is required for immediate access-token revocation.
 * Fail closed if Redis is unavailable.
 */
async function revokeAccessSession(
  redis: RedisProvider,
  sessionId: string,
): Promise<void> {
  if (!redis.enabled || !redis.isReady()) {
    throw new AppError(
      503,
      'AUTH_REVOCATION_UNAVAILABLE',
      'Authentication service is temporarily unavailable.',
    );
  }

  try {
    await redis.setEx(
      getSessionRevocationKey(redis, sessionId),
      '1',
      ACCESS_TOKEN_TTL_SECONDS,
    );
  } catch {
    throw new AppError(
      503,
      'AUTH_REVOCATION_UNAVAILABLE',
      'Unable to revoke the active access session.',
    );
  }
}

export function registerAuthRoutes(
  app: FastifyInstance,
  deps: AuthRoutesDeps,
): void {
  const { pool, env, redis } = deps;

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
   * Initial authentication.
   *
   * Firebase verifies the user's identity.
   * PostgreSQL creates the refresh-token session.
   * The backend issues its own access JWT.
   */
  app.post(
    '/api/v1/auth/firebase',
    { config: authRateLimit },
    async (request) => {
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
        },
      );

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
        isNewUser: sessionResult.isNewUser,
        user: sessionResult.user,
      };
    },
  );

  /**
   * Refresh authentication.
   *
   * The refresh token is rotated in PostgreSQL.
   * The old refresh token becomes invalid.
   * A new access JWT and refresh token are returned.
   */
  app.post(
    '/api/v1/auth/refresh',
    { config: authRateLimit },
    async (request) => {
      const body = refreshSessionSchema.parse(request.body);

      const nextRefreshToken = generateRefreshToken();

      const rotated = await rotateRefreshSession(pool, {
        currentRefreshToken: body.refreshToken,
        nextRefreshToken,
        nextExpiresAt: refreshExpiresAt(),
      });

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
      };
    },
  );

  /**
   * Logout.
   *
   * 1. Revoke refresh token in PostgreSQL.
   * 2. Validate the current access JWT.
   * 3. Revoke its session in PostgreSQL.
   * 4. Add the session revocation key to Redis.
   */
  app.post(
    '/api/v1/auth/logout',
    async (request, reply) => {
      const body = logoutSchema.parse(request.body ?? {});

      if (body.refreshToken) {
        await revokeRefreshSession(pool, body.refreshToken);
      }

      const authHeader = request.headers.authorization;

      if (
        typeof authHeader === 'string' &&
        /^Bearer\s+/i.test(authHeader)
      ) {
        try {
          await requireUserAuth(request);

          const auth = request.authUser;

          if (auth) {
            await revokeSessionById(
              pool,
              auth.userId,
              auth.sessionId,
            );

            await revokeAccessSession(
              redis,
              auth.sessionId,
            );
          }
        } catch (error) {
          // An expired or invalid access token should not prevent
          // logout when the refresh token has already been revoked.
          //
          // Do not swallow Redis failures after a valid session
          // has been authenticated.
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
   * List active sessions for the authenticated user.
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
   *
   * PostgreSQL revokes its refresh token.
   * Redis immediately blocks access JWTs belonging to that session.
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
      );

      if (!revoked) {
        throw new AppError(
          404,
          'SESSION_NOT_FOUND',
          'Active session not found.',
        );
      }

      await revokeAccessSession(redis, sessionId);

      return reply.code(204).send();
    },
  );

  /**
   * Revoke all sessions for the authenticated user.
   *
   * We first retrieve active session IDs so Redis can revoke
   * every corresponding access-token session.
   */
  app.post(
    '/api/v1/auth/sessions/revoke-all',
    { preHandler: requireUserAuth },
    async (request) => {
      const auth = request.authUser!;

      const activeSessions = await listActiveSessions(
        pool,
        auth.userId,
        auth.sessionId,
      );

      const revokedCount = await revokeAllUserSessions(
        pool,
        auth.userId,
      );

      if (activeSessions.length > 0) {
        await Promise.all(
          activeSessions.map((session) =>
            revokeAccessSession(redis, session.id),
          ),
        );
      }

      return { revokedCount };
    },
  );
}
