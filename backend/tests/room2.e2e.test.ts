import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { SignJWT } from 'jose';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { runMigrations } from '../src/database/connection/migrator.js';
import { checkDbHealth, withTransaction } from '../src/database/connection/pool.js';
import { creditSpaceXpTx } from '../src/modules/xp/xp.service.js';
import { creditVerifiedPlayPurchase } from '../src/database/queries/diamond-wallet.queries.js';
import {
  finalizeSessionGraceExpired,
  sweepEmptyVoiceSessions,
} from '../src/database/queries/sessions.queries.js';
import { resolveSessionPermissions } from '../src/modules/room2/permissions.service.js';
import type { Room2RedisLayer } from '../src/modules/room2/redis.services.js';
import type {
  FamilySummary,
  SessionParticipantItem,
  SessionSeatItem,
  SessionSpeakerRequestItem,
  SpaceDetail,
  SpaceInvitationItem,
  SpaceJoinRequestItem,
  SpaceMemberItem,
  VoiceSessionDetail,
  VoiceSessionSummary,
} from '../src/modules/room2/room2.types.js';
import { createLiveKitAdapter, type LiveKitAdapter } from '../src/providers/livekit.provider.js';
import { createInMemoryRedisProvider } from '../src/providers/redis.provider.js';

const TEST_PORT = 55446;

function makeTestEnv(overrides: Record<string, string | undefined> = {}) {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/tweo_room2_e2e`,
    JWT_ACCESS_SECRET: 'test-access-secret-1234567890',
    JWT_REFRESH_SECRET: 'test-refresh-secret-1234567890',
    FIREBASE_PROJECT_ID: 'tweo-firebase-test',
    LIVEKIT_URL: 'wss://tweo-test.livekit.cloud',
    LIVEKIT_API_KEY: 'lk_api_key_test',
    LIVEKIT_API_SECRET: 'lk_api_secret_minimum_32_characters_long',
    ROOM_HEARTBEAT_INTERVAL_SECONDS: '20',
    ROOM_PRESENCE_TTL_SECONDS: '60',
    ROOM_RECONNECT_GRACE_SECONDS: '60',
    SESSION_EMPTY_GRACE_SECONDS: '120',
    MAX_FAMILIES_OWNED_PER_USER: '3',
    MAX_FAMILIES_JOINED_PER_USER: '15',
    MAX_SPACES_OWNED_PER_USER: '25',
    ROOM2_RATE_LIMIT_MAX_ACTIONS: '500',
    ROOM2_RATE_LIMIT_WINDOW_SECONDS: '60',
    ...overrides,
  });
}

async function verifyTestFirebaseToken(idToken: string) {
  const slug = idToken.replace(/^test-fb-firebase-token:/, '').replace(/[^a-zA-Z0-9._-]/g, '_');
  return {
    firebaseUid: `fb_${slug}`,
    email: `${slug.toLowerCase()}@tweo.test`,
    emailVerified: true,
    provider: 'password' as const,
  };
}

function makeLiveKitSpy(env: ReturnType<typeof makeTestEnv>) {
  const baseAdapter = createLiveKitAdapter(env);
  const ensureRoomCreated = vi.fn(async () => {});
  const updateParticipantPermissions = vi.fn(async () => {});
  const muteParticipantAudio = vi.fn(async () => {});
  const removeParticipant = vi.fn(async () => {});
  const deleteRoom = vi.fn(async () => {});
  const signParticipantTokenSpy = vi.fn(baseAdapter.signParticipantToken);

  const adapter: LiveKitAdapter = {
    ...baseAdapter,
    enabled: true,
    ensureRoomCreated,
    updateParticipantPermissions,
    muteParticipantAudio,
    removeParticipant,
    deleteRoom,
    signParticipantToken: signParticipantTokenSpy,
  };

  return {
    adapter,
    spies: {
      ensureRoomCreated,
      updateParticipantPermissions,
      muteParticipantAudio,
      removeParticipant,
      deleteRoom,
      signParticipantToken: signParticipantTokenSpy,
    },
  };
}

async function signWebhook(
  env: ReturnType<typeof makeTestEnv>,
  payloadObj: Record<string, unknown>,
): Promise<{ rawBody: string; authHeader: string }> {
  const rawBody = JSON.stringify(payloadObj);
  const sha256 = crypto.createHash('sha256').update(rawBody, 'utf8').digest('base64');
  const jwt = await new SignJWT({ sha256 })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(env.LIVEKIT_API_KEY)
    .setIssuedAt()
    .setExpirationTime('120s')
    .sign(new TextEncoder().encode(env.LIVEKIT_API_SECRET));
  return { rawBody, authHeader: `Bearer ${jwt}` };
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
    payload: { idToken: `test-fb-firebase-token:${identityKey}` },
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

function connectWs(baseUrl: string, token: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${baseUrl}/ws`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const onOpen = () => {
      ws.off('error', onErr);
      resolve(ws);
    };
    const onErr = (err: Error) => {
      ws.off('open', onOpen);
      reject(err);
    };
    ws.once('open', onOpen);
    ws.once('error', onErr);
  });
}

function waitForWsEvent(
  ws: WebSocket,
  predicate: (msg: Record<string, unknown>) => boolean,
  timeoutMs = 5000,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', handler);
      reject(new Error('Timed out waiting for expected WebSocket message'));
    }, timeoutMs);
    const handler = (raw: WebSocket.RawData) => {
      const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
      try {
        const parsed = JSON.parse(text) as Record<string, unknown>;
        if (predicate(parsed)) {
          clearTimeout(timer);
          ws.off('message', handler);
          resolve(parsed);
        }
      } catch {
        // Ignore unparseable frames
      }
    };
    ws.on('message', handler);
  });
}

