
import type { FastifyRequest } from 'fastify';
import { decodeProtectedHeader } from 'jose';
import type { Pool } from 'pg';
import type { AppEnv } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import {
  type FirebaseTokenVerifier,
  getSessionActiveCacheKey,
  getSessionRevocationKey,
  resolveOrSyncFirebaseUser,
  touchSessionActivityThrottled,
  validateActiveAccessSession,
  verifyFirebaseIdTokenWithAdmin,
} from '../modules/auth/auth.model.js';
import { verifyAccessToken } from '../utils/tokens.js';
import { type RedisProvider } from '../providers/redis.provider.js';

export interface AuthenticatedUser {
  userId: string;
  sessionId: string;
  firebaseUid?: string | null;
  authProvider?: string;
  role?: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthenticatedUser;
  }
}

export function extractBearerToken(request: FastifyRequest): string {
  const header = request.headers.authorization;

  if (!header) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required.');
  }

  const match = header.trim().match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim();

  if (!token) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required.');
  }

  return token;
}

function tryReadJwtAlg(token: string): string | null {
  try {
    const header = decodeProtectedHeader(token);
    return typeof header.alg === 'string' ? header.alg : null;
  } catch {
    return null;
  }
}

interface CachedSessionValidation {
  userId: string;
  role: string;
  expiresAtMs: number;
}

async function authenticateApplicationToken(
  pool: Pool,
  token: string,
  env: AppEnv,
  redis?: RedisProvider,
  requestUrl?: string,
): Promise<AuthenticatedUser> {
  // 1. Verify JWT signature, issuer, audience and expiry.
  const claims = await verifyAccessToken(token, env);

  // 2. Validate JWT ID.
  if (!claims.jti) {
    throw new AppError(
      401,
      'INVALID_TOKEN',
      'Access token is missing its token ID.',
    );
  }

  // 3. Enforce strict Redis readiness only when configured as required.
  let redisReady = Boolean(redis && redis.enabled && redis.isReady());
  if (env.REDIS_REQUIRED && !redisReady) {
    throw new AppError(
      503,
      'AUTH_REVOCATION_UNAVAILABLE',
      'Authentication service is temporarily unavailable.',
    );
  }

  // 4. Fast-path revocation + cached active-session lookup in Redis when available.
  let role: string | undefined;
  if (redisReady && redis) {
    const prefix = redis.keyPrefix.replace(/:+$/, '');
    const accessRevokedKey = `${prefix}:auth:revoked-access:${claims.jti}`;
    const sessionRevokedKey = getSessionRevocationKey(redis, claims.sessionId);
    const activeCacheKey = getSessionActiveCacheKey(redis, claims.sessionId);

    try {
      const [accessRevoked, sessionRevoked, cachedActiveRaw] = await Promise.all([
        redis.get(accessRevokedKey),
        redis.get(sessionRevokedKey),
        redis.get(activeCacheKey),
      ]);

      if (accessRevoked !== null || sessionRevoked !== null) {
        throw new AppError(
          401,
          'SESSION_REVOKED',
          'Session is no longer active.',
        );
      }

      if (cachedActiveRaw) {
        try {
          const parsed = JSON.parse(cachedActiveRaw) as Partial<CachedSessionValidation>;
          if (
            parsed.userId === claims.userId &&
            typeof parsed.role === 'string' &&
            typeof parsed.expiresAtMs === 'number' &&
            parsed.expiresAtMs > Date.now()
          ) {
            role = parsed.role;
          }
        } catch {
          // Ignore corrupted cache entry and verify against PostgreSQL.
        }
      }
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      if (env.REDIS_REQUIRED) {
        throw new AppError(
          503,
          'AUTH_REVOCATION_UNAVAILABLE',
          'Authentication service is temporarily unavailable.',
        );
      }
      redisReady = false;
    }
  }

  // 5. Validate authoritative PostgreSQL device session & 30-day inactivity state on cache miss / fallback.
  if (!role) {
    const verified = await validateActiveAccessSession(
      pool,
      claims.userId,
      claims.sessionId,
      env.JWT_REFRESH_TTL_DAYS,
    );
    role = verified.role;

    if (redisReady && redis) {
      const remainingSeconds = Math.floor((verified.expiresAtMs - Date.now()) / 1000);
      const cacheTtl = Math.min(60, Math.max(1, remainingSeconds));
      const payload: CachedSessionValidation = {
        userId: claims.userId,
        role: verified.role,
        expiresAtMs: verified.expiresAtMs,
      };
      await redis
        .setEx(getSessionActiveCacheKey(redis, claims.sessionId), JSON.stringify(payload), cacheTtl)
        .catch(() => { });
    }
  }

  // 6. Throttled sliding activity update (max once per 5 minutes per device session).
  const skipTouch =
    requestUrl?.startsWith('/health') ||
    requestUrl?.startsWith('/api/v1/health') ||
    requestUrl?.startsWith('/api/v1/auth/logout');
  if (!skipTouch) {
    void touchSessionActivityThrottled(pool, redis, {
      userId: claims.userId,
      sessionId: claims.sessionId,
      refreshTtlDays: env.JWT_REFRESH_TTL_DAYS,
    });
  }

  // 7. Return authenticated identity.
  return {
    userId: claims.userId,
    sessionId: claims.sessionId,
    role,
  };
}

export async function authenticateBearerToken(
  pool: Pool,
  env: AppEnv,
  redis: RedisProvider | undefined,
  token: string,
  verifyFirebaseToken?: FirebaseTokenVerifier,
  requestUrl?: string,
): Promise<AuthenticatedUser> {
  const alg = tryReadJwtAlg(token);

  if (alg === 'HS256') {
    return authenticateApplicationToken(pool, token, env, redis, requestUrl);
  }

  const verifier: FirebaseTokenVerifier =
    verifyFirebaseToken ?? ((idToken) => verifyFirebaseIdTokenWithAdmin(idToken, env));

  const identity = await verifier(token);
  const { user } = await resolveOrSyncFirebaseUser(pool, identity);

  return {
    userId: user.id,
    sessionId: `firebase:${identity.firebaseUid}`,
    firebaseUid: identity.firebaseUid,
    authProvider: identity.provider,
    role: user.role,
  };
}

export function createRequireUserAuth(
  pool: Pool,
  env: AppEnv,
  redis?: RedisProvider,
  verifyFirebaseToken?: FirebaseTokenVerifier,
) {
  return async function requireUserAuth(
    request: FastifyRequest,
  ): Promise<void> {
    const start = performance.now();

    try {
      const token = extractBearerToken(request);

      request.authUser = await authenticateBearerToken(
        pool,
        env,
        redis,
        token,
        verifyFirebaseToken,
        request.url,
      );
    } finally {
      request.log.info(
        {
          method: request.method,
          url: request.url,
          authDurationMs: Number((performance.now() - start).toFixed(2)),
        },
        'AUTH PERFORMANCE',
      );
    }
  };
}
