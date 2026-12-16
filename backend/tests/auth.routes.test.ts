import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { runMigrations } from '../src/database/connection/migrator.js';
import { checkDbHealth } from '../src/database/connection/pool.js';
import {
  createSmsWebhookOtpAdapter,
  verifyFirebasePhoneIdToken,
} from '../src/providers/otp.provider.js';

const TEST_PORT = 55434;

function makeTestEnv(overrides: Record<string, string | undefined> = {}) {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/cadence_auth_test`,
    JWT_ACCESS_SECRET: 'test-access-secret-1234567890',
    JWT_REFRESH_SECRET: 'test-refresh-secret-1234567890',
    OTP_PROVIDER: 'dev',
    OTP_TTL_SECONDS: '300',
    OTP_RESEND_COOLDOWN_SECONDS: '10',
    OTP_MAX_REQUESTS_PER_WINDOW: '3',
    OTP_WINDOW_MINUTES: '15',
    ...overrides,
  });
}

describe('OTP providers & authentication environment rules', () => {
  it('blocks DevOtpAdapter in production and enforces provider secrets', () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://cadence:cadence@localhost:5432/cadence',
        JWT_ACCESS_SECRET: 'prod-access-secret-1234567890',
        JWT_REFRESH_SECRET: 'prod-refresh-secret-1234567890',
        OTP_PROVIDER: 'dev',
      }),
    ).toThrow(/Development OTP adapter cannot be enabled in production/);

    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://cadence:cadence@localhost:5432/cadence',
        JWT_ACCESS_SECRET: 'prod-access-secret-1234567890',
        JWT_REFRESH_SECRET: 'prod-refresh-secret-1234567890',
        OTP_PROVIDER: 'sms',
      }),
    ).toThrow(/SMS_PROVIDER_URL and SMS_PROVIDER_API_KEY are required/);

    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://cadence:cadence@localhost:5432/cadence',
        JWT_ACCESS_SECRET: 'prod-access-secret-1234567890',
        JWT_REFRESH_SECRET: 'prod-refresh-secret-1234567890',
        OTP_PROVIDER: 'firebase',
      }),
    ).toThrow(/FIREBASE_PROJECT_ID is required/);

    const validProdFirebase = parseEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://cadence:cadence@localhost:5432/cadence',
      JWT_ACCESS_SECRET: 'prod-access-secret-1234567890',
      JWT_REFRESH_SECRET: 'prod-refresh-secret-1234567890',
      OTP_PROVIDER: 'firebase',
      FIREBASE_PROJECT_ID: 'cadence-demo-project',
      STORAGE_PROVIDER: 's3',
      S3_ENDPOINT: 'https://s3.us-east-1.amazonaws.com',
      S3_BUCKET: 'cadence-media-prod',
      S3_ACCESS_KEY_ID: 'prod-key-id',
      S3_SECRET_ACCESS_KEY: 'prod-secret-access-key',
    });
    expect(validProdFirebase.OTP_PROVIDER).toBe('firebase');
  });

  it('dispatches SMS webhooks using server secrets and maps provider errors cleanly', async () => {
    const env = makeTestEnv({
      OTP_PROVIDER: 'sms',
      SMS_PROVIDER_URL: 'https://sms.example.test/send',
      SMS_PROVIDER_API_KEY: 'super-secret-sms-key',
      SMS_SENDER_ID: 'CadenceApp',
    });
    const adapter = createSmsWebhookOtpAdapter(env);
    const fakeLogger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
      fatal: vi.fn(),
      trace: vi.fn(),
      silent: vi.fn(),
      child: vi.fn(),
      level: 'silent',
    } as never;

    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, status: 202 });
    vi.stubGlobal('fetch', fetchMock);

    try {
      const dispatch = await adapter.sendOtp({
        phoneNumber: '+919876543210',
        code: '482913',
        expiresInSeconds: 300,
        logger: fakeLogger,
      });
      expect(dispatch).toEqual({ provider: 'sms' });
      expect(fetchMock).toHaveBeenCalledWith(
        'https://sms.example.test/send',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            Authorization: 'Bearer super-secret-sms-key',
          }),
        }),
      );

      fetchMock.mockResolvedValueOnce({ ok: false, status: 500 });
      await expect(
        adapter.sendOtp({
          phoneNumber: '+919876543210',
          code: '482913',
          expiresInSeconds: 300,
          logger: fakeLogger,
        }),
      ).rejects.toMatchObject({ statusCode: 502, code: 'SMS_DELIVERY_FAILED' });

      fetchMock.mockRejectedValueOnce(new Error('network down'));
      await expect(
        adapter.sendOtp({
          phoneNumber: '+919876543210',
          code: '482913',
          expiresInSeconds: 300,
          logger: fakeLogger,
        }),
      ).rejects.toMatchObject({ statusCode: 503, code: 'SMS_DELIVERY_FAILED' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('verifies Firebase RS256 phone ID tokens via JWKS and rejects non-phone tokens', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'firebase-test-key-1';
    jwk.alg = 'RS256';
    jwk.use = 'sig';

    const localJwks = createLocalJWKSet({ keys: [jwk] });
    const projectId = 'cadence-firebase-test';

    const validToken = await new SignJWT({
      phone_number: '+14155550199',
      firebase: { sign_in_provider: 'phone' },
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'firebase-test-key-1' })
      .setIssuer(`https://securetoken.google.com/${projectId}`)
      .setAudience(projectId)
      .setSubject('firebase-uid-123')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);

    const verified = await verifyFirebasePhoneIdToken(validToken, {
      projectId,
      jwks: localJwks,
    });
    expect(verified).toEqual({
      phoneNumber: '+14155550199',
      firebaseUid: 'firebase-uid-123',
    });

    const missingPhoneToken = await new SignJWT({
      firebase: { sign_in_provider: 'google.com' },
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'firebase-test-key-1' })
      .setIssuer(`https://securetoken.google.com/${projectId}`)
      .setAudience(projectId)
      .setSubject('firebase-uid-google')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);

    await expect(
      verifyFirebasePhoneIdToken(missingPhoneToken, { projectId, jwks: localJwks }),
    ).rejects.toMatchObject({ statusCode: 401, code: 'INVALID_FIREBASE_TOKEN' });
  });
});

