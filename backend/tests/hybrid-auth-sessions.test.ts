import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { runMigrations } from '../src/database/connection/migrator.js';
import { checkDbHealth } from '../src/database/connection/pool.js';
import { hashAdminPassword } from '../src/modules/economy/admin-wallet.routes.js';
import type { RedisHealthResult, RedisProvider } from '../src/providers/redis.provider.js';
import { verifyAccessToken } from '../src/utils/tokens.js';

const { mockAdminVerifyIdToken } = vi.hoisted(() => ({
  mockAdminVerifyIdToken: vi.fn(),
}));

vi.mock('firebase-admin/auth', () => ({
  getAuth: () => ({
    verifyIdToken: mockAdminVerifyIdToken,
  }),
}));

const TEST_PORT = 55452;

function makeTestEnv(overrides: Record<string, string | undefined> = {}) {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/tweo_hybrid_auth_test`,
    JWT_ACCESS_SECRET: 'test-access-secret-1234567890',
    JWT_REFRESH_SECRET: 'test-refresh-secret-1234567890',
    FIREBASE_PROJECT_ID: 'tweo-hybrid-test',
    LIVEKIT_URL: 'ws://127.0.0.1:7880',
    LIVEKIT_API_KEY: 'testlivekitkey',
    LIVEKIT_API_SECRET: 'test-livekit-secret-minimum-16-chars',
    ...overrides,
  });
}

function createInMemoryRedis(keyPrefix = 'tweo'): {
  provider: RedisProvider;
  store: Map<string, string>;
} {
  const store = new Map<string, string>();
  const provider: RedisProvider = {
    enabled: true,
    keyPrefix,
    isReady: () => true,
    ping: async (): Promise<RedisHealthResult> => ({
      configured: true,
      connected: true,
      required: false,
      status: 'ok',
      latencyMs: 1,
    }),
    publish: async () => 0,
    subscribe: async () => {},
    unsubscribe: async () => {},
    psubscribe: async () => {},
    punsubscribe: async () => {},
    hset: async () => 0,
    hget: async () => null,
    hgetall: async () => ({}),
    hdel: async () => 0,
    sadd: async () => 0,
    srem: async () => 0,
    smembers: async () => [],
    scard: async () => 0,
    zcard: async () => 0,
    get: async (key: string) => store.get(key) ?? null,
    setEx: async (key: string, value: string) => {
      store.set(key, value);
    },
    setNxPx: async (key: string, value: string) => {
      if (store.has(key)) return false;
      store.set(key, value);
      return true;
    },
    del: async (...keys: string[]) => {
      let deleted = 0;
      for (const k of keys) {
        if (store.delete(k)) deleted += 1;
      }
      return deleted;
    },
    expire: async () => 1,
    evalScript: async () => null,
    close: async () => {},
  };
  return { provider, store };
}

async function openAuthenticatedWs(
  url: string,
): Promise<{ ws: WebSocket; connected: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let opened = false;
    let connectedFrame: Record<string, unknown> | null = null;
    const timer = setTimeout(() => {
      cleanup();
      ws.terminate();
      reject(new Error('Timed out waiting for WebSocket open + connected frame'));
    }, 4000);

    const tryDone = () => {
      if (opened && connectedFrame) {
        cleanup();
        resolve({ ws, connected: connectedFrame });
      }
    };
    const onOpen = () => {
      opened = true;
      tryDone();
    };
    const onMsg = (raw: Buffer) => {
      try {
        const parsed = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
        if (parsed.type === 'connected') {
          connectedFrame = parsed;
          tryDone();
        }
      } catch {
        // Ignore malformed frame
      }
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const cleanup = () => {
      clearTimeout(timer);
      ws.off('open', onOpen);
      ws.off('message', onMsg);
      ws.off('error', onError);
    };

    ws.on('open', onOpen);
    ws.on('message', onMsg);
    ws.once('error', onError);
  });
}

function nextWsJson(ws: WebSocket, predicate: (msg: Record<string, unknown>) => boolean, timeoutMs = 4000) {
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error('Timed out waiting for WebSocket message'));
    }, timeoutMs);
    const onMsg = (raw: Buffer) => {
      try {
        const parsed = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
        if (predicate(parsed)) {
          clearTimeout(timer);
          ws.off('message', onMsg);
          resolve(parsed);
        }
      } catch {
        // Ignore malformed frame
      }
    };
    ws.on('message', onMsg);
  });
}

function waitWsClose(ws: WebSocket, timeoutMs = 4000): Promise<{ code: number; reason: string }> {
  return new Promise((resolve, reject) => {
    if (ws.readyState === WebSocket.CLOSED) {
      resolve({ code: 1000, reason: '' });
      return;
    }
    const timer = setTimeout(() => reject(new Error('Timed out waiting for WebSocket close')), timeoutMs);
    ws.once('close', (code, reasonBuf) => {
      clearTimeout(timer);
      resolve({ code, reason: reasonBuf.toString('utf8') });
    });
  });
}

describe('Hybrid Auth & Multi-Device Sessions Architecture', () => {
  let pg: EmbeddedPostgres;
  let pgDataDir: string;
  let pool: Pool;

  beforeAll(async () => {
    pgDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tweo-hybrid-auth-pg-'));
    pg = new EmbeddedPostgres({
      databaseDir: pgDataDir,
      port: TEST_PORT,
      user: 'postgres',
      password: 'postgres_test_password',
      persistent: false,
    });
    await pg.initialise();
    await pg.start();
    await pg.createDatabase('tweo_hybrid_auth_test');

    pool = new Pool({
      connectionString: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/tweo_hybrid_auth_test`,
    });
    await runMigrations(pool);
  }, 60_000);

  afterAll(async () => {
    await pool?.end().catch(() => {});
    await pg?.stop().catch(() => {});
    if (pgDataDir) {
      await fs.rm(pgDataDir, { recursive: true, force: true }).catch(() => {});
    }
  }, 30_000);

  beforeEach(async () => {
    mockAdminVerifyIdToken.mockReset();
    await pool.query('TRUNCATE users, admin_users RESTART IDENTITY CASCADE');
  });

  it('issues /api/v1/auth/session 15m JWT + opaque refresh, replaces same deviceId cleanly, isolates replay per device family, enforces 30d inactivity, and handles synthetic firebase logout safely', async () => {
    const env = makeTestEnv();
    const app = buildApp({ env, pool, checkReadiness: () => checkDbHealth(pool) });

    try {
      mockAdminVerifyIdToken.mockResolvedValue({
        uid: 'fb_hybrid_user_1',
        email: 'hybrid@tweo.app',
        email_verified: true,
        name: 'Hybrid Tester',
        firebase: { sign_in_provider: 'google.com' },
      });

      // 1. Login on Device A (Android) via new /api/v1/auth/session endpoint
      const loginARes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/session',
        payload: {
          idToken: 'fb-id-token-device-a-0001',
          deviceId: 'android-dev-a',
          deviceName: 'Pixel 9 Pro',
          platform: 'android',
          installId: 'inst-a-1',
        },
      });
      expect(loginARes.statusCode).toBe(200);
      const loginA = loginARes.json() as {
        accessToken: string;
        refreshToken: string;
        expiresInSeconds: number;
        sessionId: string;
        isNewUser: boolean;
        user: { id: string; followersCount: number; followingCount: number };
      };
      expect(loginA.isNewUser).toBe(true);
      expect(loginA.expiresInSeconds).toBe(900);
      expect(loginA.sessionId).toBeTruthy();

      const claimsA = await verifyAccessToken(loginA.accessToken, env);
      expect(claimsA.sessionId).toBe(loginA.sessionId);
      expect(claimsA.userId).toBe(loginA.user.id);
      expect((claimsA.exp ?? 0) - (claimsA.iat ?? 0)).toBeLessThanOrEqual(900);

      // 2. Login on Device B (iOS) -> coexists with Device A
      const loginBRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/session',
        payload: {
          idToken: 'fb-id-token-device-b-0001',
          deviceId: 'ios-dev-b',
          deviceName: 'iPhone 16 Pro',
          platform: 'ios',
          installId: 'inst-b-1',
        },
      });
      expect(loginBRes.statusCode).toBe(200);
      const loginB = loginBRes.json() as {
        accessToken: string;
        refreshToken: string;
        sessionId: string;
      };
      expect(loginB.sessionId).not.toBe(loginA.sessionId);

      // 3. Re-login on SAME deviceId ('android-dev-a') replaces previous Device A session cleanly
      const reloginARes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/session',
        payload: {
          idToken: 'fb-id-token-device-a-0002',
          deviceId: 'android-dev-a',
          deviceName: 'Pixel 9 Pro',
          platform: 'android',
        },
      });
      expect(reloginARes.statusCode).toBe(200);
      const reloginA = reloginARes.json() as {
        accessToken: string;
        refreshToken: string;
        sessionId: string;
      };
      expect(reloginA.sessionId).not.toBe(loginA.sessionId);

      // Old Device A accessToken is now immediately rejected, Device B stays active
      const oldAMe = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${loginA.accessToken}` },
      });
      expect(oldAMe.statusCode).toBe(401);

      const sessionsRes = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/sessions',
        headers: { authorization: `Bearer ${reloginA.accessToken}` },
      });
      expect(sessionsRes.statusCode).toBe(200);
      const { sessions } = sessionsRes.json() as {
        sessions: Array<{
          id: string;
          deviceId: string;
          platform: string;
          deviceName: string | null;
          isCurrent: boolean;
        }>;
      };
      expect(sessions).toHaveLength(2);
      expect(sessions.find((s) => s.id === reloginA.sessionId)).toMatchObject({
        deviceId: 'android-dev-a',
        platform: 'android',
        isCurrent: true,
      });
      expect(sessions.find((s) => s.id === loginB.sessionId)).toMatchObject({
        deviceId: 'ios-dev-b',
        platform: 'ios',
        isCurrent: false,
      });

      // 4. Refresh rotation preserves stable device sessionId in-place
      const rotatedRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        payload: {
          refreshToken: reloginA.refreshToken,
          deviceName: 'Pixel 9 Pro Updated',
        },
      });
      expect(rotatedRes.statusCode).toBe(200);
      const rotated = rotatedRes.json() as {
        accessToken: string;
        refreshToken: string;
        sessionId: string;
        expiresInSeconds: number;
      };
      expect(rotated.sessionId).toBe(reloginA.sessionId);
      expect(rotated.refreshToken).not.toBe(reloginA.refreshToken);
      expect(rotated.expiresInSeconds).toBe(900);

      // 5. Replaying old refresh token revokes ONLY Device A family; Device B MUST remain active!
      const replayRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        payload: { refreshToken: reloginA.refreshToken },
      });
      expect(replayRes.statusCode).toBe(401);
      expect(replayRes.json()).toMatchObject({ code: 'SESSION_REVOKED' });

      const deviceAAfterReplay = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${rotated.accessToken}` },
      });
      expect(deviceAAfterReplay.statusCode).toBe(401);

      const deviceBAfterAReplay = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${loginB.accessToken}` },
      });
      expect(deviceBAfterAReplay.statusCode).toBe(200);

      // Audit event logged for replay
      const eventRows = await pool.query<{ event_type: string }>(
        `SELECT event_type FROM auth_session_events WHERE session_id = $1 ORDER BY created_at ASC`,
        [reloginA.sessionId],
      );
      expect(eventRows.rows.map((r) => r.event_type)).toContain('token_reuse_detected');

      // 6. Concurrent refresh serialization yields strictly one 200 and zero duplicate valid tokens
      const [conc1, conc2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/v1/auth/refresh',
          payload: { refreshToken: loginB.refreshToken },
        }),
        app.inject({
          method: 'POST',
          url: '/api/v1/auth/refresh',
          payload: { refreshToken: loginB.refreshToken },
        }),
      ]);
      const statuses = [conc1.statusCode, conc2.statusCode].sort();
      expect(statuses).toEqual([200, 401]);

      // 7. Re-login on Device C and test 30-day sliding inactivity expiration
      const loginCRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/session',
        payload: {
          idToken: 'fb-id-token-device-c-0001',
          deviceId: 'android-dev-c',
          deviceName: 'Pixel 8a',
          platform: 'android',
        },
      });
      expect(loginCRes.statusCode).toBe(200);
      const loginC = loginCRes.json() as {
        accessToken: string;
        refreshToken: string;
        sessionId: string;
      };
      await pool.query(
        `UPDATE auth_sessions
         SET last_activity_at = now() - INTERVAL '31 days'
         WHERE id = $1`,
        [loginC.sessionId],
      );
      const inactiveMe = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${loginC.accessToken}` },
      });
      expect(inactiveMe.statusCode).toBe(401);
      expect(inactiveMe.json()).toMatchObject({ code: 'SESSION_EXPIRED' });

      // 8. Logout with direct Firebase Bearer token ('firebase:<uid>' non-UUID sessionId) never throws 22P02
      const syntheticLogout = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/logout',
        headers: { authorization: 'Bearer fb-direct-synthetic-logout-token-1234' },
        payload: {},
      });
      expect(syntheticLogout.statusCode).toBe(204);
    } finally {
      await app.close();
    }
  });

  it('keeps Firebase login working without error even when user_follows table does not exist yet', async () => {
    // Use an isolated schema pre-0019 to prove syncOrCreateFirebaseUserInTx handles absent user_follows cleanly
    const dbName = `tweo_pre0019_${Date.now()}`;
    await pool.query(`CREATE DATABASE ${dbName}`);
    const prePool = new Pool({
      connectionString: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/${dbName}`,
    });
    const migDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tweo-pre0019-mig-'));
    try {
      const realMigDir = path.resolve(import.meta.dirname, '../src/database/migrations');
      const entries = (await fs.readdir(realMigDir)).filter(
        (f) => f.endsWith('.sql') && f !== '0019_social_platform_transformation.sql',
      );
      for (const file of entries) {
        await fs.copyFile(path.join(realMigDir, file), path.join(migDir, file));
      }
      await runMigrations(prePool, migDir);

      const env = makeTestEnv();
      const app = buildApp({ env, pool: prePool, checkReadiness: () => checkDbHealth(prePool) });
      try {
        mockAdminVerifyIdToken.mockResolvedValueOnce({
          uid: 'fb_pre0019_user',
          email: 'pre0019@tweo.app',
          email_verified: true,
          name: 'Pre Migration User',
          firebase: { sign_in_provider: 'google.com' },
        });
        const loginRes = await app.inject({
          method: 'POST',
          url: '/api/v1/auth/session',
          payload: { idToken: 'fb-pre0019-id-token-0001', deviceId: 'dev-pre-1' },
        });
        expect(loginRes.statusCode).toBe(200);
        const body = loginRes.json() as {
          accessToken: string;
          user: { followersCount: number; followingCount: number };
        };
        expect(body.accessToken).toBeTruthy();
        expect(body.user.followersCount).toBe(0);
        expect(body.user.followingCount).toBe(0);
      } finally {
        await app.close();
      }
    } finally {
      await prePool.end();
      await pool.query(`DROP DATABASE IF EXISTS ${dbName}`).catch(() => {});
      await fs.rm(migDir, { recursive: true, force: true });
    }
  });

  it('propagates device revocation, logout-all, and admin ban into Redis and active WebSocket sockets immediately', async () => {
    const env = makeTestEnv();
    const { provider: redis, store: redisStore } = createInMemoryRedis(env.REDIS_KEY_PREFIX);
    const app = buildApp({
      env,
      pool,
      redisProvider: redis,
      checkReadiness: () => checkDbHealth(pool),
    });

    await app.listen({ host: '127.0.0.1', port: 0 });
    const addr = app.server.address() as AddressInfo;
    const wsBase = `ws://127.0.0.1:${addr.port}/ws`;

    try {
      mockAdminVerifyIdToken.mockResolvedValue({
        uid: 'fb_ws_revoke_user',
        email: 'wsrevoke@tweo.app',
        email_verified: true,
        name: 'WS Revoke User',
        firebase: { sign_in_provider: 'google.com' },
      });

      const s1 = (
        await app.inject({
          method: 'POST',
          url: '/api/v1/auth/session',
          payload: { idToken: 'fb-ws-token-1-000000001', deviceId: 'ws-dev-1', platform: 'android' },
        })
      ).json() as { accessToken: string; sessionId: string; user: { id: string } };
      const s2 = (
        await app.inject({
          method: 'POST',
          url: '/api/v1/auth/session',
          payload: { idToken: 'fb-ws-token-2-000000002', deviceId: 'ws-dev-2', platform: 'ios' },
        })
      ).json() as { accessToken: string; sessionId: string };

      const [{ ws: ws1 }, { ws: ws2 }] = await Promise.all([
        openAuthenticatedWs(`${wsBase}?token=${encodeURIComponent(s1.accessToken)}`),
        openAuthenticatedWs(`${wsBase}?token=${encodeURIComponent(s2.accessToken)}`),
      ]);

      try {

        // Revoke ONLY Device 1 via Device 2's session
        const ws1RevokedPromise = nextWsJson(ws1, (m) => m.type === 'session.revoked');
        const ws1ClosePromise = waitWsClose(ws1);

        const delRes = await app.inject({
          method: 'DELETE',
          url: `/api/v1/auth/sessions/${s1.sessionId}`,
          headers: { authorization: `Bearer ${s2.accessToken}` },
        });
        expect(delRes.statusCode).toBe(204);

        const [revokedFrame, closedInfo] = await Promise.all([ws1RevokedPromise, ws1ClosePromise]);
        expect(revokedFrame).toMatchObject({ type: 'session.revoked', reason: 'device_revoked' });
        expect(closedInfo.code).toBe(4001);
        expect(redisStore.has(`tweo:auth:revoked-session:${s1.sessionId}`)).toBe(true);

        // Device 2's WebSocket remains open and responds to ping
        const pongPromise = nextWsJson(ws2, (m) => m.type === 'pong');
        ws2.send(JSON.stringify({ type: 'ping' }));
        await pongPromise;

        // Admin suspends user -> Device 2's WebSocket + Redis + PG immediately revoked
        const adminPass = 'AdminPass!2026';
        const passHash = await hashAdminPassword(adminPass);
        await pool.query(
          `INSERT INTO admin_users (email, username, display_name, password_hash, role, status)
           VALUES ('secadmin@tweo.app', 'secadmin', 'Sec Admin', $1, 'admin', 'active')`,
          [passHash],
        );
        const adminLoginRes = await app.inject({
          method: 'POST',
          url: '/api/v1/admin/auth/login',
          payload: { email: 'secadmin@tweo.app', password: adminPass },
        });
        expect(adminLoginRes.statusCode).toBe(200);
        const setCookie = adminLoginRes.headers['set-cookie'];
        const rawCookie = Array.isArray(setCookie) ? setCookie[0] : setCookie;
        const adminCookie = rawCookie!.split(';')[0]!;

        const ws2RevokedPromise = nextWsJson(ws2, (m) => m.type === 'session.revoked');
        const ws2ClosePromise = waitWsClose(ws2);

        const suspendRes = await app.inject({
          method: 'POST',
          url: `/api/v1/admin/users/${s1.user.id}/status`,
          headers: { cookie: adminCookie },
          payload: { status: 'suspended', reason: 'Automated security suspension test' },
        });
        expect(suspendRes.statusCode).toBe(204);

        const [ws2Revoked, ws2Closed] = await Promise.all([ws2RevokedPromise, ws2ClosePromise]);
        expect(ws2Revoked).toMatchObject({ type: 'session.revoked', reason: 'account_restricted' });
        expect(ws2Closed.code).toBe(4001);
        expect(redisStore.has(`tweo:auth:revoked-session:${s2.sessionId}`)).toBe(true);

        const s2Me = await app.inject({
          method: 'GET',
          url: '/api/v1/users/me',
          headers: { authorization: `Bearer ${s2.accessToken}` },
        });
        expect(s2Me.statusCode).toBe(401);
      } finally {
        ws1.terminate();
        ws2.terminate();
      }
    } finally {
      await app.close();
    }
  });

  it('falls back to authoritative PostgreSQL when REDIS_REQUIRED=true and Redis is down/failing, invalidates cache on refresh, and returns 503 only on genuine PG outage', async () => {
    const env = makeTestEnv({ REDIS_REQUIRED: 'true', REDIS_URL: 'redis://127.0.0.1:6379' });
    const { provider: baseRedis, store: redisStore } = createInMemoryRedis(env.REDIS_KEY_PREFIX);
    let redisOnline = true;
    let redisShouldThrow = false;

    const flakyRedis: RedisProvider = {
      ...baseRedis,
      isReady: () => redisOnline,
      get: async (key: string) => {
        if (redisShouldThrow) throw new Error('ECONNRESET');
        return baseRedis.get(key);
      },
      setEx: async (key: string, value: string, ttlSeconds: number) => {
        if (redisShouldThrow) throw new Error('ECONNRESET');
        return baseRedis.setEx(key, value, ttlSeconds);
      },
    };

    const app = buildApp({
      env,
      pool,
      redisProvider: flakyRedis,
      checkReadiness: () => checkDbHealth(pool),
    });

    try {
      mockAdminVerifyIdToken.mockResolvedValue({
        uid: 'fb_redis_fallback_user',
        email: 'fallback@tweo.app',
        email_verified: true,
        name: 'Fallback Tester',
        firebase: { sign_in_provider: 'google.com' },
      });

      const sessionRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/session',
        payload: {
          idToken: 'fb-fallback-token-0001',
          deviceId: 'android-fallback-1',
          deviceName: 'Pixel 9',
          platform: 'android',
          installId: 'inst-fallback-1',
        },
      });
      expect(sessionRes.statusCode).toBe(200);
      const created = sessionRes.json() as {
        accessToken: string;
        refreshToken: string;
        sessionId: string;
      };

      // Warm Redis active-session cache
      const warmMe = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${created.accessToken}` },
      });
      expect(warmMe.statusCode).toBe(200);
      const activeCacheKey = `${env.REDIS_KEY_PREFIX}:auth:session-active:${created.sessionId}`;
      expect(redisStore.has(activeCacheKey)).toBe(true);

      // Rotate refresh token -> clears stale active-session cache entry in Redis
      const refreshRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        payload: {
          refreshToken: created.refreshToken,
          deviceId: 'android-fallback-1',
          deviceName: 'Pixel 9 Pro',
          platform: 'android',
          installId: 'inst-fallback-1',
        },
      });
      expect(refreshRes.statusCode).toBe(200);
      expect(redisStore.has(activeCacheKey)).toBe(false);
      const refreshed = refreshRes.json() as { accessToken: string; refreshToken: string };

      // 1. Redis offline even with REDIS_REQUIRED=true -> PG fallback keeps GET/PATCH /users/me working (never 503!)
      redisOnline = false;
      const meWhileRedisOffline = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${refreshed.accessToken}` },
      });
      expect(meWhileRedisOffline.statusCode).toBe(200);

      const patchWhileRedisOffline = await app.inject({
        method: 'PATCH',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${refreshed.accessToken}` },
        payload: {
          username: 'fallback_user',
          displayName: 'Fallback User',
          bio: 'Testing PG fallback',
          avatarId: 'avatar_01',
        },
      });
      expect(patchWhileRedisOffline.statusCode).toBe(200);

      // 2. Redis online but throwing network errors -> still falls back to PG cleanly (never 503!)
      redisOnline = true;
      redisShouldThrow = true;
      const meWhileRedisThrows = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${refreshed.accessToken}` },
      });
      expect(meWhileRedisThrows.statusCode).toBe(200);

      // 3. Logout while Redis is offline still revokes authoritatively in PG and returns 204
      redisOnline = false;
      redisShouldThrow = false;
      const logoutRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/logout',
        headers: { authorization: `Bearer ${refreshed.accessToken}` },
        payload: { refreshToken: refreshed.refreshToken, deviceId: 'android-fallback-1' },
      });
      expect(logoutRes.statusCode).toBe(204);

      // Revoked session is rejected with 401 even when Redis is completely offline
      const afterLogoutMe = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${refreshed.accessToken}` },
      });
      expect(afterLogoutMe.statusCode).toBe(401);

      // 4. Genuine PostgreSQL outage maps to 503 DATABASE_UNAVAILABLE
      const brokenPool = {
        query: async () => {
          const err = new Error('Connection terminated unexpectedly') as Error & { code?: string };
          err.code = '57P01';
          throw err;
        },
      } as unknown as Pool;
      const pgDownApp = buildApp({
        env,
        pool: brokenPool,
        redisProvider: { ...flakyRedis, isReady: () => false },
        checkReadiness: () => checkDbHealth(brokenPool),
      });
      try {
        const pgDownRes = await pgDownApp.inject({
          method: 'GET',
          url: '/api/v1/users/me',
          headers: { authorization: `Bearer ${refreshed.accessToken}` },
        });
        expect(pgDownRes.statusCode).toBe(503);
        expect(pgDownRes.json()).toMatchObject({ code: 'DATABASE_UNAVAILABLE' });
      } finally {
        await pgDownApp.close();
      }
    } finally {
      await app.close();
    }
  });
});
