import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { SignJWT } from 'jose';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { runMigrations } from '../src/database/connection/migrator.js';
import { checkDbHealth } from '../src/database/connection/pool.js';
import { enqueueOutboxEventTx } from '../src/database/queries/room-helpers.js';
import { processPendingOutboxEvents } from '../src/database/queries/room-lifecycle.queries.js';
import { createRoomEventBus } from '../src/modules/rooms/room-events.service.js';
import type { RoomPresenceService } from '../src/modules/rooms/room-presence.service.js';
import { createLiveKitAdapter, type LiveKitAdapter } from '../src/providers/livekit.provider.js';
import { createInMemoryRedisProvider } from '../src/providers/redis.provider.js';
import type { RoomEventEnvelope } from '../src/types/contracts.js';
import { AppError } from '../src/utils/errors.js';

const TEST_PORT = 55445;

function makeTestEnv(overrides: Record<string, string | undefined> = {}) {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/tweo_rm_v2`,
    JWT_ACCESS_SECRET: 'test-access-secret-1234567890',
    JWT_REFRESH_SECRET: 'test-refresh-secret-1234567890',
    FIREBASE_PROJECT_ID: 'tweo-firebase-test',
    LIVEKIT_URL: 'wss://tweo-test.livekit.cloud',
    LIVEKIT_API_KEY: 'lk_api_key_test',
    LIVEKIT_API_SECRET: 'lk_api_secret_minimum_32_characters_long',
    ROOM_HEARTBEAT_INTERVAL_SECONDS: '20',
    ROOM_PRESENCE_TTL_SECONDS: '60',
    ROOM_RECONNECT_GRACE_SECONDS: '60',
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
  expect(verRes.statusCode).toBe(200);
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

describe('Complete Room Management Architecture v2 (PostgreSQL + Redis + LiveKit + Pub/Sub)', () => {
  let embeddedPg: EmbeddedPostgres | null = null;
  let pgDataDir: string | null = null;
  let adminPool: Pool;
  let pool: Pool;
  let testDbName = 'tweo_rm_v2';

  beforeAll(async () => {
    const externalUrl = process.env.TEST_DATABASE_URL;
    if (externalUrl) {
      pool = new Pool({ connectionString: externalUrl });
    } else {
      pgDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tweo-rm-v2-'));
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
      testDbName = `tweo_rm_v2_${Date.now()}`;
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

  it('supports multi-device Redis presence, survives LiveKit temporary disconnect without 403 NOT_ROOM_MEMBER, handles grace expiry, and recovers from Redis outages', async () => {
    const env = makeTestEnv();
    const redis = createInMemoryRedisProvider();
    let presenceService!: RoomPresenceService;
    const baseAdapter = createLiveKitAdapter(env);
    const livekitSpy: LiveKitAdapter = {
      ...baseAdapter,
      enabled: true,
      ensureRoomCreated: vi.fn(async () => {}),
      updateParticipantPermissions: vi.fn(async () => {}),
      muteParticipantAudio: vi.fn(async () => {}),
      removeParticipant: vi.fn(async () => {}),
      deleteRoom: vi.fn(async () => {}),
    };

    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
      livekitAdapter: livekitSpy,
      redisProvider: redis,
      onRoomPresenceReady: (svc) => {
        presenceService = svc;
      },
    });
    await app.ready();

    try {
      const host = await createCompletedUser(app, 'rm_host_1', 'rm_host', 'Host RM');
      const guest = await createCompletedUser(app, 'rm_guest_1', 'rm_guest', 'Guest RM');
      const outsider = await createCompletedUser(app, 'rm_out_1', 'rm_out', 'Outsider RM');

      const createRes = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { title: 'Grace & Presence Stage', category: 'chill', maxSpeakers: 4, maxParticipants: 20 },
      });
      expect(createRes.statusCode).toBe(201);
      const room = (createRes.json() as { room: { id: string; livekitRoomName: string } }).room;

      const joinRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/join`,
        headers: { authorization: `Bearer ${guest.accessToken}` },
        payload: {},
      });
      expect(joinRes.statusCode).toBe(200);
      const guestLkId = (joinRes.json() as { participantId: string }).participantId;

      // Multi-device heartbeats: Phone A + Phone B
      const hbA = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/heartbeat`,
        headers: { authorization: `Bearer ${guest.accessToken}` },
        payload: { connectionId: 'phone-a-conn', deviceLabel: 'Pixel A' },
      });
      expect(hbA.statusCode).toBe(200);
      expect(hbA.json()).toMatchObject({ ok: true, isOnline: true, activeConnectionsCount: 1 });

      const hbB = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/heartbeat`,
        headers: { authorization: `Bearer ${guest.accessToken}` },
        payload: { connectionId: 'phone-b-conn', deviceLabel: 'Tablet B' },
      });
      expect(hbB.statusCode).toBe(200);
      expect(hbB.json()).toMatchObject({ isOnline: true, activeConnectionsCount: 2 });

      // Ownership protection: outsider / another user cannot hijack guest's connectionId
      const spoofRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/heartbeat`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { connectionId: 'phone-a-conn' },
      });
      expect(spoofRes.statusCode).toBe(403);

      // Disconnecting Phone A keeps guest ONLINE because Phone B remains active
      const discA = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/presence/disconnect`,
        headers: { authorization: `Bearer ${guest.accessToken}` },
        payload: { connectionId: 'phone-a-conn' },
      });
      expect(discA.statusCode).toBe(200);
      expect(discA.json()).toMatchObject({ removed: true, remainingConnectionsForUser: 1 });

      // Promote guest to speaker on seat 1
      const promoteRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/moderate`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { action: 'promote_speaker', targetUserId: guest.userId },
      });
      expect(promoteRes.statusCode).toBe(200);

      // Advance >1s so webhook createdAt (integer seconds) is strictly newer than DB updated_at from join/promote
      await new Promise((resolve) => setTimeout(resolve, 1100));
      const hookNow = Math.floor(Date.now() / 1000);
      const sendHook = async (payloadObj: Record<string, unknown>) => {
        const signed = await signWebhook(env, payloadObj);
        return app.inject({
          method: 'POST',
          url: '/api/v1/webhooks/livekit',
          headers: { 'content-type': 'application/webhook+json', authorization: signed.authHeader },
          payload: signed.rawBody,
        });
      };

      expect(
        (
          await sendHook({
            id: 'evt-rm-pjoin-1',
            event: 'participant_joined',
            createdAt: hookNow,
            room: { name: room.livekitRoomName },
            participant: { identity: guestLkId },
          })
        ).json(),
      ).toMatchObject({ applied: true });

      // Clear Phone B so next LiveKit participant_left triggers temporary grace (not kept online by another device)
      await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/presence/disconnect`,
        headers: { authorization: `Bearer ${guest.accessToken}` },
        payload: { connectionId: 'phone-b-conn' },
      });

      await new Promise((resolve) => setTimeout(resolve, 1100));
      const hookLeftTs = Math.floor(Date.now() / 1000);
      const leftHookRes = await sendHook({
        id: 'evt-rm-pleft-temp-1',
        event: 'participant_left',
        createdAt: hookLeftTs,
        room: { name: room.livekitRoomName },
        participant: { identity: guestLkId },
      });
      expect(leftHookRes.json()).toMatchObject({ applied: true });

      // CRITICAL BUG FIX VERIFICATION: User is temporarily offline in grace period, NOT marked 'left', and retains seat 1!
      const graceDbRow = await pool.query<{
        status: string;
        left_at: Date | null;
        seat_index: number | null;
        disconnected_at: Date | null;
      }>(
        `SELECT status, left_at, seat_index, disconnected_at
         FROM room_participants
         WHERE room_id = $1 AND user_id = $2`,
        [room.id, guest.userId],
      );
      expect(graceDbRow.rows[0]?.status).toBe('joined');
      expect(graceDbRow.rows[0]?.left_at).toBeNull();
      expect(graceDbRow.rows[0]?.seat_index).toBe(1);
      expect(graceDbRow.rows[0]?.disconnected_at).not.toBeNull();

      // Token refresh, chat, snapshot, and participants MUST succeed cleanly (ZERO 403 NOT_ROOM_MEMBER!)
      const tokDuringGrace = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/token`,
        headers: { authorization: `Bearer ${guest.accessToken}` },
        payload: {},
      });
      expect(tokDuringGrace.statusCode).toBe(200);

      const chatDuringGrace = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/messages`,
        headers: { authorization: `Bearer ${guest.accessToken}` },
        payload: { body: 'Still able to send chat during reconnect grace!' },
      });
      expect(chatDuringGrace.statusCode).toBe(201);

      // Wait >1s before POST /reconnect so last_seen_at is strictly newer than hookLeftTs
      await new Promise((resolve) => setTimeout(resolve, 1100));

      // Reconnect restores membership cleanly and preserves speaker role + seat 1
      const reconRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/reconnect`,
        headers: { authorization: `Bearer ${guest.accessToken}` },
        payload: {},
      });
      expect(reconRes.statusCode).toBe(200);
      expect(reconRes.json()).toMatchObject({ role: 'speaker', room: { mySeatIndex: 1, myIsDisconnected: false } });

      // Stale LiveKit participant_left older than last_seen_at / reconnect MUST NOT override newer reconnection!
      const staleLeft = await sendHook({
        id: 'evt-rm-stale-left-old',
        event: 'participant_left',
        createdAt: hookLeftTs,
        room: { name: room.livekitRoomName },
        participant: { identity: guestLkId },
      });
      expect(staleLeft.json()).toMatchObject({ applied: false, reason: 'stale_leave_before_reconnect' });

      // Non-member authorization checks
      const outsiderSnap = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${room.id}/snapshot`,
        headers: { authorization: `Bearer ${outsider.accessToken}` },
      });
      expect(outsiderSnap.statusCode).toBe(403);
      expect(outsiderSnap.json()).toMatchObject({ code: 'NOT_ROOM_MEMBER' });

      const outsiderPart = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${room.id}/participants`,
        headers: { authorization: `Bearer ${outsider.accessToken}` },
      });
      expect(outsiderPart.statusCode).toBe(403);
      expect(outsiderPart.json()).toMatchObject({ code: 'NOT_ROOM_MEMBER' });

      // Redis outage behavior: heartbeat fails explicitly with 503, health degrades cleanly, DB snapshot/messages still work!
      redis.setSimulatedDown(true);
      const degradedHealth = await app.inject({ method: 'GET', url: '/api/v1/health' });
      expect(degradedHealth.json()).toMatchObject({
        database: { status: 'connected' },
        redis: { status: 'degraded', connected: false },
      });

      const outageHb = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/heartbeat`,
        headers: { authorization: `Bearer ${guest.accessToken}` },
        payload: { connectionId: 'phone-c-conn' },
      });
      expect(outageHb.statusCode).toBe(503);
      expect(outageHb.json()).toMatchObject({ code: 'PRESENCE_UNAVAILABLE' });

      const snapDuringOutage = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${room.id}/snapshot`,
        headers: { authorization: `Bearer ${guest.accessToken}` },
      });
      expect(snapDuringOutage.statusCode).toBe(200);

      // Recovery after Redis outage
      redis.setSimulatedDown(false);
      const recoveredHb = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/heartbeat`,
        headers: { authorization: `Bearer ${guest.accessToken}` },
        payload: { connectionId: 'phone-c-conn' },
      });
      expect(recoveredHb.statusCode).toBe(200);

      // Expire connection via future sweep -> enters grace -> expire grace -> finalized 'left' -> 403 NOT_ROOM_MEMBER
      const sweepOffline = await presenceService.runCleanupSweep(Date.now() + 120_000);
      expect(sweepOffline.markedOfflineUsers.some((m) => m.userId === guest.userId)).toBe(true);

      await pool.query(
        `UPDATE room_participants SET reconnect_grace_expires_at = now() - interval '5 seconds'
         WHERE room_id = $1 AND user_id = $2`,
        [room.id, guest.userId],
      );
      const sweepFinalize = await presenceService.runCleanupSweep();
      expect(sweepFinalize.finalizedGraceDepartures.some((f) => f.userId === guest.userId)).toBe(true);

      const postFinalToken = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/token`,
        headers: { authorization: `Bearer ${guest.accessToken}` },
        payload: {},
      });
      expect(postFinalToken.statusCode).toBe(403);
      expect(postFinalToken.json()).toMatchObject({ code: 'NOT_ROOM_MEMBER' });
    } finally {
      await app.close();
    }
  });

  it('prevents concurrent duplicate seat/request races, fixes scoped outbox rollback, supports backoff retries, and fans out Redis Pub/Sub events', async () => {
    const env = makeTestEnv();
    const redis = createInMemoryRedisProvider();
    let failMode: 'none' | 'throw_for_a' = 'none';
    const baseAdapter = createLiveKitAdapter(env);
    let userALkId = '';

    const livekitSpy: LiveKitAdapter = {
      ...baseAdapter,
      enabled: true,
      ensureRoomCreated: vi.fn(async () => {}),
      updateParticipantPermissions: vi.fn(async (input) => {
        if (failMode === 'throw_for_a' && input.identity === userALkId) {
          throw new AppError(502, 'LIVEKIT_PROVIDER_ERROR', 'Simulated transient SFU error');
        }
      }),
      muteParticipantAudio: vi.fn(async () => {}),
      removeParticipant: vi.fn(async () => {}),
      deleteRoom: vi.fn(async () => {}),
    };

    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
      livekitAdapter: livekitSpy,
      redisProvider: redis,
    });
    await app.ready();

    try {
      const host = await createCompletedUser(app, 'race_host', 'race_host', 'Race Host');
      const mod1 = await createCompletedUser(app, 'race_mod1', 'race_mod1', 'Race Mod 1');
      const mod2 = await createCompletedUser(app, 'race_mod2', 'race_mod2', 'Race Mod 2');
      const userA = await createCompletedUser(app, 'race_a', 'race_a', 'Race A');
      const userB = await createCompletedUser(app, 'race_b', 'race_b', 'Race B');

      const createRes = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { title: 'Race & Outbox Stage', category: 'friendship', maxSpeakers: 4, maxParticipants: 20 },
      });
      expect(createRes.statusCode, createRes.body).toBe(201);
      const room = (createRes.json() as { room: { id: string; livekitRoomName: string } }).room;

      await Promise.all([
        app.inject({ method: 'POST', url: `/api/v1/rooms/${room.id}/join`, headers: { authorization: `Bearer ${mod1.accessToken}` }, payload: {} }),
        app.inject({ method: 'POST', url: `/api/v1/rooms/${room.id}/join`, headers: { authorization: `Bearer ${mod2.accessToken}` }, payload: {} }),
        app.inject({ method: 'POST', url: `/api/v1/rooms/${room.id}/join`, headers: { authorization: `Bearer ${userB.accessToken}` }, payload: {} }),
      ]);
      const joinA = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/join`,
        headers: { authorization: `Bearer ${userA.accessToken}` },
        payload: {},
      });
      userALkId = (joinA.json() as { participantId: string }).participantId;

      await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/moderate`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { action: 'grant_moderator', targetUserId: mod1.userId },
      });
      await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/moderate`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { action: 'grant_moderator', targetUserId: mod2.userId },
      });

      // Concurrent moderator approvals of same speaker request -> one 200, one 409 conflict
      const raiseRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/speaker-requests`,
        headers: { authorization: `Bearer ${userB.accessToken}` },
        payload: {},
      });
      const reqBId = (raiseRes.json() as { requestId: string }).requestId;

      const [app1, app2] = await Promise.all([
        app.inject({ method: 'POST', url: `/api/v1/rooms/${room.id}/speaker-requests/${reqBId}/approve`, headers: { authorization: `Bearer ${mod1.accessToken}` }, payload: {} }),
        app.inject({ method: 'POST', url: `/api/v1/rooms/${room.id}/speaker-requests/${reqBId}/approve`, headers: { authorization: `Bearer ${mod2.accessToken}` }, payload: {} }),
      ]);
      expect([app1.statusCode, app2.statusCode].sort()).toEqual([200, 409]);

      // Demote userB back so we test scoped outbox rollback without stage full
      await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/moderate`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { action: 'demote_listener', targetUserId: userB.userId },
      });

      // Insert pending outbox row for User B and gift outbox row, then fail User A's live promotion
      const userBRow = await pool.query<{ livekit_identity: string }>(
        `SELECT livekit_identity FROM room_participants WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL`,
        [room.id, userB.userId],
      );
      const userBLkId = userBRow.rows[0]!.livekit_identity;

      await enqueueOutboxEventTx(pool, {
        roomId: room.id,
        eventType: 'livekit.update_participant',
        targetUserId: userB.userId,
        targetIdentity: userBLkId,
        operationKey: 'user-b-pending-preserve-1',
        payload: { livekitRoomName: room.livekitRoomName, identity: userBLkId, role: 'listener' },
      });
      await enqueueOutboxEventTx(pool, {
        roomId: room.id,
        eventType: 'room.gift.delivered',
        targetUserId: userB.userId,
        payload: { giftTransactionId: 'gift-preserve-1' },
      });

      failMode = 'throw_for_a';
      const failedPromoteA = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/moderate`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { action: 'promote_speaker', targetUserId: userA.userId },
      });
      expect(failedPromoteA.statusCode).toBe(502);

      // Verify ONLY User A's outbox row was marked failed; User B's pending update stays 'pending'!
      const pendingB = await pool.query<{ status: string }>(
        `SELECT status FROM room_outbox_events
         WHERE room_id = $1 AND operation_key = 'user-b-pending-preserve-1'`,
        [room.id],
      );
      expect(pendingB.rows[0]?.status).toBe('pending');
      const allBRows = await pool.query<{ status: string }>(
        `SELECT status FROM room_outbox_events
         WHERE room_id = $1 AND target_user_id = $2`,
        [room.id, userB.userId],
      );
      expect(allBRows.rows.some((r) => r.status === 'failed')).toBe(false);

      // Outbox processes LiveKit events with exponential backoff & leaves gift events untouched!
      await processPendingOutboxEvents(pool, livekitSpy);
      const giftStillPending = await pool.query<{ status: string }>(
        `SELECT status FROM room_outbox_events WHERE room_id = $1 AND event_type = 'room.gift.delivered'`,
        [room.id],
      );
      expect(giftStillPending.rows[0]?.status).toBe('pending');

      // Exponential backoff retry test
      await enqueueOutboxEventTx(pool, {
        roomId: room.id,
        eventType: 'livekit.update_participant',
        targetUserId: userA.userId,
        targetIdentity: userALkId,
        operationKey: 'backoff-retry-test-1',
        payload: { livekitRoomName: room.livekitRoomName, identity: userALkId, role: 'listener' },
      });
      const retryRunFail = await processPendingOutboxEvents(pool, livekitSpy);
      expect(retryRunFail.failedCount).toBeGreaterThanOrEqual(1);

      const attemptCheck = await pool.query<{ attempts: number; status: string }>(
        `SELECT attempts, status FROM room_outbox_events WHERE operation_key = 'backoff-retry-test-1'`,
      );
      expect(attemptCheck.rows[0]).toEqual({ attempts: 1, status: 'pending' });

      failMode = 'none';
      await pool.query(
        `UPDATE room_outbox_events SET available_at = now() WHERE operation_key = 'backoff-retry-test-1'`,
      );
      const retryRunOk = await processPendingOutboxEvents(pool, livekitSpy);
      expect(retryRunOk.processedCount).toBeGreaterThanOrEqual(1);

      // Multi-instance Redis Pub/Sub verification: Instance A publishes -> Instance B receives canonical envelope once!
      const receivedByB: RoomEventEnvelope[] = [];
      const busA = createRoomEventBus({ redis, onRoomEvent: () => {} });
      const busB = createRoomEventBus({
        redis,
        onRoomEvent: (envelope) => {
          receivedByB.push(envelope);
        },
      });
      const evt = await busA.publish({
        type: 'participant.promoted',
        roomId: room.id,
        version: 42,
        data: { userId: userA.userId, role: 'speaker', seatIndex: 3 },
      });
      expect(receivedByB).toHaveLength(1);
      expect(receivedByB[0]).toEqual(evt);
      await busA.close();
      await busB.close();
    } finally {
      await app.close();
    }
  });
});