describe('auth HTTP endpoints integration', () => {
  let embeddedPg: EmbeddedPostgres | null = null;
  let pgDataDir: string | null = null;
  let adminPool: Pool;
  let pool: Pool;
  let testDbName = 'cadence_auth_test';

  beforeAll(async () => {
    const externalUrl = process.env.TEST_DATABASE_URL;
    if (externalUrl) {
      pool = new Pool({ connectionString: externalUrl });
    } else {
      pgDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cadence-auth-test-'));
      embeddedPg = new EmbeddedPostgres({
        databaseDir: pgDataDir,
        user: 'postgres',
        password: 'postgres_test_password',
        port: TEST_PORT,
        persistent: false,
        initdbFlags: ['--encoding=UTF8', '--locale=C'],
        onLog: () => {},
      });
      await embeddedPg.initialise();
      await embeddedPg.start();

      adminPool = new Pool({
        connectionString: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/postgres`,
      });
      testDbName = `cadence_auth_${Date.now()}`;
      await adminPool.query(`CREATE DATABASE ${testDbName}`);

      pool = new Pool({
        connectionString: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/${testDbName}`,
      });
    }

    await runMigrations(pool);
  }, 60_000);

  afterAll(async () => {
    if (pool) await pool.end();
    if (adminPool) {
      await adminPool.query(`DROP DATABASE IF EXISTS ${testDbName}`).catch(() => {});
      await adminPool.end();
    }
    if (embeddedPg) await embeddedPg.stop();
    if (pgDataDir) await fs.rm(pgDataDir, { recursive: true, force: true }).catch(() => {});
  }, 30_000);

  it('handles full OTP lifecycle, rate limits, brute-force lock, refresh rotation & reuse revocation', async () => {
    const env = makeTestEnv();
    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
    });

    try {
      // 1. Rejects invalid E.164 phone numbers
      const invalidPhoneRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/otp/request',
        payload: { phoneNumber: '9876543210' },
      });
      expect(invalidPhoneRes.statusCode).toBe(400);
      expect(invalidPhoneRes.json()).toMatchObject({ code: 'VALIDATION_ERROR' });

      // 2. Requests OTP successfully with dev hint in test mode
      const phoneNumber = '+919800000001';
      const reqRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/otp/request',
        payload: { phoneNumber },
      });
      expect(reqRes.statusCode).toBe(200);
      const reqBody = reqRes.json() as {
        challengeId: string;
        expiresInSeconds: number;
        resendAvailableInSeconds: number;
        provider: string;
        devCodeHint: string;
      };
      expect(reqBody.challengeId).toBeTruthy();
      expect(reqBody.expiresInSeconds).toBe(300);
      expect(reqBody.resendAvailableInSeconds).toBe(10);
      expect(reqBody.provider).toBe('dev');
      expect(reqBody.devCodeHint).toMatch(/^\d{6}$/);

      // 3. Immediate resend triggers 429 RESEND_COOLDOWN with Retry-After header
      const cooldownRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/otp/request',
        payload: { phoneNumber },
      });
      expect(cooldownRes.statusCode).toBe(429);
      expect(Number(cooldownRes.headers['retry-after'])).toBeGreaterThanOrEqual(1);
      expect(cooldownRes.json()).toMatchObject({ code: 'RESEND_COOLDOWN' });

      // 4. Bypass cooldown timestamp in DB to test window limit (max 3 per 15 mins)
      await pool.query(
        `UPDATE auth_otp_challenges SET created_at = NOW() - INTERVAL '2 minutes' WHERE phone_e164 = $1`,
        [phoneNumber],
      );
      const secondReq = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/otp/request',
        payload: { phoneNumber },
      });
      expect(secondReq.statusCode).toBe(200);
      const secondChallenge = secondReq.json() as { challengeId: string; devCodeHint: string };

      await pool.query(
        `UPDATE auth_otp_challenges SET created_at = NOW() - INTERVAL '2 minutes' WHERE phone_e164 = $1`,
        [phoneNumber],
      );
      const thirdReq = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/otp/request',
        payload: { phoneNumber },
      });
      expect(thirdReq.statusCode).toBe(200);
      const thirdChallenge = thirdReq.json() as { challengeId: string; devCodeHint: string };

      await pool.query(
        `UPDATE auth_otp_challenges SET created_at = NOW() - INTERVAL '2 minutes' WHERE phone_e164 = $1`,
        [phoneNumber],
      );
      const rateLimitRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/otp/request',
        payload: { phoneNumber },
      });
      expect(rateLimitRes.statusCode).toBe(429);
      expect(rateLimitRes.json()).toMatchObject({ code: 'RATE_LIMITED' });

      // 5. Brute-force protection locks challenge after 5 bad guesses
      for (let i = 0; i < 5; i++) {
        const wrongCode = secondChallenge.devCodeHint === '000000' ? '111111' : '000000';
        const badVerify = await app.inject({
          method: 'POST',
          url: '/api/v1/auth/otp/verify',
          payload: {
            phoneNumber,
            challengeId: secondChallenge.challengeId,
            code: wrongCode,
          },
        });
        expect(badVerify.statusCode).toBe(401);
        expect(badVerify.json()).toMatchObject({ code: 'INVALID_OTP_CODE' });
      }

      const lockedVerify = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/otp/verify',
        payload: {
          phoneNumber,
          challengeId: secondChallenge.challengeId,
          code: secondChallenge.devCodeHint,
        },
      });
      expect(lockedVerify.statusCode).toBe(429);
      expect(lockedVerify.json()).toMatchObject({ code: 'OTP_ATTEMPTS_EXCEEDED' });

      // 6. Expired OTP challenge is rejected
      await pool.query(
        `UPDATE auth_otp_challenges SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`,
        [reqBody.challengeId],
      );
      const expiredRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/otp/verify',
        payload: {
          phoneNumber,
          challengeId: reqBody.challengeId,
          code: reqBody.devCodeHint,
        },
      });
      expect(expiredRes.statusCode).toBe(400);
      expect(expiredRes.json()).toMatchObject({ code: 'OTP_EXPIRED' });

      // 7. Valid verification creates user, welcome demo coins, and session tokens
      const verifyRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/otp/verify',
        payload: {
          phoneNumber,
          challengeId: thirdChallenge.challengeId,
          code: thirdChallenge.devCodeHint,
          deviceLabel: 'Pixel 8 Emulator',
        },
      });
      expect(verifyRes.statusCode).toBe(200);
      const verified = verifyRes.json() as {
        accessToken: string;
        refreshToken: string;
        isNewUser: boolean;
        user: {
          id: string;
          profileCompleted: boolean;
          coinBalance: number;
          phoneMasked: string;
        };
      };
      expect(verified.isNewUser).toBe(true);
      expect(verified.user.profileCompleted).toBe(false);
      expect(verified.user.coinBalance).toBe(1000);
      expect(verified.accessToken).toBeTruthy();
      expect(verified.refreshToken).toBeTruthy();

      // Reusing consumed OTP fails
      const reusedOtpRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/otp/verify',
        payload: {
          phoneNumber,
          challengeId: thirdChallenge.challengeId,
          code: thirdChallenge.devCodeHint,
        },
      });
      expect(reusedOtpRes.statusCode).toBe(400);
      expect(reusedOtpRes.json()).toMatchObject({ code: 'OTP_ALREADY_USED' });

      // 8. Current user endpoints require auth and update onboarding profile
      const unauthMe = await app.inject({ method: 'GET', url: '/api/v1/users/me' });
      expect(unauthMe.statusCode).toBe(401);

      const meRes = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${verified.accessToken}` },
      });
      expect(meRes.statusCode).toBe(200);
      expect(meRes.json()).toMatchObject({
        id: verified.user.id,
        coinBalance: 1000,
      });

      const patchMe = await app.inject({
        method: 'PATCH',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${verified.accessToken}` },
        payload: {
          displayName: 'Aarav Mehta',
          username: 'aaravm',
          bio: 'Late night acoustic rooms',
        },
      });
      expect(patchMe.statusCode).toBe(200);
      expect(patchMe.json()).toMatchObject({
        displayName: 'Aarav Mehta',
        username: 'aaravm',
        profileCompleted: true,
      });

      // 9. Refresh token rotation and reuse detection
      const refreshRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        payload: { refreshToken: verified.refreshToken },
      });
      expect(refreshRes.statusCode).toBe(200);
      const rotated = refreshRes.json() as { accessToken: string; refreshToken: string };
      expect(rotated.accessToken).toBeTruthy();
      expect(rotated.refreshToken).not.toBe(verified.refreshToken);

      // Replaying old refresh token revokes the user's active sessions
      const replayRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        payload: { refreshToken: verified.refreshToken },
      });
      expect(replayRes.statusCode).toBe(401);
      expect(replayRes.json()).toMatchObject({ code: 'SESSION_REVOKED' });

      const revokedMeRes = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${rotated.accessToken}` },
      });
      expect(revokedMeRes.statusCode).toBe(401);
      expect(revokedMeRes.json()).toMatchObject({ code: 'SESSION_REVOKED' });
    } finally {
      await app.close();
    }
  });

  it('supports Firebase ID token exchange, session listing/revocation, and logout', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'firebase-test-key-2';
    jwk.alg = 'RS256';
    jwk.use = 'sig';
    const localJwks = createLocalJWKSet({ keys: [jwk] });
    const projectId = 'cadence-firebase-integration';

    const env = makeTestEnv({
      OTP_PROVIDER: 'firebase',
      FIREBASE_PROJECT_ID: projectId,
    });

    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: (idToken) =>
        verifyFirebasePhoneIdToken(idToken, { projectId, jwks: localJwks }),
    });

    try {
      const signPhoneToken = (phoneNumber: string, sub: string) =>
        new SignJWT({
          phone_number: phoneNumber,
          firebase: { sign_in_provider: 'phone' },
        })
          .setProtectedHeader({ alg: 'RS256', kid: 'firebase-test-key-2' })
          .setIssuer(`https://securetoken.google.com/${projectId}`)
          .setAudience(projectId)
          .setSubject(sub)
          .setIssuedAt()
          .setExpirationTime('5m')
          .sign(privateKey);

      const idToken = await signPhoneToken('+14155550123', 'fb-user-1');

      // Session 1
      const fbLogin1 = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/firebase',
        payload: { idToken, deviceLabel: 'Pixel 7' },
      });
      expect(fbLogin1.statusCode).toBe(200);
      const s1 = fbLogin1.json() as {
        accessToken: string;
        refreshToken: string;
        isNewUser: boolean;
        user: { id: string; phoneMasked: string };
      };
      expect(s1.isNewUser).toBe(true);

      // Session 2 for same phone user
      const fbLogin2 = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/firebase',
        payload: { idToken, deviceLabel: 'Android Tablet' },
      });
      expect(fbLogin2.statusCode).toBe(200);
      const s2 = fbLogin2.json() as {
        accessToken: string;
        refreshToken: string;
        isNewUser: boolean;
      };
      expect(s2.isNewUser).toBe(false);

      // List active sessions from Session 1
      const listRes = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/sessions',
        headers: { authorization: `Bearer ${s1.accessToken}` },
      });
      expect(listRes.statusCode).toBe(200);
      const { sessions } = listRes.json() as {
        sessions: Array<{ id: string; deviceLabel: string | null; isCurrent: boolean }>;
      };
      expect(sessions).toHaveLength(2);
      expect(sessions.some((item) => item.isCurrent && item.deviceLabel === 'Pixel 7')).toBe(true);
      const tabletSession = sessions.find((item) => !item.isCurrent);
      expect(tabletSession?.deviceLabel).toBe('Android Tablet');

      // Revoke tablet session specifically
      const delRes = await app.inject({
        method: 'DELETE',
        url: `/api/v1/auth/sessions/${tabletSession!.id}`,
        headers: { authorization: `Bearer ${s1.accessToken}` },
      });
      expect(delRes.statusCode).toBe(204);

      const revokedTabletMe = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${s2.accessToken}` },
      });
      expect(revokedTabletMe.statusCode).toBe(401);

      // Logout Session 1
      const logoutRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/logout',
        headers: { authorization: `Bearer ${s1.accessToken}` },
        payload: { refreshToken: s1.refreshToken },
      });
      expect(logoutRes.statusCode).toBe(204);

      const postLogoutMe = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${s1.accessToken}` },
      });
      expect(postLogoutMe.statusCode).toBe(401);

      // Sign in again on two sessions and revoke all
      const fbLogin3 = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/firebase',
        payload: { idToken, deviceLabel: 'Phone A' },
      });
      const fbLogin4 = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/firebase',
        payload: { idToken, deviceLabel: 'Phone B' },
      });
      const s3 = fbLogin3.json() as { accessToken: string };
      const s4 = fbLogin4.json() as { accessToken: string };

      const revokeAllRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/sessions/revoke-all',
        headers: { authorization: `Bearer ${s3.accessToken}` },
      });
      expect(revokeAllRes.statusCode).toBe(200);
      expect(revokeAllRes.json()).toEqual({ revokedCount: 2 });

      const postRevokeAllMe = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${s4.accessToken}` },
      });
      expect(postRevokeAllMe.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });
});
