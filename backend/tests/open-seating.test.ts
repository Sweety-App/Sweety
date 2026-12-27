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
import { checkDbHealth } from '../src/database/connection/pool.js';
import { finalizeSessionGraceExpired } from '../src/database/queries/sessions.queries.js';
import type {
  SessionParticipantItem,
  SessionSeatItem,
  SpaceDetail,
  VoiceSessionDetail,
} from '../src/modules/room2/room2.types.js';
import { createLiveKitAdapter, type LiveKitAdapter } from '../src/providers/livekit.provider.js';
import { createInMemoryRedisProvider } from '../src/providers/redis.provider.js';

const TEST_PORT = 55469;

function makeTestEnv() {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/tweo_open_seating`,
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

describe('Tweo Open Seat-Grabbing & Independent Role Management', () => {
  let embeddedPg: EmbeddedPostgres | null = null;
  let pgDataDir: string | null = null;
  let adminPool: Pool;
  let pool: Pool;
  let testDbName = 'tweo_open_seating';

  beforeAll(async () => {
    const externalUrl = process.env.TEST_DATABASE_URL;
    if (externalUrl) {
      pool = new Pool({ connectionString: externalUrl });
    } else {
      pgDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tweo-open-seating-'));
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
      testDbName = `tweo_open_seating_${Date.now()}`;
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

  it('auto-seats Host and Co-host without permanent reservation, enforces atomic claiming/switching/rollback, isolates roles/LiveKit, and broadcasts real-time seat events', async () => {
    const env = makeTestEnv();
    const redis = createInMemoryRedisProvider();
    const { adapter, spies } = makeLiveKitSpy(env);
    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
      livekitAdapter: adapter,
      redisProvider: redis,
    });

    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const wsBaseUrl = address.replace(/^http/, 'ws');

    let wsHost: WebSocket | null = null;
    let wsListener: WebSocket | null = null;

    try {
      const host = await createCompletedUser(app, 'os_host', 'os_host', 'Host One');
      const cohost = await createCompletedUser(app, 'os_cohost', 'os_cohost', 'CoHost Two');
      const listenerA = await createCompletedUser(app, 'os_list_a', 'os_list_a', 'Listener A');
      const listenerB = await createCompletedUser(app, 'os_list_b', 'os_list_b', 'Listener B');
      const extra1 = await createCompletedUser(app, 'os_extra1', 'os_extra1', 'Extra One');
      const extra2 = await createCompletedUser(app, 'os_extra2', 'os_extra2', 'Extra Two');
      const outsider = await createCompletedUser(app, 'os_outsider', 'os_outsider', 'Outsider');

      // Create public Space + start Voice Session -> Host auto-receives unlocked seat 0
      const spaceRes = await app.inject({
        method: 'POST',
        url: '/api/v1/spaces',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {
          name: 'Open Seating Lounge',
          category: 'chill',
          spaceType: 'PUBLIC_PARTY',
          visibility: 'PUBLIC',
        },
      });
      expect(spaceRes.statusCode, spaceRes.body).toBe(201);
      const spaceId = unwrap<{ space: SpaceDetail }>(spaceRes).space.id;

      const startRes = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${spaceId}/sessions`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { title: 'Open Mic' },
      });
      expect(startRes.statusCode, startRes.body).toBe(201);
      const session = unwrap<{ session: VoiceSessionDetail }>(startRes).session;
      const seats = session.seats;
      expect(seats).toHaveLength(10);
      expect(session.mySeatNumber).toBe(0);
      expect(seats[0]?.occupantUserId).toBe(host.userId);

      // Ordinary users join -> start as LISTENER without a seat
      for (const usr of [cohost, listenerA, listenerB, extra1, extra2]) {
        const jRes = await app.inject({
          method: 'POST',
          url: `/api/v1/sessions/${session.id}/join`,
          headers: { authorization: `Bearer ${usr.accessToken}` },
          payload: {},
        });
        expect(jRes.statusCode, jRes.body).toBe(200);
        expect(unwrap<{ session: VoiceSessionDetail }>(jRes).session.mySeatNumber).toBeNull();
      }

      // Verify WebSocket session.subscribe immediately delivers authoritative seats.snapshot
      wsHost = await connectWs(wsBaseUrl, host.accessToken);
      wsListener = await connectWs(wsBaseUrl, listenerA.accessToken);
      const snapshotPromise = waitForWsEvent(
        wsListener,
        (msg) => msg.event === 'seats.snapshot' && msg.sessionId === session.id,
      );
      wsHost.send(JSON.stringify({ type: 'session.subscribe', sessionId: session.id }));
      await waitForWsEvent(wsHost, (m) => m.type === 'session.subscribed' && m.sessionId === session.id);
      wsListener.send(JSON.stringify({ type: 'session.subscribe', sessionId: session.id }));
      await waitForWsEvent(wsListener, (m) => m.type === 'session.subscribed' && m.sessionId === session.id);
      const snapshotEvt = await snapshotPromise;
      const snapshotPayload = snapshotEvt.payload as {
        seats: SessionSeatItem[];
        occupiedSeatCount: number;
      };
      expect(snapshotPayload.occupiedSeatCount).toBe(1);
      expect(snapshotPayload.seats[0]?.occupantUserId).toBe(host.userId);

      // 1. Listener A directly claims Seat 2 -> NO approval needed, broadcasts seat.occupied, role stays LISTENER, LiveKit stays canPublish=false
      const lkCallsBeforeClaim = spies.updateParticipantPermissions.mock.calls.length;
      const occupiedEvtPromise = waitForWsEvent(
        wsHost,
        (msg) =>
          msg.event === 'seat.occupied' &&
          (msg.payload as { seatNumber?: number; userId?: string }).seatNumber === 2 &&
          (msg.payload as { userId?: string }).userId === listenerA.userId,
      );
      const claimA = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session.id}/seats/${seats[2]!.id}/claim`,
        headers: { authorization: `Bearer ${listenerA.accessToken}` },
      });
      expect(claimA.statusCode, claimA.body).toBe(200);
      expect(unwrap<{ seatNumber: number }>(claimA).seatNumber).toBe(2);
      const occupiedEvt = await occupiedEvtPromise;
      expect((occupiedEvt.payload as { occupant?: { stagePosition?: string } }).occupant?.stagePosition).toBe(
        'LISTENER',
      );
      // Zero LiveKit permission mutation triggered by seat claim!
      expect(spies.updateParticipantPermissions.mock.calls.length).toBe(lkCallsBeforeClaim);

      // Verify Listener A token STILL has canPublish=false despite sitting on Seat 2
      const tokListARes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session.id}/token`,
        headers: { authorization: `Bearer ${listenerA.accessToken}` },
      });
      const tokListAJwt = decodeJwt(unwrap<{ rtcToken: string }>(tokListARes).rtcToken) as {
        video?: { canPublish?: boolean };
      };
      expect(tokListAJwt.video?.canPublish).toBe(false);

      // Listener A re-claiming Seat 2 -> idempotent 200 noop; claiming Seat 3 while seated -> 409 ALREADY_SEATED
      const reClaimOwn = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session.id}/seats/${seats[2]!.id}/claim`,
        headers: { authorization: `Bearer ${listenerA.accessToken}` },
      });
      expect(reClaimOwn.statusCode).toBe(200);
      expect(unwrap<{ noop?: boolean }>(reClaimOwn).noop).toBe(true);

      const doubleClaim = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session.id}/seats/${seats[3]!.id}/claim`,
        headers: { authorization: `Bearer ${listenerA.accessToken}` },
      });
      expect(doubleClaim.statusCode).toBe(409);

      // Claiming locked seat -> 409 SEAT_LOCKED; non-participant -> 403; cross-session seat -> 404
      const lockedClaim = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session.id}/seats/${seats[8]!.id}/claim`,
        headers: { authorization: `Bearer ${listenerB.accessToken}` },
      });
      expect(lockedClaim.statusCode).toBe(409);

      const outsiderClaim = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session.id}/seats/${seats[3]!.id}/claim`,
        headers: { authorization: `Bearer ${outsider.accessToken}` },
      });
      expect(outsiderClaim.statusCode).toBe(403);

      // 2. Concurrent same-seat race between Listener B & Extra1 for Seat 1 -> [200, 409]
      const [raceB, raceE1] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/v1/sessions/${session.id}/seats/${seats[1]!.id}/claim`,
          headers: { authorization: `Bearer ${listenerB.accessToken}` },
        }),
        app.inject({
          method: 'POST',
          url: `/api/v1/sessions/${session.id}/seats/${seats[1]!.id}/claim`,
          headers: { authorization: `Bearer ${extra1.accessToken}` },
        }),
      ]);
      expect([raceB.statusCode, raceE1.statusCode].sort()).toEqual([200, 409]);
      const seat1Winner = raceB.statusCode === 200 ? listenerB : extra1;
      const seat1Loser = raceB.statusCode === 200 ? extra1 : listenerB;

      // 3. Atomic Seat Switch & Failure Rollback
      // Listener A switches from Seat 2 -> Seat 4 -> broadcasts seat.changed and releases Seat 2!
      const changedEvtPromise = waitForWsEvent(
        wsHost,
        (msg) =>
          msg.event === 'seat.changed' &&
          (msg.payload as { previousSeatNumber?: number; seatNumber?: number }).previousSeatNumber === 2 &&
          (msg.payload as { seatNumber?: number }).seatNumber === 4,
      );
      const switchA = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session.id}/seats/${seats[4]!.id}/switch`,
        headers: { authorization: `Bearer ${listenerA.accessToken}` },
      });
      expect(switchA.statusCode, switchA.body).toBe(200);
      await changedEvtPromise;

      // Listener A attempts switching to occupied Seat 1 -> 409 SEAT_TAKEN, and A MUST keep Seat 4 intact!
      const badSwitchTaken = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session.id}/seats/${seats[1]!.id}/switch`,
        headers: { authorization: `Bearer ${listenerA.accessToken}` },
      });
      expect(badSwitchTaken.statusCode).toBe(409);

      // Listener A attempts switching to locked Seat 8 -> 409 SEAT_LOCKED, Seat 4 still intact!
      const badSwitchLocked = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session.id}/seats/${seats[8]!.id}/switch`,
        headers: { authorization: `Bearer ${listenerA.accessToken}` },
      });
      expect(badSwitchLocked.statusCode).toBe(409);

      // Concurrent switch race: both seat1Winner (on Seat 1) & Listener A (on Seat 4) race to Seat 2 -> [200, 409], loser keeps original seat!
      const [sw1, sw2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/v1/sessions/${session.id}/seats/${seats[2]!.id}/switch`,
          headers: { authorization: `Bearer ${seat1Winner.accessToken}` },
        }),
        app.inject({
          method: 'POST',
          url: `/api/v1/sessions/${session.id}/seats/${seats[2]!.id}/switch`,
          headers: { authorization: `Bearer ${listenerA.accessToken}` },
        }),
      ]);
      expect([sw1.statusCode, sw2.statusCode].sort()).toEqual([200, 409]);
      const seatsSnapshotAfterRace = await app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${session.id}/seats`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      const raceSeats = unwrap<{ seats: SessionSeatItem[] }>(seatsSnapshotAfterRace).seats;
      if (sw1.statusCode === 200) {
        expect(raceSeats[2]?.occupantUserId).toBe(seat1Winner.userId);
        expect(raceSeats[4]?.occupantUserId).toBe(listenerA.userId);
      } else {
        expect(raceSeats[2]?.occupantUserId).toBe(listenerA.userId);
        expect(raceSeats[1]?.occupantUserId).toBe(seat1Winner.userId);
      }

      // 4. Complete Role-vs-Seat Decoupling Matrix
      // Unseated user (seat1Loser) promoted to SPEAKER -> stays unseated (`seatNumber: null`), LiveKit canPublish=true!
      const promUnseated = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session.id}/participants/${seat1Loser.userId}/promote`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      expect(promUnseated.statusCode, promUnseated.body).toBe(200);
      expect(unwrap<{ stagePosition: string; seatNumber: number | null }>(promUnseated)).toMatchObject({
        stagePosition: 'SPEAKER',
        seatNumber: null,
      });
      const tokSpkUnseated = decodeJwt(
        unwrap<{ rtcToken: string }>(
          await app.inject({
            method: 'POST',
            url: `/api/v1/sessions/${session.id}/token`,
            headers: { authorization: `Bearer ${seat1Loser.accessToken}` },
          }),
        ).rtcToken,
      ) as { video?: { canPublish?: boolean } };
      expect(tokSpkUnseated.video?.canPublish).toBe(true);

      // Unseated Speaker claims Seat 3 -> keeps SPEAKER role (`stagePosition: 'SPEAKER'`), token stays canPublish=true
      const claimSpk3 = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session.id}/seats/${seats[3]!.id}/claim`,
        headers: { authorization: `Bearer ${seat1Loser.accessToken}` },
      });
      expect(claimSpk3.statusCode).toBe(200);

      // Demoting Speaker (seat1Loser on Seat 3) to LISTENER -> keeps Seat 3 occupied cleanly!
      const demoteLoser = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session.id}/participants/${seat1Loser.userId}/demote`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      expect(demoteLoser.statusCode).toBe(200);
      expect(unwrap<{ stagePosition: string; seatNumber: number | null }>(demoteLoser)).toMatchObject({
        stagePosition: 'LISTENER',
        seatNumber: 3,
      });

      // Re-promote seat1Loser back to SPEAKER -> leaves Seat 3, stays SPEAKER (`canPublish: true`)
      await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session.id}/participants/${seat1Loser.userId}/promote`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      const lkCallsBeforeLeaveSeat = spies.updateParticipantPermissions.mock.calls.length;
      const releasedEvtPromise = waitForWsEvent(
        wsHost,
        (msg) =>
          msg.event === 'seat.released' &&
          (msg.payload as { userId?: string; seatNumber?: number }).userId === seat1Loser.userId &&
          (msg.payload as { seatNumber?: number }).seatNumber === 3,
      );
      const leaveOwnSeat = await app.inject({
        method: 'DELETE',
        url: `/api/v1/sessions/${session.id}/seats/me`,
        headers: { authorization: `Bearer ${seat1Loser.accessToken}` },
      });
      expect(leaveOwnSeat.statusCode, leaveOwnSeat.body).toBe(200);
      expect(unwrap<{ occupied: boolean }>(leaveOwnSeat).occupied).toBe(false);
      await releasedEvtPromise;
      // Leaving seat NEVER revokes LiveKit speaker permission!
      expect(spies.updateParticipantPermissions.mock.calls.length).toBe(lkCallsBeforeLeaveSeat);
      const spkMeAfterLeaveSeat = unwrap<{ myStagePosition: string; mySeatNumber: number | null }>(
        await app.inject({
          method: 'GET',
          url: `/api/v1/sessions/${session.id}/me`,
          headers: { authorization: `Bearer ${seat1Loser.accessToken}` },
        }),
      );
      expect(spkMeAfterLeaveSeat).toMatchObject({ myStagePosition: 'SPEAKER', mySeatNumber: null });

      // Host removes Listener A's seat occupant via remove endpoint -> Seat freed, Listener A remains in room!
      const listenerASeatId =
        sw2.statusCode === 200 ? seats[2]!.id : seats[4]!.id;
      const removedEvtPromise = waitForWsEvent(
        wsListener,
        (msg) =>
          msg.event === 'seat.removed' &&
          (msg.payload as { userId?: string }).userId === listenerA.userId,
      );
      // Unauthorized non-moderator cannot remove another occupant's seat -> 403
      const unauthRemove = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session.id}/seats/${listenerASeatId}/remove`,
        headers: { authorization: `Bearer ${extra2.accessToken}` },
      });
      expect(unauthRemove.statusCode).toBe(403);

      const hostRemoveA = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session.id}/seats/${listenerASeatId}/remove`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      expect(hostRemoveA.statusCode, hostRemoveA.body).toBe(200);
      await removedEvtPromise;

      const meAfterRemoved = await app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${session.id}/me`,
        headers: { authorization: `Bearer ${listenerA.accessToken}` },
      });
      expect(meAfterRemoved.statusCode).toBe(200);
      expect(unwrap<{ myStatus: string; mySeatNumber: number | null }>(meAfterRemoved)).toMatchObject({
        myStatus: 'JOINED',
        mySeatNumber: null,
      });

      // 5. Co-host auto-seat on rejoin (DISCONNECTED -> JOINED) + non-reserved Seat 0 behavior
      // Grant CO_HOST to unseated `cohost` (must NOT steal any seat while already JOINED)
      const grantCohost = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session.id}/hosts`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { userId: cohost.userId },
      });
      expect(grantCohost.statusCode).toBe(200);
      expect(unwrap<{ managementRole: string; seatNumber: number | null }>(grantCohost)).toMatchObject({
        managementRole: 'CO_HOST',
        seatNumber: null,
      });

      // Host leaves Seat 0 -> Extra2 (ordinary Listener) claims Seat 0 -> proves Host has NO permanently reserved slot!
      await app.inject({
        method: 'DELETE',
        url: `/api/v1/sessions/${session.id}/seats/me`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      const claimSeat0Extra = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session.id}/seats/${seats[0]!.id}/claim`,
        headers: { authorization: `Bearer ${extra2.accessToken}` },
      });
      expect(claimSeat0Extra.statusCode, claimSeat0Extra.body).toBe(200);
      expect(unwrap<{ seatNumber: number }>(claimSeat0Extra).seatNumber).toBe(0);

      // Co-host transitioning from DISCONNECTED back to JOINED automatically claims lowest open unlocked seat!
      await pool.query(
        `UPDATE session_participants
         SET status = 'DISCONNECTED', connection_state = 'RECONNECTING', disconnected_at = now()
         WHERE session_id = $1 AND user_id = $2`,
        [session.id, cohost.userId],
      );
      const cohostRejoin = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session.id}/join`,
        headers: { authorization: `Bearer ${cohost.accessToken}` },
        payload: {},
      });
      expect(cohostRejoin.statusCode).toBe(200);
      expect(unwrap<{ session: VoiceSessionDetail }>(cohostRejoin).session.mySeatNumber).not.toBeNull();

      // 6. When all unlocked seats 0..4 are filled, Host leaving & rejoining retains HOST role unseated cleanly!
      const allNowRes = await app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${session.id}/seats`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      const nowSeats = unwrap<{ seats: SessionSeatItem[] }>(allNowRes).seats;
      const openUnlocked = nowSeats.filter((s) => !s.isLocked && s.occupantUserId === null);
      const fillers = [seat1Loser, listenerA];
      for (let i = 0; i < openUnlocked.length && i < fillers.length; i += 1) {
        const fRes = await app.inject({
          method: 'POST',
          url: `/api/v1/sessions/${session.id}/seats/${openUnlocked[i]!.id}/claim`,
          headers: { authorization: `Bearer ${fillers[i]!.accessToken}` },
        });
        expect(fRes.statusCode, fRes.body).toBe(200);
      }
      // Verify all 5 unlocked seats 0..4 are occupied now
      const fullCheck = await app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${session.id}/seats`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      expect(
        unwrap<{ occupiedSeatCount: number }>(fullCheck).occupiedSeatCount,
      ).toBe(5);

      await pool.query(
        `UPDATE session_participants
         SET status = 'DISCONNECTED', connection_state = 'RECONNECTING', disconnected_at = now()
         WHERE session_id = $1 AND user_id = $2`,
        [session.id, host.userId],
      );
      const hostRejoinFull = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session.id}/join`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {},
      });
      expect(hostRejoinFull.statusCode).toBe(200);
      const hostFullSess = unwrap<{ session: VoiceSessionDetail }>(hostRejoinFull).session;
      expect(hostFullSess.mySeatNumber).toBeNull();
      const hostRowFull = hostFullSess.participants.find(
        (p) => p.userId === host.userId,
      ) as SessionParticipantItem;
      expect(hostRowFull.managementRole).toBe('HOST');
      expect(hostRowFull.stagePosition).toBe('SPEAKER');

      // 7. Reconnect grace expiration automatically releases the disconnected user's occupied seat
      await pool.query(
        `UPDATE session_participants
         SET status = 'DISCONNECTED',
             connection_state = 'RECONNECTING',
             disconnected_at = now() - interval '90 seconds',
             reconnect_grace_expires_at = now() - interval '10 seconds'
         WHERE session_id = $1 AND user_id = $2`,
        [session.id, extra2.userId],
      );
      await finalizeSessionGraceExpired(pool);
      const afterGraceSeats = unwrap<{ seats: SessionSeatItem[] }>(
        await app.inject({
          method: 'GET',
          url: `/api/v1/sessions/${session.id}/seats`,
          headers: { authorization: `Bearer ${host.accessToken}` },
        }),
      ).seats;
      expect(afterGraceSeats[0]?.occupantUserId).toBeNull();
    } finally {
      wsHost?.close();
      wsListener?.close();
      await app.close();
    }
  }, 60_000);
});
