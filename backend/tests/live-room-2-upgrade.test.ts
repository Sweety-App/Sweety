import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { decodeJwt } from 'jose';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { runMigrations } from '../src/database/connection/migrator.js';
import { checkDbHealth, withTransaction } from '../src/database/connection/pool.js';
import {
  allocatePublicProfileIdTx,
  allocatePublicSpaceIdTx,
} from '../src/database/queries/public-id.queries.js';
import type { Room2RedisLayer } from '../src/modules/room2/redis.services.js';
import type {
  RoomChatMessage,
  SessionParticipantItem,
  SpaceDetail,
  VoiceSessionDetail,
} from '../src/modules/room2/room2.types.js';
import { createLiveKitAdapter, type LiveKitAdapter } from '../src/providers/livekit.provider.js';
import { createInMemoryRedisProvider } from '../src/providers/redis.provider.js';

const TEST_PORT = 55459;

function makeTestEnv() {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/tweo_lr2_upgrade`,
    JWT_ACCESS_SECRET: 'test-access-secret-1234567890',
    JWT_REFRESH_SECRET: 'test-refresh-secret-1234567890',
    FIREBASE_PROJECT_ID: 'tweo-firebase-test',
    LIVEKIT_URL: 'wss://tweo-test.livekit.cloud',
    LIVEKIT_API_KEY: 'lk_api_key_test',
    LIVEKIT_API_SECRET: 'lk_api_secret_minimum_32_characters_long',
    ROOM2_RATE_LIMIT_MAX_ACTIONS: '500',
    ROOM2_RATE_LIMIT_WINDOW_SECONDS: '60',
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

async function createCompletedUser(
  app: ReturnType<typeof buildApp>,
  identityKey: string,
  username: string,
  displayName: string,
): Promise<{ accessToken: string; userId: string; publicProfileId: string }> {
  const verRes = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/firebase',
    payload: { idToken: `test-fb-firebase-token:${identityKey}` },
  });
  expect(verRes.statusCode, verRes.body).toBe(200);
  const verified = verRes.json() as {
    accessToken: string;
    user: { id: string; publicProfileId?: string };
  };
  const profileRes = await app.inject({
    method: 'PATCH',
    url: '/api/v1/users/me',
    headers: { authorization: `Bearer ${verified.accessToken}` },
    payload: { username, displayName, bio: '', avatarId: 'avatar_01' },
  });
  expect(profileRes.statusCode, profileRes.body).toBe(200);
  const body = profileRes.json() as {
    id: string;
    publicProfileId: string;
  };
  return {
    accessToken: verified.accessToken,
    userId: body.id,
    publicProfileId: body.publicProfileId,
  };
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
      reject(new Error('Timed out waiting for WebSocket event'));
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

function unwrap<T>(res: { json(): unknown }): T {
  return (res.json() as { data: T }).data;
}

describe('Tweo Live Room 2.0 Production Upgrade Integration', () => {
  let embeddedPg: EmbeddedPostgres | null = null;
  let pgDataDir: string | null = null;
  let adminPool: Pool;
  let pool: Pool;
  let testDbName = 'tweo_lr2_upgrade';

  beforeAll(async () => {
    const externalUrl = process.env.TEST_DATABASE_URL;
    if (externalUrl) {
      pool = new Pool({ connectionString: externalUrl });
    } else {
      pgDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tweo-lr2-upgrade-'));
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
      testDbName = `tweo_lr2_upgrade_${Date.now()}`;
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

  it('allocates atomic non-wrapping UTC Profile IDs (YYHHUUUUU) & Space IDs (28OOMMUUU) that remain immutable on edits', async () => {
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
      // 1. Verify strict UTC `YYHHUUUUU` format and uniqueness under parallel allocation
      const fixedUtc = new Date('2027-06-15T09:05:10.000Z');
      const profileIds = await Promise.all(
        Array.from({ length: 12 }, () =>
          withTransaction(pool, (client) => allocatePublicProfileIdTx(client, fixedUtc)),
        ),
      );
      for (const pid of profileIds) {
        expect(pid).toMatch(/^2709\d{5}$/);
      }
      expect(new Set(profileIds).size).toBe(12);

      // 2. Verify explicit non-wrapping capacity error for profile bucket
      await pool.query(
        `UPDATE public_id_allocators SET next_seq = 100000 WHERE scope = 'profile' AND bucket_key = '2709'`,
      );
      await expect(
        withTransaction(pool, (client) => allocatePublicProfileIdTx(client, fixedUtc)),
      ).rejects.toMatchObject({ code: 'PROFILE_ID_CAPACITY_EXHAUSTED', statusCode: 503 });

      // 3. Create users via API and check Profile ID format, immutability, & search by Profile ID
      const owner = await createCompletedUser(app, 'lr2_id_owner', 'lr2_owner', 'Owner ID');
      expect(owner.publicProfileId).toMatch(/^\d{9}$/);

      const editRes = await app.inject({
        method: 'PATCH',
        url: '/api/v1/users/me',
        headers: { authorization: `Bearer ${owner.accessToken}` },
        payload: { displayName: 'Renamed Owner', bio: 'Updated bio' },
      });
      expect(editRes.statusCode).toBe(200);
      expect((editRes.json() as { publicProfileId: string }).publicProfileId).toBe(
        owner.publicProfileId,
      );

      const searcher = await createCompletedUser(app, 'lr2_id_search', 'lr2_search', 'Searcher');
      const searchRes = await app.inject({
        method: 'GET',
        url: `/api/v1/search?type=users&q=${owner.publicProfileId}`,
        headers: { authorization: `Bearer ${searcher.accessToken}` },
      });
      expect(searchRes.statusCode).toBe(200);
      const foundUsers = (searchRes.json() as { users: Array<{ id: string; publicProfileId?: string }> }).users;
      expect(foundUsers.some((u) => u.id === owner.userId && u.publicProfileId === owner.publicProfileId)).toBe(true);

      // 4. Create Space and verify `28OOMMUUU` format, lookup by code, immutability & exhaustion guard
      const spaceRes = await app.inject({
        method: 'POST',
        url: '/api/v1/spaces',
        headers: { authorization: `Bearer ${owner.accessToken}` },
        payload: { name: 'UTC Code Lounge', category: 'friendship', visibility: 'PUBLIC' },
      });
      expect(spaceRes.statusCode, spaceRes.body).toBe(201);
      const { space } = unwrap<{ space: SpaceDetail }>(spaceRes);
      const expectedOo = owner.publicProfileId.slice(-2);
      expect(space.publicSpaceId).toMatch(new RegExp(`^28${expectedOo}\\d{5}$`));

      // Lookup Space by 9-digit `publicSpaceId`
      const lookupByCodeRes = await app.inject({
        method: 'GET',
        url: `/api/v1/spaces/${space.publicSpaceId}`,
        headers: { authorization: `Bearer ${searcher.accessToken}` },
      });
      expect(lookupByCodeRes.statusCode, lookupByCodeRes.body).toBe(200);
      expect(unwrap<{ space: SpaceDetail }>(lookupByCodeRes).space.id).toBe(space.id);

      // Edit Space name — `publicSpaceId` must stay identical
      const patchSpaceRes = await app.inject({
        method: 'PATCH',
        url: `/api/v1/spaces/${space.id}`,
        headers: { authorization: `Bearer ${owner.accessToken}` },
        payload: { name: 'UTC Code Lounge Renamed' },
      });
      expect(patchSpaceRes.statusCode, patchSpaceRes.body).toBe(200);
      expect(unwrap<{ space: SpaceDetail }>(patchSpaceRes).space.publicSpaceId).toBe(
        space.publicSpaceId,
      );

      // Parallel Space ID allocation & non-wrapping 1000 cap exhaustion
      const fixedSpaceUtc = new Date('2027-06-15T09:42:00.000Z');
      const spaceIds = await Promise.all(
        Array.from({ length: 8 }, () =>
          withTransaction(pool, (client) => allocatePublicSpaceIdTx(client, owner.userId, fixedSpaceUtc)),
        ),
      );
      for (const sid of spaceIds) {
        expect(sid).toMatch(new RegExp(`^28${expectedOo}42\\d{3}$`));
      }
      expect(new Set(spaceIds).size).toBe(8);

      const exhaustedSpaceBucket = `28${expectedOo}42`;
      await pool.query(
        `UPDATE public_id_allocators SET next_seq = 1000 WHERE scope = 'space' AND bucket_key = $1`,
        [exhaustedSpaceBucket],
      );
      await expect(
        withTransaction(pool, (client) => allocatePublicSpaceIdTx(client, owner.userId, fixedSpaceUtc)),
      ).rejects.toMatchObject({ code: 'SPACE_ID_CAPACITY_EXHAUSTED', statusCode: 409 });
    } finally {
      await app.close();
    }
  });

  it('separates managementRole & stagePosition, avoids reserved seats when full, gates LiveKit publish, clears room chat with ClearChat auth, and separates Space followers', async () => {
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
    const listenAddr = await app.listen({ port: 0, host: '127.0.0.1' });
    const wsBase = listenAddr.replace('http://', 'ws://');

    const host = await createCompletedUser(app, 'lr2_host', 'lr2_host_u', 'Host User');
    const spk1 = await createCompletedUser(app, 'lr2_spk1', 'lr2_spk1_u', 'Speaker One');
    const spk2 = await createCompletedUser(app, 'lr2_spk2', 'lr2_spk2_u', 'Speaker Two');
    const spk3 = await createCompletedUser(app, 'lr2_spk3', 'lr2_spk3_u', 'Speaker Three');
    const spk4 = await createCompletedUser(app, 'lr2_spk4', 'lr2_spk4_u', 'Speaker Four');
    const spk5 = await createCompletedUser(app, 'lr2_spk5', 'lr2_spk5_u', 'Speaker Five');
    const cohostCandidate = await createCompletedUser(app, 'lr2_coh', 'lr2_cohost_u', 'CoHost Audience');
    const regularListener = await createCompletedUser(app, 'lr2_list', 'lr2_list_u', 'Listener User');
    const privateFollower = await createCompletedUser(app, 'lr2_pfol', 'lr2_pfol_u', 'Private Follower');

    const wsHost = await connectWs(wsBase, host.accessToken);
    const wsListener = await connectWs(wsBase, regularListener.accessToken);
    const wsFollower = await connectWs(wsBase, privateFollower.accessToken);

    try {
      // Create public Space + start live session (5 unlocked speaker seats 0..4)
      const pubSpaceRes = await app.inject({
        method: 'POST',
        url: '/api/v1/spaces',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { name: 'Live Room 2.0 Stage', category: 'music', visibility: 'PUBLIC' },
      });
      expect(pubSpaceRes.statusCode, pubSpaceRes.body).toBe(201);
      const spaceId = unwrap<{ space: SpaceDetail }>(pubSpaceRes).space.id;

      const startRes = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${spaceId}/sessions`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { title: 'Open Stage Session' },
      });
      expect(startRes.statusCode, startRes.body).toBe(201);
      const sessionId = unwrap<{ session: VoiceSessionDetail }>(startRes).session.id;

      // Subscribe WS clients to Space & Session
      wsFollower.send(JSON.stringify({ type: 'space.subscribe', spaceId }));
      await waitForWsEvent(wsFollower, (m) => m.type === 'space.subscribed' && m.spaceId === spaceId);

      wsHost.send(JSON.stringify({ type: 'session.subscribe', sessionId }));
      await waitForWsEvent(wsHost, (m) => m.type === 'session.subscribed' && m.sessionId === sessionId);
      wsListener.send(JSON.stringify({ type: 'session.subscribe', sessionId }));
      await waitForWsEvent(wsListener, (m) => m.type === 'session.subscribed' && m.sessionId === sessionId);

      // Join 5 listeners & coHostCandidate + listener
      for (const u of [spk1, spk2, spk3, spk4, spk5, cohostCandidate, regularListener]) {
        const jRes = await app.inject({
          method: 'POST',
          url: `/api/v1/sessions/${sessionId}/join`,
          headers: { authorization: `Bearer ${u.accessToken}` },
          payload: {},
        });
        expect(jRes.statusCode, jRes.body).toBe(200);
      }

      // Fetch seats first so participants can occupy open seats independently of role promotion
      const seatsInitRes = await app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${sessionId}/seats`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      expect(seatsInitRes.statusCode, seatsInitRes.body).toBe(200);
      const initSeats = unwrap<{ seats: Array<{ id: string; seatNumber: number }> }>(seatsInitRes).seats;

      // Host occupies seat 0 initially; spk1..spk4 claim open seats 1..4 & receive SPEAKER permission (5/5 unlocked seats filled)
      for (const [idx, s] of [spk1, spk2, spk3, spk4].entries()) {
        const cRes = await app.inject({
          method: 'POST',
          url: `/api/v1/sessions/${sessionId}/seats/${initSeats[idx + 1]!.id}/claim`,
          headers: { authorization: `Bearer ${s.accessToken}` },
        });
        expect(cRes.statusCode, cRes.body).toBe(200);

        const pRes = await app.inject({
          method: 'POST',
          url: `/api/v1/sessions/${sessionId}/participants/${s.userId}/promote`,
          headers: { authorization: `Bearer ${host.accessToken}` },
          payload: {},
        });
        expect(pRes.statusCode, pRes.body).toBe(200);
      }

      // Host voluntarily steps down to Audience: retains `managementRole: HOST`, seat 0 stays untouched until released, LiveKit canPublish = false
      const stepDownRes = await app.inject({
        method: 'PATCH',
        url: `/api/v1/sessions/${sessionId}/participants/${host.userId}/stage`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { stagePosition: 'LISTENER' },
      });
      expect(stepDownRes.statusCode, stepDownRes.body).toBe(200);
      const stepDownBody = unwrap<{
        managementRole: string;
        stagePosition: string;
        seatNumber: number | null;
      }>(stepDownRes);
      expect(stepDownBody.managementRole).toBe('HOST');
      expect(stepDownBody.stagePosition).toBe('LISTENER');
      expect(stepDownBody.seatNumber).toBe(0);

      // Host leaves their seat independently without altering role
      const leaveHostSeatRes = await app.inject({
        method: 'DELETE',
        url: `/api/v1/sessions/${sessionId}/seats/me`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      expect(leaveHostSeatRes.statusCode, leaveHostSeatRes.body).toBe(200);
      expect(unwrap<{ occupied: boolean }>(leaveHostSeatRes).occupied).toBe(false);

      // Host retains LiveKit publish permissions as OWNER / HOST even when unseated in Audience
      const audienceTokenRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/token`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      expect(audienceTokenRes.statusCode, audienceTokenRes.body).toBe(200);
      const audienceJwt = unwrap<{ rtcToken: string }>(audienceTokenRes).rtcToken;
      const decodedAudienceClaims = decodeJwt(audienceJwt) as { video?: { canPublish?: boolean } };
      expect(decodedAudienceClaims.video?.canPublish).toBe(true);

      // Regular unseated LISTENER without stage seat or admin role must have canPublish = false and be blocked from unmuting
      const listenerTokenRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/token`,
        headers: { authorization: `Bearer ${regularListener.accessToken}` },
      });
      expect(listenerTokenRes.statusCode, listenerTokenRes.body).toBe(200);
      const listenerJwt = unwrap<{ rtcToken: string }>(listenerTokenRes).rtcToken;
      const decodedListenerClaims = decodeJwt(listenerJwt) as { video?: { canPublish?: boolean } };
      expect(decodedListenerClaims.video?.canPublish).toBe(false);

      const audienceUnmute = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/participants/${regularListener.userId}/unmute`,
        headers: { authorization: `Bearer ${regularListener.accessToken}` },
        payload: {},
      });
      expect(audienceUnmute.statusCode).toBe(409);

      // spk5 claims the released seat 0 and gets SPEAKER role (all 5 unlocked seats occupied by non-Host speakers!)
      const spk5ClaimRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/seats/${initSeats[0]!.id}/claim`,
        headers: { authorization: `Bearer ${spk5.accessToken}` },
      });
      expect(spk5ClaimRes.statusCode, spk5ClaimRes.body).toBe(200);
      expect(unwrap<{ seatNumber: number | null }>(spk5ClaimRes).seatNumber).toBe(0);

      const p5Res = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/participants/${spk5.userId}/promote`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {},
      });
      expect(p5Res.statusCode, p5Res.body).toBe(200);
      expect(unwrap<{ seatNumber: number | null }>(p5Res).seatNumber).toBe(0);

      // Assign CO_HOST to Audience user while all 5 seats are full -> stays in Audience, gets CO_HOST badge, no seat stolen
      const assignCoHostRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/hosts`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { userId: cohostCandidate.userId },
      });
      expect(assignCoHostRes.statusCode, assignCoHostRes.body).toBe(200);
      const assignBody = unwrap<{
        managementRole: string;
        stagePosition: string;
        seatNumber: number | null;
        coHostPermissions: { canClearChat: boolean };
      }>(assignCoHostRes);
      expect(assignBody.managementRole).toBe('CO_HOST');
      expect(assignBody.stagePosition).toBe('LISTENER');
      expect(assignBody.seatNumber).toBeNull();
      expect(assignBody.coHostPermissions.canClearChat).toBe(false);

      // If Audience Host tries to claim spk5's occupied seat 0 while full -> 409 SEAT_TAKEN
      const fullClaimRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/seats/${initSeats[0]!.id}/claim`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      expect(fullClaimRes.statusCode).toBe(409);

      // Verify all 5 seats still occupied by spk1..spk5 and Host + CoHost are unseated LISTENERs
      const detailFullRes = await app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${sessionId}`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      const detailFull = unwrap<{ session: VoiceSessionDetail }>(detailFullRes).session;
      const seatedIds = detailFull.seats.map((s) => s.occupantUserId).filter(Boolean);
      expect(seatedIds).toHaveLength(5);
      const hostEntry = detailFull.participants.find((p) => p.userId === host.userId) as SessionParticipantItem;
      expect(hostEntry.managementRole).toBe('HOST');
      expect(hostEntry.stagePosition).toBe('LISTENER');
      expect(hostEntry.seatNumber).toBeNull();

      // Free one seat (spk5 leaves) -> Host can claim seat 0 AND reclaim SPEAKER permission cleanly
      const spk5Leave = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/leave`,
        headers: { authorization: `Bearer ${spk5.accessToken}` },
        payload: {},
      });
      expect(spk5Leave.statusCode).toBe(200);

      const reclaimSeatRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/seats/${initSeats[0]!.id}/claim`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      expect(reclaimSeatRes.statusCode, reclaimSeatRes.body).toBe(200);
      expect(unwrap<{ seatNumber: number | null }>(reclaimSeatRes).seatNumber).toBe(0);

      const reclaimRes = await app.inject({
        method: 'PATCH',
        url: `/api/v1/sessions/${sessionId}/participants/${host.userId}/stage`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { stagePosition: 'SPEAKER' },
      });
      expect(reclaimRes.statusCode, reclaimRes.body).toBe(200);
      const reclaimBody = unwrap<{ seatNumber: number | null; stagePosition: string }>(reclaimRes);
      expect(reclaimBody.seatNumber).toBe(0);
      expect(reclaimBody.stagePosition).toBe('SPEAKER');

      // --- Room Chat Persistence & Clear Chat Authorization ---
      const post1 = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/messages`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { body: 'Welcome to persistent chat' },
      });
      expect(post1.statusCode, post1.body).toBe(201);
      const post2 = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/messages`,
        headers: { authorization: `Bearer ${regularListener.accessToken}` },
        payload: { body: 'Hello from audience' },
      });
      expect(post2.statusCode, post2.body).toBe(201);
      const msg1 = unwrap<{ message: RoomChatMessage }>(post1).message;
      expect(msg1.sender.managementRole).toBe('HOST');
      expect(msg1.sender.publicProfileId).toBe(host.publicProfileId);

      // Make host and spk1 friends first, then test 1:1 DM thread separation + `peer.isOnline`
      const lowId = host.userId < spk1.userId ? host.userId : spk1.userId;
      const highId = host.userId < spk1.userId ? spk1.userId : host.userId;
      await pool.query(
        `INSERT INTO friendships (user_low_id, user_high_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [lowId, highId],
      );

      await room2Ready.redisLayer.presence.markUserOnline(spk1.userId, 'conn-spk1-online');
      const dmOpen = await app.inject({
        method: 'POST',
        url: '/api/v1/dm/threads',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { recipientId: spk1.userId },
      });
      expect(dmOpen.statusCode, dmOpen.body).toBe(200);
      const dmThreadId = (dmOpen.json() as { thread: { id: string } }).thread.id;
      const dmSend = await app.inject({
        method: 'POST',
        url: `/api/v1/dm/threads/${dmThreadId}/messages`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { body: 'Private DM stays untouched' },
      });
      expect(dmSend.statusCode, dmSend.body).toBe(201);

      const dmListRes = await app.inject({
        method: 'GET',
        url: '/api/v1/dm/threads',
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      expect(dmListRes.statusCode).toBe(200);
      const dmThreads = (dmListRes.json() as { threads: Array<{ id: string; peer: { isOnline?: boolean; publicProfileId?: string } }> }).threads;
      const targetThread = dmThreads.find((t) => t.id === dmThreadId);
      expect(targetThread?.peer.publicProfileId).toBe(spk1.publicProfileId);
      expect(targetThread?.peer.isOnline).toBe(true);

      // Capture pre-clear cursor
      const preClearList = await app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${sessionId}/messages?limit=1`,
        headers: { authorization: `Bearer ${regularListener.accessToken}` },
      });
      expect(preClearList.statusCode).toBe(200);
      const staleCursor = unwrap<{ nextCursor: string | null }>(preClearList).nextCursor;
      expect(staleCursor).toBeTruthy();

      // Listener, Speaker, and unauthorized Co-host receive 403 on Clear Room Chat
      for (const actor of [regularListener, spk1, cohostCandidate]) {
        const denied = await app.inject({
          method: 'POST',
          url: `/api/v1/sessions/${sessionId}/messages/clear`,
          headers: { authorization: `Bearer ${actor.accessToken}` },
        });
        expect(denied.statusCode).toBe(403);
      }

      // Host grants `canClearChat: true` to Co-host
      const grantPermRes = await app.inject({
        method: 'PATCH',
        url: `/api/v1/sessions/${sessionId}/hosts/${cohostCandidate.userId}/permissions`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { canClearChat: true },
      });
      expect(grantPermRes.statusCode, grantPermRes.body).toBe(200);

      // Co-host clears room chat -> 200 + WS `session.chat.cleared` (`ROOM_CHAT_CLEARED`) delivered to Listener
      const clearWsPromise = waitForWsEvent(
        wsListener,
        (m) => m.event === 'session.chat.cleared' && m.sessionId === sessionId,
      );
      const cohostClearRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/messages/clear`,
        headers: { authorization: `Bearer ${cohostCandidate.accessToken}` },
      });
      expect(cohostClearRes.statusCode, cohostClearRes.body).toBe(200);
      const clearedData = unwrap<{ clearVersion: number; clearedCount: number }>(cohostClearRes);
      expect(clearedData.clearVersion).toBe(1);
      expect(clearedData.clearedCount).toBe(2);

      const wsClearedEvt = await clearWsPromise;
      expect((wsClearedEvt.payload as { type?: string }).type).toBe('ROOM_CHAT_CLEARED');

      // Re-fetching messages (even with stale cursor) returns empty; post-clear message appears cleanly
      const postClearFresh = await app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${sessionId}/messages`,
        headers: { authorization: `Bearer ${regularListener.accessToken}` },
      });
      const postClearData = unwrap<{ messages: RoomChatMessage[]; chatClearVersion?: number }>(postClearFresh);
      expect(postClearData.messages).toHaveLength(0);
      expect(postClearData.chatClearVersion).toBe(1);

      const postClearStale = await app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${sessionId}/messages?cursor=${encodeURIComponent(staleCursor!)}`,
        headers: { authorization: `Bearer ${regularListener.accessToken}` },
      });
      expect(unwrap<{ messages: RoomChatMessage[] }>(postClearStale).messages).toHaveLength(0);

      const postAfterClear = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/messages`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { body: 'Post-clear message stays visible' },
      });
      expect(postAfterClear.statusCode).toBe(201);
      const afterClearList = await app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${sessionId}/messages`,
        headers: { authorization: `Bearer ${regularListener.accessToken}` },
      });
      const visibleMsgs = unwrap<{ messages: RoomChatMessage[] }>(afterClearList).messages;
      expect(visibleMsgs).toHaveLength(1);
      expect(visibleMsgs[0]?.body).toBe('Post-clear message stays visible');

      // DM thread stayed completely intact
      const dmMsgsAfterClear = await app.inject({
        method: 'GET',
        url: `/api/v1/dm/threads/${dmThreadId}/messages`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      expect((dmMsgsAfterClear.json() as { messages: Array<{ body: string }> }).messages).toHaveLength(1);

      // Revoke Co-host via DELETE /hosts/:userId -> strips management role & returns to Listener
      const removeCoHostRes = await app.inject({
        method: 'DELETE',
        url: `/api/v1/sessions/${sessionId}/hosts/${cohostCandidate.userId}`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      expect(removeCoHostRes.statusCode, removeCoHostRes.body).toBe(200);
      expect(unwrap<{ managementRole: string }>(removeCoHostRes).managementRole).toBe('MEMBER');

      // --- Independent Space Following (`space_followers`) ---
      const privSpaceRes = await app.inject({
        method: 'POST',
        url: '/api/v1/spaces',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { name: 'Private VIP Space', category: 'general', visibility: 'PRIVATE' },
      });
      expect(privSpaceRes.statusCode, privSpaceRes.body).toBe(201);
      const privSpaceId = unwrap<{ space: SpaceDetail }>(privSpaceRes).space.id;

      // Public Space follow does NOT create `space_members` or voice `session_participants`
      const followWsPromise = waitForWsEvent(
        wsFollower,
        (m) => m.event === 'space.follow.updated' && m.spaceId === spaceId,
      );
      const pubFollowRes = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${spaceId}/follow`,
        headers: { authorization: `Bearer ${privateFollower.accessToken}` },
      });
      expect(pubFollowRes.statusCode, pubFollowRes.body).toBe(200);
      const pubFollowData = unwrap<{ isFollowing: boolean; followerCount: number }>(pubFollowRes);
      expect(pubFollowData.isFollowing).toBe(true);
      expect(pubFollowData.followerCount).toBe(1);
      await followWsPromise;

      // Verify zero voice session participation & zero space membership for pure follower
      const sessCheck = await pool.query(
        `SELECT COUNT(*)::INT AS cnt FROM session_participants WHERE session_id = $1 AND user_id = $2`,
        [sessionId, privateFollower.userId],
      );
      expect(sessCheck.rows[0]?.cnt).toBe(0);
      const memCheck = await pool.query(
        `SELECT COUNT(*)::INT AS cnt FROM space_members WHERE space_id = $1 AND user_id = $2 AND status = 'ACTIVE'`,
        [spaceId, privateFollower.userId],
      );
      expect(memCheck.rows[0]?.cnt).toBe(0);

      // Idempotent duplicate follow keeps followerCount = 1
      const dupFollowRes = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${spaceId}/follow`,
        headers: { authorization: `Bearer ${privateFollower.accessToken}` },
      });
      const dupFollowData = unwrap<{ followerCount: number; isFollowing: boolean }>(dupFollowRes);
      expect(dupFollowData.followerCount).toBe(1);
      expect(dupFollowData.isFollowing).toBe(true);

      // Follower list returns publicProfileId & displayName
      const followersListRes = await app.inject({
        method: 'GET',
        url: `/api/v1/spaces/${spaceId}/followers`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      expect(followersListRes.statusCode).toBe(200);
      const followers = unwrap<{ followers: Array<{ userId: string; publicProfileId?: string }> }>(followersListRes).followers;
      expect(followers.some((f) => f.userId === privateFollower.userId && f.publicProfileId === privateFollower.publicProfileId)).toBe(true);

      // Private Space voice session join still fails for non-member
      const privStart = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${privSpaceId}/sessions`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {},
      });
      const privSessId = unwrap<{ session: VoiceSessionDetail }>(privStart).session.id;
      const privJoinAttempt = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${privSessId}/join`,
        headers: { authorization: `Bearer ${privateFollower.accessToken}` },
        payload: {},
      });
      expect(privJoinAttempt.statusCode).toBe(403);

      // Unfollow decrements followerCount back to 0 cleanly
      const unfollowRes = await app.inject({
        method: 'DELETE',
        url: `/api/v1/spaces/${spaceId}/follow`,
        headers: { authorization: `Bearer ${privateFollower.accessToken}` },
      });
      expect(unfollowRes.statusCode).toBe(200);
      const unfollowData = unwrap<{ isFollowing: boolean; followerCount: number }>(unfollowRes);
      expect(unfollowData.followerCount).toBe(0);
      expect(unfollowData.isFollowing).toBe(false);

      expect(spies.updateParticipantPermissions).toHaveBeenCalled();
    } finally {
      wsHost.close();
      wsListener.close();
      wsFollower.close();
      await app.close();
    }
  });
});
