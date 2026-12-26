
import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import { decodeProtectedHeader } from 'jose';
import type { Pool } from 'pg';
import type { AppEnv } from '../config/env.js';
import { AppError, isPgUnavailableError } from '../utils/errors.js';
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
  diag?: { requestId?: string; log?: FastifyBaseLogger },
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

  // 3. Best-effort Redis fast-path; PostgreSQL auth_sessions remains authoritative when Redis is degraded or offline.
  let redisReady = Boolean(redis && redis.enabled && redis.isReady());
  if (!redisReady && redis && redis.enabled) {
    diag?.log?.warn(
      {
        requestId: diag.requestId,
        stage: 'redis_fallback',
        redisRequired: env.REDIS_REQUIRED,
        sessionId: claims.sessionId,
      },
      'Redis unavailable during access token verification; falling back to PostgreSQL session validation',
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
      redisReady = false;
      diag?.log?.warn(
        {
          requestId: diag.requestId,
          stage: 'redis_error_fallback',
          redisRequired: env.REDIS_REQUIRED,
          sessionId: claims.sessionId,
          errorName: error instanceof Error ? error.name : 'RedisError',
        },
        'Redis fast-path lookup failed; falling back to PostgreSQL session validation',
      );
    }
  }

  // 5. Validate authoritative PostgreSQL device session & 30-day inactivity state on cache miss / fallback.
  if (!role) {
    let verified: { role: 'user' | 'moderator' | 'admin'; expiresAtMs: number };
    try {
      verified = await validateActiveAccessSession(
        pool,
        claims.userId,
        claims.sessionId,
        env.JWT_REFRESH_TTL_DAYS,
      );
    } catch (error) {
      if (isPgUnavailableError(error)) {
        diag?.log?.error(
          {
            requestId: diag.requestId,
            stage: 'pg_session_validate_unavailable',
            sessionId: claims.sessionId,
          },
          'PostgreSQL unavailable while validating active session',
        );
        throw new AppError(
          503,
          'DATABASE_UNAVAILABLE',
          'Database service is temporarily unavailable.',
        );
      }
      throw error;
    }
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
    }).catch(() => { });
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
  diag?: { requestId?: string; log?: FastifyBaseLogger },
): Promise<AuthenticatedUser> {
  const alg = tryReadJwtAlg(token);

  if (alg === 'HS256') {
    return authenticateApplicationToken(pool, token, env, redis, requestUrl, diag);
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
    let stage = 'extract_token';
    let outcome = 'success';
    let errorCode: string | undefined;

    try {
      const token = extractBearerToken(request);
      stage = 'verify_bearer_token';
      request.authUser = await authenticateBearerToken(
        pool,
        env,
        redis,
        token,
        verifyFirebaseToken,
        request.url,
        { requestId: request.id, log: request.log },
      );
      stage = 'authenticated';
    } catch (error) {
      outcome = 'failed';
      errorCode =
        error instanceof AppError
          ? error.code
          : isPgUnavailableError(error)
            ? 'DATABASE_UNAVAILABLE'
            : error instanceof Error
              ? error.name
              : 'AUTH_ERROR';
      throw error;
    } finally {
      request.log.info(
        {
          requestId: request.id,
          method: request.method,
          url: request.url,
          stage,
          outcome,
          ...(errorCode ? { errorCode } : {}),
          authDurationMs: Number((performance.now() - start).toFixed(2)),
        },
        'AUTH PERFORMANCE',
      );
    }
  };
}
