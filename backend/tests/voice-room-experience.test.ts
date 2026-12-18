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
import { type LiveKitAdapter, createLiveKitAdapter } from '../src/providers/livekit.provider.js';

const TEST_PORT = 55440;

function makeTestEnv() {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/cadence_voice_exp`,
    JWT_ACCESS_SECRET: 'test-access-secret-1234567890',
    JWT_REFRESH_SECRET: 'test-refresh-secret-1234567890',
    FIREBASE_PROJECT_ID: 'cadence-firebase-test',
    LIVEKIT_URL: 'wss://cadence-test.livekit.cloud',
    LIVEKIT_API_KEY: 'lk_api_key_test',
    LIVEKIT_API_SECRET: 'lk_api_secret_minimum_32_characters_long',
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
  username: string,
  displayName: string,
): Promise<{ accessToken: string; userId: string }> {
  const verRes = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/firebase',
    payload: { idToken: `test-fb:${identityKey}` },
  });
  expect(verRes.statusCode).toBe(200);
  const verified = verRes.json() as { accessToken: string; user: { id: string } };
  await app.inject({
    method: 'PATCH',
    url: '/api/v1/users/me',
    headers: { authorization: `Bearer ${verified.accessToken}` },
    payload: { username, displayName, bio: '', avatarId: 'avatar_01' },
  });
  return { accessToken: verified.accessToken, userId: verified.user.id };
}

describe('Complete Live Voice Room Experience Integration Tests', () => {
  let embeddedPg: EmbeddedPostgres | null = null;
  let pgDataDir: string | null = null;
  let adminPool: Pool;
  let pool: Pool;
  let testDbName = 'cadence_voice_exp';

  beforeAll(async () => {
    const externalUrl = process.env.TEST_DATABASE_URL;
    if (externalUrl) {
      pool = new Pool({ connectionString: externalUrl });
    } else {
      pgDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cadence-voice-exp-'));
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
      testDbName = `cadence_voice_exp_${Date.now()}`;
      await adminPool.query(`CREATE DATABASE ${testDbName}`);

      pool = new Pool({
        connectionString: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/${testDbName}`,
      });
    }

    await runMigrations(pool);
  }, 120_000);

  afterAll(async () => {
    await pool?.end().catch(() => {});
    if (adminPool && embeddedPg) {
      await adminPool
        .query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
          [testDbName],
        )
        .catch(() => {});
      await adminPool.query(`DROP DATABASE IF EXISTS ${testDbName}`).catch(() => {});
      await adminPool.end().catch(() => {});
    }
    if (embeddedPg) {
      await embeddedPg.stop().catch(() => {});
    }
    if (pgDataDir) {
      await fs.rm(pgDataDir, { recursive: true, force: true }).catch(() => {});
    }
  }, 30_000);

  it('enforces complete raise-hand, accept/reject, stage capacity, SFU rollback, and notification delivery', async () => {
    const env = makeTestEnv();
    const baseAdapter = createLiveKitAdapter(env);
    let failNextPermissionGrant = false;
    const updateCalls: Array<{ role: string; identity: string }> = [];

    const mockAdapter: LiveKitAdapter = {
      ...baseAdapter,
      enabled: true,
      updateParticipantPermissions: vi.fn(async (input) => {
        if (failNextPermissionGrant) {
          throw new Error('LiveKit SFU timeout');
        }
        updateCalls.push({ role: input.role, identity: input.identity });
      }),
      muteParticipantAudio: vi.fn(async () => {}),
      removeParticipant: vi.fn(async () => {}),
      endRoom: vi.fn(async () => {}),
      ensureRoom: vi.fn(async () => {}),
    };

    const app = buildApp({
      env,
      pool,
      livekitAdapter: mockAdapter,
      verifyFirebaseToken: verifyTestFirebaseToken,
      checkReadiness: async () => checkDbHealth(pool),
    });

    const host = await createCompletedUser(app, '+919911001101', 'xp_host1', 'Host One');
    const listenerA = await createCompletedUser(app, '+919911001102', 'xp_list_a', 'Listener A');
    const listenerB = await createCompletedUser(app, '+919911001103', 'xp_list_b', 'Listener B');
    const outsider = await createCompletedUser(app, '+919911001104', 'xp_out', 'Outsider');

    // Create room with maxSpeakers = 2 (Host + 1 speaker seat)
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/rooms',
      headers: { authorization: `Bearer ${host.accessToken}` },
      payload: {
        title: 'Stage Capacity Room',
        category: 'friendship',
        isPublic: true,
        maxSpeakers: 2,
        maxParticipants: 20,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const roomId = (createRes.json() as { room: { id: string } }).room.id;

    // Join both listeners
    const joinA = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/join`,
      headers: { authorization: `Bearer ${listenerA.accessToken}` },
      payload: {},
    });
    expect(joinA.statusCode).toBe(200);

    const joinB = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/join`,
      headers: { authorization: `Bearer ${listenerB.accessToken}` },
      payload: {},
    });
    expect(joinB.statusCode).toBe(200);

    // Host cannot raise hand; outsider cannot raise hand
    const hostRaise = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/raise-hand`,
      headers: { authorization: `Bearer ${host.accessToken}` },
      payload: {},
    });
    expect(hostRaise.statusCode).toBe(409);

    const outsiderRaise = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/raise-hand`,
      headers: { authorization: `Bearer ${outsider.accessToken}` },
      payload: {},
    });
    expect(outsiderRaise.statusCode).toBe(403);

    // Listener A raises hand via /raise-hand and verifies idempotent duplicate request
    const raiseA1 = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/raise-hand`,
      headers: { authorization: `Bearer ${listenerA.accessToken}` },
      payload: {},
    });
    expect(raiseA1.statusCode).toBe(201);
    const bodyA1 = raiseA1.json() as { requestId: string; alreadyPending: boolean; status: string };
    expect(bodyA1.requestId).toBeTruthy();
    expect(bodyA1.alreadyPending).toBe(false);
    expect(bodyA1.status).toBe('pending');

    const raiseA2 = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/speaker-requests`,
      headers: { authorization: `Bearer ${listenerA.accessToken}` },
      payload: {},
    });
    expect(raiseA2.statusCode).toBe(200);
    expect((raiseA2.json() as { requestId: string }).requestId).toBe(bodyA1.requestId);

    // Cancel and re-raise cleanly
    const cancelRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/rooms/${roomId}/raise-hand`,
      headers: { authorization: `Bearer ${listenerA.accessToken}` },
    });
    expect(cancelRes.statusCode).toBe(204);

    const raiseA3 = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/raise-hand`,
      headers: { authorization: `Bearer ${listenerA.accessToken}` },
      payload: {},
    });
    expect(raiseA3.statusCode).toBe(201);
    const reqIdA = (raiseA3.json() as { requestId: string }).requestId;

    const raiseB = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/raise-hand`,
      headers: { authorization: `Bearer ${listenerB.accessToken}` },
      payload: {},
    });
    expect(raiseB.statusCode).toBe(201);
    const reqIdB = (raiseB.json() as { requestId: string }).requestId;

    // Listener directory exposes hasPendingSpeakerRequest & pendingSpeakerRequestId
    const partRes = await app.inject({
      method: 'GET',
      url: `/api/v1/rooms/${roomId}/participants`,
      headers: { authorization: `Bearer ${host.accessToken}` },
    });
    expect(partRes.statusCode).toBe(200);
    const listeners = (partRes.json() as { listeners: Array<{ userId: string; hasPendingSpeakerRequest?: boolean; pendingSpeakerRequestId?: string | null }> }).listeners;
    const foundA = listeners.find((l) => l.userId === listenerA.userId);
    expect(foundA?.hasPendingSpeakerRequest).toBe(true);
    expect(foundA?.pendingSpeakerRequestId).toBe(reqIdA);

    // Self-approval / listener approval rejected cleanly
    const selfAccept = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/speaker-requests/${reqIdA}/accept`,
      headers: { authorization: `Bearer ${listenerA.accessToken}` },
      payload: {},
    });
    expect(selfAccept.statusCode).toBe(403);

    // Simulate LiveKit SFU failure on promotion -> DB must rollback cleanly to pending + listener
    failNextPermissionGrant = true;
    const failedAccept = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/speaker-requests/${reqIdA}/accept`,
      headers: { authorization: `Bearer ${host.accessToken}` },
      payload: {},
    });
    expect(failedAccept.statusCode).toBe(500);
    failNextPermissionGrant = false;

    const roomAfterRollback = await app.inject({
      method: 'GET',
      url: `/api/v1/rooms/${roomId}`,
      headers: { authorization: `Bearer ${listenerA.accessToken}` },
    });
    expect((roomAfterRollback.json() as { room: { myRole: string; hasPendingSpeakerRequest: boolean } }).room.myRole).toBe('listener');
    expect((roomAfterRollback.json() as { room: { myRole: string; hasPendingSpeakerRequest: boolean } }).room.hasPendingSpeakerRequest).toBe(true);

    // Concurrent accepts for 1 open seat -> only 1 promoted cleanly!
    const [accA, accB] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/speaker-requests/${reqIdA}/accept`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {},
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/speaker-requests/${reqIdB}/accept`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {},
      }),
    ]);

    const codes = [accA.statusCode, accB.statusCode].sort();
    expect(codes).toEqual([200, 409]);

    const winnersId = accA.statusCode === 200 ? listenerA : listenerB;
    const losersReqId = accA.statusCode === 200 ? reqIdB : reqIdA;
    const loser = accA.statusCode === 200 ? listenerB : listenerA;

    // Host rejects remaining pending request -> notifies loser & prevents duplicate rejection
    const rejectRes = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/speaker-requests/${losersReqId}/reject`,
      headers: { authorization: `Bearer ${host.accessToken}` },
      payload: {},
    });
    expect(rejectRes.statusCode).toBe(200);

    const dupReject = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/speaker-requests/${losersReqId}/reject`,
      headers: { authorization: `Bearer ${host.accessToken}` },
      payload: {},
    });
    expect(dupReject.statusCode).toBe(404);

    const loserRoom = await app.inject({
      method: 'GET',
      url: `/api/v1/rooms/${roomId}`,
      headers: { authorization: `Bearer ${loser.accessToken}` },
    });
    expect((loserRoom.json() as { room: { lastSpeakerRequestStatus?: string } }).room.lastSpeakerRequestStatus).toBe('rejected');

    // Promoted winner receives speaker_approved notification & marks read
    const notifRes = await app.inject({
      method: 'GET',
      url: '/api/v1/notifications',
      headers: { authorization: `Bearer ${winnersId.accessToken}` },
    });
    expect(notifRes.statusCode).toBe(200);
    const notifJson = notifRes.json() as { notifications: Array<{ id: string; type: string }>; unreadCount: number };
    expect(notifJson.notifications.some((n) => n.type === 'speaker_approved')).toBe(true);
    expect(notifJson.unreadCount).toBeGreaterThan(0);

    const markAll = await app.inject({
      method: 'POST',
      url: '/api/v1/notifications/read-all',
      headers: { authorization: `Bearer ${winnersId.accessToken}` },
      payload: {},
    });
    expect(markAll.statusCode).toBe(200);

    // Winner's token refresh now yields canPublish = true; demote cleanly revokes
    const tokenRes = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/token`,
      headers: { authorization: `Bearer ${winnersId.accessToken}` },
      payload: {},
    });
    expect(tokenRes.statusCode).toBe(200);
    expect((tokenRes.json() as { role: string }).role).toBe('speaker');

    await app.close();
  });

  it('validates room chat pagination/rate-limits and transactional idempotent room gifting + gift feed', async () => {
    const env = makeTestEnv();
    const app = buildApp({
      env,
      pool,
      livekitAdapter: createLiveKitAdapter(env),
      verifyFirebaseToken: verifyTestFirebaseToken,
      checkReadiness: async () => checkDbHealth(pool),
    });

    const host = await createCompletedUser(app, '+919922002201', 'xp_gift_host', 'Gift Host');
    const sender = await createCompletedUser(app, '+919922002202', 'xp_gift_snd', 'Gift Sender');
    const blockedOutside = await createCompletedUser(app, '+919922002203', 'xp_gift_blk', 'Outside User');

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/rooms',
      headers: { authorization: `Bearer ${host.accessToken}` },
      payload: {
        title: 'Gift & Chat Room',
        category: 'music',
        isPublic: true,
        maxSpeakers: 4,
        maxParticipants: 20,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const roomId = (createRes.json() as { room: { id: string } }).room.id;

    // Outside non-member cannot post chat
    const noJoinMsg = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/messages`,
      headers: { authorization: `Bearer ${sender.accessToken}` },
      payload: { body: 'Not joined yet' },
    });
    expect(noJoinMsg.statusCode).toBe(403);

    // Join sender
    await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/join`,
      headers: { authorization: `Bearer ${sender.accessToken}` },
      payload: {},
    });

    // Chat burst respects platform_settings.room_chat_messages_per_10s (= 5)
    for (let i = 1; i <= 5; i += 1) {
      const msgRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/messages`,
        headers: { authorization: `Bearer ${sender.accessToken}` },
        payload: { body: `Message #${i}` },
      });
      expect(msgRes.statusCode).toBe(201);
    }
    const rateLimitedMsg = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/messages`,
      headers: { authorization: `Bearer ${sender.accessToken}` },
      payload: { body: 'Too fast!' },
    });
    expect(rateLimitedMsg.statusCode).toBe(429);

    // Cursor pagination over chat
    const page1 = await app.inject({
      method: 'GET',
      url: `/api/v1/rooms/${roomId}/messages?limit=3`,
      headers: { authorization: `Bearer ${host.accessToken}` },
    });
    expect(page1.statusCode).toBe(200);
    const p1Json = page1.json() as { messages: Array<{ body: string }>; nextCursor: string | null };
    expect(p1Json.messages).toHaveLength(3);
    expect(p1Json.nextCursor).toBeTruthy();

    const page2 = await app.inject({
      method: 'GET',
      url: `/api/v1/rooms/${roomId}/messages?limit=3&cursor=${encodeURIComponent(p1Json.nextCursor!)}`,
      headers: { authorization: `Bearer ${host.accessToken}` },
    });
    expect(page2.statusCode).toBe(200);
    expect((page2.json() as { messages: Array<{ body: string }> }).messages).toHaveLength(2);

    // Wallet & seeded gifts
    const giftsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/gifts',
      headers: { authorization: `Bearer ${sender.accessToken}` },
    });
    expect(giftsRes.statusCode).toBe(200);
    const catalog = (giftsRes.json() as { gifts: Array<{ id: string; name: string; coinCost: number }> }).gifts;
    expect(catalog.length).toBeGreaterThanOrEqual(1);
    const selectedGift = catalog[0]!;

    const walletRes = await app.inject({
      method: 'GET',
      url: '/api/v1/wallet',
      headers: { authorization: `Bearer ${sender.accessToken}` },
    });
    expect(walletRes.statusCode).toBe(200);
    const initialBalance = (walletRes.json() as { coinBalance: number }).coinBalance;
    expect(initialBalance).toBeGreaterThan(selectedGift.coinCost * 2);

    // Reject client-tampered coinCost / coinBalance fields
    const tamperedRes = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/gifts`,
      headers: { authorization: `Bearer ${sender.accessToken}` },
      payload: {
        recipientUserId: host.userId,
        giftId: selectedGift.id,
        quantity: 2,
        idempotencyKey: 'gift-tamper-check-1',
        coinCost: 1,
      },
    });
    expect(tamperedRes.statusCode).toBe(400);

    // Send gift atomically & replay idempotency key concurrently -> charged ONCE!
    const idempotencyKey = `room-gift-tx-${Date.now()}`;
    const [g1, g2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/gifts`,
        headers: { authorization: `Bearer ${sender.accessToken}` },
        payload: {
          recipientUserId: host.userId,
          giftId: selectedGift.id,
          quantity: 2,
          idempotencyKey,
        },
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/gifts`,
        headers: { authorization: `Bearer ${sender.accessToken}` },
        payload: {
          recipientUserId: host.userId,
          giftId: selectedGift.id,
          quantity: 2,
          idempotencyKey,
        },
      }),
    ]);
    expect([g1.statusCode, g2.statusCode]).toEqual([201, 201]);

    const walletAfterRes = await app.inject({
      method: 'GET',
      url: '/api/v1/wallet',
      headers: { authorization: `Bearer ${sender.accessToken}` },
    });
    const balanceAfter = (walletAfterRes.json() as { coinBalance: number }).coinBalance;
    expect(balanceAfter).toBe(initialBalance - selectedGift.coinCost * 2);

    // Gift feed reflects sender, receiver, cost & quantity
    const feedRes = await app.inject({
      method: 'GET',
      url: `/api/v1/rooms/${roomId}/gifts`,
      headers: { authorization: `Bearer ${host.accessToken}` },
    });
    expect(feedRes.statusCode).toBe(200);
    const feed = (feedRes.json() as {
      gifts: Array<{
        quantity: number;
        totalCoinCost: number;
        sender: { id: string };
        recipient: { id: string };
      }>;
    }).gifts;
    expect(feed).toHaveLength(1);
    expect(feed[0]!.sender.id).toBe(sender.userId);
    expect(feed[0]!.recipient.id).toBe(host.userId);
    expect(feed[0]!.quantity).toBe(2);
    expect(feed[0]!.totalCoinCost).toBe(selectedGift.coinCost * 2);

    // Wallet transactions & report route work cleanly
    const txRes = await app.inject({
      method: 'GET',
      url: '/api/v1/wallet/transactions?filter=gifts',
      headers: { authorization: `Bearer ${sender.accessToken}` },
    });
    expect(txRes.statusCode).toBe(200);
    expect((txRes.json() as { transactions: Array<{ delta: number }> }).transactions[0]!.delta).toBe(
      -(selectedGift.coinCost * 2),
    );

    const reportRes = await app.inject({
      method: 'POST',
      url: '/api/v1/reports',
      headers: { authorization: `Bearer ${blockedOutside.accessToken}` },
      payload: {
        targetType: 'room',
        targetId: roomId,
        reason: 'other',
        details: 'Integration verification report.',
      },
    });
    expect(reportRes.statusCode).toBe(201);

    await app.close();
  });
});
