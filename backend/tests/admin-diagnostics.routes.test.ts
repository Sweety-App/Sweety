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
import { hashAdminPassword } from '../src/modules/economy/admin-wallet.routes.js';
import type { LiveKitAdapter } from '../src/providers/livekit.provider.js';

const TEST_PORT = 55444;

function makeTestEnv(overrides: Record<string, string | undefined> = {}) {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/tweo_admin_diag_test`,
    JWT_ACCESS_SECRET: 'test-access-secret-1234567890',
    JWT_REFRESH_SECRET: 'test-refresh-secret-1234567890',
    FIREBASE_PROJECT_ID: 'tweo-test-project',
    CORS_ORIGIN: 'http://localhost:3001,http://127.0.0.1:3001',
    LIVEKIT_URL: 'ws://127.0.0.1:7880',
    LIVEKIT_API_KEY: 'testlivekitkey',
    LIVEKIT_API_SECRET: 'test-livekit-secret-minimum-16-chars',
    ...overrides,
  });
}

async function verifyTestFirebaseToken(idToken: string) {
  const raw = idToken.replace(/^test-fb:/, '').toLowerCase();
  const slug = raw.replace(/[^a-z0-9._-]/g, '_');
  return {
    firebaseUid: `fb_${slug}`,
    email: raw.includes('@') ? raw : `${slug}@tweo.test`,
    emailVerified: true,
    provider: 'password' as const,
  };
}

async function createCompletedUser(
  app: ReturnType<typeof buildApp>,
  identity: string,
  username: string,
  displayName: string,
) {
  const authRes = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/firebase',
    payload: { idToken: `test-fb:${identity}` },
  });
  expect(authRes.statusCode).toBe(200);
  const authBody = authRes.json() as { accessToken: string; user: { id: string } };

  const patchRes = await app.inject({
    method: 'PATCH',
    url: '/api/v1/users/me',
    headers: { authorization: `Bearer ${authBody.accessToken}` },
    payload: { username, displayName, avatarId: 'avatar_02' },
  });
  expect(patchRes.statusCode).toBe(200);
  return { accessToken: authBody.accessToken, userId: authBody.user.id };
}

function extractSessionCookie(setCookieHeader: string | string[] | undefined): string {
  const raw = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  expect(raw).toBeDefined();
  return raw!.split(';')[0]!;
}

describe('Admin API routes, CORS validation, and Dev Diagnostics endpoint', () => {
  let embeddedPg: EmbeddedPostgres | null = null;
  let pgDataDir: string | null = null;
  let adminPool: Pool;
  let pool: Pool;
  let testDbName = 'tweo_admin_diag_test';
  let testDbUrl = '';

  const removeParticipantMock = vi.fn(async () => { });
  const deleteRoomMock = vi.fn(async () => { });

  const stubLiveKit: LiveKitAdapter = {
    enabled: true,
    signParticipantToken: async (input) => `lk_tok_${input.identity ?? input.userId}_${input.role}`,
    ensureRoomCreated: async () => { },
    updateParticipantPermissions: async () => { },
    muteParticipantAudio: async () => { },
    removeParticipant: removeParticipantMock,
    deleteRoom: deleteRoomMock,
    verifyWebhookRequest: async () => {
      throw new Error('Not used in admin test');
    },
  };

  let app: ReturnType<typeof buildApp>;

  beforeAll(async () => {
    const externalUrl = process.env.TEST_DATABASE_URL;
    if (externalUrl) {
      testDbUrl = externalUrl;
      pool = new Pool({ connectionString: externalUrl });
    } else {
      pgDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tweo-admin-pg-'));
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
      testDbName = `tweo_admin_diag_${Date.now()}`;
      await adminPool.query(`CREATE DATABASE ${testDbName}`);
      testDbUrl = `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/${testDbName}`;
      pool = new Pool({ connectionString: testDbUrl });
    }

    await runMigrations(pool);
    const env = makeTestEnv({ DATABASE_URL: testDbUrl });
    app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      livekitAdapter: stubLiveKit,
      verifyFirebaseToken: verifyTestFirebaseToken,
    });
    await app.ready();
  }, 60_000);

  afterAll(async () => {
    if (app) await app.close();
    if (pool) await pool.end();
    if (adminPool) {
      await adminPool.query(`DROP DATABASE IF EXISTS ${testDbName}`).catch(() => { });
      await adminPool.end();
    }
    if (embeddedPg) await embeddedPg.stop();
    if (pgDataDir) await fs.rm(pgDataDir, { recursive: true, force: true }).catch(() => { });
  }, 30_000);

  it('validates CORS, LiveKit, and optional env configuration cleanly without crashing on optional vars', () => {
    expect(() =>
      makeTestEnv({ CORS_ORIGIN: '*' }),
    ).toThrow(/CORS_ORIGIN \/ CORS_ORIGINS cannot include wildcard '\*'/);

    expect(() =>
      makeTestEnv({
        NODE_ENV: 'production',
        FIREBASE_PROJECT_ID: 'tweo-prod',
        STORAGE_PROVIDER: 's3',
        S3_ENDPOINT: 'https://s3.example.test',
        S3_BUCKET: 'tweo-media',
        S3_ACCESS_KEY_ID: 'key',
        S3_SECRET_ACCESS_KEY: 'secret-key-1234',
        LIVEKIT_SYNC_ENABLED: 'true',
        LIVEKIT_API_KEY: 'devkey',
        LIVEKIT_API_SECRET: 'secret',
      }),
    ).toThrow(/LIVEKIT_API_KEY cannot remain default/);

    const validProdMinimal = parseEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://user:pass@db.example.test:5432/tweo',
      JWT_ACCESS_SECRET: 'prod-access-secret-minimum-16',
      JWT_REFRESH_SECRET: 'prod-refresh-secret-minimum-16',
      FIREBASE_PROJECT_ID: 'tweo-prod',
      CORS_ORIGIN: 'https://admin.tweo.app',
      STORAGE_PROVIDER: 's3',
      S3_ENDPOINT: 'https://s3.example.test',
      S3_BUCKET: 'tweo-media',
      S3_ACCESS_KEY_ID: 'key',
      S3_SECRET_ACCESS_KEY: 'secret-key-1234',
      LIVEKIT_SYNC_ENABLED: 'false',
    });
    expect(validProdMinimal.FIREBASE_WEB_API_KEY).toBeUndefined();
  });

  it('exposes dev diagnostics without leaking secrets, enforces explicit CORS credentials, and disables diagnostics in production', async () => {
    // Browser CORS credentialed request uses explicit origin, never '*'
    const corsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { origin: 'http://localhost:3001' },
    });
    expect(corsRes.statusCode).toBe(200);
    expect(corsRes.headers['access-control-allow-origin']).toBe('http://localhost:3001');
    expect(corsRes.headers['access-control-allow-credentials']).toBe('true');

    // GET /api/v1/auth/firebase legitimately returns 404 (POST-only endpoint)
    const getAuthRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/firebase',
    });
    expect(getAuthRes.statusCode).toBe(404);

    // Development diagnostics returns live route table with zero duplicates & zero secret leakage
    const diagRes = await app.inject({
      method: 'GET',
      url: '/api/v1/dev/diagnostics',
    });
    expect(diagRes.statusCode).toBe(200);
    const rawDiagText = diagRes.payload;
    expect(rawDiagText).not.toContain('test-access-secret-1234567890');
    expect(rawDiagText).not.toContain('test-refresh-secret-1234567890');
    expect(rawDiagText).not.toContain('test-livekit-secret-minimum-16-chars');
    expect(rawDiagText).not.toContain('postgres_test_password');

    const diag = diagRes.json() as {
      endpoints: { totalCount: number; routes: Array<{ method: string; url: string }> };
      checks: {
        duplicateRoutes: { hasDuplicates: boolean; count: number };
        anomalousPaths: { hasAnomalies: boolean; count: number };
      };
      database: { status: string };
      firebaseAdmin: { projectIdConfigured: boolean; customVerifierInjected: boolean };
      websocket: { enabled: boolean; paths: string[] };
    };
    expect(diag.endpoints.totalCount).toBeGreaterThan(55);
    expect(diag.endpoints.routes).toContainEqual({ method: 'POST', url: '/api/v1/auth/firebase' });
    expect(diag.endpoints.routes).toContainEqual({ method: 'GET', url: '/api/v1/admin/overview' });
    expect(diag.checks.duplicateRoutes).toMatchObject({ hasDuplicates: false, count: 0 });
    expect(diag.checks.anomalousPaths).toMatchObject({ hasAnomalies: false, count: 0 });
    expect(diag.database.status).toBe('connected');
    expect(diag.firebaseAdmin.projectIdConfigured).toBe(true);
    expect(diag.firebaseAdmin.customVerifierInjected).toBe(true);
    expect(diag.websocket).toMatchObject({ enabled: true, paths: ['/ws', '/api/v1/ws'] });

    // Disabled completely in production
    const prodEnv = parseEnv({
      NODE_ENV: 'production',
      DATABASE_URL: testDbUrl,
      JWT_ACCESS_SECRET: 'prod-access-secret-1234567890',
      JWT_REFRESH_SECRET: 'prod-refresh-secret-1234567890',
      FIREBASE_PROJECT_ID: 'tweo-prod',
      CORS_ORIGIN: 'https://admin.tweo.app',
      STORAGE_PROVIDER: 's3',
      S3_ENDPOINT: 'https://s3.example.test',
      S3_BUCKET: 'tweo-media',
      S3_ACCESS_KEY_ID: 'key',
      S3_SECRET_ACCESS_KEY: 'secret-key-1234',
    });
    const prodApp = buildApp({
      env: prodEnv,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      livekitAdapter: stubLiveKit,
      verifyFirebaseToken: verifyTestFirebaseToken,
    });
    await prodApp.ready();
    const prodDiagRes = await prodApp.inject({ method: 'GET', url: '/api/v1/dev/diagnostics' });
    expect(prodDiagRes.statusCode).toBe(404);
    await prodApp.close();
  });

  it('implements all admin panel endpoints with RBAC, validation, moderation, and audit logging', async () => {
    const adminPass = 'AdminPass!2026';
    const nextAdminPass = 'AdminPassUpdated!2026';
    const modPass = 'ModeratorPass!2026';

    await pool.query(
      `INSERT INTO admin_users (email, username, display_name, password_hash, role, status)
       VALUES ($1, 'root_admin', 'Root Admin', $2, 'admin', 'active'),
              ($3, 'trust_mod', 'Trust Mod', $4, 'moderator', 'active')`,
      ['admin@tweo.test', hashAdminPassword(adminPass), 'mod@tweo.test', hashAdminPassword(modPass)],
    );

    const host = await createCompletedUser(app, 'adm_host@tweo.test', 'adm_host', 'Admin Host');
    const listener = await createCompletedUser(
      app,
      'adm_listener@tweo.test',
      'adm_listener',
      'Admin Listener',
    );
    const reporter = await createCompletedUser(
      app,
      'adm_reporter@tweo.test',
      'adm_reporter',
      'Admin Reporter',
    );

    // Unauthenticated admin endpoints reject cleanly (401)
    for (const pathUrl of [
      '/api/v1/admin/overview',
      '/api/v1/admin/users',
      `/api/v1/admin/users/${host.userId}`,
      '/api/v1/admin/rooms',
      '/api/v1/admin/reports',
      '/api/v1/admin/audit-logs',
      '/api/v1/admin/settings',
    ]) {
      const unauth = await app.inject({ method: 'GET', url: pathUrl });
      expect(unauth.statusCode).toBe(401);
    }

    // Admin & Moderator login
    const adminLoginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/auth/login',
      payload: { email: 'admin@tweo.test', password: adminPass },
    });
    expect(adminLoginRes.statusCode).toBe(200);
    const adminCookie = extractSessionCookie(adminLoginRes.headers['set-cookie']);

    const modLoginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/auth/login',
      payload: { email: 'mod@tweo.test', password: modPass },
    });
    expect(modLoginRes.statusCode).toBe(200);
    const modCookie = extractSessionCookie(modLoginRes.headers['set-cookie']);

    // Host creates a live room, listener joins, and sends a message
    const createRoomRes = await app.inject({
      method: 'POST',
      url: '/api/v1/rooms',
      headers: { authorization: `Bearer ${host.accessToken}` },
      payload: {
        title: 'Moderated Late Lounge',
        topicNote: 'Safety verification live room',
        category: 'friendship',
        isPublic: true,
        maxSpeakers: 4,
      },
    });
    expect(createRoomRes.statusCode).toBe(201);
    const roomId = (createRoomRes.json() as { room: { id: string } }).room.id;

    const joinRes = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/join`,
      headers: { authorization: `Bearer ${listener.accessToken}` },
      payload: {},
    });
    expect(joinRes.statusCode).toBe(200);

    const msgRes = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/messages`,
      headers: { authorization: `Bearer ${listener.accessToken}` },
      payload: { body: 'Hello room moderation check' },
    });
    expect(msgRes.statusCode).toBe(201);

    // Reporter files a user report
    const reportRes = await app.inject({
      method: 'POST',
      url: '/api/v1/reports',
      headers: { authorization: `Bearer ${reporter.accessToken}` },
      payload: {
        targetType: 'user',
        targetId: listener.userId,
        reason: 'spam',
        details: 'Repeated test spam',
      },
    });
    expect(reportRes.statusCode).toBe(201);
    const reportId = (reportRes.json() as { reportId: string }).reportId;

    // 1. Overview
    const overviewRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/overview',
      headers: { cookie: modCookie },
    });
    expect(overviewRes.statusCode).toBe(200);
    expect(overviewRes.json()).toMatchObject({
      metrics: {
        registeredUsers: expect.any(Number),
        activeUsers: expect.any(Number),
        liveRooms: 1,
        openReports: 1,
      },
    });

    // 2. List & detail users (verifying email/authProvider & platform role fields)
    const usersListRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/users?q=adm_listener@tweo.test',
      headers: { cookie: adminCookie },
    });
    expect(usersListRes.statusCode).toBe(200);
    const usersListBody = usersListRes.json() as {
      users: Array<{ id: string; email: string | null; authProvider: string; role: string }>;
      pagination: { totalItems: number };
    };
    expect(usersListBody.pagination.totalItems).toBe(1);
    expect(usersListBody.users[0]).toMatchObject({
      id: listener.userId,
      email: 'adm_listener@tweo.test',
      authProvider: 'password',
      role: 'user',
    });

    const userDetailRes = await app.inject({
      method: 'GET',
      url: `/api/v1/admin/users/${listener.userId}`,
      headers: { cookie: adminCookie },
    });
    expect(userDetailRes.statusCode).toBe(200);
    expect(userDetailRes.json().user).toMatchObject({
      id: listener.userId,
      activeRoomId: roomId,
      reportsAgainstCount: 1,
    });

    const missingUserRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/users/00000000-0000-4000-8000-000000000999',
      headers: { cookie: adminCookie },
    });
    expect(missingUserRes.statusCode).toBe(404);

    // 3. Role update requires admin role (moderator rejected 403)
    const modRoleAttempt = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/users/${host.userId}/role`,
      headers: { cookie: modCookie },
      payload: { role: 'moderator', reason: 'Moderator should be denied' },
    });
    expect(modRoleAttempt.statusCode).toBe(403);

    const adminRoleRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/users/${host.userId}/role`,
      headers: { cookie: adminCookie },
      payload: { role: 'moderator', reason: 'Promoted to community moderator' },
    });
    expect(adminRoleRes.statusCode).toBe(204);

    const meAfterRole = await app.inject({
      method: 'GET',
      url: '/api/v1/users/me',
      headers: { authorization: `Bearer ${host.accessToken}` },
    });
    expect(meAfterRole.statusCode).toBe(200);
    expect(meAfterRole.json().role).toBe('moderator');

    // 4. Rooms list, detail, kick participant, force close
    const roomsListRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/rooms?status=live&category=friendship',
      headers: { cookie: modCookie },
    });
    expect(roomsListRes.statusCode).toBe(200);
    expect(roomsListRes.json().rooms[0]).toMatchObject({ id: roomId, status: 'live' });

    const roomDetailRes = await app.inject({
      method: 'GET',
      url: `/api/v1/admin/rooms/${roomId}`,
      headers: { cookie: modCookie },
    });
    expect(roomDetailRes.statusCode).toBe(200);
    expect(roomDetailRes.json().room.participants).toHaveLength(2);
    expect(roomDetailRes.json().room.recentMessages).toHaveLength(1);

    const kickHostAttempt = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/rooms/${roomId}/participants/${host.userId}/kick`,
      headers: { cookie: modCookie },
      payload: { reason: 'Attempt kick host instead of close' },
    });
    expect(kickHostAttempt.statusCode).toBe(400);

    const kickListenerRes = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/rooms/${roomId}/participants/${listener.userId}/kick`,
      headers: { cookie: modCookie },
      payload: { reason: 'Disruptive behavior in room' },
    });
    expect(kickListenerRes.statusCode).toBe(204);
    expect(removeParticipantMock).toHaveBeenCalledTimes(1);

    const closeRoomRes = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/rooms/${roomId}/close`,
      headers: { cookie: modCookie },
      payload: { reason: 'Closing room after safety check' },
    });
    expect(closeRoomRes.statusCode).toBe(204);
    expect(deleteRoomMock).toHaveBeenCalledTimes(1);

    const doubleCloseRes = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/rooms/${roomId}/close`,
      headers: { cookie: modCookie },
      payload: { reason: 'Closing already ended room' },
    });
    expect(doubleCloseRes.statusCode).toBe(404);

    // 5. Reports list & resolve (with linked suspension)
    const reportsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/reports?status=open',
      headers: { cookie: modCookie },
    });
    expect(reportsRes.statusCode).toBe(200);
    expect(reportsRes.json().reports[0]).toMatchObject({ id: reportId, status: 'open' });

    const resolveRes = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/reports/${reportId}/resolve`,
      headers: { cookie: modCookie },
      payload: {
        status: 'resolved',
        resolutionNote: 'Confirmed spam report and suspended account.',
        linkedAction: 'suspend_user',
      },
    });
    expect(resolveRes.statusCode).toBe(204);

    const statusRestoreRes = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/users/${listener.userId}/status`,
      headers: { cookie: adminCookie },
      payload: { status: 'active', reason: 'Appeal approved after review' },
    });
    expect(statusRestoreRes.statusCode).toBe(204);

    // 6. Settings (GET for mod & admin, PATCH admin-only)
    const settingsGetRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/settings',
      headers: { cookie: modCookie },
    });
    expect(settingsGetRes.statusCode).toBe(200);

    const settingsModPatch = await app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/settings',
      headers: { cookie: modCookie },
      payload: {
        welcomeDemoCoins: 1500,
        demoRefillAmount: 600,
        demoRefillCooldownHours: 12,
        defaultMaxSpeakers: 8,
        roomChatMessagesPer10s: 6,
        reason: 'Mod forbidden check',
      },
    });
    expect(settingsModPatch.statusCode).toBe(403);

    const settingsAdminPatch = await app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/settings',
      headers: { cookie: adminCookie },
      payload: {
        welcomeDemoCoins: 1500,
        demoRefillAmount: 600,
        demoRefillCooldownHours: 12,
        defaultMaxSpeakers: 8,
        roomChatMessagesPer10s: 6,
        reason: 'Adjust onboarding demo coins',
      },
    });
    expect(settingsAdminPatch.statusCode).toBe(200);
    expect(settingsAdminPatch.json().settings.welcomeDemoCoins).toBe(1500);

    // 7. Change operator password + audit logs
    const wrongPassRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/auth/change-password',
      headers: { cookie: adminCookie },
      payload: { currentPassword: 'WrongPassword!123', newPassword: nextAdminPass },
    });
    expect(wrongPassRes.statusCode).toBe(401);

    const changePassRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/auth/change-password',
      headers: { cookie: adminCookie },
      payload: { currentPassword: adminPass, newPassword: nextAdminPass },
    });
    expect(changePassRes.statusCode).toBe(204);

    const reloginNewRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/auth/login',
      payload: { email: 'admin@tweo.test', password: nextAdminPass },
    });
    expect(reloginNewRes.statusCode).toBe(200);

    const auditRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/audit-logs?page=1&pageSize=25',
      headers: { cookie: adminCookie },
    });
    expect(auditRes.statusCode).toBe(200);
    const actions = (auditRes.json() as { logs: Array<{ action: string }> }).logs.map((l) => l.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'user_role_change',
        'room_participant_kick',
        'room_force_close',
        'report_resolved',
        'user_status_change',
        'settings_updated',
        'admin_password_change',
      ]),
    );
  });
});
