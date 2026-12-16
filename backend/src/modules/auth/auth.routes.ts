import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import {
  firebaseAuthSchema,
  logoutSchema,
  refreshSessionSchema,
  requestOtpSchema,
  verifyOtpSchema,
} from '../../types/contracts.js';
import type { AppEnv } from '../../config/env.js';
import { AppError } from '../../utils/errors.js';
import { createRequireUserAuth } from '../../middleware/auth.middleware.js';
import {
  createOtpChallenge,
  enforceOtpRequestLimits,
  listActiveSessions,
  revokeAllUserSessions,
  revokeRefreshSession,
  revokeSessionById,
  rotateRefreshSession,
  verifyFirebasePhoneAndCreateSession,
  verifyOtpChallengeAndCreateSession,
} from '../../database/queries/auth.queries.js';
import {
  type OtpDeliveryAdapter,
  verifyFirebasePhoneIdToken,
} from '../../providers/otp.provider.js';
import { generateOtpCode, generateRefreshToken, signAccessToken } from '../../utils/tokens.js';

export interface AuthRoutesDeps {
  pool: Pool;
  env: AppEnv;
  otpAdapter: OtpDeliveryAdapter;
  verifyFirebaseToken?: (idToken: string) => Promise<{ phoneNumber: string; firebaseUid: string }>;
}

const sessionIdParamSchema = z.object({
  sessionId: z.string().uuid('Invalid session ID.'),
});

export function registerAuthRoutes(app: FastifyInstance, deps: AuthRoutesDeps): void {
  const { pool, env, otpAdapter } = deps;
  const requireUserAuth = createRequireUserAuth(pool, env);

  const refreshExpiresAt = () => new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 86_400_000);

  const authRateLimit =
    env.NODE_ENV === 'test'
      ? undefined
      : {
        rateLimit: {
          max: 15,
          timeWindow: '1 minute',
        },
      };

  app.post('/api/v1/auth/otp/request', { config: authRateLimit }, async (request) => {
    const body = requestOtpSchema.parse(request.body);

    await enforceOtpRequestLimits(pool, {
      phoneE164: body.phoneNumber,
      cooldownSeconds: env.OTP_RESEND_COOLDOWN_SECONDS,
      windowMinutes: env.OTP_WINDOW_MINUTES,
      maxPerWindow: env.OTP_MAX_REQUESTS_PER_WINDOW,
    });

    const code = generateOtpCode();
    const dispatch = await otpAdapter.sendOtp({
      phoneNumber: body.phoneNumber,
      code,
      expiresInSeconds: env.OTP_TTL_SECONDS,
      recaptchaToken: body.recaptchaToken,
      logger: request.log,
    });

    const expiresAt = new Date(Date.now() + env.OTP_TTL_SECONDS * 1000);
    const { challengeId } = await createOtpChallenge(pool, {
      phoneE164: body.phoneNumber,
      code,
      expiresAt,
      externalSessionInfo: dispatch.externalSessionInfo,
    });

    return {
      challengeId,
      expiresInSeconds: env.OTP_TTL_SECONDS,
      resendAvailableInSeconds: env.OTP_RESEND_COOLDOWN_SECONDS,
      provider: dispatch.provider,
      ...(env.NODE_ENV !== 'production' && dispatch.devCodeHint
        ? { devCodeHint: dispatch.devCodeHint }
        : {}),
    };
  });

  app.post('/api/v1/auth/otp/verify', { config: authRateLimit }, async (request) => {
    const body = verifyOtpSchema.parse(request.body);
    const refreshToken = generateRefreshToken();

    const sessionResult = await verifyOtpChallengeAndCreateSession(pool, {
      phoneNumber: body.phoneNumber,
      challengeId: body.challengeId,
      code: body.code,
      refreshToken,
      sessionExpiresAt: refreshExpiresAt(),
      deviceLabel: body.deviceLabel,
      verifyExternalSession: otpAdapter.verifyRemoteOtp
        ? (sessionInfo, code) => otpAdapter.verifyRemoteOtp!({ sessionInfo, code })
        : undefined,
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

  app.post('/api/v1/auth/firebase', { config: authRateLimit }, async (request) => {
    const body = firebaseAuthSchema.parse(request.body);

    const verifier =
      deps.verifyFirebaseToken ??
      otpAdapter.verifyFirebaseIdToken ??
      (env.FIREBASE_PROJECT_ID
        ? (token: string) =>
          verifyFirebasePhoneIdToken(token, { projectId: env.FIREBASE_PROJECT_ID! })
        : null);

    if (!verifier) {
      throw new AppError(
        503,
        'FIREBASE_NOT_CONFIGURED',
        'Firebase authentication is not configured on the server.',
      );
    }

    const verified = await verifier(body.idToken);
    const refreshToken = generateRefreshToken();

    const sessionResult = await verifyFirebasePhoneAndCreateSession(pool, {
      phoneNumber: verified.phoneNumber,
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
