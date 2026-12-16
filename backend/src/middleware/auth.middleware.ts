import type { FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import type { AppEnv } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { validateActiveAccessSession } from '../database/queries/auth.queries.js';
import { verifyAccessToken } from '../utils/tokens.js';

export interface AuthenticatedUser {
  userId: string;
  sessionId: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthenticatedUser;
  }
}

export function extractBearerToken(request: FastifyRequest): string {
  const header = request.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required.');
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required.');
  }
  return token;
}

export function createRequireUserAuth(pool: Pool, env: AppEnv) {
  return async function requireUserAuth(request: FastifyRequest): Promise<void> {
    const token = extractBearerToken(request);
    const claims = await verifyAccessToken(token, env);
    await validateActiveAccessSession(pool, claims.userId, claims.sessionId);
    request.authUser = claims;
  };
}
