import type { FastifyRequest } from 'fastify';
import { decodeProtectedHeader } from 'jose';
import type { Pool } from 'pg';
import type { AppEnv } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { validateActiveAccessSession } from '../database/queries/auth.queries.js';
import {
  type FirebaseTokenVerifier,
  resolveOrSyncFirebaseUser,
  verifyFirebaseIdTokenWithAdmin,
} from '../modules/auth/auth.model.js';
import { verifyAccessToken } from '../utils/tokens.js';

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

/**
 * Verifies an Authorization Bearer token via Firebase Admin SDK (`Authorization: Bearer <firebase_id_token>`)
 * and synchronizes/loads the PostgreSQL user record cleanly, while continuing to support internal
 * HS256 session access tokens during session-rotation compatibility checks.
 */
export async function authenticateBearerToken(
  pool: Pool,
  env: AppEnv,
  token: string,
  verifyFirebaseToken?: FirebaseTokenVerifier,
): Promise<AuthenticatedUser> {
  const alg = tryReadJwtAlg(token);
  if (alg === 'HS256') {
    const claims = await verifyAccessToken(token, env);
    const { role } = await validateActiveAccessSession(pool, claims.userId, claims.sessionId);
    return { ...claims, role };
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
  verifyFirebaseToken?: FirebaseTokenVerifier,
) {
  return async function requireUserAuth(request: FastifyRequest): Promise<void> {
    const token = extractBearerToken(request);
    request.authUser = await authenticateBearerToken(pool, env, token, verifyFirebaseToken);
  };
}
