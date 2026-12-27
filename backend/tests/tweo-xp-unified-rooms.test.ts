import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { runMigrations } from '../src/database/connection/migrator.js';
import { checkDbHealth, withTransaction } from '../src/database/connection/pool.js';
import { creditVerifiedPlayPurchase } from '../src/database/queries/diamond-wallet.queries.js';
import { hashAdminPassword } from '../src/modules/economy/admin-wallet.routes.js';
import { unlockedSeatsForLevel } from '../src/modules/room2/capacity.js';
import type { Room2RedisLayer } from '../src/modules/room2/redis.services.js';
import {
  calculateLevelStateFromLifetimeXp,
  creditSpaceXpTx,
  xpToNextLevel,
} from '../src/modules/xp/xp.service.js';
import { createLiveKitAdapter, type LiveKitAdapter } from '../src/providers/livekit.provider.js';
import { createInMemoryRedisProvider } from '../src/providers/redis.provider.js';

const TEST_PORT = 55453;

function makeTestEnv() {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/tweo_xp_unified_test`,
    JWT_ACCESS_SECRET: 'test-access-secret-1234567890',
    JWT_REFRESH_SECRET: 'test-refresh-secret-1234567890',
    FIREBASE_PROJECT_ID: 'tweo-firebase-test',
    LIVEKIT_URL: 'wss://tweo-test.livekit.cloud',
    LIVEKIT_API_KEY: 'lk_api_key_test',
    LIVEKIT_API_SECRET: 'lk_api_secret_minimum_32_characters_long',
    ROOM_HEARTBEAT_INTERVAL_SECONDS: '12',
    ROOM_PRESENCE_TTL_SECONDS: '60',
    ROOM_RECONNECT_GRACE_SECONDS: '60',
    SESSION_EMPTY_GRACE_SECONDS: '120',
    MAX_SPACES_OWNED_PER_USER: '25',
    ROOM2_RATE_LIMIT_MAX_ACTIONS: '500',
    ROOM2_RATE_LIMIT_WINDOW_SECONDS: '60',
  });
}

async function verifyTestFirebaseToken(idToken: string) {
  const slug = idToken.replace(/^test-fb-firebase-xp:/, '').replace(/[^a-zA-Z0-9._-]/g, '_');
  return {
    firebaseUid: `fb_xp_${slug}`,
    email: `${slug.toLowerCase()}@tweo.test`,
    emailVerified: true,
    provider: 'password' as const,
  };
}

async function createCompletedUser(
  app: ReturnType<typeof buildApp>,
  identityKey: string,
  username: string,
  displayName: string,
): Promise<{ accessToken: string; userId: string }> {
  const verRes = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/firebase',
    payload: { idToken: `test-fb-firebase-xp:${identityKey}` },
  });
  expect(verRes.statusCode, verRes.body).toBe(200);
  const verified = verRes.json() as { accessToken: string; user: { id: string } };
  const profileRes = await app.inject({
    method: 'PATCH',
    url: '/api/v1/users/me',
    headers: { authorization: `Bearer ${verified.accessToken}` },
    payload: { username, displayName, bio: '', avatarId: 'avatar_01' },
  });
  expect(profileRes.statusCode, profileRes.body).toBe(200);
  return { accessToken: verified.accessToken, userId: verified.user.id };
}

function makeLiveKitSpy(env: ReturnType<typeof makeTestEnv>) {
  const baseAdapter = createLiveKitAdapter(env);
  const ensureRoomCreated = vi.fn(async () => {});
  const updateParticipantPermissions = vi.fn(async () => {});
  const muteParticipantAudio = vi.fn(async () => {});
  const removeParticipant = vi.fn(async () => {});
  const deleteRoom = vi.fn(async () => {});

  const adapter: LiveKitAdapter = {
    ...baseAdapter,
    enabled: true,
    ensureRoomCreated,
    updateParticipantPermissions,
    muteParticipantAudio,
    removeParticipant,
    deleteRoom,
  };

  return {
    adapter,
    spies: {
      ensureRoomCreated,
      updateParticipantPermissions,
      muteParticipantAudio,
      removeParticipant,
      deleteRoom,
    },
  };
}

function extractSessionCookie(setCookieHeader: string | string[] | undefined): string {
  const raw = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  expect(raw).toBeDefined();
  return raw!.split(';')[0]!;
}

describe('TWEO Unified Live Rooms, Multi-Host, Progressive Seats & XP System', () => {
  let embeddedPg: EmbeddedPostgres | null = null;
  let pgDataDir: string | null = null;
  let adminPool: Pool;
  let pool: Pool;
  let testDbName = 'tweo_xp_unified_test';

  let app: ReturnType<typeof buildApp>;
  let redisLayer!: Room2RedisLayer;
  let livekitSpies!: ReturnType<typeof makeLiveKitSpy>['spies'];
  let adminCookie = '';

  beforeAll(async () => {
    const externalUrl = process.env.TEST_DATABASE_URL;
    if (externalUrl) {
      pool = new Pool({ connectionString: externalUrl });
    } else {
      pgDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tweo-xp-unified-pg-'));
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
      testDbName = `tweo_xp_unified_${Date.now()}`;
      await adminPool.query(`CREATE DATABASE ${testDbName}`);
      pool = new Pool({
        connectionString: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/${testDbName}`,
      });
    }
    await runMigrations(pool);

    const env = makeTestEnv();
    const redis = createInMemoryRedisProvider();
    const lk = makeLiveKitSpy(env);
    livekitSpies = lk.spies;

    app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
      livekitAdapter: lk.adapter,
      redisProvider: redis,
      onRoom2Ready: (deps) => {
        redisLayer = deps.redisLayer;
      },
    });
    await app.ready();

    const adminPass = 'XpAdminPass!2026';
    await pool.query(
      `INSERT INTO admin_users (email, username, display_name, password_hash, role, status)
       VALUES ($1, 'xp_admin', 'XP Admin', $2, 'admin', 'active')`,
      ['xp-admin@tweo.test', hashAdminPassword(adminPass)],
    );
    const adminLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/auth/login',
      payload: { email: 'xp-admin@tweo.test', password: adminPass },
    });
    expect(adminLogin.statusCode).toBe(200);
    adminCookie = extractSessionCookie(adminLogin.headers['set-cookie']);
  }, 120_000);

  afterAll(async () => {
    if (app) await app.close();
    if (pool) await pool.end();
    if (adminPool) {
      await adminPool.query(`DROP DATABASE IF EXISTS ${testDbName}`).catch(() => {});
      await adminPool.end();
    }
    if (embeddedPg) await embeddedPg.stop();
    if (pgDataDir) await fs.rm(pgDataDir, { recursive: true, force: true }).catch(() => {});
  }, 120_000);

  it('computes exact unlimited Space/Profile leveling curve & progressive seat capacity L1->L50+', () => {
    expect(xpToNextLevel(1)).toBe(1000);
    expect(xpToNextLevel(2)).toBe(2000);
    expect(xpToNextLevel(5)).toBe(5000);
    expect(xpToNextLevel(6)).toBe(6500);
    expect(xpToNextLevel(12)).toBe(15500);
    expect(xpToNextLevel(20)).toBe(27500);
    expect(xpToNextLevel(50)).toBe(72500);
    expect(xpToNextLevel(100)).toBe(147500);

    expect(unlockedSeatsForLevel(1)).toBe(5);
    expect(unlockedSeatsForLevel(4)).toBe(6);
    expect(unlockedSeatsForLevel(6)).toBe(7);
    expect(unlockedSeatsForLevel(8)).toBe(8);
    expect(unlockedSeatsForLevel(10)).toBe(9);
    expect(unlockedSeatsForLevel(12)).toBe(10);
    expect(unlockedSeatsForLevel(13)).toBe(10);
    expect(unlockedSeatsForLevel(50)).toBe(10);

    // Multi-level jump: L1(1000) + L2(2000) + L3(3000) = 6000 -> lands cleanly at Level 4
    const lvl4 = calculateLevelStateFromLifetimeXp(6050);
    expect(lvl4).toMatchObject({
      level: 4,
      lifetimeXp: 6050,
      currentLevelXp: 50,
      xpToNextLevel: 4000,
      unlockedSeats: 6,
    });
  });

  it('enforces unified live room visibility (only live sessions on active non-archived spaces, including games) and hides ended rooms', async () => {
    const owner = await createCompletedUser(app, 'vis_owner', 'vis_owner', 'Vis Owner');
    const viewer = await createCompletedUser(app, 'vis_viewer', 'vis_viewer', 'Vis Viewer');

    // 1. Offline Space without live session stays invisible in /api/v1/rooms/live & Home feed
    const spaceRes = await app.inject({
      method: 'POST',
      url: '/api/v1/spaces',
      headers: { authorization: `Bearer ${owner.accessToken}` },
      payload: {
        name: 'Unified Discovery Lounge',
        category: 'chill',
        spaceType: 'PUBLIC_PARTY',
        visibility: 'PUBLIC',
      },
    });
    expect(spaceRes.statusCode, spaceRes.body).toBe(201);
    const spaceId = (spaceRes.json() as { data: { space: { id: string } } }).data.space.id;

    const offlineLiveList = await app.inject({
      method: 'GET',
      url: '/api/v1/rooms/live',
      headers: { authorization: `Bearer ${viewer.accessToken}` },
    });
    expect(offlineLiveList.statusCode).toBe(200);
    expect(
      (offlineLiveList.json() as { data: { rooms: Array<{ spaceId: string }> } }).data.rooms.some(
        (r) => r.spaceId === spaceId,
      ),
    ).toBe(false);

    const offlineHomeFeed = await app.inject({
      method: 'GET',
      url: '/api/v1/home/feed',
      headers: { authorization: `Bearer ${viewer.accessToken}` },
    });
    expect(offlineHomeFeed.statusCode).toBe(200);
    const homeBefore = offlineHomeFeed.json() as {
      liveRooms: Array<{ spaceId: string }>;
      recommended: Array<{ id: string }>;
    };
    expect(homeBefore.liveRooms.some((r) => r.spaceId === spaceId)).toBe(false);
    expect(homeBefore.recommended.some((s) => s.id === spaceId)).toBe(false);

    // 2. Start live voice session + link a multiplayer game session -> immediately visible in /rooms/live & /home/feed
    const startRes = await app.inject({
      method: 'POST',
      url: `/api/v1/spaces/${spaceId}/sessions`,
      headers: { authorization: `Bearer ${owner.accessToken}` },
      payload: { title: 'Game & Chill Live' },
    });
    expect(startRes.statusCode, startRes.body).toBe(201);
    const sessionId = (startRes.json() as { data: { session: { id: string; maxSpeakers: number } } })
      .data.session.id;

    const gameRes = await app.inject({
      method: 'POST',
      url: '/api/v1/games/sessions',
      headers: { authorization: `Bearer ${owner.accessToken}` },
      payload: {
        gameCode: 'ludo',
        title: 'Ludo Night',
        visibility: 'PUBLIC',
        spaceId,
        voiceSessionId: sessionId,
      },
    });
    expect(gameRes.statusCode, gameRes.body).toBe(201);

    const liveRes = await app.inject({
      method: 'GET',
      url: '/api/v1/rooms/live?activityType=game',
      headers: { authorization: `Bearer ${viewer.accessToken}` },
    });
    expect(liveRes.statusCode).toBe(200);
    const gameRooms = (liveRes.json() as { data: { rooms: Array<Record<string, unknown>> } }).data
      .rooms;
    const found = gameRooms.find((r) => r.sessionId === sessionId);
    expect(found).toBeDefined();
    expect(found).toMatchObject({
      spaceId,
      sessionId,
      spaceLevel: 1,
      unlockedSeats: 5,
    });
    expect(found!.gameSession).toMatchObject({ gameCode: 'ludo' });

    const onlineHome = await app.inject({
      method: 'GET',
      url: '/api/v1/home/feed',
      headers: { authorization: `Bearer ${viewer.accessToken}` },
    });
    expect(onlineHome.statusCode).toBe(200);
    expect(
      (onlineHome.json() as { liveRooms: Array<{ sessionId: string }> }).liveRooms.some(
        (r) => r.sessionId === sessionId,
      ),
    ).toBe(true);

    // 3. End live session -> vanishes from live discovery & Home feed immediately
    const endRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/end`,
      headers: { authorization: `Bearer ${owner.accessToken}` },
    });
    expect(endRes.statusCode).toBe(200);

    const afterEndLive = await app.inject({
      method: 'GET',
      url: '/api/v1/rooms/live',
      headers: { authorization: `Bearer ${viewer.accessToken}` },
    });
    expect(
      (afterEndLive.json() as { data: { rooms: Array<{ sessionId: string }> } }).data.rooms.some(
        (r) => r.sessionId === sessionId,
      ),
    ).toBe(false);
  });

  it('enforces direct join idempotency, Listener role, max 4 Hosts, Co-Host-only primary transfer & no listener succession', async () => {
    const owner = await createCompletedUser(app, 'mh_owner', 'mh_owner', 'Host One');
    const u2 = await createCompletedUser(app, 'mh_u2', 'mh_u2', 'User Two');
    const u3 = await createCompletedUser(app, 'mh_u3', 'mh_u3', 'User Three');
    const u4 = await createCompletedUser(app, 'mh_u4', 'mh_u4', 'User Four');
    const u5 = await createCompletedUser(app, 'mh_u5', 'mh_u5', 'User Five');
    const listenerOnly = await createCompletedUser(app, 'mh_lis', 'mh_lis', 'Plain Listener');

    const spRes = await app.inject({
      method: 'POST',
      url: '/api/v1/spaces',
      headers: { authorization: `Bearer ${owner.accessToken}` },
      payload: {
        name: 'Host Governance Arena',
        category: 'music',
        spaceType: 'PUBLIC_PARTY',
        visibility: 'PUBLIC',
        defaultHostLeavePolicy: 'transfer',
      },
    });
    const spaceId = (spRes.json() as { data: { space: { id: string } } }).data.space.id;

    const stRes = await app.inject({
      method: 'POST',
      url: `/api/v1/spaces/${spaceId}/sessions`,
      headers: { authorization: `Bearer ${owner.accessToken}` },
      payload: { title: 'Governance Room', hostLeavePolicy: 'transfer' },
    });
    const sessData = (stRes.json() as {
      data: {
        session: {
          id: string;
          maxSpeakers: number;
          seats: Array<{ seatNumber: number; isLocked: boolean; occupantUserId: string | null }>;
        };
      };
    }).data.session;
    const sessionId = sessData.id;
    expect(sessData.maxSpeakers).toBe(5);
    expect(sessData.seats.filter((s) => !s.isLocked)).toHaveLength(5);
    expect(sessData.seats.filter((s) => s.isLocked)).toHaveLength(5);

    // Parallel rapid double join by same user -> idempotent LISTENER without duplicate seat/row
    const [j1, j2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/join`,
        headers: { authorization: `Bearer ${u2.accessToken}` },
        payload: {},
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/join`,
        headers: { authorization: `Bearer ${u2.accessToken}` },
        payload: {},
      }),
    ]);
    expect(j1.statusCode).toBe(200);
    expect(j2.statusCode).toBe(200);
    const jBody = j1.json() as {
      data: { role: string; rtcToken: string; session: { mySeatNumber: number | null } };
    };
    expect(jBody.data.role).toBe('LISTENER');
    expect(jBody.data.session.mySeatNumber).toBeNull();
    expect(jBody.data.rtcToken.length).toBeGreaterThan(20);

    // Join u3, u4, u5, listenerOnly
    for (const usr of [u3, u4, u5, listenerOnly]) {
      const r = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/join`,
        headers: { authorization: `Bearer ${usr.accessToken}` },
        payload: {},
      });
      expect(r.statusCode).toBe(200);
    }

    const seatsBeforeU2Res = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${sessionId}/seats`,
      headers: { authorization: `Bearer ${owner.accessToken}` },
    });
    expect(seatsBeforeU2Res.statusCode).toBe(200);
    const seatsBeforeU2 = (seatsBeforeU2Res.json() as { data: { seats: Array<{ id: string; seatNumber: number }> } }).data.seats;

    // u2 claims open seat 1 and is promoted to SPEAKER, then CO_HOST -> CO_HOST MUST preserve u2's seat!
    const claimU2Seat = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/seats/${seatsBeforeU2[1]!.id}/claim`,
      headers: { authorization: `Bearer ${u2.accessToken}` },
    });
    expect(claimU2Seat.statusCode, claimU2Seat.body).toBe(200);
    const u2SeatBefore = (claimU2Seat.json() as { data: { seatNumber: number } }).data.seatNumber;

    const promU2 = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/participants/${u2.userId}/promote`,
      headers: { authorization: `Bearer ${owner.accessToken}` },
    });
    expect(promU2.statusCode).toBe(200);
    expect((promU2.json() as { data: { seatNumber: number } }).data.seatNumber).toBe(u2SeatBefore);

    const coU2 = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/hosts`,
      headers: { authorization: `Bearer ${owner.accessToken}` },
      payload: { userId: u2.userId },
    });
    expect(coU2.statusCode, coU2.body).toBe(200);
    expect((coU2.json() as { data: { seatNumber: number; role: string } }).data).toMatchObject({
      role: 'CO_HOST',
      seatNumber: u2SeatBefore,
    });

    // Assign u3 and u4 as Co-Hosts (Total = 4 Hosts: owner, u2, u3, u4)
    for (const target of [u3, u4]) {
      const co = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/hosts`,
        headers: { authorization: `Bearer ${owner.accessToken}` },
        payload: { userId: target.userId },
      });
      expect(co.statusCode, co.body).toBe(200);
    }

    // Attempt assigning 5th Host (u5) -> MUST fail cleanly with 409 MAX_HOSTS_REACHED
    const fifthHost = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/hosts`,
      headers: { authorization: `Bearer ${owner.accessToken}` },
      payload: { userId: u5.userId },
    });
    expect(fifthHost.statusCode).toBe(409);
    expect((fifthHost.json() as { error: { code: string } }).error.code).toBe('MAX_HOSTS_REACHED');

    // Attempt primary host transfer to non-CO_HOST (listenerOnly) -> MUST reject cleanly
    const badTransfer = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/transfer-primary-host`,
      headers: { authorization: `Bearer ${owner.accessToken}` },
      payload: { targetUserId: listenerOnly.userId },
    });
    expect(badTransfer.statusCode).toBe(409);
    expect((badTransfer.json() as { error: { code: string } }).error.code).toBe(
      'TARGET_MUST_BE_CO_HOST',
    );

    // Transfer Primary Host to active CO_HOST (u2) -> succeeds cleanly with preserved seats & swapped hostDesignation
    const goodTransfer = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/transfer-primary-host`,
      headers: { authorization: `Bearer ${owner.accessToken}` },
      payload: { targetUserId: u2.userId },
    });
    expect(goodTransfer.statusCode, goodTransfer.body).toBe(200);

    const detailAfterTransfer = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${sessionId}`,
      headers: { authorization: `Bearer ${u2.accessToken}` },
    });
    const transferSess = (detailAfterTransfer.json() as {
      data: {
        session: {
          hostUserId: string;
          participants: Array<{ userId: string; role: string; hostDesignation?: string | null; seatNumber: number | null }>;
        };
      };
    }).data.session;
    expect(transferSess.hostUserId).toBe(u2.userId);
    expect(transferSess.participants.find((p) => p.userId === u2.userId)).toMatchObject({
      role: 'HOST',
      hostDesignation: 'PRIMARY',
      seatNumber: u2SeatBefore,
    });
    expect(transferSess.participants.find((p) => p.userId === owner.userId)).toMatchObject({
      role: 'CO_HOST',
      hostDesignation: 'CO_HOST',
    });

    // Remove remaining Co-Hosts (owner, u3, u4), leaving ONLY u2 (HOST) and listenerOnly (LISTENER)
    for (const coUsr of [owner, u3, u4]) {
      const rem = await app.inject({
        method: 'DELETE',
        url: `/api/v1/sessions/${sessionId}/hosts/${coUsr.userId}`,
        headers: { authorization: `Bearer ${u2.accessToken}` },
      });
      expect(rem.statusCode).toBe(200);
    }

    // Now primary Host (u2) leaves -> must NOT promote ordinary listenerOnly to HOST!
    const leaveRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/leave`,
      headers: { authorization: `Bearer ${u2.accessToken}` },
      payload: {},
    });
    expect(leaveRes.statusCode).toBe(200);
    const leaveData = (leaveRes.json() as { data: { newHostUserId: string | null } }).data;
    expect(leaveData.newHostUserId).toBeNull();

    const listenerCheck = await pool.query<{ role: string }>(
      `SELECT role FROM session_participants WHERE session_id = $1 AND user_id = $2`,
      [sessionId, listenerOnly.userId],
    );
    expect(listenerCheck.rows[0]?.role).toBe('LISTENER');
  });

  it('unlocks progressive speaker seats (L1=5 -> L4=6 -> L12=10) via XP and prevents concurrent promote over capacity', async () => {
    const owner = await createCompletedUser(app, 'seat_owner', 'seat_owner', 'Seat Owner');
    const guests = await Promise.all([
      createCompletedUser(app, 'seat_g1', 'seat_g1', 'Guest 1'),
      createCompletedUser(app, 'seat_g2', 'seat_g2', 'Guest 2'),
      createCompletedUser(app, 'seat_g3', 'seat_g3', 'Guest 3'),
      createCompletedUser(app, 'seat_g4', 'seat_g4', 'Guest 4'),
      createCompletedUser(app, 'seat_g5', 'seat_g5', 'Guest 5'),
      createCompletedUser(app, 'seat_g6', 'seat_g6', 'Guest 6'),
    ]);

    const spRes = await app.inject({
      method: 'POST',
      url: '/api/v1/spaces',
      headers: { authorization: `Bearer ${owner.accessToken}` },
      payload: {
        name: 'Progressive Stage Space',
        category: 'general',
        spaceType: 'PUBLIC_PARTY',
        visibility: 'PUBLIC',
      },
    });
    const spaceId = (spRes.json() as { data: { space: { id: string } } }).data.space.id;

    const stRes = await app.inject({
      method: 'POST',
      url: `/api/v1/spaces/${spaceId}/sessions`,
      headers: { authorization: `Bearer ${owner.accessToken}` },
      payload: { title: 'Progressive Seats Stage' },
    });
    const sessionId = (stRes.json() as { data: { session: { id: string } } }).data.session.id;

    for (const g of guests) {
      await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/join`,
        headers: { authorization: `Bearer ${g.accessToken}` },
        payload: {},
      });
    }

    const initialSeatsRes = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${sessionId}/seats`,
      headers: { authorization: `Bearer ${owner.accessToken}` },
    });
    expect(initialSeatsRes.statusCode).toBe(200);
    const initialSeats = (initialSeatsRes.json() as { data: { seats: Array<{ id: string; seatNumber: number; isLocked: boolean }> } }).data.seats;

    // L1: Host owns seat 0 + 4 unlocked seats (1..4) = 5 total. Guests[0..3] claim open seats 1..4 cleanly.
    for (const [idx, g] of guests.slice(0, 4).entries()) {
      const claimRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/seats/${initialSeats[idx + 1]!.id}/claim`,
        headers: { authorization: `Bearer ${g.accessToken}` },
      });
      expect(claimRes.statusCode, claimRes.body).toBe(200);
    }

    // 5th guest attempting to claim seat 5 at Level 1 MUST fail with 409 SEAT_LOCKED (only 5 unlocked seats!)
    const overflowClaim = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/seats/${initialSeats[5]!.id}/claim`,
      headers: { authorization: `Bearer ${guests[4]!.accessToken}` },
    });
    expect(overflowClaim.statusCode).toBe(409);
    expect((overflowClaim.json() as { error: { code: string } }).error.code).toBe('SEAT_LOCKED');

    // Level up Space from Level 1 to Level 4 (+6000 XP -> 6 seats unlocked, +1 new seat!)
    await withTransaction(pool, async (client) => {
      await creditSpaceXpTx(client, {
        spaceId,
        eventType: 'ADMIN_ADJUSTMENT',
        xpDelta: 6000,
        idempotencyKey: `test_unlock_lvl4:${spaceId}`,
        sessionId,
      });
    });

    // Verify GET /api/v1/spaces/:spaceId/level reports Level 4 and 6 unlocked seats
    const lvlRes = await app.inject({
      method: 'GET',
      url: `/api/v1/spaces/${spaceId}/level`,
      headers: { authorization: `Bearer ${owner.accessToken}` },
    });
    expect(lvlRes.statusCode).toBe(200);
    expect((lvlRes.json() as { data: { level: number; unlockedSeats: number } }).data).toMatchObject({
      level: 4,
      unlockedSeats: 6,
    });

    // Now guests[4] and guests[5] race concurrently for that single newly unlocked 6th seat (#5) -> ONLY ONE succeeds!
    const [race1, race2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/seats/${initialSeats[5]!.id}/claim`,
        headers: { authorization: `Bearer ${guests[4]!.accessToken}` },
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/seats/${initialSeats[5]!.id}/claim`,
        headers: { authorization: `Bearer ${guests[5]!.accessToken}` },
      }),
    ]);
    const codes = [race1.statusCode, race2.statusCode].sort();
    expect(codes).toEqual([200, 409]);

    // Level up Space to Level 12+ -> all 10 seats unlocked!
    await withTransaction(pool, async (client) => {
      await creditSpaceXpTx(client, {
        spaceId,
        eventType: 'ADMIN_ADJUSTMENT',
        xpDelta: 100_000,
        idempotencyKey: `test_unlock_lvl12:${spaceId}`,
        sessionId,
      });
    });

    const lockedCheck = await pool.query<{ locked_count: number; unlocked_count: number }>(
      `SELECT
         COUNT(*) FILTER (WHERE is_locked)::INT AS locked_count,
         COUNT(*) FILTER (WHERE NOT is_locked)::INT AS unlocked_count
       FROM session_seats WHERE session_id = $1`,
      [sessionId],
    );
    expect(lockedCheck.rows[0]).toEqual({ locked_count: 0, unlocked_count: 10 });
  });

  it('awards 20%/10%/40% Gift XP across three ledgers, blocks duplicate/non-delivered gifts, and reverses cleanly on refund', async () => {
    const host = await createCompletedUser(app, 'gxp_host', 'gxp_host', 'Gift Receiver');
    const sender = await createCompletedUser(app, 'gxp_sender', 'gxp_sender', 'Gift Sender');

    await creditVerifiedPlayPurchase(pool, {
      userId: sender.userId,
      productId: 'tweo_diamonds_550',
      purchaseToken: `gxp_play_${crypto.randomUUID()}`,
    });

    const giftId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO gifts (id, name, description, icon_key, category, coin_cost, tier, active, display_order)
       VALUES ($1, $2, 'Royal Heart 100-diamond gift for XP test', 'gift_heart_100', 'celebration', 100, 'featured', TRUE, 999)`,
      [giftId, `Royal Heart ${giftId.slice(0, 8)}`],
    );

    const spRes = await app.inject({
      method: 'POST',
      url: '/api/v1/spaces',
      headers: { authorization: `Bearer ${host.accessToken}` },
      payload: {
        name: 'Gift XP Palace',
        category: 'music',
        spaceType: 'PUBLIC_PARTY',
        visibility: 'PUBLIC',
      },
    });
    const spaceId = (spRes.json() as { data: { space: { id: string } } }).data.space.id;

    const stRes = await app.inject({
      method: 'POST',
      url: `/api/v1/spaces/${spaceId}/sessions`,
      headers: { authorization: `Bearer ${host.accessToken}` },
      payload: { title: 'Gift Stage' },
    });
    const sessionId = (stRes.json() as { data: { session: { id: string } } }).data.session.id;

    await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/join`,
      headers: { authorization: `Bearer ${sender.accessToken}` },
      payload: {},
    });

    // Send 100-diamond gift (idempotency replay check included)
    const idem = `gift-xp-${crypto.randomUUID()}`;
    const send1 = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/gifts`,
      headers: { authorization: `Bearer ${sender.accessToken}` },
      payload: {
        recipientUserId: host.userId,
        giftId,
        quantity: 1,
        paymentSource: 'diamonds',
        idempotencyKey: idem,
      },
    });
    expect(send1.statusCode, send1.body).toBe(201);
    const giftTxId = (send1.json() as { data: { giftTransactionId: string } }).data.giftTransactionId;

    // Duplicate replay with same idempotencyKey MUST NOT double credit XP
    const send2 = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/gifts`,
      headers: { authorization: `Bearer ${sender.accessToken}` },
      payload: {
        recipientUserId: host.userId,
        giftId,
        quantity: 1,
        paymentSource: 'diamonds',
        idempotencyKey: idem,
      },
    });
    expect(send2.statusCode).toBe(201);
    expect((send2.json() as { data: { idempotentReplay: boolean } }).data.idempotentReplay).toBe(
      true,
    );

    // Check independent ledgers: Sender=20, Receiver=10, Space=40
    const senderXpRes = await app.inject({
      method: 'GET',
      url: '/api/v1/users/me/xp',
      headers: { authorization: `Bearer ${sender.accessToken}` },
    });
    expect((senderXpRes.json() as { data: { xpTotal: number } }).data.xpTotal).toBe(20);

    const receiverXpRes = await app.inject({
      method: 'GET',
      url: '/api/v1/users/me/xp',
      headers: { authorization: `Bearer ${host.accessToken}` },
    });
    expect((receiverXpRes.json() as { data: { xpTotal: number } }).data.xpTotal).toBe(10);

    const spaceXpRes = await app.inject({
      method: 'GET',
      url: `/api/v1/spaces/${spaceId}/level`,
      headers: { authorization: `Bearer ${host.accessToken}` },
    });
    expect((spaceXpRes.json() as { data: { lifetimeXp: number } }).data.lifetimeXp).toBe(40);

    // Refund gift via admin endpoint -> inserts linked negative reversals (-20, -10, -40) without deleting originals
    const refund1 = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/gifts/${giftTxId}/refund`,
      headers: { cookie: adminCookie },
      payload: { reason: 'Chargeback reversal' },
    });
    expect(refund1.statusCode, refund1.body).toBe(200);
    expect(refund1.json()).toMatchObject({
      senderReversedXp: -20,
      receiverReversedXp: -10,
      spaceReversedXp: -40,
      alreadyReversed: false,
    });

    // Idempotent second refund call returns existing reversal summary without creating duplicate ledger rows
    const refund2 = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/gifts/${giftTxId}/refund`,
      headers: { cookie: adminCookie },
      payload: { reason: 'Duplicate webhook' },
    });
    expect(refund2.statusCode).toBe(200);
    expect(refund2.json()).toMatchObject({
      senderReversedXp: -20,
      receiverReversedXp: -10,
      spaceReversedXp: -40,
      alreadyReversed: true,
    });

    // Verify all balances back to 0 AND original positive ledger rows preserved with reversal_of_id
    const postSender = await app.inject({
      method: 'GET',
      url: '/api/v1/users/me/xp',
      headers: { authorization: `Bearer ${sender.accessToken}` },
    });
    const postSenderData = (postSender.json() as {
      data: { xpTotal: number; transactions: Array<{ eventType: string; xpAmount: number; reversalOfId: string | null }> };
    }).data;
    expect(postSenderData.xpTotal).toBe(0);
    expect(postSenderData.transactions).toHaveLength(2);
    expect(postSenderData.transactions.some((t) => t.eventType === 'XP_REVERSAL' && t.xpAmount === -20 && t.reversalOfId !== null)).toBe(true);

    const postSpaceHist = await app.inject({
      method: 'GET',
      url: `/api/v1/spaces/${spaceId}/xp-history`,
      headers: { authorization: `Bearer ${host.accessToken}` },
    });
    expect(postSpaceHist.statusCode).toBe(200);
    const spaceEvents = (postSpaceHist.json() as {
      data: { events: Array<{ eventType: string; xpAmount: number; reversalOfId: string | null }> };
    }).data.events;
    expect(spaceEvents.some((e) => e.eventType === 'GIFT_SPACE_REWARD' && e.xpAmount === 40)).toBe(true);
    expect(spaceEvents.some((e) => e.eventType === 'XP_REVERSAL' && e.xpAmount === -40 && e.reversalOfId !== null)).toBe(true);

    // Purchase gift into inventory bag and send via inventory -> awards 0 XP by default (`gift_inventory_awards_xp = FALSE`)
    await app.inject({
      method: 'POST',
      url: '/api/v1/wallet/gifts/purchase',
      headers: { authorization: `Bearer ${sender.accessToken}` },
      payload: { giftId, quantity: 1, idempotencyKey: `inv-buy-${crypto.randomUUID()}` },
    });
    const sendInv = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/gifts`,
      headers: { authorization: `Bearer ${sender.accessToken}` },
      payload: {
        recipientUserId: host.userId,
        giftId,
        quantity: 1,
        paymentSource: 'inventory',
        idempotencyKey: `inv-send-${crypto.randomUUID()}`,
      },
    });
    expect(sendInv.statusCode).toBe(201);
    const invSpaceXp = await app.inject({
      method: 'GET',
      url: `/api/v1/spaces/${spaceId}/level`,
      headers: { authorization: `Bearer ${host.accessToken}` },
    });
    expect((invSpaceXp.json() as { data: { lifetimeXp: number } }).data.lifetimeXp).toBe(0);
  });

  it('awards Mic Activation (+5), permanent New-Tag (+10 once), Foreground Active Mic (+1/5m, zero in background), and Listener Milestones (10->+5)', async () => {
    const host = await createCompletedUser(app, 'act_host', 'act_host', 'Act Host');
    const newbie = await createCompletedUser(app, 'act_newbie', 'act_newbie', 'New User');
    const veteran = await createCompletedUser(app, 'act_veteran', 'act_veteran', 'Veteran User');
    // Age veteran account past the 7-day new user window
    await pool.query(
      `UPDATE users SET created_at = now() - interval '15 days' WHERE id = $1`,
      [veteran.userId],
    );

    const sp1Res = await app.inject({
      method: 'POST',
      url: '/api/v1/spaces',
      headers: { authorization: `Bearer ${host.accessToken}` },
      payload: { name: 'Activity XP Room 1', category: 'general', spaceType: 'PUBLIC_PARTY', visibility: 'PUBLIC' },
    });
    const space1Id = (sp1Res.json() as { data: { space: { id: string } } }).data.space.id;

    const sp2Res = await app.inject({
      method: 'POST',
      url: '/api/v1/spaces',
      headers: { authorization: `Bearer ${host.accessToken}` },
      payload: { name: 'Activity XP Room 2', category: 'general', spaceType: 'PUBLIC_PARTY', visibility: 'PUBLIC' },
    });
    const space2Id = (sp2Res.json() as { data: { space: { id: string } } }).data.space.id;

    const st1Res = await app.inject({
      method: 'POST',
      url: `/api/v1/spaces/${space1Id}/sessions`,
      headers: { authorization: `Bearer ${host.accessToken}` },
      payload: { title: 'Mic & Listeners Stage 1' },
    });
    const sess1Id = (st1Res.json() as { data: { session: { id: string } } }).data.session.id;

    for (const u of [newbie, veteran]) {
      await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sess1Id}/join`,
        headers: { authorization: `Bearer ${u.accessToken}` },
        payload: {},
      });
    }

    // 1. LiveKit permission failure rolls back role + awards ZERO Mic Activation & ZERO New-Tag XP!
    livekitSpies.updateParticipantPermissions.mockRejectedValueOnce(new Error('Simulated LiveKit SFU error'));
    const failProm = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sess1Id}/participants/${newbie.userId}/promote`,
      headers: { authorization: `Bearer ${host.accessToken}` },
    });
    expect(failProm.statusCode).toBeGreaterThanOrEqual(400);

    const xpAfterFail = await app.inject({
      method: 'GET',
      url: `/api/v1/spaces/${space1Id}/level`,
      headers: { authorization: `Bearer ${host.accessToken}` },
    });
    expect((xpAfterFail.json() as { data: { lifetimeXp: number } }).data.lifetimeXp).toBe(0);

    // 2. Successful LiveKit promotion for newbie awards +5 MIC_ACTIVATION + +10 NEW_USER_MIC_BONUS (= 15 XP)
    const okPromNewbie = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sess1Id}/participants/${newbie.userId}/promote`,
      headers: { authorization: `Bearer ${host.accessToken}` },
    });
    expect(okPromNewbie.statusCode).toBe(200);

    // Successful promotion for veteran awards ONLY +5 MIC_ACTIVATION (Total Space1 XP = 20)
    const okPromVet = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sess1Id}/participants/${veteran.userId}/promote`,
      headers: { authorization: `Bearer ${host.accessToken}` },
    });
    expect(okPromVet.statusCode).toBe(200);

    // Demote & re-promote newbie in same session -> ZERO duplicate Mic Activation or New-Tag XP!
    await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sess1Id}/participants/${newbie.userId}/demote`,
      headers: { authorization: `Bearer ${host.accessToken}` },
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sess1Id}/participants/${newbie.userId}/promote`,
      headers: { authorization: `Bearer ${host.accessToken}` },
    });

    const xpAfterPromo = await app.inject({
      method: 'GET',
      url: `/api/v1/spaces/${space1Id}/level`,
      headers: { authorization: `Bearer ${host.accessToken}` },
    });
    expect((xpAfterPromo.json() as { data: { lifetimeXp: number } }).data.lifetimeXp).toBe(20);

    // Open session in Space 2 and promote newbie there -> +5 MIC_ACTIVATION ONLY (0 second New-Tag bonus!)
    const st2Res = await app.inject({
      method: 'POST',
      url: `/api/v1/spaces/${space2Id}/sessions`,
      headers: { authorization: `Bearer ${host.accessToken}` },
      payload: { title: 'Second Room' },
    });
    const sess2Id = (st2Res.json() as { data: { session: { id: string } } }).data.session.id;
    await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sess2Id}/join`,
      headers: { authorization: `Bearer ${newbie.accessToken}` },
      payload: {},
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sess2Id}/participants/${newbie.userId}/promote`,
      headers: { authorization: `Bearer ${host.accessToken}` },
    });
    const xpSpace2 = await app.inject({
      method: 'GET',
      url: `/api/v1/spaces/${space2Id}/level`,
      headers: { authorization: `Bearer ${host.accessToken}` },
    });
    expect((xpSpace2.json() as { data: { lifetimeXp: number } }).data.lifetimeXp).toBe(5);

    // 3. Foreground Active Mic Time: 2 x 160s (= 320s > 300s = 5m block) awards +1 XP; Background mode stops accumulation!
    await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sess1Id}/participants/${newbie.userId}/unmute`,
      headers: { authorization: `Bearer ${newbie.accessToken}` },
    });
    // Start active segment via initial foreground heartbeat
    await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sess1Id}/heartbeat`,
      headers: { authorization: `Bearer ${newbie.accessToken}` },
      payload: { isBackgrounded: false },
    });
    for (let i = 0; i < 2; i += 1) {
      await pool.query(
        `UPDATE speaker_time_segments SET last_recorded_at = now() - interval '160 seconds'
         WHERE session_id = $1 AND user_id = $2 AND status = 'active'`,
        [sess1Id, newbie.userId],
      );
      const hb = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sess1Id}/heartbeat`,
        headers: { authorization: `Bearer ${newbie.accessToken}` },
        payload: { isBackgrounded: false },
      });
      expect(hb.statusCode).toBe(200);
    }

    // Transition to background -> closes active segment, mutes mic, accrues 0 extra XP afterward
    const bgRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sess1Id}/presence/state`,
      headers: { authorization: `Bearer ${newbie.accessToken}` },
      payload: { isBackgrounded: true },
    });
    expect(bgRes.statusCode).toBe(200);
    expect((bgRes.json() as { data: { isBackgrounded: boolean; isMuted: boolean } }).data).toMatchObject({
      isBackgrounded: true,
      isMuted: true,
    });

    // Simulate background heartbeats -> must award 0 additional Active Mic XP!
    const bgHb = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sess1Id}/heartbeat`,
      headers: { authorization: `Bearer ${newbie.accessToken}` },
      payload: { isBackgrounded: true },
    });
    expect((bgHb.json() as { data: { activeMicXpAwarded: number } }).data.activeMicXpAwarded).toBe(0);

    const xpAfterMicTime = await app.inject({
      method: 'GET',
      url: `/api/v1/spaces/${space1Id}/level`,
      headers: { authorization: `Bearer ${host.accessToken}` },
    });
    expect((xpAfterMicTime.json() as { data: { lifetimeXp: number } }).data.lifetimeXp).toBe(21); // 20 + 1

    // 4. Listener Milestone: 9 listeners = 0 XP; 10th listener = +5 XP (10 threshold); concurrent join dedups safely!
    const listeners = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        createCompletedUser(app, `act_lis_${idx}`, `act_lis_${idx}`, `Listener ${idx}`),
      ),
    );

    // Join first 9 -> Space1 XP remains 21
    for (const lis of listeners.slice(0, 9)) {
      await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sess1Id}/join`,
        headers: { authorization: `Bearer ${lis.accessToken}` },
        payload: {},
      });
    }
    const xpAt9 = await app.inject({
      method: 'GET',
      url: `/api/v1/spaces/${space1Id}/level`,
      headers: { authorization: `Bearer ${host.accessToken}` },
    });
    expect((xpAt9.json() as { data: { lifetimeXp: number } }).data.lifetimeXp).toBe(21);

    // Concurrent 10th listener + duplicate join -> awards threshold 10 (+5 XP) ONCE ONLY!
    await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sess1Id}/join`,
        headers: { authorization: `Bearer ${listeners[9]!.accessToken}` },
        payload: {},
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sess1Id}/join`,
        headers: { authorization: `Bearer ${listeners[9]!.accessToken}` },
        payload: {},
      }),
    ]);

    const xpAt10 = await app.inject({
      method: 'GET',
      url: `/api/v1/spaces/${space1Id}/level`,
      headers: { authorization: `Bearer ${host.accessToken}` },
    });
    expect((xpAt10.json() as { data: { lifetimeXp: number } }).data.lifetimeXp).toBe(26); // 21 + 5

    // Sanity check Redis presence helper exists on room2 initialization
    expect(redisLayer).toBeDefined();
  }, 60_000);
});
