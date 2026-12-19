import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { runMigrations } from '../src/database/connection/migrator.js';
import { checkDbHealth } from '../src/database/connection/pool.js';
import { type VerifiedFirebaseIdentity } from '../src/modules/auth/auth.model.js';
import { verifyFirebaseIdTokenWithAdmin } from '../src/modules/auth/auth.routes.js';
import { AppError } from '../src/utils/errors.js';

const { mockAdminVerifyIdToken } = vi.hoisted(() => ({
  mockAdminVerifyIdToken: vi.fn(),
}));

vi.mock('firebase-admin/auth', () => ({
  getAuth: () => ({
    verifyIdToken: mockAdminVerifyIdToken,
  }),
}));

const TEST_PORT = 55434;

function makeTestEnv(overrides: Record<string, string | undefined> = {}) {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/cadence_auth_test`,
    JWT_ACCESS_SECRET: 'test-access-secret-1234567890',
    JWT_REFRESH_SECRET: 'test-refresh-secret-1234567890',
    FIREBASE_PROJECT_ID: 'cadence-firebase-test',
    ...overrides,
  });
}

describe('Firebase authentication environment & Admin SDK token verification', () => {
  beforeEach(() => {
    mockAdminVerifyIdToken.mockReset();
  });

  it('requires FIREBASE_PROJECT_ID and paired service-account fields in production', () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://cadence:cadence@localhost:5432/cadence',
        JWT_ACCESS_SECRET: 'prod-access-secret-1234567890',
        JWT_REFRESH_SECRET: 'prod-refresh-secret-1234567890',
        STORAGE_PROVIDER: 's3',
        S3_ENDPOINT: 'https://s3.us-east-1.amazonaws.com',
        S3_BUCKET: 'cadence-media-prod',
        S3_ACCESS_KEY_ID: 'prod-key-id',
        S3_SECRET_ACCESS_KEY: 'prod-secret-access-key',
      }),
    ).toThrow(/FIREBASE_PROJECT_ID is required in production/);

    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://cadence:cadence@localhost:5432/cadence',
        JWT_ACCESS_SECRET: 'prod-access-secret-1234567890',
        JWT_REFRESH_SECRET: 'prod-refresh-secret-1234567890',
        FIREBASE_PROJECT_ID: 'cadence-demo-project',
        FIREBASE_CLIENT_EMAIL: 'firebase-admin@cadence-demo-project.iam.gserviceaccount.com',
        STORAGE_PROVIDER: 's3',
        S3_ENDPOINT: 'https://s3.us-east-1.amazonaws.com',
        S3_BUCKET: 'cadence-media-prod',
        S3_ACCESS_KEY_ID: 'prod-key-id',
        S3_SECRET_ACCESS_KEY: 'prod-secret-access-key',
      }),
    ).toThrow(/Provide both FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY together/);

    const validProd = parseEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://cadence:cadence@localhost:5432/cadence',
      JWT_ACCESS_SECRET: 'prod-access-secret-1234567890',
      JWT_REFRESH_SECRET: 'prod-refresh-secret-1234567890',
      FIREBASE_PROJECT_ID: 'cadence-demo-project',
      STORAGE_PROVIDER: 's3',
      S3_ENDPOINT: 'https://s3.us-east-1.amazonaws.com',
      S3_BUCKET: 'cadence-media-prod',
      S3_ACCESS_KEY_ID: 'prod-key-id',
      S3_SECRET_ACCESS_KEY: 'prod-secret-access-key',
    });
    expect(validProd.FIREBASE_PROJECT_ID).toBe('cadence-demo-project');
  });

  it('verifies Firebase ID tokens via Firebase Admin SDK and restricts sign-in providers', async () => {
    const envMissingProject = makeTestEnv({ FIREBASE_PROJECT_ID: undefined });
    await expect(verifyFirebaseIdTokenWithAdmin('token-12345678901234567890', envMissingProject)).rejects.toMatchObject({
      statusCode: 503,
      code: 'FIREBASE_NOT_CONFIGURED',
    });

    const env = makeTestEnv();

    mockAdminVerifyIdToken.mockResolvedValueOnce({
      uid: 'fb_uid_google_1',
      email: 'Maya.Google@Example.COM ',
      email_verified: true,
      name: 'Maya Google',
      picture: 'https://lh3.googleusercontent.com/a/photo',
      firebase: { sign_in_provider: 'google.com' },
    });
    const googleIdentity = await verifyFirebaseIdTokenWithAdmin('valid-google-id-token-12345', env);
    expect(mockAdminVerifyIdToken).toHaveBeenCalledWith('valid-google-id-token-12345', true);
    expect(googleIdentity).toEqual({
      firebaseUid: 'fb_uid_google_1',
      email: 'maya.google@example.com',
      emailVerified: true,
      provider: 'google',
      displayName: 'Maya Google',
      photoUrl: 'https://lh3.googleusercontent.com/a/photo',
    });

    mockAdminVerifyIdToken.mockResolvedValueOnce({
      uid: 'fb_uid_fb_1',
      email: 'arjun.fb@example.com',
      email_verified: true,
      name: 'Arjun FB',
      firebase: { sign_in_provider: 'facebook.com' },
    });
    await expect(
      verifyFirebaseIdTokenWithAdmin('valid-fb-id-token-123456', env),
    ).rejects.toMatchObject({
      code: 'UNSUPPORTED_AUTH_PROVIDER',
      statusCode: 401,
    });

    mockAdminVerifyIdToken.mockResolvedValueOnce({
      uid: 'fb_uid_phone_disallowed',
      phone_number: '+14155550199',
      firebase: { sign_in_provider: 'phone' },
    });
    await expect(
      verifyFirebaseIdTokenWithAdmin('phone-provider-token-12345', env),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: 'UNSUPPORTED_AUTH_PROVIDER',
    });

    mockAdminVerifyIdToken.mockResolvedValueOnce({
      uid: 'fb_uid_missing_provider',
      email: 'noprovider@tweo.app',
    });
    await expect(
      verifyFirebaseIdTokenWithAdmin('missing-provider-token-12345', env),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: 'MISSING_AUTH_PROVIDER',
    });

    mockAdminVerifyIdToken.mockRejectedValueOnce({ code: 'auth/id-token-expired' });
    await expect(verifyFirebaseIdTokenWithAdmin('expired-id-token-123456', env)).rejects.toMatchObject({
      statusCode: 401,
      code: 'TOKEN_EXPIRED',
    });

    mockAdminVerifyIdToken.mockRejectedValueOnce({ code: 'auth/id-token-revoked' });
    await expect(verifyFirebaseIdTokenWithAdmin('revoked-id-token-123456', env)).rejects.toMatchObject({
      statusCode: 401,
      code: 'SESSION_REVOKED',
    });

    mockAdminVerifyIdToken.mockRejectedValueOnce(new Error('Malformed JWT signature'));
    await expect(verifyFirebaseIdTokenWithAdmin('bad-signature-token-123456', env)).rejects.toMatchObject({
      statusCode: 401,
      code: 'INVALID_FIREBASE_TOKEN',
    });
  });
});

describe('Firebase authentication HTTP & PostgreSQL sync integration', () => {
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
        onLog: () => { },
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
      await adminPool.query(`DROP DATABASE IF EXISTS ${testDbName}`).catch(() => { });
      await adminPool.end();
    }
    if (embeddedPg) await embeddedPg.stop();
    if (pgDataDir) await fs.rm(pgDataDir, { recursive: true, force: true }).catch(() => { });
  }, 30_000);

  beforeEach(() => {
    mockAdminVerifyIdToken.mockReset();
  });

  it('removes legacy OTP endpoints and enforces passwordless PostgreSQL backup columns', async () => {
    const env = makeTestEnv();
    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
    });

    try {
      const legacyOtpReq = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/otp/request',
        payload: { phoneNumber: '+919800000001' },
      });
      expect(legacyOtpReq.statusCode).toBe(404);

      const legacyOtpVerify = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/otp/verify',
        payload: { phoneNumber: '+919800000001', challengeId: 'x', code: '123456' },
      });
      expect(legacyOtpVerify.statusCode).toBe(404);

      // Verify PostgreSQL schema never stores user passwords or Firebase refresh tokens
      const columnsRes = await pool.query<{ column_name: string }>(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'users'`,
      );
      const userColumns = columnsRes.rows.map((row) => row.column_name);
      expect(userColumns).toContain('firebase_uid');
      expect(userColumns).toContain('email');
      expect(userColumns).toContain('email_verified');
      expect(userColumns).toContain('auth_provider');
      expect(userColumns).not.toContain('password');
      expect(userColumns).not.toContain('password_hash');
      expect(userColumns).not.toContain('firebase_refresh_token');
    } finally {
      await app.close();
    }
  });

  it('handles email verification gate, PG sync, refresh rotation, reuse revocation, sessions, and logout', async () => {
    const env = makeTestEnv();
    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
    });

    try {
      // 1. Unauthenticated /users/me is rejected
      const unauthMe = await app.inject({ method: 'GET', url: '/api/v1/users/me' });
      expect(unauthMe.statusCode).toBe(401);

      // 2. Rejects malformed or empty Firebase payload
      const invalidBody = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/firebase',
        payload: { idToken: 'short' },
      });
      expect(invalidBody.statusCode).toBe(400);

      // 3. Rejects Email/Password user whose email is NOT verified (including with tampered client flags)
      mockAdminVerifyIdToken.mockResolvedValueOnce({
        uid: 'fb_email_unverified_1',
        email: 'unverified@cadence.app',
        email_verified: false,
        name: 'Pending User',
        firebase: { sign_in_provider: 'password' },
      });
      const unverifiedRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/firebase',
        payload: { idToken: 'firebase-token-unverified-0001' },
      });
      expect(unverifiedRes.statusCode).toBe(403);
      expect(unverifiedRes.json()).toMatchObject({ code: 'EMAIL_NOT_VERIFIED' });

      const tamperedBypassRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/firebase',
        payload: {
          idToken: 'firebase-token-unverified-0001',
          emailVerified: true,
          phoneVerified: true,
          provider: 'google',
          userId: '00000000-0000-4000-8000-000000000001',
        },
      });
      expect(tamperedBypassRes.statusCode).toBe(400);
      expect(tamperedBypassRes.json()).toMatchObject({ code: 'VALIDATION_ERROR' });

      // Ensure no PostgreSQL user row was created for unverified login
      const checkUnverifiedRow = await pool.query(
        `SELECT id FROM users WHERE firebase_uid = 'fb_email_unverified_1'`,
      );
      expect(checkUnverifiedRow.rows).toHaveLength(0);

      // 3b. Rejects expired, invalid, phone, and missing-provider Firebase tokens over HTTP
      mockAdminVerifyIdToken.mockRejectedValueOnce({ code: 'auth/id-token-expired' });
      const expiredHttpRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/firebase',
        payload: { idToken: 'firebase-expired-token-0001' },
      });
      expect(expiredHttpRes.statusCode).toBe(401);
      expect(expiredHttpRes.json()).toMatchObject({ code: 'TOKEN_EXPIRED' });

      mockAdminVerifyIdToken.mockRejectedValueOnce(new Error('Invalid JWT signature'));
      const invalidHttpRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/firebase',
        payload: { idToken: 'firebase-invalid-token-0001' },
      });
      expect(invalidHttpRes.statusCode).toBe(401);
      expect(invalidHttpRes.json()).toMatchObject({ code: 'INVALID_FIREBASE_TOKEN' });

      mockAdminVerifyIdToken.mockResolvedValueOnce({
        uid: 'fb_phone_only_user',
        phone_number: '+14155550100',
        firebase: { sign_in_provider: 'phone' },
      });
      const phoneHttpRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/firebase',
        payload: { idToken: 'firebase-phone-token-00001' },
      });
      expect(phoneHttpRes.statusCode).toBe(401);
      expect(phoneHttpRes.json()).toMatchObject({ code: 'UNSUPPORTED_AUTH_PROVIDER' });

      mockAdminVerifyIdToken.mockResolvedValueOnce({
        uid: 'fb_missing_provider_user',
        email: 'missing@tweo.app',
        email_verified: true,
      });
      const missingProviderHttpRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/firebase',
        payload: { idToken: 'firebase-missing-prov-00001' },
      });
      expect(missingProviderHttpRes.statusCode).toBe(401);
      expect(missingProviderHttpRes.json()).toMatchObject({ code: 'MISSING_AUTH_PROVIDER' });

      // 4. Verified Email/Password sign-in creates PostgreSQL user, profile, wallet & session
      mockAdminVerifyIdToken.mockResolvedValueOnce({
        uid: 'fb_email_verified_1',
        email: 'Aarav.Mehta@Cadence.app',
        email_verified: true,
        name: 'Aarav Mehta',
        firebase: { sign_in_provider: 'password' },
      });
      const login1Res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/firebase',
        payload: { idToken: 'firebase-token-verified-0001', deviceLabel: 'Pixel 8 Emulator' },
      });
      expect(login1Res.statusCode).toBe(200);
      const s1 = login1Res.json() as {
        accessToken: string;
        refreshToken: string;
        isNewUser: boolean;
        user: {
          id: string;
          firebaseUid: string;
          email: string;
          emailVerified: boolean;
          authProvider: string;
          profileCompleted: boolean;
          coinBalance: number;
          displayName: string;
        };
      };
      expect(s1.isNewUser).toBe(true);
      expect(s1.user.firebaseUid).toBe('fb_email_verified_1');
      expect(s1.user.email).toBe('aarav.mehta@cadence.app');
      expect(s1.user.emailVerified).toBe(true);
      expect(s1.user.authProvider).toBe('password');
      expect(s1.user.profileCompleted).toBe(false);
      expect(s1.user.coinBalance).toBe(1000);
      expect(s1.user.displayName).toBe('Aarav Mehta');

      // Complete onboarding profile in PostgreSQL
      const patchMe = await app.inject({
        method: 'PATCH',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${s1.accessToken}` },
        payload: {
          displayName: 'Aarav M.',
          username: 'aarav_fb',
          bio: 'Acoustic rooms host',
          avatarId: 'avatar_02',
        },
      });
      expect(patchMe.statusCode).toBe(200);
      expect(patchMe.json()).toMatchObject({
        username: 'aarav_fb',
        displayName: 'Aarav M.',
        profileCompleted: true,
        avatarId: 'avatar_02',
      });

      // 5. Re-login with same Firebase UID upserts into existing PG user without duplicating or overwriting custom PG name
      mockAdminVerifyIdToken.mockResolvedValueOnce({
        uid: 'fb_email_verified_1',
        email: 'aarav.mehta@cadence.app',
        email_verified: true,
        name: 'Different Token Name',
        firebase: { sign_in_provider: 'password' },
      });
      const login2Res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/firebase',
        payload: { idToken: 'firebase-token-verified-0002', deviceLabel: 'Android Tablet' },
      });
      expect(login2Res.statusCode).toBe(200);
      const s2 = login2Res.json() as {
        accessToken: string;
        refreshToken: string;
        isNewUser: boolean;
        user: { id: string; displayName: string; lastLoginAt: string | null };
      };
      expect(s2.isNewUser).toBe(false);
      expect(s2.user.id).toBe(s1.user.id);
      expect(s2.user.displayName).toBe('Aarav M.');
      expect(s2.user.lastLoginAt).toBeTruthy();

      const dupCount = await pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM users WHERE firebase_uid = 'fb_email_verified_1'`,
      );
      expect(Number(dupCount.rows[0]!.count)).toBe(1);

      // 6. Session listing, targeted revocation, refresh rotation & reuse detection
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
      const tabletSession = sessions.find((item) => !item.isCurrent);
      expect(tabletSession?.deviceLabel).toBe('Android Tablet');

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

      const refreshRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        payload: { refreshToken: s1.refreshToken },
      });
      expect(refreshRes.statusCode).toBe(200);
      const rotated = refreshRes.json() as { accessToken: string; refreshToken: string };
      expect(rotated.refreshToken).not.toBe(s1.refreshToken);

      // Replaying old refresh token revokes the user's active sessions
      const replayRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        payload: { refreshToken: s1.refreshToken },
      });
      expect(replayRes.statusCode).toBe(401);
      expect(replayRes.json()).toMatchObject({ code: 'SESSION_REVOKED' });

      const postReplayMe = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${rotated.accessToken}` },
      });
      expect(postReplayMe.statusCode).toBe(401);

      // 7. Re-login, logout, and revoke-all
      mockAdminVerifyIdToken.mockResolvedValue({
        uid: 'fb_email_verified_1',
        email: 'aarav.mehta@cadence.app',
        email_verified: true,
        firebase: { sign_in_provider: 'password' },
      });
      const login3 = (
        await app.inject({
          method: 'POST',
          url: '/api/v1/auth/firebase',
          payload: { idToken: 'firebase-token-verified-0003', deviceLabel: 'Phone A' },
        })
      ).json() as { accessToken: string; refreshToken: string };
      const login4 = (
        await app.inject({
          method: 'POST',
          url: '/api/v1/auth/firebase',
          payload: { idToken: 'firebase-token-verified-0004', deviceLabel: 'Phone B' },
        })
      ).json() as { accessToken: string; refreshToken: string };

      const logoutRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/logout',
        headers: { authorization: `Bearer ${login3.accessToken}` },
        payload: { refreshToken: login3.refreshToken },
      });
      expect(logoutRes.statusCode).toBe(204);

      const postLogoutMe = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${login3.accessToken}` },
      });
      expect(postLogoutMe.statusCode).toBe(401);

      const revokeAllRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/sessions/revoke-all',
        headers: { authorization: `Bearer ${login4.accessToken}` },
      });
      expect(revokeAllRes.statusCode).toBe(200);
      expect(revokeAllRes.json()).toEqual({ revokedCount: 1 });
    } finally {
      await app.close();
    }
  });

  it('supports Google direct login, rejects Facebook login, preserves historical Facebook PG records, blocks provider conflicts, and secures PG backup recovery', async () => {
    const identities = new Map<string, VerifiedFirebaseIdentity>([
      [
        'google-token-maya-123456',
        {
          firebaseUid: 'fb_google_maya',
          email: 'maya@cadence.app',
          emailVerified: true,
          provider: 'google',
          displayName: 'Maya Singh',
          photoUrl: 'https://lh3.googleusercontent.com/maya.jpg',
        },
      ],
      [
        'conflict-password-maya-123',
        {
          firebaseUid: 'fb_password_imposter',
          email: 'maya@cadence.app',
          emailVerified: true,
          provider: 'password',
          displayName: 'Conflict User',
        },
      ],
      [
        'recovery-new-uid-for-backup',
        {
          firebaseUid: 'fb_new_uid_after_reset',
          email: 'restored-backup@cadence.app',
          emailVerified: true,
          provider: 'password',
          displayName: 'Restored Backup',
        },
      ],
    ]);

    const app = buildApp({
      env: makeTestEnv(),
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: async (idToken) => {
        if (idToken === 'facebook-token-blocked-123') {
          throw new AppError(
            401,
            'UNSUPPORTED_AUTH_PROVIDER',
            'Only Email/Password and Google Sign-In are supported.',
          );
        }
        const match = identities.get(idToken);
        if (!match) {
          throw new Error('Unknown test token');
        }
        return match;
      },
    });

    try {
      // 1. Google sign-in succeeds directly without extra OTP verification & syncs profile photo URL
      const googleRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/firebase',
        payload: { idToken: 'google-token-maya-123456' },
      });
      expect(googleRes.statusCode).toBe(200);
      expect(googleRes.json()).toMatchObject({
        isNewUser: true,
        user: {
          firebaseUid: 'fb_google_maya',
          email: 'maya@cadence.app',
          authProvider: 'google',
          profilePhotoUrl: 'https://lh3.googleusercontent.com/maya.jpg',
        },
      });

      // 2. Facebook login is disabled for MVP, while historical PostgreSQL 'facebook' rows remain readable
      const fbRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/firebase',
        payload: { idToken: 'facebook-token-blocked-123' },
      });
      expect(fbRes.statusCode).toBe(401);
      expect(fbRes.json()).toMatchObject({
        code: 'UNSUPPORTED_AUTH_PROVIDER',
        message: 'Only Email/Password and Google Sign-In are supported.',
      });

      const historicalFb = await pool.query<{ auth_provider: string }>(
        `INSERT INTO users (firebase_uid, email, email_verified, auth_provider)
         VALUES ('fb_historical_ravi', 'ravi.legacy@cadence.app', false, 'facebook')
         RETURNING auth_provider`,
      );
      expect(historicalFb.rows[0]?.auth_provider).toBe('facebook');

      // 3. Provider/email conflict rejects different Firebase UID trying to use existing email
      const conflictRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/firebase',
        payload: { idToken: 'conflict-password-maya-123' },
      });
      expect(conflictRes.statusCode).toBe(409);
      expect(conflictRes.json()).toMatchObject({ code: 'ACCOUNT_PROVIDER_CONFLICT' });

      // 4. Backup safety: a restored PostgreSQL row with firebase_uid = NULL NEVER auto-grants access by email
      await pool.query(
        `INSERT INTO users (firebase_uid, email, email_verified, auth_provider, profile_completed)
         VALUES (NULL, 'restored-backup@cadence.app', TRUE, 'password', TRUE)`,
      );
      const recoveryBlockedRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/firebase',
        payload: { idToken: 'recovery-new-uid-for-backup' },
      });
      expect(recoveryBlockedRes.statusCode).toBe(409);
      expect(recoveryBlockedRes.json()).toMatchObject({ code: 'ACCOUNT_RECOVERY_REQUIRED' });

      // 5. Suspended users cannot authenticate via Firebase
      await pool.query(`UPDATE users SET status = 'suspended' WHERE firebase_uid = 'fb_google_maya'`);
      const suspendedRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/firebase',
        payload: { idToken: 'google-token-maya-123456' },
      });
      expect(suspendedRes.statusCode).toBe(403);
      expect(suspendedRes.json()).toMatchObject({ code: 'ACCOUNT_RESTRICTED' });
    } finally {
      await app.close();
    }
  });

  it('verifies Google tokens end-to-end via Admin SDK (body or Bearer header) without phone requirements or duplicate PG rows', async () => {
    const env = makeTestEnv();
    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
    });

    try {
      mockAdminVerifyIdToken.mockResolvedValueOnce({
        uid: 'fb_google_e2e_no_phone',
        email: 'e2e.google@tweo.app',
        email_verified: true,
        name: 'E2E Google User',
        picture: 'https://lh3.googleusercontent.com/e2e.png',
        firebase: { sign_in_provider: 'google.com' },
      });

      const firstGoogle = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/firebase',
        headers: { authorization: 'Bearer google-e2e-header-token-0001' },
        payload: { deviceLabel: 'Pixel 9' },
      });
      expect(firstGoogle.statusCode).toBe(200);
      expect(mockAdminVerifyIdToken).toHaveBeenCalledWith('google-e2e-header-token-0001', true);
      const firstBody = firstGoogle.json() as {
        isNewUser: boolean;
        user: { id: string; firebaseUid: string; authProvider: string; coinBalance: number };
      };
      expect(firstBody.isNewUser).toBe(true);
      expect(firstBody.user.firebaseUid).toBe('fb_google_e2e_no_phone');
      expect(firstBody.user.authProvider).toBe('google');
      expect(firstBody.user.coinBalance).toBe(1000);

      // Re-login with Google returns the same PostgreSQL user ID and does not duplicate users
      mockAdminVerifyIdToken.mockResolvedValueOnce({
        uid: 'fb_google_e2e_no_phone',
        email: 'e2e.google@tweo.app',
        email_verified: true,
        name: 'E2E Google User',
        firebase: { sign_in_provider: 'google.com' },
      });

      const secondGoogle = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/firebase',
        payload: { idToken: 'google-e2e-body-token-000002' },
      });
      expect(secondGoogle.statusCode).toBe(200);
      const secondBody = secondGoogle.json() as { isNewUser: boolean; user: { id: string } };
      expect(secondBody.isNewUser).toBe(false);
      expect(secondBody.user.id).toBe(firstBody.user.id);

      const countRes = await pool.query<{ cnt: number }>(
        `SELECT COUNT(*)::INT AS cnt FROM users WHERE firebase_uid = 'fb_google_e2e_no_phone'`,
      );
      expect(countRes.rows[0]?.cnt).toBe(1);
    } finally {
      await app.close();
    }
  });

  it('authenticates protected routes directly via Authorization: Bearer <firebase_id_token> and supports DELETE /users/me', async () => {
    const env = makeTestEnv();
    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
    });

    try {
      // 1. Direct Firebase Bearer token on /api/v1/users/me provisions user in PG automatically via middleware
      mockAdminVerifyIdToken.mockResolvedValueOnce({
        uid: 'fb_bearer_direct_1',
        email: 'BearerUser@Tweo.App',
        email_verified: true,
        name: 'Bearer Member',
        picture: 'https://lh3.googleusercontent.com/bearer.jpg',
        firebase: { sign_in_provider: 'google.com' },
      });

      const meCreateRes = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me',
        headers: { authorization: 'Bearer direct-firebase-google-token-01' },
      });
      expect(meCreateRes.statusCode).toBe(200);
      expect(mockAdminVerifyIdToken).toHaveBeenCalledWith('direct-firebase-google-token-01', true);
      const createdMe = meCreateRes.json() as {
        id: string;
        firebaseUid: string;
        email: string;
        authProvider: string;
        coinBalance: number;
      };
      expect(createdMe.firebaseUid).toBe('fb_bearer_direct_1');
      expect(createdMe.email).toBe('beareruser@tweo.app');
      expect(createdMe.authProvider).toBe('google');
      expect(createdMe.coinBalance).toBe(1000);

      // 2. Rejects unverified password Firebase Bearer token on protected routes
      mockAdminVerifyIdToken.mockResolvedValueOnce({
        uid: 'fb_bearer_unverified_pw',
        email: 'pending@tweo.app',
        email_verified: false,
        firebase: { sign_in_provider: 'password' },
      });
      const unverifiedRes = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me',
        headers: { authorization: 'Bearer direct-unverified-pw-token-01' },
      });
      expect(unverifiedRes.statusCode).toBe(403);
      expect(unverifiedRes.json()).toMatchObject({ code: 'EMAIL_NOT_VERIFIED' });

      // 3. Rejects expired & revoked Firebase Bearer tokens cleanly
      mockAdminVerifyIdToken.mockRejectedValueOnce({ code: 'auth/id-token-expired' });
      const expiredRes = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me',
        headers: { authorization: 'Bearer direct-expired-token-0001' },
      });
      expect(expiredRes.statusCode).toBe(401);
      expect(expiredRes.json()).toMatchObject({ code: 'TOKEN_EXPIRED' });

      mockAdminVerifyIdToken.mockRejectedValueOnce({ code: 'auth/id-token-revoked' });
      const revokedRes = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me',
        headers: { authorization: 'Bearer direct-revoked-token-0001' },
      });
      expect(revokedRes.statusCode).toBe(401);
      expect(revokedRes.json()).toMatchObject({ code: 'SESSION_REVOKED' });

      // 4. Subsequent PATCH with same Firebase UID preserves user ID (no duplicate rows) and ignores client UID injection
      mockAdminVerifyIdToken.mockResolvedValueOnce({
        uid: 'fb_bearer_direct_1',
        email: 'beareruser@tweo.app',
        email_verified: true,
        firebase: { sign_in_provider: 'google.com' },
      });
      const patchRes = await app.inject({
        method: 'PATCH',
        url: '/api/v1/users/me',
        headers: { authorization: 'Bearer direct-firebase-google-token-02' },
        payload: {
          displayName: 'Bearer Verified',
          username: 'bearer_verified',
          avatarId: 'avatar_03',
        },
      });
      expect(patchRes.statusCode).toBe(200);
      expect(patchRes.json()).toMatchObject({
        id: createdMe.id,
        username: 'bearer_verified',
        profileCompleted: true,
      });

      // 5. Account deletion scrubs PII, unlinks Firebase UID, and keeps wallet audit rows intact
      mockAdminVerifyIdToken.mockResolvedValueOnce({
        uid: 'fb_bearer_direct_1',
        email: 'beareruser@tweo.app',
        email_verified: true,
        firebase: { sign_in_provider: 'google.com' },
      });
      const delRes = await app.inject({
        method: 'DELETE',
        url: '/api/v1/users/me',
        headers: { authorization: 'Bearer direct-firebase-google-token-03' },
      });
      expect(delRes.statusCode).toBe(204);

      const scrubbedRow = await pool.query<{
        status: string;
        firebase_uid: string | null;
        email: string | null;
        username: string | null;
        display_name: string;
      }>(
        `SELECT u.status, u.firebase_uid, u.email, u.username, up.display_name
         FROM users u
         JOIN user_profiles up ON up.user_id = u.id
         WHERE u.id = $1`,
        [createdMe.id],
      );
      expect(scrubbedRow.rows[0]).toEqual({
        status: 'suspended',
        firebase_uid: null,
        email: null,
        username: null,
        display_name: 'Deleted User',
      });
    } finally {
      await app.close();
    }
  });
});
