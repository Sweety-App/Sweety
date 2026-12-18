import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { jwtVerify } from 'jose';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { runMigrations } from '../src/database/connection/migrator.js';
import { checkDbHealth } from '../src/database/connection/pool.js';
import { expireAbandonedRooms } from '../src/database/queries/rooms.queries.js';
import { blockUser, unblockUser } from '../src/database/queries/users.queries.js';

const TEST_PORT = 55437;

function makeTestEnv() {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/cadence_lifecycle_test`,
    JWT_ACCESS_SECRET: 'test-access-secret-1234567890',
    JWT_REFRESH_SECRET: 'test-refresh-secret-1234567890',
    FIREBASE_PROJECT_ID: 'cadence-firebase-test',
    LIVEKIT_URL: 'ws://127.0.0.1:7880',
    LIVEKIT_API_KEY: 'testlivekitkey',
    LIVEKIT_API_SECRET: 'test-livekit-secret-minimum-16-chars',
  });
}

async function verifyTestFirebaseToken(idToken: string) {
  const slug = idToken.replace(/^test-fb:/, '').replace(/[^a-zA-Z0-9._-]/g, '_');
  return {
    firebaseUid: `fb_${slug}`,
    email: `${slug.toLowerCase()}@cadence.test`,
    emailVerified: true,
    provider: 'password' as const,
  };
}

async function createCompletedUser(
  app: ReturnType<typeof buildApp>,
  identityKey: string,
  profile: { username: string; displayName: string; bio: string; avatarId: string },
): Promise<{ accessToken: string; userId: string }> {
  const verRes = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/firebase',
    payload: { idToken: `test-fb:${identityKey}` },
  });
  expect(verRes.statusCode).toBe(200);
  const verified = verRes.json() as { accessToken: string; user: { id: string } };

  const patchRes = await app.inject({
    method: 'PATCH',
    url: '/api/v1/users/me',
    headers: { authorization: `Bearer ${verified.accessToken}` },
    payload: profile,
  });
  expect(patchRes.statusCode).toBe(200);

  return { accessToken: verified.accessToken, userId: verified.user.id };
}

describe('Room creation, lifecycle, capacity, access, and expiration integration tests', () => {
  let embeddedPg: EmbeddedPostgres | null = null;
  let pgDataDir: string | null = null;
  let adminPool: Pool;
  let pool: Pool;
  let testDbName = 'cadence_lifecycle_test';

  beforeAll(async () => {
    const externalUrl = process.env.TEST_DATABASE_URL;
    if (externalUrl) {
      pool = new Pool({ connectionString: externalUrl });
    } else {
      pgDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cadence-lifecycle-pg-'));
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
      testDbName = `cadence_lifecycle_${Date.now()}`;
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

  it('validates creation, prevents duplicate active rooms, enforces draft -> activate -> join -> capacity -> leave -> close lifecycle', async () => {
    const env = makeTestEnv();
    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
    });

    try {
      const dummyRoomId = '11111111-1111-4111-8111-111111111111';
      expect((await app.inject({ method: 'POST', url: '/api/v1/rooms', payload: {} })).statusCode).toBe(401);
      expect((await app.inject({ method: 'POST', url: `/api/v1/rooms/${dummyRoomId}/activate` })).statusCode).toBe(401);
      expect((await app.inject({ method: 'POST', url: `/api/v1/rooms/${dummyRoomId}/join` })).statusCode).toBe(401);
      expect((await app.inject({ method: 'POST', url: `/api/v1/rooms/${dummyRoomId}/leave` })).statusCode).toBe(401);
      expect((await app.inject({ method: 'POST', url: `/api/v1/rooms/${dummyRoomId}/close` })).statusCode).toBe(401);

      const host = await createCompletedUser(app, '+919600010001', {
        username: 'life_host',
        displayName: 'Host One',
        bio: '',
        avatarId: 'avatar_01',
      });
      const guest1 = await createCompletedUser(app, '+919600010002', {
        username: 'life_guest1',
        displayName: 'Guest One',
        bio: '',
        avatarId: 'avatar_02',
      });
      const guest2 = await createCompletedUser(app, '+919600010003', {
        username: 'life_guest2',
        displayName: 'Guest Two',
        bio: '',
        avatarId: 'avatar_03',
      });

      // Server rejects invalid fields and client-supplied roles / participant counts
      for (const badBody of [
        { title: 'ab', category: 'friendship', maxSpeakers: 4 },
        { title: 'Valid Room', category: 'invalid_cat', maxSpeakers: 4 },
        { title: 'Valid Room', category: 'tech', maxSpeakers: 4 },
        { title: 'Valid Room', category: 'friendship', maxSpeakers: 4, maxParticipants: 3 },
        { title: 'Valid Room', category: 'friendship', maxSpeakers: 4, maxParticipants: 999 },
        { title: 'Valid Room', category: 'friendship', maxSpeakers: 4, role: 'admin' },
        { title: 'Valid Room', category: 'friendship', maxSpeakers: 4, participantCount: 99 },
        { title: 'Valid Room', category: 'friendship', maxSpeakers: 4, status: 'live' },
      ]) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/v1/rooms',
          headers: { authorization: `Bearer ${host.accessToken}` },
          payload: badBody,
        });
        expect(res.statusCode).toBe(400);
      }

      // 1. CREATE (draft state: activateImmediately = false)
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {
          title: 'Lifecycle Design Session',
          topicNote: 'Testing two-step create and activate transitions',
          category: 'friendship',
          language: 'English',
          isPublic: true,
          maxSpeakers: 2,
          maxParticipants: 2,
          activateImmediately: false,
        },
      });
      expect(createRes.statusCode).toBe(201);
      const createdPayload = createRes.json() as {
        room: {
          id: string;
          status: string;
          activatedAt: string | null;
          isPublic: boolean;
          maxParticipants: number;
          participantCount: number;
          myRole: string | null;
        };
      };
      const roomId = createdPayload.room.id;
      expect(createdPayload.room).toMatchObject({
        status: 'created',
        activatedAt: null,
        isPublic: true,
        maxParticipants: 2,
        participantCount: 0,
        myRole: null,
      });

      // Prevent duplicate active room while hosting a 'created' room
      const dupCreateRes = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {
          title: 'Duplicate Room Attempt',
          category: 'general',
          maxSpeakers: 4,
          maxParticipants: 10,
        },
      });
      expect(dupCreateRes.statusCode).toBe(409);
      expect(dupCreateRes.json()).toMatchObject({ code: 'ROOM_ALREADY_ACTIVE' });

      // Draft room is not discoverable or joinable by non-hosts before activation
      const discoverBeforeRes = await app.inject({
        method: 'GET',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${guest1.accessToken}` },
      });
      expect(
        (discoverBeforeRes.json() as { rooms: Array<{ id: string }> }).rooms.some(
          (r) => r.id === roomId,
        ),
      ).toBe(false);

      const previewDraftGuestRes = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${roomId}`,
        headers: { authorization: `Bearer ${guest1.accessToken}` },
      });
      expect(previewDraftGuestRes.statusCode).toBe(404);

      const joinDraftRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/join`,
        headers: { authorization: `Bearer ${guest1.accessToken}` },
        payload: {},
      });
      expect(joinDraftRes.statusCode).toBe(409);
      expect(joinDraftRes.json()).toMatchObject({ code: 'ROOM_NOT_ACTIVE' });

      // Non-host cannot activate someone else's room
      const nonHostActivateRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/activate`,
        headers: { authorization: `Bearer ${guest1.accessToken}` },
        payload: {},
      });
      expect(nonHostActivateRes.statusCode).toBe(403);

      // 2. ACTIVATE (host activates -> 'live', seated at 0, appears in Discover)
      const activateRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/activate`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {},
      });
      expect(activateRes.statusCode).toBe(200);
      const activated = activateRes.json() as {
        room: {
          status: string;
          activatedAt: string | null;
          myRole: string;
          mySeatIndex: number;
          participantCount: number;
          speakerCount: number;
        };
      };
      expect(activated.room).toMatchObject({
        status: 'live',
        myRole: 'host',
        mySeatIndex: 0,
        participantCount: 1,
        speakerCount: 1,
      });
      expect(activated.room.activatedAt).not.toBeNull();

      // Reject client-supplied roles or counts during join
      const tamperedJoinRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/join`,
        headers: { authorization: `Bearer ${guest1.accessToken}` },
        payload: { role: 'host', participantCount: 0 },
      });
      expect(tamperedJoinRes.statusCode).toBe(400);

      // 3. JOIN + CAPACITY RACE TEST (maxParticipants = 2, host holds slot 1 -> only 1 guest slot open)
      const [race1, race2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/v1/rooms/${roomId}/join`,
          headers: { authorization: `Bearer ${guest1.accessToken}` },
          payload: {},
        }),
        app.inject({
          method: 'POST',
          url: `/api/v1/rooms/${roomId}/join`,
          headers: { authorization: `Bearer ${guest2.accessToken}` },
          payload: {},
        }),
      ]);

      const statuses = [race1.statusCode, race2.statusCode].sort();
      expect(statuses).toEqual([200, 409]);

      const winnerRes = race1.statusCode === 200 ? race1 : race2;
      const loserRes = race1.statusCode === 409 ? race1 : race2;
      const winnerUser = race1.statusCode === 200 ? guest1 : guest2;
      const loserUser = race1.statusCode === 409 ? guest1 : guest2;

      expect(loserRes.json()).toMatchObject({ code: 'ROOM_FULL' });

      const winnerPayload = winnerRes.json() as {
        room: {
          myRole: string;
          myMembershipStatus: string;
          mySeatIndex: number | null;
          myMuted: boolean;
          participantCount: number;
          livekitRoomName: string;
        };
        rtcToken: string;
        rtcUrl: string;
        participantId: string;
        expiresInSeconds: number;
      };
      expect(winnerPayload.room).toMatchObject({
        myRole: 'listener',
        myMembershipStatus: 'pending',
        mySeatIndex: null,
        myMuted: true,
        participantCount: 2,
      });
      expect(winnerPayload.room.livekitRoomName).toMatch(/^vr_/);
      expect(winnerPayload.room.livekitRoomName).not.toBe(roomId);
      expect(winnerPayload.rtcUrl).toBe(env.LIVEKIT_URL);
      expect(winnerPayload.participantId).toMatch(/^lk_/);
      expect(winnerPayload.participantId).not.toBe(winnerUser.userId);
      expect(winnerPayload.expiresInSeconds).toBe(600);

      // Verify signed LiveKit token uses opaque participantId, 10m TTL, and denies publish & data for listeners
      const { payload: rtcClaims } = await jwtVerify(
        winnerPayload.rtcToken,
        new TextEncoder().encode(env.LIVEKIT_API_SECRET),
        { issuer: env.LIVEKIT_API_KEY },
      );
      expect(rtcClaims.sub).toBe(winnerPayload.participantId);
      expect(rtcClaims.sub).not.toBe(winnerUser.userId);
      expect(rtcClaims.video).toMatchObject({
        room: winnerPayload.room.livekitRoomName,
        roomJoin: true,
        canPublish: false,
        canPublishData: false,
        canSubscribe: true,
      });

      // 4. LEAVE frees capacity cleanly so waiting guest can join
      const leaveRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/leave`,
        headers: { authorization: `Bearer ${winnerUser.accessToken}` },
        payload: {},
      });
      expect(leaveRes.statusCode).toBe(204);

      const joinAfterLeaveRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/join`,
        headers: { authorization: `Bearer ${loserUser.accessToken}` },
        payload: {},
      });
      expect(joinAfterLeaveRes.statusCode).toBe(200);
      expect(
        (joinAfterLeaveRes.json() as { room: { participantCount: number } }).room.participantCount,
      ).toBe(2);

      // 5. END (host ownership enforced)
      const nonHostCloseRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/close`,
        headers: { authorization: `Bearer ${loserUser.accessToken}` },
        payload: {},
      });
      expect(nonHostCloseRes.statusCode).toBe(403);

      const hostCloseRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/close`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {},
      });
      expect(hostCloseRes.statusCode).toBe(200);
      expect((hostCloseRes.json() as { room: { status: string; participantCount: number } }).room).toMatchObject({
        status: 'ended',
        participantCount: 0,
      });

      // Joining ended room fails with 410 ROOM_ENDED
      const joinEndedRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/join`,
        headers: { authorization: `Bearer ${winnerUser.accessToken}` },
        payload: {},
      });
      expect(joinEndedRes.statusCode).toBe(410);
      expect(joinEndedRes.json()).toMatchObject({ code: 'ROOM_ENDED' });

      // Once ended, host can create a new room without duplicate conflict
      const nextRoomRes = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {
          title: 'Second Session',
          category: 'chill',
          maxSpeakers: 4,
          maxParticipants: 15,
        },
      });
      expect(nextRoomRes.statusCode).toBe(201);
      await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${(nextRoomRes.json() as { room: { id: string } }).room.id}/close`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {},
      });
    } finally {
      await app.close();
    }
  });

  it('enforces private room access permissions and expires abandoned draft, idle, and empty rooms', async () => {
    const app = buildApp({
      env: makeTestEnv(),
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
    });

    try {
      const host = await createCompletedUser(app, '+919600020001', {
        username: 'priv_host',
        displayName: 'Private Host',
        bio: '',
        avatarId: 'avatar_04',
      });
      const invitedGuest = await createCompletedUser(app, '+919600020002', {
        username: 'priv_invited',
        displayName: 'Invited Guest',
        bio: '',
        avatarId: 'avatar_05',
      });
      const stranger = await createCompletedUser(app, '+919600020003', {
        username: 'priv_stranger',
        displayName: 'Stranger User',
        bio: '',
        avatarId: 'avatar_01',
      });

      // Create private live room
      const privCreateRes = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {
          title: 'Backstage Founders Sync',
          topicNote: 'Private roadmap chat',
          category: 'friendship',
          isPublic: false,
          maxSpeakers: 4,
          maxParticipants: 10,
        },
      });
      expect(privCreateRes.statusCode).toBe(201);
      const privRoomId = (privCreateRes.json() as { room: { id: string; isPublic: boolean } }).room.id;

      // Private room excluded from Discover & Search
      const discoverRes = await app.inject({
        method: 'GET',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${stranger.accessToken}` },
      });
      expect(
        (discoverRes.json() as { rooms: Array<{ id: string }> }).rooms.some(
          (r) => r.id === privRoomId,
        ),
      ).toBe(false);

      // Uninvited user cannot preview or join private room
      const uninvitedPreviewRes = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${privRoomId}`,
        headers: { authorization: `Bearer ${stranger.accessToken}` },
      });
      expect(uninvitedPreviewRes.statusCode).toBe(403);
      expect(uninvitedPreviewRes.json()).toMatchObject({ code: 'PRIVATE_ROOM_FORBIDDEN' });

      const uninvitedJoinRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${privRoomId}/join`,
        headers: { authorization: `Bearer ${stranger.accessToken}` },
        payload: {},
      });
      expect(uninvitedJoinRes.statusCode).toBe(403);
      expect(uninvitedJoinRes.json()).toMatchObject({ code: 'PRIVATE_ROOM_FORBIDDEN' });

      // Non-host cannot invite users into a private room
      const strangerInviteRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${privRoomId}/invitations`,
        headers: { authorization: `Bearer ${stranger.accessToken}` },
        payload: { targetUserId: invitedGuest.userId },
      });
      expect(strangerInviteRes.statusCode).toBe(403);

      // Host invites guest -> guest can preview and join private room
      const hostInviteRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${privRoomId}/invitations`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { targetUserId: invitedGuest.userId },
      });
      expect(hostInviteRes.statusCode).toBe(201);

      const invitedPreviewRes = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${privRoomId}`,
        headers: { authorization: `Bearer ${invitedGuest.accessToken}` },
      });
      expect(invitedPreviewRes.statusCode).toBe(200);

      const invitedJoinRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${privRoomId}/join`,
        headers: { authorization: `Bearer ${invitedGuest.accessToken}` },
        payload: {},
      });
      expect(invitedJoinRes.statusCode).toBe(200);

      // Blocked user loses access to private/public room
      await blockUser(pool, host.userId, stranger.userId);
      const blockedJoinRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${privRoomId}/join`,
        headers: { authorization: `Bearer ${stranger.accessToken}` },
        payload: {},
      });
      expect(blockedJoinRes.statusCode).toBe(403);
      expect(blockedJoinRes.json()).toMatchObject({ code: 'ROOM_BLOCKED' });
      await unblockUser(pool, host.userId, stranger.userId);

      // EXPIRATION CASE 1: Empty abandoned live room (all participants leave + past emptyGraceSeconds)
      await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${privRoomId}/leave`,
        headers: { authorization: `Bearer ${invitedGuest.accessToken}` },
        payload: {},
      });
      await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${privRoomId}/leave`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {},
      });
      await pool.query(
        `UPDATE rooms SET last_activity_at = now() - interval '10 minutes' WHERE id = $1`,
        [privRoomId],
      );

      const sweepEmpty = await expireAbandonedRooms(pool, {
        createdTtlSeconds: 900,
        idleTtlSeconds: 1800,
        emptyGraceSeconds: 300,
      });
      expect(sweepEmpty.expiredRoomIds).toContain(privRoomId);

      const expiredJoinRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${privRoomId}/join`,
        headers: { authorization: `Bearer ${invitedGuest.accessToken}` },
        payload: {},
      });
      expect(expiredJoinRes.statusCode).toBe(410);
      expect(expiredJoinRes.json()).toMatchObject({ code: 'ROOM_EXPIRED' });

      // EXPIRATION CASE 2: Stale unactivated draft ('created') room expires cleanly and unblocks host
      const staleDraftRes = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {
          title: 'Forgotten Draft Room',
          category: 'general',
          maxSpeakers: 4,
          maxParticipants: 20,
          activateImmediately: false,
        },
      });
      expect(staleDraftRes.statusCode).toBe(201);
      const staleDraftId = (staleDraftRes.json() as { room: { id: string } }).room.id;
      await pool.query(
        `UPDATE rooms SET last_activity_at = now() - interval '20 minutes' WHERE id = $1`,
        [staleDraftId],
      );

      // Creating a new room opportunistically expires host's stale draft room instead of blocking with 409!
      const freshCreateRes = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {
          title: 'Fresh Live Room',
          category: 'music',
          maxSpeakers: 4,
          maxParticipants: 20,
        },
      });
      expect(freshCreateRes.statusCode).toBe(201);
      const freshRoomId = (freshCreateRes.json() as { room: { id: string } }).room.id;

      const oldDraftCheck = await pool.query<{ status: string }>(
        `SELECT status FROM rooms WHERE id = $1`,
        [staleDraftId],
      );
      expect(oldDraftCheck.rows[0]?.status).toBe('expired');

      // EXPIRATION CASE 3: Idle live room past idleTtlSeconds expires even if host stayed connected
      await pool.query(
        `UPDATE rooms SET last_activity_at = now() - interval '45 minutes' WHERE id = $1`,
        [freshRoomId],
      );
      const sweepIdle = await expireAbandonedRooms(pool, {
        createdTtlSeconds: 900,
        idleTtlSeconds: 1800,
        emptyGraceSeconds: 300,
      });
      expect(sweepIdle.expiredRoomIds).toContain(freshRoomId);
      const activeParticipantsCheck = await pool.query<{ count: number }>(
        `SELECT COUNT(*)::INT AS count FROM room_participants WHERE room_id = $1 AND left_at IS NULL`,
        [freshRoomId],
      );
      expect(activeParticipantsCheck.rows[0]?.count).toBe(0);
    } finally {
      await app.close();
    }
  });
});
