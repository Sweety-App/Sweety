import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { runMigrations } from '../src/database/connection/migrator.js';
import { checkDbHealth } from '../src/database/connection/pool.js';
import { createRoom, joinRoom } from '../src/database/queries/rooms.queries.js';
import { blockUser, unblockUser } from '../src/database/queries/users.queries.js';

const TEST_PORT = 55436;

function makeTestEnv() {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/cadence_discover_test`,
    JWT_ACCESS_SECRET: 'test-access-secret-1234567890',
    JWT_REFRESH_SECRET: 'test-refresh-secret-1234567890',
    FIREBASE_PROJECT_ID: 'cadence-firebase-test',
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

describe('Discover and Search HTTP endpoints', () => {
  let embeddedPg: EmbeddedPostgres | null = null;
  let pgDataDir: string | null = null;
  let adminPool: Pool;
  let pool: Pool;
  let testDbName = 'cadence_discover_test';

  beforeAll(async () => {
    const externalUrl = process.env.TEST_DATABASE_URL;
    if (externalUrl) {
      pool = new Pool({ connectionString: externalUrl });
    } else {
      pgDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cadence-discover-pg-'));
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
      testDbName = `cadence_discover_${Date.now()}`;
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

  it('enforces auth, live public visibility, compact DTOs, sorting, and cursor pagination on Discover', async () => {
    const app = buildApp({
      env: makeTestEnv(),
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
    });

    try {
      // Unauthenticated requests are rejected
      expect((await app.inject({ method: 'GET', url: '/api/v1/rooms' })).statusCode).toBe(401);
      expect((await app.inject({ method: 'GET', url: '/api/v1/search?type=rooms&q=ab' })).statusCode).toBe(401);

      const viewer = await createCompletedUser(app, '+919700010001', {
        username: 'viewer_one',
        displayName: 'Viewer One',
        bio: 'Private viewer bio',
        avatarId: 'avatar_01',
      });
      const hostA = await createCompletedUser(app, '+919700010002', {
        username: 'host_alpha',
        displayName: 'Alpha Host',
        bio: 'Should not leak in discover cards',
        avatarId: 'avatar_02',
      });
      const hostB = await createCompletedUser(app, '+919700010003', {
        username: 'host_beta',
        displayName: 'Beta Host',
        bio: 'Host B bio',
        avatarId: 'avatar_03',
      });
      const hostC = await createCompletedUser(app, '+919700010004', {
        username: 'host_gamma',
        displayName: 'Gamma Host',
        bio: 'Host C bio',
        avatarId: 'avatar_04',
      });
      const hostPrivate = await createCompletedUser(app, '+919700010005', {
        username: 'host_private',
        displayName: 'Private Host',
        bio: 'Private room host',
        avatarId: 'avatar_05',
      });
      const hostEnded = await createCompletedUser(app, '+919700010006', {
        username: 'host_ended',
        displayName: 'Ended Host',
        bio: 'Ended room host',
        avatarId: 'avatar_01',
      });
      const hostBlocked = await createCompletedUser(app, '+919700010007', {
        username: 'host_blocked',
        displayName: 'Blocked Host',
        bio: 'Blocked host bio',
        avatarId: 'avatar_02',
      });

      // Older room (Room A) gets highest participant count via listeners
      const roomA = await createRoom(pool, hostA.userId, {
        title: 'Systems Architecture Live',
        category: 'friendship',
        language: 'English',
        topicNote: 'Detailed preview-only agenda',
        maxSpeakers: 2,
      });
      await pool.query(`UPDATE rooms SET started_at = now() - interval '3 hours' WHERE id = $1`, [
        roomA.id,
      ]);
      // Fill stage + add 2 listeners => speakerCount=2/maxSpeakers=2 (0 seats open), participantCount=4
      await joinRoom(pool, roomA.id, hostB.userId);
      await pool.query(
        `UPDATE room_participants SET role = 'speaker', seat_index = 1 WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL`,
        [roomA.id, hostB.userId],
      );
      await joinRoom(pool, roomA.id, hostC.userId);
      await joinRoom(pool, roomA.id, hostPrivate.userId);

      // Middle timestamp room (Room B), 1 participant, no language set -> omitted in JSON
      const roomB = await createRoom(pool, hostB.userId, {
        title: 'Late Night Lo-Fi Lounge',
        category: 'music',
        maxSpeakers: 4,
      });
      await pool.query(`UPDATE rooms SET started_at = now() - interval '2 hours' WHERE id = $1`, [
        roomB.id,
      ]);

      // Newest live public room (Room C), 2 participants, Hindi
      const roomC = await createRoom(pool, hostC.userId, {
        title: 'Indie Gaming Club',
        category: 'gaming',
        language: 'Hindi',
        maxSpeakers: 6,
      });
      await joinRoom(pool, roomC.id, hostA.userId);

      // Non-public room, ended room, and blocked-host room must NEVER appear in Discover
      const privateRoom = await createRoom(pool, hostPrivate.userId, {
        title: 'Invite Only Club',
        category: 'chill',
        isPublic: false,
        maxSpeakers: 4,
      });
      const endedRoom = await createRoom(pool, hostEnded.userId, {
        title: 'Already Finished Stream',
        category: 'gaming',
        maxSpeakers: 4,
      });
      await pool.query(
        `UPDATE rooms SET status = 'ended', ended_at = now() WHERE id = $1`,
        [endedRoom.id],
      );
      const blockedRoom = await createRoom(pool, hostBlocked.userId, {
        title: 'Hidden Blocked Room',
        category: 'gaming',
        maxSpeakers: 4,
      });
      await blockUser(pool, viewer.userId, hostBlocked.userId);

      // Validation guards prevent fetching unbounded lists or malformed params
      for (const badUrl of [
        '/api/v1/rooms?limit=0',
        '/api/v1/rooms?limit=31',
        '/api/v1/rooms?limit=999',
        '/api/v1/rooms?category=invalid_cat',
        '/api/v1/rooms?sort=random',
        '/api/v1/rooms?cursor=not-valid-base64',
      ]) {
        const badRes = await app.inject({
          method: 'GET',
          url: badUrl,
          headers: { authorization: `Bearer ${viewer.accessToken}` },
        });
        expect(badRes.statusCode).toBe(400);
      }

      // Discover sorted by 'popular' with limit=2 paginates across count + started_at + id cleanly
      const popPage1Res = await app.inject({
        method: 'GET',
        url: '/api/v1/rooms?sort=popular&limit=2',
        headers: { authorization: `Bearer ${viewer.accessToken}` },
      });
      expect(popPage1Res.statusCode).toBe(200);
      const popPage1 = popPage1Res.json() as {
        rooms: Array<Record<string, unknown> & { id: string; host: Record<string, unknown> }>;
        nextCursor: string | null;
      };
      expect(popPage1.rooms.map((r) => r.id)).toEqual([roomA.id, roomC.id]);
      expect(popPage1.nextCursor).not.toBeNull();

      // Verify compact Discover room item + absence of unnecessary fields & missing language omission
      expect(popPage1.rooms[0]).toEqual({
        id: roomA.id,
        title: 'Systems Architecture Live',
        category: 'friendship',
        language: 'English',
        maxSpeakers: 2,
        speakerCount: 2,
        availableSpeakerSeats: 0,
        maxParticipants: 50,
        participantCount: 4,
        host: {
          id: hostA.userId,
          username: 'host_alpha',
          displayName: 'Alpha Host',
          avatarId: 'avatar_02',
        },
        startedAt: expect.any(String),
      });
      expect(popPage1.rooms[0]).not.toHaveProperty('topicNote');
      expect(popPage1.rooms[0]).not.toHaveProperty('speakers');
      expect(popPage1.rooms[0]!.host).not.toHaveProperty('bio');
      expect(popPage1.rooms[0]!.host).not.toHaveProperty('email');
      expect(popPage1.rooms[0]!.host).not.toHaveProperty('firebaseUid');
      expect(popPage1.rooms[0]!.host).not.toHaveProperty('coinBalance');

      const popPage2Res = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms?sort=popular&limit=2&cursor=${encodeURIComponent(popPage1.nextCursor!)}`,
        headers: { authorization: `Bearer ${viewer.accessToken}` },
      });
      expect(popPage2Res.statusCode).toBe(200);
      const popPage2 = popPage2Res.json() as {
        rooms: Array<Record<string, unknown> & { id: string }>;
        nextCursor: string | null;
      };
      expect(popPage2.rooms.map((r) => r.id)).toEqual([roomB.id]);
      expect(popPage2.nextCursor).toBeNull();
      expect(popPage2.rooms[0]).not.toHaveProperty('language');
      expect(popPage2.rooms[0]).toMatchObject({
        availableSpeakerSeats: 3,
      });

      // Ensure excluded rooms never appeared anywhere
      const allDiscoveredIds = [...popPage1.rooms, ...popPage2.rooms].map((r) => r.id);
      expect(allDiscoveredIds).not.toContain(privateRoom.id);
      expect(allDiscoveredIds).not.toContain(endedRoom.id);
      expect(allDiscoveredIds).not.toContain(blockedRoom.id);

      // Discover sorted by 'recent' paginates cleanly in reverse chronological order
      const recentPage1Res = await app.inject({
        method: 'GET',
        url: '/api/v1/rooms?sort=recent&limit=2',
        headers: { authorization: `Bearer ${viewer.accessToken}` },
      });
      const recentPage1 = recentPage1Res.json() as { rooms: Array<{ id: string }>; nextCursor: string | null };
      expect(recentPage1.rooms.map((r) => r.id)).toEqual([roomC.id, roomB.id]);
      expect(recentPage1.nextCursor).not.toBeNull();

      const recentPage2Res = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms?sort=recent&limit=2&cursor=${encodeURIComponent(recentPage1.nextCursor!)}`,
        headers: { authorization: `Bearer ${viewer.accessToken}` },
      });
      const recentPage2 = recentPage2Res.json() as { rooms: Array<{ id: string }>; nextCursor: string | null };
      expect(recentPage2.rooms.map((r) => r.id)).toEqual([roomA.id]);
      expect(recentPage2.nextCursor).toBeNull();

      // Category and language filters
      const friendshipRes = await app.inject({
        method: 'GET',
        url: '/api/v1/rooms?category=friendship',
        headers: { authorization: `Bearer ${viewer.accessToken}` },
      });
      expect(
        (friendshipRes.json() as { rooms: Array<{ id: string }> }).rooms.map((r) => r.id),
      ).toEqual([roomA.id]);

      const hindiRes = await app.inject({
        method: 'GET',
        url: '/api/v1/rooms?language=hindi',
        headers: { authorization: `Bearer ${viewer.accessToken}` },
      });
      expect((hindiRes.json() as { rooms: Array<{ id: string }> }).rooms.map((r) => r.id)).toEqual([
        roomC.id,
      ]);

      // Room preview endpoint opens room details and blocks access to blocked host's room
      const roomDetailRes = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${roomA.id}`,
        headers: { authorization: `Bearer ${viewer.accessToken}` },
      });
      expect(roomDetailRes.statusCode).toBe(200);
      expect(roomDetailRes.json()).toMatchObject({
        room: {
          id: roomA.id,
          topicNote: 'Detailed preview-only agenda',
          status: 'live',
          language: 'English',
          availableSpeakerSeats: 0,
        },
      });

      const blockedDetailRes = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${blockedRoom.id}`,
        headers: { authorization: `Bearer ${viewer.accessToken}` },
      });
      expect(blockedDetailRes.statusCode).toBe(404);

      await unblockUser(pool, viewer.userId, hostBlocked.userId);
    } finally {
      await app.close();
    }
  });

  it('validates search queries, searches live public rooms and users cleanly, and supports pagination', async () => {
    const app = buildApp({
      env: makeTestEnv(),
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
    });

    try {
      const searcher = await createCompletedUser(app, '+919700020001', {
        username: 'dev_searcher',
        displayName: 'Dev Searcher',
        bio: 'Private searcher bio',
        avatarId: 'avatar_01',
      });
      const member1 = await createCompletedUser(app, '+919700020002', {
        username: 'dev_maya',
        displayName: 'Maya Developer',
        bio: 'Private bio should stay hidden in search results',
        avatarId: 'avatar_02',
      });
      const member2 = await createCompletedUser(app, '+919700020003', {
        username: 'dev_arjun',
        displayName: 'Arjun Audio',
        bio: 'Another private bio',
        avatarId: 'avatar_03',
      });
      const member3 = await createCompletedUser(app, '+919700020004', {
        username: 'dev_kiran',
        displayName: 'Kiran Dev',
        bio: 'Should not appear if blocked',
        avatarId: 'avatar_04',
      });
      const wildcardNoise = await createCompletedUser(app, '+919700020005', {
        username: 'devXnoise',
        displayName: 'Noise Member',
        bio: 'Has X instead of underscore',
        avatarId: 'avatar_05',
      });

      await blockUser(pool, searcher.userId, member3.userId);

      // Search query validation rejects invalid inputs
      for (const badSearch of [
        '/api/v1/search?type=rooms',
        '/api/v1/search?type=rooms&q=a',
        '/api/v1/search?type=rooms&q=%20a%20',
        `/api/v1/search?type=users&q=${'x'.repeat(65)}`,
        '/api/v1/search?type=gifts&q=coffee',
        '/api/v1/search?type=users&q=dev&limit=31',
        '/api/v1/search?type=users&q=dev&cursor=invalid-cursor',
      ]) {
        const res = await app.inject({
          method: 'GET',
          url: badSearch,
          headers: { authorization: `Bearer ${searcher.accessToken}` },
        });
        expect(res.statusCode).toBe(400);
      }

      // Escaped LIKE wildcards: searching "dev_" matches underscored usernames, NOT "devXnoise" or self
      const userSearchPage1Res = await app.inject({
        method: 'GET',
        url: '/api/v1/search?type=users&q=dev_&limit=1',
        headers: { authorization: `Bearer ${searcher.accessToken}` },
      });
      expect(userSearchPage1Res.statusCode).toBe(200);
      const userPage1 = userSearchPage1Res.json() as {
        users: Array<Record<string, unknown> & { id: string; username: string }>;
        nextCursor: string | null;
      };
      expect(userPage1.users).toHaveLength(1);
      expect(userPage1.nextCursor).not.toBeNull();
      expect(userPage1.users[0]).not.toHaveProperty('bio');
      expect(userPage1.users[0]).not.toHaveProperty('email');
      expect(userPage1.users[0]).not.toHaveProperty('firebaseUid');
      expect(userPage1.users[0]).not.toHaveProperty('coinBalance');

      const userSearchPage2Res = await app.inject({
        method: 'GET',
        url: `/api/v1/search?type=users&q=dev_&limit=5&cursor=${encodeURIComponent(userPage1.nextCursor!)}`,
        headers: { authorization: `Bearer ${searcher.accessToken}` },
      });
      expect(userSearchPage2Res.statusCode).toBe(200);
      const userPage2 = userSearchPage2Res.json() as {
        users: Array<{ id: string; username: string }>;
        nextCursor: string | null;
      };
      expect(userPage2.nextCursor).toBeNull();

      const allFoundUserIds = [...userPage1.users, ...userPage2.users].map((u) => u.id);
      expect(allFoundUserIds.sort()).toEqual([member1.userId, member2.userId].sort());
      expect(allFoundUserIds).not.toContain(searcher.userId);
      expect(allFoundUserIds).not.toContain(member3.userId);
      expect(allFoundUserIds).not.toContain(wildcardNoise.userId);

      // Room search matches title or language across live public rooms with cursor pagination
      const r1 = await createRoom(pool, member1.userId, {
        title: 'TypeScript Patterns Lounge',
        category: 'chill',
        language: 'Japanese',
        maxSpeakers: 4,
      });
      const r2 = await createRoom(pool, member2.userId, {
        title: 'Evening Acoustic Session',
        category: 'music',
        language: 'Japanese',
        maxSpeakers: 6,
      });
      const rBlocked = await createRoom(pool, member3.userId, {
        title: 'Blocked Japanese Talk',
        category: 'languages',
        language: 'Japanese',
        maxSpeakers: 4,
      });

      const roomSearchP1Res = await app.inject({
        method: 'GET',
        url: '/api/v1/search?type=rooms&q=Japanese&limit=1',
        headers: { authorization: `Bearer ${searcher.accessToken}` },
      });
      expect(roomSearchP1Res.statusCode).toBe(200);
      const roomSearchP1 = roomSearchP1Res.json() as {
        rooms: Array<{ id: string; language?: string }>;
        nextCursor: string | null;
      };
      expect(roomSearchP1.rooms).toHaveLength(1);
      expect(roomSearchP1.rooms[0]?.language).toBe('Japanese');
      expect(roomSearchP1.nextCursor).not.toBeNull();

      const roomSearchP2Res = await app.inject({
        method: 'GET',
        url: `/api/v1/search?type=rooms&q=Japanese&limit=5&cursor=${encodeURIComponent(roomSearchP1.nextCursor!)}`,
        headers: { authorization: `Bearer ${searcher.accessToken}` },
      });
      const roomSearchP2 = roomSearchP2Res.json() as {
        rooms: Array<{ id: string }>;
        nextCursor: string | null;
      };
      expect(roomSearchP2.nextCursor).toBeNull();

      const matchedRoomIds = [...roomSearchP1.rooms, ...roomSearchP2.rooms].map((r) => r.id);
      expect(matchedRoomIds.sort()).toEqual([r1.id, r2.id].sort());
      expect(matchedRoomIds).not.toContain(rBlocked.id);

      // Opening discovered room details & searched user profile works cleanly
      const openUserRes = await app.inject({
        method: 'GET',
        url: `/api/v1/users/${member1.userId}`,
        headers: { authorization: `Bearer ${searcher.accessToken}` },
      });
      expect(openUserRes.statusCode).toBe(200);

      const openRoomRes = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${r1.id}`,
        headers: { authorization: `Bearer ${searcher.accessToken}` },
      });
      expect(openRoomRes.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
