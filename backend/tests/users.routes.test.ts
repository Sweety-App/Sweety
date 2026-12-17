import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { runMigrations } from '../src/database/connection/migrator.js';
import { checkDbHealth } from '../src/database/connection/pool.js';
import { createRoom, joinRoom } from '../src/database/queries/rooms.queries.js';
import { acceptFriendRequest, sendFriendRequest } from '../src/database/queries/social.queries.js';
import { blockUser, unblockUser } from '../src/database/queries/users.queries.js';
import {
  AVATAR_MAX_BYTES,
  createS3ObjectStorage,
  validateAndSniffAvatar,
} from '../src/providers/object-storage.js';
import { AVATAR_IDS, DEFAULT_AVATAR_ID, resolveAvatarId } from '../src/types/contracts.js';

const TEST_PORT = 55435;

const SAMPLE_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
]);

const SAMPLE_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x48,
  0xff, 0xd9,
]);

const SAMPLE_WEBP = Buffer.concat([
  Buffer.from('RIFF', 'ascii'),
  Buffer.from([0x18, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP', 'ascii'),
  Buffer.from('VP8 ', 'ascii'),
  Buffer.from([0x00, 0x00, 0x00, 0x00]),
]);

function buildMultipartPayload(params: {
  boundary: string;
  fieldName: string;
  filename: string;
  contentType: string;
  data: Buffer;
}): Buffer {
  const header = Buffer.from(
    `--${params.boundary}\r\n` +
      `Content-Disposition: form-data; name="${params.fieldName}"; filename="${params.filename}"\r\n` +
      `Content-Type: ${params.contentType}\r\n\r\n`,
    'utf8',
  );
  const footer = Buffer.from(`\r\n--${params.boundary}--\r\n`, 'utf8');
  return Buffer.concat([header, params.data, footer]);
}

function makeTestEnv(storageDir: string, overrides: Record<string, string | undefined> = {}) {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/cadence_users_test`,
    JWT_ACCESS_SECRET: 'test-access-secret-1234567890',
    JWT_REFRESH_SECRET: 'test-refresh-secret-1234567890',
    FIREBASE_PROJECT_ID: 'cadence-firebase-test',
    STORAGE_PROVIDER: 'local',
    LOCAL_STORAGE_DIR: storageDir,
    ...overrides,
  });
}

async function verifyTestFirebaseToken(idToken: string) {
  const raw = idToken.replace(/^test-fb:/, '').toLowerCase();
  const slug = raw.replace(/[^a-z0-9._-]/g, '_');
  return {
    firebaseUid: `fb_${slug}`,
    email: raw.includes('@') ? raw : `${slug}@cadence.test`,
    emailVerified: true,
    provider: 'password' as const,
  };
}

async function createSignedInUser(
  app: ReturnType<typeof buildApp>,
  identityKey: string,
): Promise<{ accessToken: string; userId: string }> {
  const verRes = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/firebase',
    payload: { idToken: `test-fb:${identityKey}` },
  });
  expect(verRes.statusCode).toBe(200);
  const payload = verRes.json() as { accessToken: string; user: { id: string } };
  return { accessToken: payload.accessToken, userId: payload.user.id };
}

describe('avatar validation and S3 object storage adapter', () => {
  it('enforces S3 configuration in production and validates JPEG, PNG, WebP magic bytes and size', async () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://cadence:cadence@localhost:5432/cadence',
        JWT_ACCESS_SECRET: 'prod-access-secret-1234567890',
        JWT_REFRESH_SECRET: 'prod-refresh-secret-1234567890',
        FIREBASE_PROJECT_ID: 'cadence-prod',
        STORAGE_PROVIDER: 'local',
      }),
    ).toThrow(/Local filesystem object storage cannot be enabled in production/);

    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://cadence:cadence@localhost:5432/cadence',
        JWT_ACCESS_SECRET: 'prod-access-secret-1234567890',
        JWT_REFRESH_SECRET: 'prod-refresh-secret-1234567890',
        FIREBASE_PROJECT_ID: 'cadence-prod',
        STORAGE_PROVIDER: 's3',
      }),
    ).toThrow(/S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY are required/);

    expect(validateAndSniffAvatar(SAMPLE_PNG, 'image/png')).toEqual({
      ext: 'png',
      mimeType: 'image/png',
    });
    expect(validateAndSniffAvatar(SAMPLE_JPEG, 'image/jpeg')).toEqual({
      ext: 'jpg',
      mimeType: 'image/jpeg',
    });
    expect(validateAndSniffAvatar(SAMPLE_WEBP, 'image/webp')).toEqual({
      ext: 'webp',
      mimeType: 'image/webp',
    });

    // Disguised HTML/SVG payload claiming to be PNG is rejected by magic bytes
    expect(() =>
      validateAndSniffAvatar(Buffer.from('<html><script>alert(1)</script></html>'), 'image/png'),
    ).toThrow(/Unsupported avatar image content/);

    // Oversized buffer rejected cleanly
    const oversized = Buffer.alloc(AVATAR_MAX_BYTES + 1, 0x00);
    expect(() => validateAndSniffAvatar(oversized, 'image/png')).toThrow(/cannot exceed 2 MB/);

    // S3 SigV4 PUT & DELETE signing test
    const s3Env = parseEnv({
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://cadence:cadence@localhost:5432/cadence',
      JWT_ACCESS_SECRET: 'test-access-secret-1234567890',
      JWT_REFRESH_SECRET: 'test-refresh-secret-1234567890',
      STORAGE_PROVIDER: 's3',
      S3_ENDPOINT: 'https://s3.example.test',
      S3_BUCKET: 'cadence-avatars',
      S3_REGION: 'us-east-1',
      S3_ACCESS_KEY_ID: 'minio-key',
      S3_SECRET_ACCESS_KEY: 'minio-secret',
      S3_PUBLIC_BASE_URL: 'https://cdn.example.test',
    });
    const s3 = createS3ObjectStorage(s3Env);
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', fetchMock);

    try {
      const uid = '11111111-1111-4111-8111-111111111111';
      const uploaded = await s3.putAvatarObject({
        userId: uid,
        body: SAMPLE_PNG,
        declaredMimeType: 'image/png',
      });
      expect(uploaded.key).toMatch(new RegExp(`^avatars/${uid}/[0-9a-f-]+\\.png$`));
      expect(uploaded.url).toBe(`https://cdn.example.test/${uploaded.key}`);
      expect(fetchMock).toHaveBeenCalledWith(
        expect.any(URL),
        expect.objectContaining({
          method: 'PUT',
          headers: expect.objectContaining({
            Authorization: expect.stringMatching(/^AWS4-HMAC-SHA256 Credential=minio-key\//),
            'content-type': 'image/png',
          }),
        }),
      );

      await s3.deleteObject(uploaded.key);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('user profile, predefined avatar selection & privacy HTTP endpoints', () => {
  let embeddedPg: EmbeddedPostgres | null = null;
  let pgDataDir: string | null = null;
  let storageDir: string;
  let adminPool: Pool;
  let pool: Pool;
  let testDbName = 'cadence_users_test';

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cadence-avatar-storage-'));
    const externalUrl = process.env.TEST_DATABASE_URL;
    if (externalUrl) {
      pool = new Pool({ connectionString: externalUrl });
    } else {
      pgDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cadence-users-pg-'));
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
      testDbName = `cadence_users_${Date.now()}`;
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
    if (storageDir) await fs.rm(storageDir, { recursive: true, force: true }).catch(() => {});
  }, 30_000);

  it('enforces authorisation, validation, username uniqueness, partial updates, and predefined avatar IDs', async () => {
    const app = buildApp({
      env: makeTestEnv(storageDir),
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
    });

    try {
      // 1. Unauthenticated callers are rejected
      expect((await app.inject({ method: 'GET', url: '/api/v1/users/me' })).statusCode).toBe(401);
      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: '/api/v1/users/me',
            payload: { displayName: 'Test' },
          })
        ).statusCode,
      ).toBe(401);
      expect(
        (
          await app.inject({
            method: 'GET',
            url: '/api/v1/users/11111111-1111-4111-8111-111111111111',
          })
        ).statusCode,
      ).toBe(401);

      const userA = await createSignedInUser(app, 'rohan.user@cadence.app');
      const userB = await createSignedInUser(app, 'other.user@cadence.app');

      // 2. Onboarding guard requires username on initial profile creation
      const missingUsernameRes = await app.inject({
        method: 'PATCH',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${userA.accessToken}` },
        payload: { displayName: 'Rohan Sharma', bio: 'Hello' },
      });
      expect(missingUsernameRes.statusCode).toBe(400);
      expect(missingUsernameRes.json()).toMatchObject({
        code: 'VALIDATION_ERROR',
        fieldErrors: { username: expect.any(String) },
      });

      // Empty update payload rejected
      const emptyPatchRes = await app.inject({
        method: 'PATCH',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${userA.accessToken}` },
        payload: {},
      });
      expect(emptyPatchRes.statusCode).toBe(400);

      // Viewing another user whose profile is not completed yet returns 404
      const incompletePublicRes = await app.inject({
        method: 'GET',
        url: `/api/v1/users/${userB.userId}`,
        headers: { authorization: `Bearer ${userA.accessToken}` },
      });
      expect(incompletePublicRes.statusCode).toBe(404);

      // 3. Create profiles for User A and User B
      const createA = await app.inject({
        method: 'PATCH',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${userA.accessToken}` },
        payload: {
          username: 'Rohan_Voice',
          displayName: 'Rohan Sharma',
          bio: 'Late night tech discussions',
          avatarId: 'avatar_01',
        },
      });
      expect(createA.statusCode).toBe(200);
      expect(createA.json()).toMatchObject({
        id: userA.userId,
        username: 'rohan_voice',
        displayName: 'Rohan Sharma',
        bio: 'Late night tech discussions',
        avatarId: 'avatar_01',
        profileCompleted: true,
        email: 'rohan.user@cadence.app',
        authProvider: 'password',
      });
      expect(createA.json()).not.toHaveProperty('avatarUrl');

      // Partial edit: update display name only keeps username, bio, and avatarId intact
      const patchNameOnly = await app.inject({
        method: 'PATCH',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${userA.accessToken}` },
        payload: { displayName: 'Rohan S.' },
      });
      expect(patchNameOnly.statusCode).toBe(200);
      expect(patchNameOnly.json()).toMatchObject({
        username: 'rohan_voice',
        displayName: 'Rohan S.',
        bio: 'Late night tech discussions',
        avatarId: 'avatar_01',
      });

      // 4. Case-insensitive username uniqueness violation returns 409 with fieldErrors.username
      const dupUsernameRes = await app.inject({
        method: 'PATCH',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${userB.accessToken}` },
        payload: {
          username: 'ROHAN_VOICE',
          displayName: 'Meera Nair',
          bio: 'Jazz & indie sessions',
        },
      });
      expect(dupUsernameRes.statusCode).toBe(409);
      expect(dupUsernameRes.json()).toMatchObject({
        code: 'CONFLICT',
        fieldErrors: { username: 'This username is already taken.' },
      });

      // Valid profile creation for User B (initially omits avatarId -> safe fallback avatar_01)
      const createB = await app.inject({
        method: 'PATCH',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${userB.accessToken}` },
        payload: {
          username: 'meera_nair',
          displayName: 'Meera Nair',
          bio: 'Jazz & indie sessions',
        },
      });
      expect(createB.statusCode).toBe(200);
      expect(createB.json()).toMatchObject({
        avatarId: 'avatar_01',
      });

      // 5. All five predefined avatars persist and return across GET /me and public GET /users/:id
      for (const avatarId of AVATAR_IDS) {
        const updateAvatarRes = await app.inject({
          method: 'PATCH',
          url: '/api/v1/users/me',
          headers: { authorization: `Bearer ${userA.accessToken}` },
          payload: { avatarId },
        });
        expect(updateAvatarRes.statusCode).toBe(200);
        expect(updateAvatarRes.json()).toMatchObject({ avatarId });

        const fetchMeRes = await app.inject({
          method: 'GET',
          url: '/api/v1/users/me',
          headers: { authorization: `Bearer ${userA.accessToken}` },
        });
        expect(fetchMeRes.statusCode).toBe(200);
        expect(fetchMeRes.json()).toMatchObject({ avatarId });

        const fetchPublicRes = await app.inject({
          method: 'GET',
          url: `/api/v1/users/${userA.userId}`,
          headers: { authorization: `Bearer ${userB.accessToken}` },
        });
        expect(fetchPublicRes.statusCode).toBe(200);
        expect(fetchPublicRes.json()).toMatchObject({ avatarId });
      }

      // Database stores only avatar_id identifier, not URLs or local asset paths
      const dbAvatarRow = await pool.query<{ avatar_id: string }>(
        'SELECT avatar_id FROM user_profiles WHERE user_id = $1',
        [userA.userId],
      );
      expect(dbAvatarRow.rows[0]?.avatar_id).toBe('avatar_05');

      // Fallback helper safely normalizes missing, null, legacy, or invalid IDs to avatar_01
      expect(resolveAvatarId(undefined)).toBe(DEFAULT_AVATAR_ID);
      expect(resolveAvatarId(null)).toBe(DEFAULT_AVATAR_ID);
      expect(resolveAvatarId('indigo')).toBe(DEFAULT_AVATAR_ID);
      expect(resolveAvatarId('avatar_99')).toBe(DEFAULT_AVATAR_ID);

      // Unknown avatar IDs and arbitrary avatarUrl payloads are rejected with 400
      for (const badPayload of [
        { avatarId: 'avatar_06' },
        { avatarId: 'indigo' },
        { avatarId: '' },
        { avatarId: 'https://cdn.example.com/custom.png' },
        { avatarId: 'android-app/assets/avatars/avatar-01.png' },
        { avatarId: 'avatar_01', avatarUrl: 'https://cdn.example.com/custom.png' },
      ]) {
        const invalidRes = await app.inject({
          method: 'PATCH',
          url: '/api/v1/users/me',
          headers: { authorization: `Bearer ${userA.accessToken}` },
          payload: badPayload,
        });
        expect(invalidRes.statusCode).toBe(400);
      }

      // User B updating own avatar never modifies User A's avatar
      const updateB = await app.inject({
        method: 'PATCH',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${userB.accessToken}` },
        payload: { avatarId: 'avatar_02' },
      });
      expect(updateB.statusCode).toBe(200);
      const refetchA = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${userA.accessToken}` },
      });
      expect(refetchA.json()).toMatchObject({ avatarId: 'avatar_05' });

      // Multipart uploads and /api/v1/users/me/avatar upload endpoints are disabled
      const boundary = 'cadenceTestBoundary';
      const uploadJsonRes = await app.inject({
        method: 'POST',
        url: '/api/v1/users/me/avatar',
        headers: {
          authorization: `Bearer ${userA.accessToken}`,
          'content-type': 'application/json',
        },
        payload: {},
      });
      expect(uploadJsonRes.statusCode).toBe(410);
      expect(uploadJsonRes.json()).toMatchObject({ code: 'AVATAR_UPLOAD_DISABLED' });

      const uploadMultipartRes = await app.inject({
        method: 'POST',
        url: '/api/v1/users/me/avatar',
        headers: {
          authorization: `Bearer ${userA.accessToken}`,
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload: buildMultipartPayload({
          boundary,
          fieldName: 'avatar',
          filename: 'avatar.png',
          contentType: 'image/png',
          data: SAMPLE_PNG,
        }),
      });
      expect(uploadMultipartRes.statusCode).toBe(415);

      const deleteAvatarRes = await app.inject({
        method: 'DELETE',
        url: '/api/v1/users/me/avatar',
        headers: { authorization: `Bearer ${userA.accessToken}` },
      });
      expect(deleteAvatarRes.statusCode).toBe(410);
      expect(deleteAvatarRes.json()).toMatchObject({ code: 'AVATAR_UPLOAD_DISABLED' });

      // 6. Suspended user cannot call GET/PATCH /users/me and is hidden from public profile lookups
      const userC = await createSignedInUser(app, '+919800010003');
      await app.inject({
        method: 'PATCH',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${userC.accessToken}` },
        payload: { username: 'suspended_user', displayName: 'Temp User', bio: '' },
      });
      await pool.query(`UPDATE users SET status = 'suspended' WHERE id = $1`, [userC.userId]);

      const suspendedMe = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${userC.accessToken}` },
      });
      expect(suspendedMe.statusCode).toBe(403);

      const suspendedPublic = await app.inject({
        method: 'GET',
        url: `/api/v1/users/${userC.userId}`,
        headers: { authorization: `Bearer ${userB.accessToken}` },
      });
      expect(suspendedPublic.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('enforces public profile privacy rules, strips private fields, and isolates blocked profiles', async () => {
    const app = buildApp({
      env: makeTestEnv(storageDir),
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
    });

    try {
      const userA = await createSignedInUser(app, 'privacy.host@cadence.app');
      const userB = await createSignedInUser(app, 'privacy.viewer@cadence.app');

      await app.inject({
        method: 'PATCH',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${userA.accessToken}` },
        payload: {
          username: 'privacy_host',
          displayName: 'Host Ananya',
          bio: 'Public host bio',
          avatarId: 'avatar_04',
        },
      });
      await app.inject({
        method: 'PATCH',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${userB.accessToken}` },
        payload: {
          username: 'privacy_viewer',
          displayName: 'Viewer Dev',
          bio: 'Public viewer bio',
          avatarId: 'avatar_03',
        },
      });

      // Put User A inside a live room
      const room = await createRoom(pool, userA.userId, {
        title: 'Privacy Check Room',
        category: 'general',
        maxSpeakers: 4,
      });

      // User A restricts DM and Room Invites to friends only, with showActiveStatus = true
      const patchPrivRes = await app.inject({
        method: 'PATCH',
        url: '/api/v1/users/me/privacy',
        headers: { authorization: `Bearer ${userA.accessToken}` },
        payload: {
          dmPolicy: 'friends',
          roomInvitePolicy: 'friends',
          showActiveStatus: true,
        },
      });
      expect(patchPrivRes.statusCode).toBe(200);
      expect(patchPrivRes.json()).toEqual({
        dmPolicy: 'friends',
        roomInvitePolicy: 'friends',
        showActiveStatus: true,
      });

      const getPrivRes = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me/privacy',
        headers: { authorization: `Bearer ${userA.accessToken}` },
      });
      expect(getPrivRes.statusCode).toBe(200);
      expect(getPrivRes.json()).toEqual({
        dmPolicy: 'friends',
        roomInvitePolicy: 'friends',
        showActiveStatus: true,
      });

      // Invalid user ID format returns 400
      const badUuidRes = await app.inject({
        method: 'GET',
        url: '/api/v1/users/not-a-uuid',
        headers: { authorization: `Bearer ${userB.accessToken}` },
      });
      expect(badUuidRes.statusCode).toBe(400);

      // Non-friend B views A's public profile:
      // 1. Private fields (email, firebaseUid, phone_e164, coinBalance, role, dmPolicy) are absent
      // 2. Non-friend does NOT see active room presence or permission to DM/invite
      const strangerViewRes = await app.inject({
        method: 'GET',
        url: `/api/v1/users/${userA.userId}`,
        headers: { authorization: `Bearer ${userB.accessToken}` },
      });
      expect(strangerViewRes.statusCode).toBe(200);
      const strangerView = strangerViewRes.json() as Record<string, unknown>;
      expect(strangerView).toMatchObject({
        id: userA.userId,
        username: 'privacy_host',
        displayName: 'Host Ananya',
        bio: 'Public host bio',
        avatarId: 'avatar_04',
        relationship: 'none',
        isOnline: false,
        activeRoomId: null,
        canMessage: false,
        canInviteToRoom: false,
      });
      expect(strangerView).not.toHaveProperty('avatarUrl');
      expect(strangerView).not.toHaveProperty('email');
      expect(strangerView).not.toHaveProperty('firebaseUid');
      expect(strangerView).not.toHaveProperty('phone_e164');
      expect(strangerView).not.toHaveProperty('coinBalance');
      expect(strangerView).not.toHaveProperty('dmPolicy');
      expect(strangerView).not.toHaveProperty('roomInvitePolicy');

      // Once B and A become friends, presence + canMessage + canInviteToRoom unlock
      const req = await sendFriendRequest(pool, userB.userId, userA.userId);
      await acceptFriendRequest(pool, req.requestId, userA.userId);

      const friendViewRes = await app.inject({
        method: 'GET',
        url: `/api/v1/users/${userA.userId}`,
        headers: { authorization: `Bearer ${userB.accessToken}` },
      });
      expect(friendViewRes.statusCode).toBe(200);
      expect(friendViewRes.json()).toMatchObject({
        relationship: 'friends',
        isOnline: true,
        activeRoomId: room.id,
        canMessage: true,
        canInviteToRoom: true,
      });

      // Turning off showActiveStatus hides online status and activeRoomId even from friends
      await app.inject({
        method: 'PATCH',
        url: '/api/v1/users/me/privacy',
        headers: { authorization: `Bearer ${userA.accessToken}` },
        payload: {
          dmPolicy: 'friends',
          roomInvitePolicy: 'friends',
          showActiveStatus: false,
        },
      });
      const hiddenPresenceRes = await app.inject({
        method: 'GET',
        url: `/api/v1/users/${userA.userId}`,
        headers: { authorization: `Bearer ${userB.accessToken}` },
      });
      expect(hiddenPresenceRes.statusCode).toBe(200);
      expect(hiddenPresenceRes.json()).toMatchObject({
        relationship: 'friends',
        isOnline: false,
        activeRoomId: null,
      });

      // User B blocks User A -> bio, avatarId, friendCount, presence, canMessage all masked;
      // B sees blockedByViewer: true, A sees blockedByViewer: false
      await joinRoom(pool, room.id, userB.userId);
      await blockUser(pool, userB.userId, userA.userId);

      const blockerViewRes = await app.inject({
        method: 'GET',
        url: `/api/v1/users/${userA.userId}`,
        headers: { authorization: `Bearer ${userB.accessToken}` },
      });
      expect(blockerViewRes.statusCode).toBe(200);
      expect(blockerViewRes.json()).toMatchObject({
        relationship: 'blocked',
        blockedByViewer: true,
        bio: '',
        avatarId: 'avatar_01',
        friendCount: 0,
        isOnline: false,
        activeRoomId: null,
        canMessage: false,
        canInviteToRoom: false,
      });
      expect(blockerViewRes.json()).not.toHaveProperty('avatarUrl');

      const blockedViewRes = await app.inject({
        method: 'GET',
        url: `/api/v1/users/${userB.userId}`,
        headers: { authorization: `Bearer ${userA.accessToken}` },
      });
      expect(blockedViewRes.statusCode).toBe(200);
      expect(blockedViewRes.json()).toMatchObject({
        relationship: 'blocked',
        blockedByViewer: false,
        bio: '',
        avatarId: 'avatar_01',
        friendCount: 0,
        isOnline: false,
        activeRoomId: null,
        canMessage: false,
        canInviteToRoom: false,
      });
      expect(blockedViewRes.json()).not.toHaveProperty('avatarUrl');

      await unblockUser(pool, userB.userId, userA.userId);
    } finally {
      await app.close();
    }
  });
});
