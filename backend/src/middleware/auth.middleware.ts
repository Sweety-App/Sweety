
import type { FastifyRequest } from 'fastify';
import { decodeProtectedHeader } from 'jose';
import type { Pool } from 'pg';
import type { AppEnv } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import {
  type FirebaseTokenVerifier,
  resolveOrSyncFirebaseUser,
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

async function authenticateApplicationToken(
  token: string,
  env: AppEnv,
  redis: RedisProvider,
): Promise<AuthenticatedUser> {
  // 1. Verify JWT signature, issuer, audience and expiry.
  const claims = await verifyAccessToken(token, env);

  // 2. Redis is required for revocation checks.
  if (!redis.enabled || !redis.isReady()) {
    throw new AppError(
      503,
      'AUTH_REVOCATION_UNAVAILABLE',
      'Authentication service is temporarily unavailable.',
    );
  }

  // 3. Validate JWT ID.
  if (!claims.jti) {
    throw new AppError(
      401,
      'INVALID_TOKEN',
      'Access token is missing its token ID.',
    );
  }

  // 4. Check access-token and complete-session revocation.
  const prefix = redis.keyPrefix.replace(/:+$/, '');

  const accessRevokedKey =
    `${prefix}:auth:revoked-access:${claims.jti}`;

  const sessionRevokedKey =
    `${prefix}:auth:revoked-session:${claims.sessionId}`;

  const [accessRevoked, sessionRevoked] = await Promise.all([
    redis.get(accessRevokedKey),
    redis.get(sessionRevokedKey),
  ]);

  if (accessRevoked !== null || sessionRevoked !== null) {
    throw new AppError(
      401,
      'SESSION_REVOKED',
      'Session is no longer active.',
    );
  }

  // 5. Return authenticated identity.
  return {
    userId: claims.userId,
    sessionId: claims.sessionId,
  };
}

export async function authenticateBearerToken(
  pool: Pool,
  env: AppEnv,
  redis: RedisProvider,
  token: string,
  verifyFirebaseToken?: FirebaseTokenVerifier,
): Promise<AuthenticatedUser> {
  const alg = tryReadJwtAlg(token);

  if (alg === 'HS256') {
    return authenticateApplicationToken(token, env, redis);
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
  redis: RedisProvider,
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