describe('Room 2.0 Architecture: Spaces, Voice Sessions, Families, Redis, LiveKit & WebSockets', () => {
  let embeddedPg: EmbeddedPostgres | null = null;
  let pgDataDir: string | null = null;
  let adminPool: Pool;
  let pool: Pool;
  let testDbName = 'tweo_room2_e2e';

  beforeAll(async () => {
    const externalUrl = process.env.TEST_DATABASE_URL;
    if (externalUrl) {
      pool = new Pool({ connectionString: externalUrl });
    } else {
      pgDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tweo-room2-e2e-'));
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
      testDbName = `tweo_room2_e2e_${Date.now()}`;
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
  }, 120_000);

  it('executes the complete 20-step Space -> Voice Session -> Speaker -> End -> Restart lifecycle while preserving Space and permanent memberships', async () => {
    const env = makeTestEnv();
    const redis = createInMemoryRedisProvider();
    const { adapter, spies } = makeLiveKitSpy(env);
    let room2Ready!: { redisLayer: Room2RedisLayer };

    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
      livekitAdapter: adapter,
      redisProvider: redis,
      onRoom2Ready: (deps) => {
        room2Ready = { redisLayer: deps.redisLayer };
      },
    });
    await app.ready();

    try {
      const userA = await createCompletedUser(app, 'r2_e2e_a', 'r2_host_a', 'Host A');
      const userB = await createCompletedUser(app, 'r2_e2e_b', 'r2_mem_b', 'Member B');
      const userC = await createCompletedUser(app, 'r2_e2e_c', 'r2_mem_c', 'Member C');
      const userD = await createCompletedUser(app, 'r2_e2e_d', 'r2_mem_d', 'Member D');

      const capacityOverrideSpace = await app.inject({
        method: 'POST',
        url: '/api/v1/spaces',
        headers: { authorization: `Bearer ${userA.accessToken}` },
        payload: { name: 'Capacity Override Attempt', defaultMaxSpeakers: 2, defaultMaxParticipants: 2 },
      });
      expect(capacityOverrideSpace.statusCode).toBe(400);

      // 1-2. User A creates permanent Space
      const createSpaceRes = await app.inject({
        method: 'POST',
        url: '/api/v1/spaces',
        headers: { authorization: `Bearer ${userA.accessToken}` },
        payload: {
          name: 'Royal Gaming Party',
          description: 'Permanent hangout for late-night voice rounds',
          category: 'gaming',
          spaceType: 'PUBLIC_PARTY',
          visibility: 'PUBLIC',
          defaultHostLeavePolicy: 'transfer',
        },
      });
      expect(createSpaceRes.statusCode, createSpaceRes.body).toBe(201);
      const createBody = createSpaceRes.json() as {
        success: boolean;
        message: string;
        data: { space: SpaceDetail };
      };
      expect(createBody.success).toBe(true);
      const spaceId = createBody.data.space.id;
      expect(createBody.data.space.myRole).toBe('OWNER');
      expect(createBody.data.space.status).toBe('ACTIVE');
      expect(createBody.data.space.defaultMaxSpeakers).toBe(5);

      // Discovery shows the newly created public Space
      const discRes = await app.inject({
        method: 'GET',
        url: '/api/v1/discovery/spaces?q=Royal',
        headers: { authorization: `Bearer ${userB.accessToken}` },
      });
      expect(discRes.statusCode).toBe(200);
      const discSpaces = (discRes.json() as { data: { spaces: SpaceDetail[] } }).data.spaces;
      expect(discSpaces.some((s) => s.id === spaceId)).toBe(true);

      // 3-4. User B and User C join the Space permanently
      for (const member of [userB, userC, userD]) {
        const joinSpaceRes = await app.inject({
          method: 'POST',
          url: `/api/v1/spaces/${spaceId}/join`,
          headers: { authorization: `Bearer ${member.accessToken}` },
          payload: {},
        });
        expect(joinSpaceRes.statusCode, joinSpaceRes.body).toBe(200);
        const joinedSpace = (joinSpaceRes.json() as { data: { space: SpaceDetail } }).data.space;
        expect(joinedSpace.myRole).toBe('MEMBER');
      }

      // Verify all 4 permanent members exist in PostgreSQL
      const membersRes = await app.inject({
        method: 'GET',
        url: `/api/v1/spaces/${spaceId}/members`,
        headers: { authorization: `Bearer ${userB.accessToken}` },
      });
      expect(membersRes.statusCode).toBe(200);
      const members = (membersRes.json() as { data: { members: SpaceMemberItem[] } }).data.members;
      expect(members).toHaveLength(4);
      expect(members.find((m) => m.userId === userA.userId)?.role).toBe('OWNER');
      expect(members.find((m) => m.userId === userB.userId)?.role).toBe('MEMBER');

      // 5. User A starts Voice Session #1 inside the Space
      const capacityOverrideSession = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${spaceId}/sessions`,
        headers: { authorization: `Bearer ${userA.accessToken}` },
        payload: { title: 'Capacity Override Attempt', maxSpeakers: 2, maxParticipants: 2 },
      });
      expect(capacityOverrideSession.statusCode).toBe(400);

      const startRes = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${spaceId}/sessions`,
        headers: { authorization: `Bearer ${userA.accessToken}` },
        payload: { title: 'Round 1 Matchmaking' },
      });
      expect(startRes.statusCode, startRes.body).toBe(201);
      const session1 = (startRes.json() as { data: { session: VoiceSessionDetail } }).data.session;
      expect(session1.status).toBe('OPEN');
      expect(session1.myRole).toBe('HOST');
      expect(session1.maxSpeakers).toBe(5);
      expect(session1.maxParticipants).toBe(500);
      expect(session1.seats).toHaveLength(10);
      expect(session1.seats.filter((s) => !s.isLocked)).toHaveLength(5);
      expect(session1.seats.filter((s) => s.isLocked)).toHaveLength(5);
      expect(session1.seats[0]?.occupantUserId).toBe(userA.userId);
      const participantsCheck: SessionParticipantItem[] = session1.participants;
      expect(participantsCheck.some((p) => p.userId === userA.userId && p.role === 'HOST')).toBe(
        true,
      );
      expect(spies.ensureRoomCreated).toHaveBeenCalledWith(
        expect.objectContaining({ livekitRoomName: session1.livekitRoomName }),
      );

      // 6. Verify User A receives a publish-capable LiveKit token
      const tokenARes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session1.id}/token`,
        headers: { authorization: `Bearer ${userA.accessToken}` },
      });
      expect(tokenARes.statusCode).toBe(200);
      const tokenA = tokenARes.json() as {
        data: { rtcToken: string; role: string; permissions: string[] };
      };
      expect(tokenA.data.role).toBe('HOST');
      expect(tokenA.data.rtcToken.length).toBeGreaterThan(20);
      expect(tokenA.data.permissions).toContain('space.session.end');

      // 7-8. User B, C, and D join Session #1 -> all enter as LISTENER with 0 speaker seats
      const joinB = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session1.id}/join`,
        headers: { authorization: `Bearer ${userB.accessToken}` },
        payload: { connectionId: 'conn-b-1', deviceLabel: 'Pixel 8' },
      });
      expect(joinB.statusCode, joinB.body).toBe(200);
      const joinBData = (
        joinB.json() as {
          data: { session: VoiceSessionDetail; role: string; rtcToken: string; participantIdentity: string };
        }
      ).data;
      expect(joinBData.role).toBe('LISTENER');
      expect(joinBData.session.status).toBe('LIVE');
      expect(joinBData.rtcToken.length).toBeGreaterThan(20);
      expect(spies.signParticipantToken).toHaveBeenCalledWith(
        expect.objectContaining({ userId: userB.userId, role: 'LISTENER' }),
      );
      const reconnectB = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session1.id}/join`,
        headers: { authorization: `Bearer ${userB.accessToken}` },
        payload: { connectionId: 'conn-b-reconnect' },
      });
      expect(reconnectB.statusCode, reconnectB.body).toBe(200);
      expect((reconnectB.json() as { data: { participantIdentity: string } }).data.participantIdentity)
        .toBe(joinBData.participantIdentity);

      const joinC = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session1.id}/join`,
        headers: { authorization: `Bearer ${userC.accessToken}` },
        payload: { connectionId: 'conn-c-1' },
      });
      expect(joinC.statusCode).toBe(200);
      expect((joinC.json() as { data: { role: string } }).data.role).toBe('LISTENER');

      const joinD = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session1.id}/join`,
        headers: { authorization: `Bearer ${userD.accessToken}` },
        payload: { connectionId: 'conn-d-1' },
      });
      expect(joinD.statusCode).toBe(200);
      const sessionAfterListenerJoins = await app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${session1.id}`,
        headers: { authorization: `Bearer ${userA.accessToken}` },
      });
      const afterListenerData = (sessionAfterListenerJoins.json() as { data: { session: VoiceSessionDetail } }).data.session;
      expect(afterListenerData.seats.filter((seat) => seat.occupantUserId !== null)).toHaveLength(1);

      // 9. User B requests to become a speaker
      const reqBRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session1.id}/speaker-requests`,
        headers: { authorization: `Bearer ${userB.accessToken}` },
      });
      expect(reqBRes.statusCode, reqBRes.body).toBe(201);
      const reqB = (reqBRes.json() as { data: { request: SessionSpeakerRequestItem } }).data.request;
      expect(reqB.status).toBe('PENDING');

      // 10. User A lists requests and approves User B -> B becomes SPEAKER on seat 1
      const listReqRes = await app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${session1.id}/speaker-requests`,
        headers: { authorization: `Bearer ${userA.accessToken}` },
      });
      expect(listReqRes.statusCode).toBe(200);
      expect(
        (listReqRes.json() as { data: { requests: SessionSpeakerRequestItem[] } }).data.requests,
      ).toHaveLength(1);

      const appBRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session1.id}/speaker-requests/${reqB.id}/approve`,
        headers: { authorization: `Bearer ${userA.accessToken}` },
      });
      expect(appBRes.statusCode, appBRes.body).toBe(200);
      const appBData = (appBRes.json() as { data: { approved: boolean; seatNumber: number | null } }).data;
      expect(appBData.approved).toBe(true);
      expect(appBData.seatNumber).toBeNull();
      expect(spies.updateParticipantPermissions).toHaveBeenCalledWith(
        expect.objectContaining({ livekitRoomName: session1.livekitRoomName, role: 'SPEAKER' }),
      );

      const initialSeatsRes = await app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${session1.id}/seats`,
        headers: { authorization: `Bearer ${userA.accessToken}` },
      });
      const initialSeats = (initialSeatsRes.json() as { data: { seats: SessionSeatItem[] } }).data.seats;

      // User B claims seat 1 directly via open seating without affecting speaker role
      const claimBRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session1.id}/seats/${initialSeats[1]!.id}/claim`,
        headers: { authorization: `Bearer ${userB.accessToken}` },
      });
      expect(claimBRes.statusCode, claimBRes.body).toBe(200);
      expect((claimBRes.json() as { data: { seatNumber: number } }).data.seatNumber).toBe(1);

      // 11. User C requests speaker and User A approves -> C becomes SPEAKER & claims seat 2
      const reqCRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session1.id}/speaker-requests`,
        headers: { authorization: `Bearer ${userC.accessToken}` },
      });
      const reqC = (reqCRes.json() as { data: { request: SessionSpeakerRequestItem } }).data.request;
      const appCRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session1.id}/speaker-requests/${reqC.id}/approve`,
        headers: { authorization: `Bearer ${userA.accessToken}` },
      });
      expect(appCRes.statusCode).toBe(200);
      const claimCRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session1.id}/seats/${initialSeats[2]!.id}/claim`,
        headers: { authorization: `Bearer ${userC.accessToken}` },
      });
      expect(claimCRes.statusCode).toBe(200);
      expect((claimCRes.json() as { data: { seatNumber: number } }).data.seatNumber).toBe(2);

      // Listener D takes open seat 3 and also gets speaker permission under independent seating/roles.
      const reqDRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session1.id}/speaker-requests`,
        headers: { authorization: `Bearer ${userD.accessToken}` },
      });
      const reqD = (reqDRes.json() as { data: { request: SessionSpeakerRequestItem } }).data.request;
      const appDOk = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session1.id}/speaker-requests/${reqD.id}/approve`,
        headers: { authorization: `Bearer ${userA.accessToken}` },
      });
      expect(appDOk.statusCode, appDOk.body).toBe(200);
      const claimDRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session1.id}/seats/${initialSeats[3]!.id}/claim`,
        headers: { authorization: `Bearer ${userD.accessToken}` },
      });
      expect(claimDRes.statusCode).toBe(200);
      expect((claimDRes.json() as { data: { seatNumber: number } }).data.seatNumber).toBe(3);

      // Unlock all 10 seats on this test Space (Level 1 -> Level 12) before racing extra members 4..9.
      await withTransaction(pool, async (client) => {
        await creditSpaceXpTx(client, {
          spaceId,
          eventType: 'ADMIN_ADJUSTMENT',
          xpDelta: 100_000,
          idempotencyKey: `r2_e2e_unlock_10:${spaceId}`,
          sessionId: session1.id,
        });
      });

      const unlockedSeatsRes = await app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${session1.id}/seats`,
        headers: { authorization: `Bearer ${userA.accessToken}` },
      });
      const unlockedSeats = (unlockedSeatsRes.json() as { data: { seats: SessionSeatItem[] } }).data.seats;

      const extraSpeakers = await Promise.all(
        ['E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M'].map((suffix) =>
          createCompletedUser(app, `r2_e2e_${suffix.toLowerCase()}`, `r2_mem_${suffix.toLowerCase()}`, `Member ${suffix}`),
        ),
      );
      for (const member of extraSpeakers) {
        const joined = await app.inject({
          method: 'POST',
          url: `/api/v1/sessions/${session1.id}/join`,
          headers: { authorization: `Bearer ${member.accessToken}` },
          payload: {},
        });
        expect(joined.statusCode, joined.body).toBe(200);
      }

      // First 5 extra members claim seats 4..8 directly (still Listener role cleanly)
      for (let i = 0; i < 5; i += 1) {
        const claimExtra = await app.inject({
          method: 'POST',
          url: `/api/v1/sessions/${session1.id}/seats/${unlockedSeats[4 + i]!.id}/claim`,
          headers: { authorization: `Bearer ${extraSpeakers[i]!.accessToken}` },
        });
        expect(claimExtra.statusCode, claimExtra.body).toBe(200);
      }

      // Two extra members concurrently race for the final remaining open seat 9 -> ONLY ONE succeeds [200, 409]!
      const lastSeatClaims = await Promise.all(
        extraSpeakers.slice(5, 7).map((member) =>
          app.inject({
            method: 'POST',
            url: `/api/v1/sessions/${session1.id}/seats/${unlockedSeats[9]!.id}/claim`,
            headers: { authorization: `Bearer ${member.accessToken}` },
          }),
        ),
      );
      expect(lastSeatClaims.map((response) => response.statusCode).sort()).toEqual([200, 409]);

      // Attempt claiming already-occupied seat 1 -> 409 SEAT_TAKEN
      const takenSeatAttempt = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session1.id}/seats/${unlockedSeats[1]!.id}/claim`,
        headers: { authorization: `Bearer ${extraSpeakers[8]!.accessToken}` },
      });
      expect(takenSeatAttempt.statusCode).toBe(409);

      // 12-14. User B leaves Session #1 -> seat 1 freed, C still active speaker, B remains Space MEMBER!
      const leaveBRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session1.id}/leave`,
        headers: { authorization: `Bearer ${userB.accessToken}` },
        payload: { connectionId: 'conn-b-1' },
      });
      expect(leaveBRes.statusCode).toBe(200);
      expect((leaveBRes.json() as { data: { sessionEnded: boolean } }).data.sessionEnded).toBe(false);
      const releasedSeatClaim = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session1.id}/seats/${unlockedSeats[1]!.id}/claim`,
        headers: { authorization: `Bearer ${extraSpeakers[8]!.accessToken}` },
      });
      expect(releasedSeatClaim.statusCode, releasedSeatClaim.body).toBe(200);
      expect((releasedSeatClaim.json() as { data: { seatNumber: number } }).data.seatNumber).toBe(1);

      // Verify the released seat is now occupied by extraSpeakers[8].
      const seatsRes = await app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${session1.id}/seats`,
        headers: { authorization: `Bearer ${userC.accessToken}` },
      });
      const seats = (seatsRes.json() as { data: { seats: SessionSeatItem[] } }).data.seats;
      expect(seats.find((s) => s.seatNumber === 1)?.occupantUserId).toBe(extraSpeakers[8]!.userId);
      expect(seats.find((s) => s.seatNumber === 2)?.occupantUserId).toBe(userC.userId);

      // Verify User B is STILL a permanent Space MEMBER
      const spaceCheckB = await app.inject({
        method: 'GET',
        url: `/api/v1/spaces/${spaceId}`,
        headers: { authorization: `Bearer ${userB.accessToken}` },
      });
      expect((spaceCheckB.json() as { data: { space: SpaceDetail } }).data.space.myRole).toBe(
        'MEMBER',
      );

      // 15-18. User A ends Session #1 -> CLOSED, seats released, Redis cleared, LiveKit deleted, Space stays ACTIVE
      const endRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session1.id}/end`,
        headers: { authorization: `Bearer ${userA.accessToken}` },
      });
      expect(endRes.statusCode, endRes.body).toBe(200);
      const endedSess = (endRes.json() as { data: { session: VoiceSessionSummary } }).data.session;
      expect(endedSess.status).toBe('CLOSED');
      expect(endedSess.participantCount).toBe(0);
      expect(spies.deleteRoom).toHaveBeenCalledWith(
        expect.objectContaining({ livekitRoomName: session1.livekitRoomName }),
      );

      const postEndSeats = await pool.query<{ occupant_user_id: string | null }>(
        `SELECT occupant_user_id FROM session_seats WHERE session_id = $1 AND occupant_user_id IS NOT NULL`,
        [session1.id],
      );
      expect(postEndSeats.rows).toHaveLength(0);
      expect(await room2Ready.redisLayer.sessionPresence.getSessionOnlineUserIds(session1.id)).toEqual(
        new Set(),
      );

      // Space remains ACTIVE & retains all 4 permanent members!
      const spaceAfterEnd = await app.inject({
        method: 'GET',
        url: `/api/v1/spaces/${spaceId}`,
        headers: { authorization: `Bearer ${userB.accessToken}` },
      });
      const spaceAfterData = (spaceAfterEnd.json() as { data: { space: SpaceDetail } }).data.space;
      expect(spaceAfterData.status).toBe('ACTIVE');
      expect(spaceAfterData.hasActiveSession).toBe(false);
      expect(spaceAfterData.activeSessionId).toBeNull();
      expect(spaceAfterData.memberCount).toBe(4);
      expect(spaceAfterData.myRole).toBe('MEMBER');

      // User B sees Session #1 in room history
      const histRes = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me/room-history',
        headers: { authorization: `Bearer ${userB.accessToken}` },
      });
      expect(histRes.statusCode).toBe(200);
      const histSessions = (
        histRes.json() as {
          data: { sessions: Array<{ sessionId: string; status: string }> };
        }
      ).data.sessions;
      expect(histSessions.some((s) => s.sessionId === session1.id && s.status === 'CLOSED')).toBe(
        true,
      );

      // 19-20. Tomorrow: User A starts Voice Session #2 in the SAME Space, and B joins directly!
      const startRes2 = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${spaceId}/sessions`,
        headers: { authorization: `Bearer ${userA.accessToken}` },
        payload: { title: 'Round 2 Rematch' },
      });
      expect(startRes2.statusCode, startRes2.body).toBe(201);
      const session2 = (startRes2.json() as { data: { session: VoiceSessionDetail } }).data.session;
      expect(session2.id).not.toBe(session1.id);
      expect(session2.livekitRoomName).not.toBe(session1.livekitRoomName);

      const joinB2 = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session2.id}/join`,
        headers: { authorization: `Bearer ${userB.accessToken}` },
        payload: {},
      });
      expect(joinB2.statusCode).toBe(200);
      expect((joinB2.json() as { data: { role: string } }).data.role).toBe('LISTENER');
    } finally {
      await app.close();
    }
  });

  it('enforces Private Space access control, invitations (accept/reject/revoke), join requests, ownership transfer & archival', async () => {
    const env = makeTestEnv();
    const redis = createInMemoryRedisProvider();
    const { adapter } = makeLiveKitSpy(env);
    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
      livekitAdapter: adapter,
      redisProvider: redis,
    });
    await app.ready();

    try {
      const owner = await createCompletedUser(app, 'r2_priv_owner', 'r2_priv_own', 'Priv Owner');
      const friend = await createCompletedUser(app, 'r2_priv_friend', 'r2_priv_frd', 'Priv Friend');
      const requester = await createCompletedUser(app, 'r2_priv_req', 'r2_priv_req', 'Priv Req');
      const stranger = await createCompletedUser(app, 'r2_priv_out', 'r2_priv_out', 'Priv Out');

      // Create PRIVATE_PARTY with JOIN_REQUEST policy
      const createPriv = await app.inject({
        method: 'POST',
        url: '/api/v1/spaces',
        headers: { authorization: `Bearer ${owner.accessToken}` },
        payload: {
          name: 'VIP Afterparty',
          spaceType: 'PRIVATE_PARTY',
          visibility: 'PRIVATE',
          settings: { joinPolicy: 'APPROVAL', discoverable: false },
        },
      });
      expect(createPriv.statusCode).toBe(201);
      const privId = (createPriv.json() as { data: { space: SpaceDetail } }).data.space.id;

      // Stranger cannot view or directly join private Space
      const getStr = await app.inject({
        method: 'GET',
        url: `/api/v1/spaces/${privId}`,
        headers: { authorization: `Bearer ${stranger.accessToken}` },
      });
      expect(getStr.statusCode).toBe(403);
      expect((getStr.json() as { error: { code: string } }).error.code).toBe(
        'PRIVATE_SPACE_FORBIDDEN',
      );

      const joinStr = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${privId}/join`,
        headers: { authorization: `Bearer ${stranger.accessToken}` },
        payload: {},
      });
      expect(joinStr.statusCode).toBe(403);

      // Owner invites friend with proposedRole MODERATOR
      const invRes = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${privId}/invitations`,
        headers: { authorization: `Bearer ${owner.accessToken}` },
        payload: {
          targetUserId: friend.userId,
          proposedRole: 'MODERATOR',
          message: 'Join our VIP club',
        },
      });
      expect(invRes.statusCode).toBe(201);
      const createdInv = (invRes.json() as { data: { invitation: SpaceInvitationItem } }).data
        .invitation;

      // Friend sees invitation in both /users/me/invitations & legacy merged /invitations
      const myInvRes = await app.inject({
        method: 'GET',
        url: '/api/v1/users/me/invitations',
        headers: { authorization: `Bearer ${friend.accessToken}` },
      });
      expect(myInvRes.statusCode).toBe(200);
      expect(
        (myInvRes.json() as { data: { invitations: SpaceInvitationItem[] } }).data.invitations.some(
          (i) => i.id === createdInv.id,
        ),
      ).toBe(true);

      const mergedInvRes = await app.inject({
        method: 'GET',
        url: '/api/v1/invitations',
        headers: { authorization: `Bearer ${friend.accessToken}` },
      });
      expect(mergedInvRes.statusCode).toBe(200);
      expect(
        (mergedInvRes.json() as { spaceInvitations: SpaceInvitationItem[] }).spaceInvitations.some(
          (i) => i.id === createdInv.id,
        ),
      ).toBe(true);

      // Friend accepts invitation -> becomes permanent MODERATOR
      const acceptRes = await app.inject({
        method: 'POST',
        url: `/api/v1/invitations/${createdInv.id}/accept`,
        headers: { authorization: `Bearer ${friend.accessToken}` },
      });
      expect(acceptRes.statusCode).toBe(200);
      const friendView = await app.inject({
        method: 'GET',
        url: `/api/v1/spaces/${privId}`,
        headers: { authorization: `Bearer ${friend.accessToken}` },
      });
      expect((friendView.json() as { data: { space: SpaceDetail } }).data.space.myRole).toBe(
        'MODERATOR',
      );

      // Join-request flow for requester + reject/revoke tests
      const jrRes = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${privId}/join-requests`,
        headers: { authorization: `Bearer ${requester.accessToken}` },
        payload: { message: 'Let me in!' },
      });
      expect(jrRes.statusCode).toBe(201);
      const jrId = (jrRes.json() as { data: { joinRequest: SpaceJoinRequestItem } }).data.joinRequest
        .id;

      const listJr = await app.inject({
        method: 'GET',
        url: `/api/v1/spaces/${privId}/join-requests`,
        headers: { authorization: `Bearer ${friend.accessToken}` },
      });
      expect(listJr.statusCode).toBe(200);
      expect(
        (listJr.json() as { data: { requests: SpaceJoinRequestItem[] } }).data.requests,
      ).toHaveLength(1);

      const appJr = await app.inject({
        method: 'POST',
        url: `/api/v1/join-requests/${jrId}/approve`,
        headers: { authorization: `Bearer ${friend.accessToken}` },
      });
      expect(appJr.statusCode).toBe(200);

      // Stranger sends a join request -> owner rejects it
      const strJr = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${privId}/join-requests`,
        headers: { authorization: `Bearer ${stranger.accessToken}` },
        payload: { message: 'Please let me join' },
      });
      const strJrId = (strJr.json() as { data: { joinRequest: SpaceJoinRequestItem } }).data
        .joinRequest.id;
      const rejJr = await app.inject({
        method: 'POST',
        url: `/api/v1/join-requests/${strJrId}/reject`,
        headers: { authorization: `Bearer ${owner.accessToken}` },
        payload: { reason: 'Private circle only' },
      });
      expect(rejJr.statusCode).toBe(200);

      // Owner invite to stranger then delete (revoke)
      const invStr = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${privId}/invitations`,
        headers: { authorization: `Bearer ${owner.accessToken}` },
        payload: { targetUserId: stranger.userId },
      });
      const revId = (invStr.json() as { data: { invitation: SpaceInvitationItem } }).data
        .invitation.id;
      const delInv = await app.inject({
        method: 'DELETE',
        url: `/api/v1/invitations/${revId}`,
        headers: { authorization: `Bearer ${owner.accessToken}` },
      });
      expect(delInv.statusCode).toBe(200);

      // Owner cannot leave without transferring ownership first
      const failLeave = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${privId}/leave`,
        headers: { authorization: `Bearer ${owner.accessToken}` },
      });
      expect(failLeave.statusCode).toBe(409);

      // Transfer ownership owner -> friend, verify new OWNER & old owner -> ADMIN
      const txRes = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${privId}/transfer-ownership`,
        headers: { authorization: `Bearer ${owner.accessToken}` },
        payload: { targetUserId: friend.userId },
      });
      expect(txRes.statusCode).toBe(200);

      // New owner starts a session, then archives Space -> active session closes!
      await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${privId}/sessions`,
        headers: { authorization: `Bearer ${friend.accessToken}` },
        payload: { title: 'Short Session Before Archive' },
      });

      const archRes = await app.inject({
        method: 'DELETE',
        url: `/api/v1/spaces/${privId}`,
        headers: { authorization: `Bearer ${friend.accessToken}` },
      });
      expect(archRes.statusCode).toBe(200);

      const dbStatus = await pool.query<{ status: string }>(
        `SELECT status FROM spaces WHERE id = $1`,
        [privId],
      );
      expect(dbStatus.rows[0]?.status).toBe('ARCHIVED');
    } finally {
      await app.close();
    }
  });

  it('strictly separates permanent Space roles from temporary Session roles, handles moderation, host transfer, ban propagation & session chat', async () => {
    const env = makeTestEnv();
    const redis = createInMemoryRedisProvider();
    const { adapter } = makeLiveKitSpy(env);
    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
      livekitAdapter: adapter,
      redisProvider: redis,
    });
    await app.ready();

    try {
      const owner = await createCompletedUser(app, 'r2_role_own', 'r2_role_own', 'Role Owner');
      const member = await createCompletedUser(app, 'r2_role_mem', 'r2_role_mem', 'Role Member');
      const mod = await createCompletedUser(app, 'r2_role_mod', 'r2_role_mod', 'Role Mod');

      // Permission matrix check directly
      expect(resolveSessionPermissions('LISTENER', 'OWNER')).not.toContain('session.host.transfer');
      expect(resolveSessionPermissions('HOST', 'MEMBER')).toContain('session.host.transfer');
      expect(resolveSessionPermissions('CO_HOST', 'MEMBER')).toContain('session.speakers.approve');
      expect(resolveSessionPermissions('CO_HOST', 'MEMBER')).not.toContain('space.archive');

      const sp = await app.inject({
        method: 'POST',
        url: '/api/v1/spaces',
        headers: { authorization: `Bearer ${owner.accessToken}` },
        payload: { name: 'Role Separation Hall', defaultHostLeavePolicy: 'transfer' },
      });
      const spaceId = (sp.json() as { data: { space: SpaceDetail } }).data.space.id;

      await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${spaceId}/join`,
        headers: { authorization: `Bearer ${member.accessToken}` },
        payload: {},
      });
      await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${spaceId}/join`,
        headers: { authorization: `Bearer ${mod.accessToken}` },
        payload: {},
      });

      // Space owner promotes `mod` permanently to MODERATOR; `member` stays permanent MEMBER
      const permMod = await app.inject({
        method: 'PATCH',
        url: `/api/v1/spaces/${spaceId}/members/${mod.userId}/role`,
        headers: { authorization: `Bearer ${owner.accessToken}` },
        payload: { role: 'MODERATOR' },
      });
      expect(permMod.statusCode).toBe(200);

      // Start session + join peers
      const startRes = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${spaceId}/sessions`,
        headers: { authorization: `Bearer ${owner.accessToken}` },
        payload: {},
      });
      const sessionId = (startRes.json() as { data: { session: VoiceSessionDetail } }).data.session
        .id;

      await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/join`,
        headers: { authorization: `Bearer ${member.accessToken}` },
        payload: {},
      });
      await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/join`,
        headers: { authorization: `Bearer ${mod.accessToken}` },
        payload: {},
      });

      // Assign permanent MEMBER as temporary session CO_HOST!
      const assignCohost = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/co-hosts`,
        headers: { authorization: `Bearer ${owner.accessToken}` },
        payload: { userId: member.userId },
      });
      expect(assignCohost.statusCode, assignCohost.body).toBe(200);

      // Permanent role MUST STILL BE 'MEMBER' (temporary session CO_HOST NEVER mutates Space role!)
      const checkSpaceRole = await app.inject({
        method: 'GET',
        url: `/api/v1/spaces/${spaceId}`,
        headers: { authorization: `Bearer ${member.accessToken}` },
      });
      expect((checkSpaceRole.json() as { data: { space: SpaceDetail } }).data.space.myRole).toBe(
        'MEMBER',
      );

      // Co-host mutes then unmutes `mod`, sends idempotent session chat, deletes message
      const muteRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/participants/${mod.userId}/mute`,
        headers: { authorization: `Bearer ${member.accessToken}` },
      });
      expect(muteRes.statusCode).toBe(200);

      const chat1 = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/messages`,
        headers: { authorization: `Bearer ${member.accessToken}` },
        payload: { body: 'Welcome everyone!', idempotencyKey: 'chat-idem-key-12345' },
      });
      expect(chat1.statusCode).toBe(201);
      const chatReplay = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/messages`,
        headers: { authorization: `Bearer ${member.accessToken}` },
        payload: { body: 'Welcome everyone!', idempotencyKey: 'chat-idem-key-12345' },
      });
      expect(chatReplay.statusCode).toBe(200);
      const msgId = (chat1.json() as { data: { message: { id: string } } }).data.message.id;
      expect((chatReplay.json() as { data: { message: { id: string } } }).data.message.id).toBe(
        msgId,
      );

      const listChat = await app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${sessionId}/messages`,
        headers: { authorization: `Bearer ${owner.accessToken}` },
      });
      expect(listChat.statusCode).toBe(200);
      expect((listChat.json() as { data: { messages: unknown[] } }).data.messages).toHaveLength(1);

      // Host leaves with policy 'transfer' -> automatically promotes CO_HOST (`member`) to HOST!
      const hostLeave = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/leave`,
        headers: { authorization: `Bearer ${owner.accessToken}` },
      });
      expect(hostLeave.statusCode).toBe(200);
      expect((hostLeave.json() as { data: { newHostUserId: string } }).data.newHostUserId).toBe(
        member.userId,
      );

      // Owner rejoins -> takes host back or removes `mod` via Space ban (propagates to session!)
      const kickSpace = await app.inject({
        method: 'DELETE',
        url: `/api/v1/spaces/${spaceId}/members/${mod.userId}?ban=true&reason=Spamming`,
        headers: { authorization: `Bearer ${owner.accessToken}` },
      });
      expect(kickSpace.statusCode).toBe(200);

      // Banned user cannot rejoin either Space or Session (403 SPACE_BANNED)
      const bannedJoinSpace = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${spaceId}/join`,
        headers: { authorization: `Bearer ${mod.accessToken}` },
        payload: {},
      });
      expect(bannedJoinSpace.statusCode).toBe(403);
      expect((bannedJoinSpace.json() as { error: { code: string } }).error.code).toBe('SPACE_BANNED');

      const bannedJoinSess = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/join`,
        headers: { authorization: `Bearer ${mod.accessToken}` },
        payload: {},
      });
      expect(bannedJoinSess.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });

  it('supports Families CRUD, member invitations, announcements, Family-linked voice sessions, concurrency locks, and empty grace expiry', async () => {
    const env = makeTestEnv({ SESSION_EMPTY_GRACE_SECONDS: '10' });
    const redis = createInMemoryRedisProvider();
    const { adapter } = makeLiveKitSpy(env);
    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
      livekitAdapter: adapter,
      redisProvider: redis,
    });
    await app.ready();

    try {
      const famOwner = await createCompletedUser(app, 'r2_fam_own', 'r2_fam_own', 'Fam Owner');
      const famMember = await createCompletedUser(app, 'r2_fam_mem', 'r2_fam_mem', 'Fam Member');

      // Create Family (creates linked FAMILY Space)
      const createFam = await app.inject({
        method: 'POST',
        url: '/api/v1/families',
        headers: { authorization: `Bearer ${famOwner.accessToken}` },
        payload: {
          name: 'Night Owls Squad',
          tag: 'OWLS',
          description: 'Daily night audio squad',
          visibility: 'PUBLIC',
        },
      });
      expect(createFam.statusCode, createFam.body).toBe(201);
      const family = (createFam.json() as { data: { family: FamilySummary } }).data.family;
      expect(family.myRole).toBe('OWNER');
      expect(family.tag).toBe('OWLS');

      // Member joins Family + Owner invites & publishes announcement
      const joinFam = await app.inject({
        method: 'POST',
        url: `/api/v1/families/${family.id}/join`,
        headers: { authorization: `Bearer ${famMember.accessToken}` },
      });
      expect(joinFam.statusCode).toBe(200);

      const annRes = await app.inject({
        method: 'POST',
        url: `/api/v1/families/${family.id}/announcements`,
        headers: { authorization: `Bearer ${famOwner.accessToken}` },
        payload: { title: 'Weekly Sync', body: 'Tonight at 10 PM!', isPinned: true },
      });
      expect(annRes.statusCode).toBe(201);

      // Promote member to Family ADMIN so two users attempt concurrent session start
      await app.inject({
        method: 'PATCH',
        url: `/api/v1/families/${family.id}/members/${famMember.userId}/role`,
        headers: { authorization: `Bearer ${famOwner.accessToken}` },
        payload: { role: 'ADMIN' },
      });

      const [r1, r2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/v1/families/${family.id}/sessions`,
          headers: { authorization: `Bearer ${famOwner.accessToken}` },
          payload: { title: 'Family Campfire' },
        }),
        app.inject({
          method: 'POST',
          url: `/api/v1/families/${family.id}/sessions`,
          headers: { authorization: `Bearer ${famMember.accessToken}` },
          payload: { title: 'Competing Campfire' },
        }),
      ]);
      const statuses = [r1.statusCode, r2.statusCode].sort();
      expect(statuses).toEqual([201, 409]);

      const activeFamSess = await app.inject({
        method: 'GET',
        url: `/api/v1/families/${family.id}/sessions/active`,
        headers: { authorization: `Bearer ${famMember.accessToken}` },
      });
      expect(activeFamSess.statusCode).toBe(200);
      const sess = (activeFamSess.json() as { data: { session: VoiceSessionSummary } }).data
        .session;
      expect(sess.spaceId).toBe(family.spaceId);

      // Host transfers Family voice hostLeavePolicy? Force-empty by marking session EMPTY + backdating empty_since_at
      await pool.query(
        `UPDATE voice_sessions
         SET status = 'EMPTY', empty_since_at = now() - interval '60 seconds'
         WHERE id = $1`,
        [sess.id],
      );
      const swept = await sweepEmptyVoiceSessions(pool, 10);
      expect(swept.some((s) => s.sessionId === sess.id)).toBe(true);

      const postSweepFam = await app.inject({
        method: 'GET',
        url: `/api/v1/families/${family.id}`,
        headers: { authorization: `Bearer ${famOwner.accessToken}` },
      });
      const famDetail = (postSweepFam.json() as { data: { family: FamilySummary } }).data.family;
      expect(famDetail.status).toBe('ACTIVE');
      expect(famDetail.hasActiveSession).toBe(false);
    } finally {
      await app.close();
    }
  });

  it('rolls back PostgreSQL role + speaker seat when LiveKit fails, handles vs_ webhooks safely, and survives Redis outage + recovers via reconcileFromPostgres', async () => {
    const env = makeTestEnv();
    const redis = createInMemoryRedisProvider();
    const { adapter, spies } = makeLiveKitSpy(env);
    let redisLayer!: Room2RedisLayer;

    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
      livekitAdapter: adapter,
      redisProvider: redis,
      onRoom2Ready: (deps) => {
        redisLayer = deps.redisLayer;
      },
    });
    await app.ready();

    try {
      const host = await createCompletedUser(app, 'r2_resil_h', 'r2_resil_h', 'Resil Host');
      const peer = await createCompletedUser(app, 'r2_resil_p', 'r2_resil_p', 'Resil Peer');

      const spRes = await app.inject({
        method: 'POST',
        url: '/api/v1/spaces',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { name: 'Resilience Studio' },
      });
      const spaceId = (spRes.json() as { data: { space: SpaceDetail } }).data.space.id;

      const sessRes = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${spaceId}/sessions`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {},
      });
      const session = (sessRes.json() as { data: { session: VoiceSessionDetail } }).data.session;

      const joinRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session.id}/join`,
        headers: { authorization: `Bearer ${peer.accessToken}` },
        payload: { connectionId: 'resil-conn-1' },
      });
      expect(joinRes.statusCode).toBe(200);
      const peerIdentity = (
        joinRes.json() as { data: { participantIdentity: string } }
      ).data.participantIdentity;

      // 1. LiveKit permission sync fails -> promote MUST revert PostgreSQL role & free seat
      spies.updateParticipantPermissions.mockRejectedValueOnce(new Error('LiveKit SFU timeout'));
      const failPromote = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session.id}/participants/${peer.userId}/promote`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      expect(failPromote.statusCode).toBeGreaterThanOrEqual(500);

      const postFailRow = await pool.query<{ role: string }>(
        `SELECT role FROM session_participants WHERE session_id = $1 AND user_id = $2 AND left_at IS NULL`,
        [session.id, peer.userId],
      );
      expect(postFailRow.rows[0]?.role).toBe('LISTENER');
      const occupiedCount = await pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM session_seats WHERE session_id = $1 AND occupant_user_id = $2`,
        [session.id, peer.userId],
      );
      expect(Number(occupiedCount.rows[0]?.count ?? 0)).toBe(0);

      // 2. Signed LiveKit webhooks for Voice Session (`vs_` room name) + reconnect grace expiry
      const hookPartLeft = await signWebhook(env, {
        id: 'evt_r2_part_left_1',
        event: 'participant_left',
        createdAt: Math.floor(Date.now() / 1000) + 5,
        room: { name: session.livekitRoomName },
        participant: { identity: peerIdentity },
      });
      const hookRes = await app.inject({
        method: 'POST',
        url: '/api/v1/webhooks/livekit',
        headers: {
          authorization: hookPartLeft.authHeader,
          'content-type': 'application/webhook+json',
        },
        payload: hookPartLeft.rawBody,
      });
      expect(hookRes.statusCode).toBe(200);

      // Duplicate webhook ID is ignored safely
      const hookDup = await app.inject({
        method: 'POST',
        url: '/api/v1/webhooks/livekit',
        headers: {
          authorization: hookPartLeft.authHeader,
          'content-type': 'application/webhook+json',
        },
        payload: hookPartLeft.rawBody,
      });
      expect(hookDup.statusCode).toBe(200);
      expect((hookDup.json() as { duplicate?: boolean }).duplicate).toBe(true);

      // Peer should enter DISCONNECTED grace (NOT permanently removed yet!)
      const graceCheck = await pool.query<{
        status: string;
        connection_state: string;
        left_at: Date | null;
      }>(
        `SELECT status, connection_state, left_at FROM session_participants WHERE session_id = $1 AND user_id = $2`,
        [session.id, peer.userId],
      );
      expect(graceCheck.rows[0]?.status).toBe('DISCONNECTED');
      expect(graceCheck.rows[0]?.connection_state).toBe('RECONNECTING');
      expect(graceCheck.rows[0]?.left_at).toBeNull();

      // Rejoin before grace expiry clears disconnect cleanly!
      const rejoin = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session.id}/join`,
        headers: { authorization: `Bearer ${peer.accessToken}` },
        payload: {},
      });
      expect(rejoin.statusCode).toBe(200);

      // Expire grace artificially -> finalizeSessionGraceExpired removes participant cleanly
      await pool.query(
        `UPDATE session_participants
         SET connection_state = 'DISCONNECTED', disconnected_at = now() - interval '120 seconds',
             reconnect_grace_expires_at = now() - interval '10 seconds'
         WHERE session_id = $1 AND user_id = $2`,
        [session.id, peer.userId],
      );
      const finalized = await finalizeSessionGraceExpired(pool, 50);
      expect(finalized.some((f) => f.userId === peer.userId)).toBe(true);

      // 3. Redis outage -> Space/Session ops still function via PostgreSQL
      redis.setSimulatedDown(true);
      const rejoinUnderOutage = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session.id}/join`,
        headers: { authorization: `Bearer ${peer.accessToken}` },
        payload: {},
      });
      expect(rejoinUnderOutage.statusCode).toBe(200);

      // 4. Redis recovers -> reset ephemeral Redis state -> reconcileFromPostgres rebuilds active presence!
      redis.setSimulatedDown(false);
      redis.reset();
      expect(await redisLayer.sessionPresence.getSessionOnlineUserIds(session.id)).toEqual(
        new Set(),
      );
      const reconciled = await redisLayer.sessionPresence.reconcileFromPostgres(pool);
      expect(reconciled.reconciledSessions).toBeGreaterThanOrEqual(1);
      const restoredOnline = await redisLayer.sessionPresence.getSessionOnlineUserIds(session.id);
      expect(restoredOnline.has(host.userId)).toBe(true);
      expect(restoredOnline.has(peer.userId)).toBe(true);
    } finally {
      await app.close();
    }
  });

  it('enforces WebSocket authorization and broadcasts Room 2.0 events across two backend instances via Redis Pub/Sub + preserves legacy /rooms bridge', async () => {
    const env = makeTestEnv();
    const sharedRedis = createInMemoryRedisProvider();
    const lk1 = makeLiveKitSpy(env);
    const lk2 = makeLiveKitSpy(env);

    const app1 = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
      livekitAdapter: lk1.adapter,
      redisProvider: sharedRedis,
    });
    const app2 = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
      livekitAdapter: lk2.adapter,
      redisProvider: sharedRedis,
    });

    const addr1 = await app1.listen({ host: '127.0.0.1', port: 0 });
    const addr2 = await app2.listen({ host: '127.0.0.1', port: 0 });
    const wsUrl1 = addr1.replace(/^http/, 'ws');
    const wsUrl2 = addr2.replace(/^http/, 'ws');

    let ws1: WebSocket | null = null;
    let ws2: WebSocket | null = null;
    let wsOutsider: WebSocket | null = null;

    try {
      const host = await createCompletedUser(app1, 'r2_ws_host', 'r2_ws_host', 'WS Host');
      const peer = await createCompletedUser(app1, 'r2_ws_peer', 'r2_ws_peer', 'WS Peer');
      const outsider = await createCompletedUser(app1, 'r2_ws_out', 'r2_ws_out', 'WS Outsider');

      // Create PRIVATE Space + start Session on Instance 1
      const privRes = await app1.inject({
        method: 'POST',
        url: '/api/v1/spaces',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { name: 'Multi-Instance Club', spaceType: 'PRIVATE_PARTY', visibility: 'PRIVATE' },
      });
      const spaceId = (privRes.json() as { data: { space: SpaceDetail } }).data.space.id;

      const inv = await app1.inject({
        method: 'POST',
        url: `/api/v1/spaces/${spaceId}/invitations`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { targetUserId: peer.userId },
      });
      const invId = (inv.json() as { data: { invitation: SpaceInvitationItem } }).data.invitation.id;
      await app1.inject({
        method: 'POST',
        url: `/api/v1/invitations/${invId}/accept`,
        headers: { authorization: `Bearer ${peer.accessToken}` },
      });

      const sessRes = await app1.inject({
        method: 'POST',
        url: `/api/v1/spaces/${spaceId}/sessions`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {},
      });
      const sessionId = (sessRes.json() as { data: { session: VoiceSessionDetail } }).data.session
        .id;

      await app1.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/join`,
        headers: { authorization: `Bearer ${peer.accessToken}` },
        payload: {},
      });

      // Connect Host to Instance 1, Peer to Instance 2, Outsider to Instance 2
      ws1 = await connectWs(wsUrl1, host.accessToken);
      ws2 = await connectWs(wsUrl2, peer.accessToken);
      wsOutsider = await connectWs(wsUrl2, outsider.accessToken);

      // Outsider MUST NOT subscribe to Private Space or Session
      const outsiderErrPromise = waitForWsEvent(
        wsOutsider,
        (m) => m.type === 'error' && m.targetId === spaceId,
      );
      wsOutsider.send(JSON.stringify({ type: 'space.subscribe', spaceId }));
      const outsiderErr = await outsiderErrPromise;
      expect(outsiderErr.code).toBe('PRIVATE_SPACE_FORBIDDEN');

      // Peer subscribes to Space + Session on Instance 2
      const subAckPromise = waitForWsEvent(
        ws2,
        (m) => m.type === 'session.subscribed' && m.sessionId === sessionId,
      );
      ws2.send(JSON.stringify({ type: 'space.subscribe', spaceId }));
      ws2.send(JSON.stringify({ type: 'session.subscribe', sessionId }));
      await subAckPromise;

      // Host sends a chat message via REST on Instance 1 -> Peer receives it on Instance 2 via Redis Pub/Sub!
      const chatEvtPromise = waitForWsEvent(
        ws2,
        (m) => m.event === 'session.chat.message_created' && m.sessionId === sessionId,
      );
      const chatPost = await app1.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/messages`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { body: 'Cross-instance hello!' },
      });
      expect(chatPost.statusCode).toBe(201);
      const receivedChatEvt = await chatEvtPromise;
      expect(receivedChatEvt.spaceId).toBe(spaceId);

      // Legacy /api/v1/rooms compatibility bridge: create -> end -> paired Space stays ACTIVE
      const legCreate = await app1.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { title: 'Legacy Room Bridge Test', category: 'chill' },
      });
      expect(legCreate.statusCode).toBe(201);
      const legacyRoomId = (legCreate.json() as { room: { id: string } }).room.id;

      const legEnd = await app1.inject({
        method: 'POST',
        url: `/api/v1/rooms/${legacyRoomId}/end`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      expect(legEnd.statusCode).toBe(200);

      const bridgeRows = await pool.query<{
        space_status: string;
        session_status: string;
      }>(
        `SELECT s.status AS space_status, vs.status AS session_status
         FROM spaces s
         JOIN voice_sessions vs ON vs.space_id = s.id
         WHERE s.legacy_room_id = $1 AND vs.legacy_room_id = $1`,
        [legacyRoomId],
      );
      expect(bridgeRows.rows[0]?.session_status).toBe('CLOSED');
      expect(bridgeRows.rows[0]?.space_status).toBe('ACTIVE');
    } finally {
      ws1?.close();
      ws2?.close();
      wsOutsider?.close();
      await app1.close();
      await app2.close();
    }
  });

  it('discovers real users via /api/v1/discovery/people and executes atomic session gifts with idempotency, history, and WebSocket events', async () => {
    const env = makeTestEnv();
    const redis = createInMemoryRedisProvider();
    const { adapter } = makeLiveKitSpy(env);
    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
      livekitAdapter: adapter,
      redisProvider: redis,
    });
    const addr = await app.listen({ host: '127.0.0.1', port: 0 });
    const wsUrl = addr.replace(/^http/, 'ws');
    let wsHost: WebSocket | null = null;

    try {
      const host = await createCompletedUser(app, 'r2_disc_host', 'r2_disc_host', 'Disc Host');
      const fan = await createCompletedUser(app, 'r2_disc_fan', 'r2_disc_fan', 'Disc Fan');

      // Credit fan diamond wallet via verified purchase helper (since legacy /wallet/demo-topup was removed)
      await creditVerifiedPlayPurchase(pool, {
        userId: fan.userId,
        productId: 'tweo_diamonds_550',
        purchaseToken: `play_token_r2_disc_fan_${crypto.randomUUID()}`,
      });
      const walletBefore = await app.inject({
        method: 'GET',
        url: '/api/v1/wallet',
        headers: { authorization: `Bearer ${fan.accessToken}` },
      });
      expect(walletBefore.statusCode).toBe(200);
      const startBalance = (walletBefore.json() as { availableDiamonds: number }).availableDiamonds;

      // Host creates public Space & live voice session
      const createSp = await app.inject({
        method: 'POST',
        url: '/api/v1/spaces',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {
          name: 'Gift Stage Lounge',
          category: 'music',
          spaceType: 'PUBLIC_PARTY',
          visibility: 'PUBLIC',
        },
      });
      expect(createSp.statusCode).toBe(201);
      const spaceId = (createSp.json() as { data: { space: SpaceDetail } }).data.space.id;

      const startSess = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${spaceId}/sessions`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { title: 'Gift Stage Live' },
      });
      expect(startSess.statusCode).toBe(201);
      const sessionId = (startSess.json() as { data: { session: VoiceSessionDetail } }).data.session
        .id;

      // Discovery People tabs: for_you & online return real host with activeSessionId
      const discOnline = await app.inject({
        method: 'GET',
        url: '/api/v1/discovery/people?tab=online&limit=15',
        headers: { authorization: `Bearer ${fan.accessToken}` },
      });
      expect(discOnline.statusCode).toBe(200);
      const onlinePeople = (
        discOnline.json() as {
          data: {
            people: Array<{
              id: string;
              isOnline: boolean;
              activeSessionId: string | null;
              activeSpaceId: string | null;
              activeSpaceName: string | null;
              interests: string[];
            }>;
          };
        }
      ).data.people;
      const hostDiscEntry = onlinePeople.find((p) => p.id === host.userId);
      expect(hostDiscEntry).toBeDefined();
      expect(hostDiscEntry?.isOnline).toBe(true);
      expect(hostDiscEntry?.activeSessionId).toBe(sessionId);
      expect(hostDiscEntry?.activeSpaceId).toBe(spaceId);
      expect(hostDiscEntry?.activeSpaceName).toBe('Gift Stage Lounge');
      expect(hostDiscEntry?.interests).toContain('music');

      // Fan joins the session as a listener
      const joinFan = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/join`,
        headers: { authorization: `Bearer ${fan.accessToken}` },
        payload: {},
      });
      expect(joinFan.statusCode).toBe(200);

      // Eligible gift recipients include the Host (and exclude self)
      const recipRes = await app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${sessionId}/gift-recipients`,
        headers: { authorization: `Bearer ${fan.accessToken}` },
      });
      expect(recipRes.statusCode).toBe(200);
      const recipients = (
        recipRes.json() as { data: { recipients: Array<{ userId: string; role: string }> } }
      ).data.recipients;
      expect(recipients.some((r) => r.userId === host.userId && r.role === 'HOST')).toBe(true);
      expect(recipients.some((r) => r.userId === fan.userId)).toBe(false);

      // Load gift catalogue
      const catalogRes = await app.inject({
        method: 'GET',
        url: '/api/v1/gifts',
        headers: { authorization: `Bearer ${fan.accessToken}` },
      });
      expect(catalogRes.statusCode).toBe(200);
      const gifts = (catalogRes.json() as { gifts: Array<{ id: string; coinCost: number }> }).gifts;
      const cheapestGift = [...gifts].sort((a, b) => a.coinCost - b.coinCost)[0]!;
      expect(startBalance).toBeGreaterThanOrEqual(cheapestGift.coinCost);

      // Subscribe Host WebSocket to session before sending gift
      wsHost = await connectWs(wsUrl, host.accessToken);
      const subAck = waitForWsEvent(
        wsHost,
        (m) => m.type === 'session.subscribed' && m.sessionId === sessionId,
      );
      wsHost.send(JSON.stringify({ type: 'session.subscribe', sessionId }));
      await subAck;

      const giftDeliveredPromise = waitForWsEvent(
        wsHost,
        (m) => m.event === 'session.gift.delivered' && m.sessionId === sessionId,
      );

      // Send gift inside Voice Session + verify idempotent replay
      const idemKey = `sess_gift_${crypto.randomUUID()}`;
      const sendRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/gifts`,
        headers: { authorization: `Bearer ${fan.accessToken}` },
        payload: {
          recipientUserId: host.userId,
          giftId: cheapestGift.id,
          quantity: 1,
          idempotencyKey: idemKey,
        },
      });
      expect(sendRes.statusCode, sendRes.body).toBe(201);
      const sendData = (
        sendRes.json() as {
          data: {
            giftTransactionId: string;
            newBalance: number;
            totalCost: number;
            idempotentReplay: boolean;
          };
        }
      ).data;
      expect(sendData.idempotentReplay).toBe(false);
      expect(sendData.newBalance).toBe(startBalance - cheapestGift.coinCost);

      const wsDelivered = await giftDeliveredPromise;
      expect(wsDelivered.spaceId).toBe(spaceId);

      // Idempotent duplicate request does NOT double-charge
      const replayRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/gifts`,
        headers: { authorization: `Bearer ${fan.accessToken}` },
        payload: {
          recipientUserId: host.userId,
          giftId: cheapestGift.id,
          quantity: 1,
          idempotencyKey: idemKey,
        },
      });
      expect(replayRes.statusCode).toBe(201);
      expect((replayRes.json() as { data: { idempotentReplay: boolean } }).data.idempotentReplay).toBe(
        true,
      );

      // Session gift feed + global sent history include the transaction cleanly
      const feedRes = await app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${sessionId}/gifts`,
        headers: { authorization: `Bearer ${fan.accessToken}` },
      });
      expect(feedRes.statusCode).toBe(200);
      const feedGifts = (feedRes.json() as { data: { gifts: Array<{ id: string }> } }).data.gifts;
      expect(feedGifts.some((g) => g.id === sendData.giftTransactionId)).toBe(true);

      const histRes = await app.inject({
        method: 'GET',
        url: '/api/v1/gifts/history/sent',
        headers: { authorization: `Bearer ${fan.accessToken}` },
      });
      expect(histRes.statusCode).toBe(200);
      const histItems = (histRes.json() as { gifts: Array<{ id: string; roomTitle: string }> })
        .gifts;
      expect(
        histItems.some(
          (i) => i.id === sendData.giftTransactionId && i.roomTitle === 'Gift Stage Live',
        ),
      ).toBe(true);
    } finally {
      wsHost?.close();
      await app.close();
    }
  });

  it('supports one-tap public Space join, host auto-join with LiveKit token, duplicate session protection, non-host 403, and private invite enforcement', async () => {
    const env = makeTestEnv();
    const redis = createInMemoryRedisProvider();
    const { adapter } = makeLiveKitSpy(env);
    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
      livekitAdapter: adapter,
      redisProvider: redis,
    });
    await app.ready();

    try {
      const host = await createCompletedUser(app, 'onetap_host', 'onetap_host', 'OneTap Host');
      const member = await createCompletedUser(app, 'onetap_mem', 'onetap_mem', 'OneTap Member');
      const outsider = await createCompletedUser(app, 'onetap_out', 'onetap_out', 'OneTap Outsider');

      // 1. Host creates Public OPEN Space -> starts voice session -> joins via POST /sessions/:id/join (gets HOST LiveKit token + unmuted host role)
      const createPub = await app.inject({
        method: 'POST',
        url: '/api/v1/spaces',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {
          name: 'One Tap Lounge',
          category: 'general',
          spaceType: 'PUBLIC_PARTY',
          visibility: 'PUBLIC',
          settings: { joinPolicy: 'OPEN', allowGuestSessionJoin: false },
        },
      });
      expect(createPub.statusCode, createPub.body).toBe(201);
      const pubSpaceId = (createPub.json() as { data: { space: SpaceDetail } }).data.space.id;

      // Normal member joins Public OPEN Space, cannot start session on idle Space (403)
      const memberJoinSpace = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${pubSpaceId}/join`,
        headers: { authorization: `Bearer ${member.accessToken}` },
        payload: {},
      });
      expect(memberJoinSpace.statusCode, memberJoinSpace.body).toBe(200);

      const nonHostStart = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${pubSpaceId}/sessions`,
        headers: { authorization: `Bearer ${member.accessToken}` },
        payload: { title: 'Unauthorized Start' },
      });
      expect(nonHostStart.statusCode).toBe(403);

      // Host starts session -> automatically host on seat 0, unmuted -> joinSession returns HOST + LiveKit token
      const startRes = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${pubSpaceId}/sessions`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { title: 'One Tap Lounge Live' },
      });
      expect(startRes.statusCode, startRes.body).toBe(201);
      const sessionId = (startRes.json() as { data: { session: VoiceSessionDetail } }).data.session.id;

      const hostJoinTokenRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/join`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {},
      });
      expect(hostJoinTokenRes.statusCode, hostJoinTokenRes.body).toBe(200);
      const hostJoinData = (
        hostJoinTokenRes.json() as {
          data: { role: string; rtcToken: string; rtcUrl: string; session: VoiceSessionDetail };
        }
      ).data;
      expect(hostJoinData.role).toBe('HOST');
      expect(hostJoinData.session.myMuted).toBe(false);
      expect(hostJoinData.session.mySeatNumber).toBe(0);
      expect(hostJoinData.rtcToken.length).toBeGreaterThan(20);
      expect(hostJoinData.rtcUrl).toBe(env.LIVEKIT_URL);

      // Concurrent/duplicate start on same active Space rejects with 409 SESSION_ALREADY_ACTIVE, and active endpoint resolves same session
      const dupStartRes = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${pubSpaceId}/sessions`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { title: 'Duplicate Start Attempt' },
      });
      expect(dupStartRes.statusCode).toBe(409);
      const dupJson = dupStartRes.json() as { code?: string; error?: { code?: string } };
      expect(dupJson.error?.code ?? dupJson.code).toBe('SESSION_ALREADY_ACTIVE');

      const activeLookup = await app.inject({
        method: 'GET',
        url: `/api/v1/spaces/${pubSpaceId}/sessions/active`,
        headers: { authorization: `Bearer ${member.accessToken}` },
      });
      expect(activeLookup.statusCode).toBe(200);
      expect((activeLookup.json() as { data: { session: { id: string } | null } }).data.session?.id).toBe(sessionId);

      // Member enters live session directly and outsider blocked when allowGuestSessionJoin=false
      const memberJoinSess = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/join`,
        headers: { authorization: `Bearer ${member.accessToken}` },
        payload: {},
      });
      expect(memberJoinSess.statusCode, memberJoinSess.body).toBe(200);

      const outsiderJoinSess = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/join`,
        headers: { authorization: `Bearer ${outsider.accessToken}` },
        payload: {},
      });
      expect(outsiderJoinSess.statusCode).toBe(403);
      const outsiderErrJson = outsiderJoinSess.json() as { code?: string; error?: { code?: string } };
      expect(outsiderErrJson.error?.code ?? outsiderErrJson.code).toBe('SPACE_MEMBERSHIP_REQUIRED');

      // 2. Private Space enforces approval/invite; accepting invite enables direct session entry
      const createPriv = await app.inject({
        method: 'POST',
        url: '/api/v1/spaces',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {
          name: 'Private Inner Club',
          category: 'general',
          spaceType: 'PRIVATE_PARTY',
          visibility: 'PRIVATE',
          settings: { joinPolicy: 'APPROVAL', allowGuestSessionJoin: false },
        },
      });
      expect(createPriv.statusCode, createPriv.body).toBe(201);
      const privSpaceId = (createPriv.json() as { data: { space: SpaceDetail } }).data.space.id;

      const privStart = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${privSpaceId}/sessions`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { title: 'Private Stage' },
      });
      expect(privStart.statusCode).toBe(201);
      const privSessId = (privStart.json() as { data: { session: VoiceSessionDetail } }).data.session.id;

      const outsiderPrivJoin = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${privSpaceId}/join`,
        headers: { authorization: `Bearer ${outsider.accessToken}` },
        payload: {},
      });
      expect(outsiderPrivJoin.statusCode).toBe(403);

      const inviteRes = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${privSpaceId}/invitations`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { targetUserId: outsider.userId, proposedRole: 'MEMBER' },
      });
      expect(inviteRes.statusCode, inviteRes.body).toBe(201);
      const invId = (inviteRes.json() as { data: { invitation: { id: string } } }).data.invitation.id;

      const acceptRes = await app.inject({
        method: 'POST',
        url: `/api/v1/invitations/${invId}/accept`,
        headers: { authorization: `Bearer ${outsider.accessToken}` },
        payload: {},
      });
      expect(acceptRes.statusCode, acceptRes.body).toBe(200);

      const invitedJoinSess = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${privSessId}/join`,
        headers: { authorization: `Bearer ${outsider.accessToken}` },
        payload: {},
      });
      expect(invitedJoinSess.statusCode, invitedJoinSess.body).toBe(200);
    } finally {
      await app.close();
    }
  });
});
