import type { FastifyInstance } from 'fastify';
import { type App, cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { createRequireUserAuth } from '../../middleware/auth.middleware.js';
import { AppError } from '../../utils/errors.js';
import { generateRefreshToken, signAccessToken } from '../../utils/tokens.js';
import {
  type AuthProvider,
  type VerifiedFirebaseIdentity,
  firebaseAuthSchema,
  listActiveSessions,
  logoutSchema,
  refreshSessionSchema,
  revokeAllUserSessions,
  revokeRefreshSession,
  revokeSessionById,
  rotateRefreshSession,
  syncFirebaseUserAndCreateSession,
} from './auth.model.js';

export type FirebaseTokenVerifier = (idToken: string) => Promise<VerifiedFirebaseIdentity>;

export interface AuthRoutesDeps {
  pool: Pool;
  env: AppEnv;
  verifyFirebaseToken?: FirebaseTokenVerifier;
}

const sessionIdParamSchema = z.object({
  sessionId: z.string().uuid('Invalid session ID.'),
});

function mapFirebaseSignInProvider(rawProvider: unknown): AuthProvider {
  if (rawProvider === 'password') return 'password';
  if (rawProvider === 'google.com') return 'google';
  if (rawProvider === 'facebook.com') return 'facebook';
  throw new AppError(
    401,
    'UNSUPPORTED_AUTH_PROVIDER',
    'Only Email/Password, Google Sign-In, and Facebook Sign-In are supported.',
  );
}

function getOrInitializeFirebaseAdminApp(env: AppEnv): App {
  if (!env.FIREBASE_PROJECT_ID) {
    throw new AppError(
      503,
      'FIREBASE_NOT_CONFIGURED',
      'Firebase authentication is not configured on the server.',
    );
  }

  const appName = `sweety-firebase-admin:${env.FIREBASE_PROJECT_ID}`;
  const existing = getApps().find((app) => app.name === appName);
  if (existing) return existing;

  const hasServiceAccount = Boolean(env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY);
  return initializeApp(
    hasServiceAccount
      ? {
          projectId: env.FIREBASE_PROJECT_ID,
          credential: cert({
            projectId: env.FIREBASE_PROJECT_ID,
            clientEmail: env.FIREBASE_CLIENT_EMAIL!,
            privateKey: env.FIREBASE_PRIVATE_KEY!.replace(/\\n/g, '\n'),
          }),
        }
      : {
          projectId: env.FIREBASE_PROJECT_ID,
        },
    appName,
  );
}

export async function verifyFirebaseIdTokenWithAdmin(
  idToken: string,
  env: AppEnv,
): Promise<VerifiedFirebaseIdentity> {
  const adminApp = getOrInitializeFirebaseAdminApp(env);
  try {
    const decoded = await getAuth(adminApp).verifyIdToken(idToken, true);
    const provider = mapFirebaseSignInProvider(decoded.firebase?.sign_in_provider);

    if (!decoded.uid) {
      throw new AppError(401, 'INVALID_FIREBASE_TOKEN', 'Firebase token missing subject UID.');
    }

    return {
      firebaseUid: decoded.uid,
      email: typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : null,
      emailVerified: Boolean(decoded.email_verified),
      provider,
      displayName: typeof decoded.name === 'string' ? decoded.name : null,
      photoUrl: typeof decoded.picture === 'string' ? decoded.picture : null,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    const errCode =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code ?? '')
        : '';
    if (errCode === 'auth/id-token-expired') {
      throw new AppError(401, 'TOKEN_EXPIRED', 'Firebase session token has expired.');
    }
    if (errCode === 'auth/id-token-revoked') {
      throw new AppError(401, 'SESSION_REVOKED', 'Firebase session has been revoked.');
    }
    throw new AppError(401, 'INVALID_FIREBASE_TOKEN', 'Invalid or expired Firebase ID token.');
  }
}

export function registerAuthRoutes(app: FastifyInstance, deps: AuthRoutesDeps): void {
  const { pool, env } = deps;
  const requireUserAuth = createRequireUserAuth(pool, env);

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

  app.post('/api/v1/auth/firebase', { config: authRateLimit }, async (request) => {
    const body = firebaseAuthSchema.parse(request.body);
    const identity = await verifier(body.idToken);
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
