import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { runMigrations } from '../src/database/connection/migrator.js';
import { checkDbHealth } from '../src/database/connection/pool.js';
import { sendFriendRequest, acceptFriendRequest } from '../src/database/queries/social.queries.js';

const TEST_PORT = 55441;

function makeTestEnv() {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/cadence_messaging_test`,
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

class TestWsClient {
  readonly ws: WebSocket;
  private readonly queue: Array<Record<string, unknown>> = [];
  private readonly waiters: Array<{
    predicate?: (event: Record<string, unknown>) => boolean;
    resolve: (msg: Record<string, unknown>) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  constructor(url: string, headers?: Record<string, string>) {
    this.ws = new WebSocket(url, headers ? { headers } : undefined);
    this.ws.on('message', (data) => {
      const text = typeof data === 'string' ? data : data.toString('utf8');
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const matchIdx = this.waiters.findIndex(
        (w) => !w.predicate || w.predicate(parsed),
      );
      if (matchIdx >= 0) {
        const [matched] = this.waiters.splice(matchIdx, 1);
        clearTimeout(matched!.timer);
        matched!.resolve(parsed);
      } else {
        this.queue.push(parsed);
      }
    });
  }

  async waitForOpen(timeoutMs = 3000): Promise<void> {
    if (this.ws.readyState === WebSocket.OPEN) return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WS open timeout')), timeoutMs);
      this.ws.once('open', () => {
        clearTimeout(timer);
        resolve();
      });
      this.ws.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  async nextEvent(
    predicate?: (event: Record<string, unknown>) => boolean,
    timeoutMs = 3000,
  ): Promise<Record<string, unknown>> {
    const idx = this.queue.findIndex((item) => (!predicate ? true : predicate(item)));
    if (idx >= 0) {
      const [hit] = this.queue.splice(idx, 1);
      return hit!;
    }

    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const waiter: {
        predicate?: (event: Record<string, unknown>) => boolean;
        resolve: (msg: Record<string, unknown>) => void;
        timer: ReturnType<typeof setTimeout>;
      } = {
        predicate,
        resolve,
        timer: setTimeout(() => {
          const i = this.waiters.indexOf(waiter);
          if (i >= 0) this.waiters.splice(i, 1);
          reject(new Error('Timed out waiting for WebSocket event'));
        }, timeoutMs),
      };
      this.waiters.push(waiter);
    });
  }

  sendJson(payload: Record<string, unknown>): void {
    this.ws.send(JSON.stringify(payload));
  }

  close(): void {
    this.ws.terminate();
  }
}

describe('Room chat, direct messaging, and WebSocket real-time integration tests', () => {
  let embeddedPg: EmbeddedPostgres | null = null;
  let pgDataDir: string | null = null;
  let adminPool: Pool;
  let pool: Pool;
  let testDbName = 'cadence_messaging_test';

  beforeAll(async () => {
    const externalUrl = process.env.TEST_DATABASE_URL;
    if (externalUrl) {
      pool = new Pool({ connectionString: externalUrl });
    } else {
      pgDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cadence-msg-pg-'));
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
      testDbName = `cadence_msg_${Date.now()}`;
      await adminPool.query(`CREATE DATABASE ${testDbName}`);

      pool = new Pool({
        connectionString: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/${testDbName}`,
      });
    }

    await runMigrations(pool);
  }, 90_000);

  afterAll(async () => {
    if (pool) await pool.end();
    if (adminPool) {
      await adminPool.query(`DROP DATABASE IF EXISTS ${testDbName}`).catch(() => {});
      await adminPool.end();
    }
    if (embeddedPg) await embeddedPg.stop();
    if (pgDataDir) await fs.rm(pgDataDir, { recursive: true, force: true }).catch(() => {});
  }, 30_000);

  it('enforces room chat membership, idempotency, rate limit, pagination, blocking, and reporting', async () => {
    const env = makeTestEnv();
    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
    });
    await app.ready();

    try {
      const host = await createCompletedUser(app, '+15551100001', {
        username: 'msg_host',
        displayName: 'Host Msg',
        bio: '',
        avatarId: 'avatar_01',
      });
      const listener = await createCompletedUser(app, '+15551100002', {
        username: 'msg_listener',
        displayName: 'Listener Msg',
        bio: '',
        avatarId: 'avatar_02',
      });
      const outsider = await createCompletedUser(app, '+15551100003', {
        username: 'msg_outsider',
        displayName: 'Outsider Msg',
        bio: '',
        avatarId: 'avatar_03',
      });

      const unauthGet = await app.inject({
        method: 'GET',
        url: '/api/v1/rooms/00000000-0000-4000-8000-000000000001/messages',
      });
      expect(unauthGet.statusCode).toBe(401);

      const createRoomRes = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {
          title: 'Messaging Room',
          category: 'general',
          isPublic: true,
          maxSpeakers: 4,
          maxParticipants: 20,
        },
      });
      expect(createRoomRes.statusCode).toBe(201);
      const roomId = (createRoomRes.json() as { room: { id: string } }).room.id;

      // Non-member cannot read or post room chat history
      const outsiderRead = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${roomId}/messages`,
        headers: { authorization: `Bearer ${outsider.accessToken}` },
      });
      expect(outsiderRead.statusCode).toBe(403);

      const outsiderPost = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/messages`,
        headers: { authorization: `Bearer ${outsider.accessToken}` },
        payload: { body: 'Intruder message' },
      });
      expect(outsiderPost.statusCode).toBe(403);

      // Join listener
      const joinRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/join`,
        headers: { authorization: `Bearer ${listener.accessToken}` },
        payload: {},
      });
      expect(joinRes.statusCode).toBe(200);

      // Validation checks: empty and oversized (>500 chars) rejected
      const emptyMsg = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/messages`,
        headers: { authorization: `Bearer ${listener.accessToken}` },
        payload: { body: '   ' },
      });
      expect(emptyMsg.statusCode).toBe(400);

      const longMsg = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/messages`,
        headers: { authorization: `Bearer ${listener.accessToken}` },
        payload: { body: 'x'.repeat(501) },
      });
      expect(longMsg.statusCode).toBe(400);

      // Idempotent retry prevents duplicate persistence & bypasses duplicate rate penalty
      const retryKey = 'room-idem-key-0001';
      const firstSend = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/messages`,
        headers: { authorization: `Bearer ${listener.accessToken}` },
        payload: { body: 'Reliable message #1', idempotencyKey: retryKey },
      });
      expect(firstSend.statusCode).toBe(201);
      const firstBody = firstSend.json() as { message: { id: string; body: string } };

      const retrySend = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/messages`,
        headers: { authorization: `Bearer ${listener.accessToken}` },
        payload: { body: 'Reliable message #1', idempotencyKey: retryKey },
      });
      expect(retrySend.statusCode).toBe(200);
      expect((retrySend.json() as { message: { id: string } }).message.id).toBe(firstBody.message.id);

      // Rate limit check (limit 5 per 10s; already sent 1 unique text message)
      for (let i = 2; i <= 5; i += 1) {
        const res = await app.inject({
          method: 'POST',
          url: `/api/v1/rooms/${roomId}/messages`,
          headers: { authorization: `Bearer ${listener.accessToken}` },
          payload: { body: `Room msg #${i}` },
        });
        expect(res.statusCode).toBe(201);
      }
      const burst6 = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/messages`,
        headers: { authorization: `Bearer ${listener.accessToken}` },
        payload: { body: 'Burst msg #6' },
      });
      expect(burst6.statusCode).toBe(429);

      // Retry of existing idempotency key still succeeds cleanly even while rate-limited!
      const retryUnderLimit = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/messages`,
        headers: { authorization: `Bearer ${listener.accessToken}` },
        payload: { body: 'Reliable message #1', idempotencyKey: retryKey },
      });
      expect(retryUnderLimit.statusCode).toBe(200);

      // Cursor pagination & forward after catchup
      const page1 = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${roomId}/messages?limit=2`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      expect(page1.statusCode).toBe(200);
      const p1 = page1.json() as {
        messages: Array<{ id: string; body: string }>;
        nextCursor: string | null;
        syncCursor: string | null;
      };
      expect(p1.messages).toHaveLength(2);
      expect(p1.nextCursor).toBeTruthy();

      const page2 = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${roomId}/messages?limit=2&cursor=${encodeURIComponent(p1.nextCursor!)}`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      expect(page2.statusCode).toBe(200);
      const p2 = page2.json() as { messages: Array<{ body: string }> };
      expect(p2.messages).toHaveLength(2);

      // Forward sync (`after`): send a new host message and verify incremental catchup
      const hostMsg = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/messages`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { body: 'Host follow-up message' },
      });
      expect(hostMsg.statusCode).toBe(201);

      const catchup = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${roomId}/messages?after=${encodeURIComponent(p1.syncCursor!)}`,
        headers: { authorization: `Bearer ${listener.accessToken}` },
      });
      expect(catchup.statusCode).toBe(200);
      const catchupJson = catchup.json() as { messages: Array<{ body: string }> };
      expect(catchupJson.messages.map((m) => m.body)).toEqual(['Host follow-up message']);

      // Report room message with alsoBlockUser -> report created AND listener messages hidden for host
      const reportRes = await app.inject({
        method: 'POST',
        url: '/api/v1/reports',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {
          targetType: 'room_message',
          targetId: firstBody.message.id,
          reason: 'spam',
          alsoBlockUser: true,
        },
      });
      expect(reportRes.statusCode).toBe(201);

      const afterBlockChat = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${roomId}/messages`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      const remainingSenders = (
        afterBlockChat.json() as { messages: Array<{ sender: { id: string } }> }
      ).messages.map((m) => m.sender.id);
      expect(remainingSenders).not.toContain(listener.userId);
    } finally {
      await app.close();
    }
  });

  it('supports 1:1 DM creation, dedup, privacy, unread counts, read state, blocks, and WebSocket real-time sync', async () => {
    const env = makeTestEnv();
    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
    });

    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const wsOrigin = address.replace(/^http/i, 'ws');

    try {
      const alice = await createCompletedUser(app, '+15551200001', {
        username: 'dm_alice',
        displayName: 'Alice DM',
        bio: '',
        avatarId: 'avatar_01',
      });
      const bob = await createCompletedUser(app, '+15551200002', {
        username: 'dm_bob',
        displayName: 'Bob DM',
        bio: '',
        avatarId: 'avatar_02',
      });
      const charlie = await createCompletedUser(app, '+15551200003', {
        username: 'dm_charlie',
        displayName: 'Charlie DM',
        bio: '',
        avatarId: 'avatar_03',
      });

      // Unauthenticated WS rejected cleanly
      const unauthWs = new WebSocket(`${wsOrigin}/ws`);
      await expect(
        new Promise<void>((_, reject) => {
          unauthWs.once('unexpected-response', (_req, res) => {
            reject(new Error(`HTTP_${res.statusCode}`));
          });
          unauthWs.once('error', reject);
        }),
      ).rejects.toThrow(/HTTP_401/);
      unauthWs.terminate();

      // Self DM blocked
      const selfDm = await app.inject({
        method: 'POST',
        url: '/api/v1/dm/threads',
        headers: { authorization: `Bearer ${alice.accessToken}` },
        payload: { recipientId: alice.userId },
      });
      expect(selfDm.statusCode).toBe(400);

      // Privacy policy: Bob sets friends-only DMs
      const privRes = await app.inject({
        method: 'PATCH',
        url: '/api/v1/users/me/privacy',
        headers: { authorization: `Bearer ${bob.accessToken}` },
        payload: { dmPolicy: 'friends', roomInvitePolicy: 'everyone', showActiveStatus: true },
      });
      expect(privRes.statusCode).toBe(200);

      const nonFriendOpen = await app.inject({
        method: 'POST',
        url: '/api/v1/dm/threads',
        headers: { authorization: `Bearer ${alice.accessToken}` },
        payload: { recipientId: bob.userId },
      });
      expect(nonFriendOpen.statusCode).toBe(403);

      // Become friends via friend request -> DM thread opens
      const fr = await sendFriendRequest(pool, alice.userId, bob.userId);
      await acceptFriendRequest(pool, fr.requestId, bob.userId);

      const openA = await app.inject({
        method: 'POST',
        url: '/api/v1/dm/threads',
        headers: { authorization: `Bearer ${alice.accessToken}` },
        payload: { recipientId: bob.userId },
      });
      expect(openA.statusCode).toBe(200);
      const threadId = (openA.json() as { thread: { id: string } }).thread.id;

      // Reopening from reverse direction returns exact same conversation without duplicates
      const openB = await app.inject({
        method: 'POST',
        url: '/api/v1/dm/threads',
        headers: { authorization: `Bearer ${bob.accessToken}` },
        payload: { recipientId: alice.userId },
      });
      expect(openB.statusCode).toBe(200);
      expect((openB.json() as { thread: { id: string } }).thread.id).toBe(threadId);

      // Non-participant Charlie cannot read, send, mark-read, or report private DM messages
      const charlieRead = await app.inject({
        method: 'GET',
        url: `/api/v1/dm/threads/${threadId}/messages`,
        headers: { authorization: `Bearer ${charlie.accessToken}` },
      });
      expect(charlieRead.statusCode).toBe(403);

      const charlieSend = await app.inject({
        method: 'POST',
        url: `/api/v1/dm/threads/${threadId}/messages`,
        headers: { authorization: `Bearer ${charlie.accessToken}` },
        payload: { body: 'Sneaking into DM' },
      });
      expect(charlieSend.statusCode).toBe(403);

      // Connect WS for Alice, Bob, and Charlie
      const wsBob = new TestWsClient(`${wsOrigin}/ws?token=${encodeURIComponent(bob.accessToken)}`);
      const wsCharlie = new TestWsClient(
        `${wsOrigin}/ws`,
        { authorization: `Bearer ${charlie.accessToken}` },
      );
      await Promise.all([wsBob.waitForOpen(), wsCharlie.waitForOpen()]);
      await Promise.all([
        wsBob.nextEvent((e) => e.type === 'connected'),
        wsCharlie.nextEvent((e) => e.type === 'connected'),
      ]);

      // Charlie cannot subscribe to Alice-Bob private DM over WS
      wsCharlie.sendJson({ type: 'dm.subscribe', threadId });
      const charlieWsErr = await wsCharlie.nextEvent((e) => e.type === 'error');
      expect(charlieWsErr.code).toBe('FORBIDDEN');

      // Bob subscribes to DM over WS
      wsBob.sendJson({ type: 'dm.subscribe', threadId });
      await wsBob.nextEvent((e) => e.type === 'dm.subscribed');

      // Alice sends DM with idempotencyKey -> persisted + delivered live over WS to Bob + inbox updated
      const dmKey = 'dm-idem-key-0001';
      const sendDm1 = await app.inject({
        method: 'POST',
        url: `/api/v1/dm/threads/${threadId}/messages`,
        headers: { authorization: `Bearer ${alice.accessToken}` },
        payload: { body: 'Hey Bob, real-time check!', idempotencyKey: dmKey },
      });
      expect(sendDm1.statusCode).toBe(201);
      const dm1Json = sendDm1.json() as { message: { id: string; body: string } };

      const [bobDmEvt, bobInboxEvt] = await Promise.all([
        wsBob.nextEvent((e) => e.type === 'dm.message.created'),
        wsBob.nextEvent((e) => e.type === 'dm.inbox.updated'),
      ]);
      expect((bobDmEvt.message as { id: string }).id).toBe(dm1Json.message.id);
      const savedSyncCursor = bobDmEvt.cursor as string;
      expect((bobInboxEvt.thread as { unreadCount: number }).unreadCount).toBe(1);

      // Replay with same idempotencyKey deduplicates and does not double unreadCount
      const sendDm1Retry = await app.inject({
        method: 'POST',
        url: `/api/v1/dm/threads/${threadId}/messages`,
        headers: { authorization: `Bearer ${alice.accessToken}` },
        payload: { body: 'Hey Bob, real-time check!', idempotencyKey: dmKey },
      });
      expect(sendDm1Retry.statusCode).toBe(200);
      expect((sendDm1Retry.json() as { message: { id: string } }).message.id).toBe(
        dm1Json.message.id,
      );

      // Charlie cannot report Alice's DM to Bob (UUID oracle blocked)
      const outsiderReport = await app.inject({
        method: 'POST',
        url: '/api/v1/reports',
        headers: { authorization: `Bearer ${charlie.accessToken}` },
        payload: { targetType: 'dm_message', targetId: dm1Json.message.id, reason: 'spam' },
      });
      expect(outsiderReport.statusCode).toBe(404);

      // Offline reconnection catchup sync test:
      // Bob disconnects WS, Alice sends 2 missed messages, Bob reconnects with `after: savedSyncCursor`
      wsBob.close();
      for (const bodyText of ['Missed while offline #1', 'Missed while offline #2']) {
        const res = await app.inject({
          method: 'POST',
          url: `/api/v1/dm/threads/${threadId}/messages`,
          headers: { authorization: `Bearer ${alice.accessToken}` },
          payload: { body: bodyText },
        });
        expect(res.statusCode).toBe(201);
      }

      const wsBobReconnect = new TestWsClient(
        `${wsOrigin}/ws?token=${encodeURIComponent(bob.accessToken)}`,
      );
      await wsBobReconnect.waitForOpen();
      await wsBobReconnect.nextEvent((e) => e.type === 'connected');
      wsBobReconnect.sendJson({ type: 'dm.subscribe', threadId, after: savedSyncCursor });
      const dmSyncEvt = await wsBobReconnect.nextEvent((e) => e.type === 'dm.sync');
      const syncedMsgs = dmSyncEvt.messages as Array<{ body: string }>;
      expect(syncedMsgs.map((m) => m.body)).toEqual([
        'Missed while offline #1',
        'Missed while offline #2',
      ]);

      // Bob marks read -> unread count resets to 0 on inbox & WS event emitted
      const readRes = await app.inject({
        method: 'POST',
        url: `/api/v1/dm/threads/${threadId}/read`,
        headers: { authorization: `Bearer ${bob.accessToken}` },
        payload: {},
      });
      expect(readRes.statusCode).toBe(200);
      const readWsEvt = await wsBobReconnect.nextEvent((e) => e.type === 'dm.thread.read');
      expect(readWsEvt.unreadCount).toBe(0);

      const bobInbox = await app.inject({
        method: 'GET',
        url: '/api/v1/dm/threads',
        headers: { authorization: `Bearer ${bob.accessToken}` },
      });
      expect(bobInbox.statusCode).toBe(200);
      const threadsJson = bobInbox.json() as {
        threads: Array<{ id: string; unreadCount: number; lastMessageBody: string }>;
      };
      expect(threadsJson.threads[0]?.unreadCount).toBe(0);
      expect(threadsJson.threads[0]?.lastMessageBody).toBe('Missed while offline #2');

      // Bob reports & blocks Alice -> DM sends blocked with 403
      const reportDm = await app.inject({
        method: 'POST',
        url: '/api/v1/reports',
        headers: { authorization: `Bearer ${bob.accessToken}` },
        payload: {
          targetType: 'dm_message',
          targetId: dm1Json.message.id,
          reason: 'harassment',
          alsoBlockUser: true,
        },
      });
      expect(reportDm.statusCode).toBe(201);

      const blockedSend = await app.inject({
        method: 'POST',
        url: `/api/v1/dm/threads/${threadId}/messages`,
        headers: { authorization: `Bearer ${alice.accessToken}` },
        payload: { body: 'After block attempt' },
      });
      expect(blockedSend.statusCode).toBe(403);

      // Validation & DM rate limiting on Alice-Charlie DM
      const openAC = await app.inject({
        method: 'POST',
        url: '/api/v1/dm/threads',
        headers: { authorization: `Bearer ${alice.accessToken}` },
        payload: { recipientId: charlie.userId },
      });
      expect(openAC.statusCode).toBe(200);
      const acThreadId = (openAC.json() as { thread: { id: string } }).thread.id;

      const overLimit = await app.inject({
        method: 'POST',
        url: `/api/v1/dm/threads/${acThreadId}/messages`,
        headers: { authorization: `Bearer ${alice.accessToken}` },
        payload: { body: 'z'.repeat(1001) },
      });
      expect(overLimit.statusCode).toBe(400);

      for (let i = 1; i <= 8; i += 1) {
        const res = await app.inject({
          method: 'POST',
          url: `/api/v1/dm/threads/${acThreadId}/messages`,
          headers: { authorization: `Bearer ${alice.accessToken}` },
          payload: { body: `Fast DM #${i}` },
        });
        expect(res.statusCode).toBe(201);
      }
      const rateHit = await app.inject({
        method: 'POST',
        url: `/api/v1/dm/threads/${acThreadId}/messages`,
        headers: { authorization: `Bearer ${alice.accessToken}` },
        payload: { body: 'Too fast DM #9' },
      });
      expect(rateHit.statusCode).toBe(429);

      // Cursor pagination over AC thread
      const dmPage1 = await app.inject({
        method: 'GET',
        url: `/api/v1/dm/threads/${acThreadId}/messages?limit=3`,
        headers: { authorization: `Bearer ${charlie.accessToken}` },
      });
      expect(dmPage1.statusCode).toBe(200);
      const dmP1Json = dmPage1.json() as {
        thread: { id: string; peer: { id: string } };
        messages: Array<{ body: string }>;
        nextCursor: string | null;
      };
      expect(dmP1Json.thread.id).toBe(acThreadId);
      expect(dmP1Json.messages).toHaveLength(3);
      expect(dmP1Json.nextCursor).toBeTruthy();

      const dmPage2 = await app.inject({
        method: 'GET',
        url: `/api/v1/dm/threads/${acThreadId}/messages?limit=3&cursor=${encodeURIComponent(dmP1Json.nextCursor!)}`,
        headers: { authorization: `Bearer ${charlie.accessToken}` },
      });
      expect(dmPage2.statusCode).toBe(200);
      expect((dmPage2.json() as { messages: Array<{ body: string }> }).messages).toHaveLength(3);

      // Unauthorized WS room subscription rejected cleanly
      const roomRes = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${alice.accessToken}` },
        payload: {
          title: 'Live Broadcast Room',
          category: 'music',
          isPublic: true,
        },
      });
      const liveRoomId = (roomRes.json() as { room: { id: string } }).room.id;

      wsCharlie.sendJson({ type: 'room.subscribe', roomId: liveRoomId });
      const roomWsDeny = await wsCharlie.nextEvent((e) => e.type === 'error');
      expect(roomWsDeny.code).toBe('NOT_ROOM_MEMBER');

      // Authorized room subscription + live WS broadcast + missed catchup sync
      await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${liveRoomId}/join`,
        headers: { authorization: `Bearer ${charlie.accessToken}` },
        payload: {},
      });

      wsCharlie.sendJson({ type: 'room.subscribe', roomId: liveRoomId });
      await wsCharlie.nextEvent((e) => e.type === 'room.subscribed');

      const aliceRoomMsg = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${liveRoomId}/messages`,
        headers: { authorization: `Bearer ${alice.accessToken}` },
        payload: { body: 'Live room broadcast #1' },
      });
      expect(aliceRoomMsg.statusCode).toBe(201);
      const liveRoomMsgEvt = await wsCharlie.nextEvent((e) => e.type === 'room.message.created');
      expect((liveRoomMsgEvt.message as { body: string }).body).toBe('Live room broadcast #1');

      wsBobReconnect.close();
      wsCharlie.close();
    } finally {
      app.server.closeAllConnections?.();
      await app.close();
    }
  }, 60_000);
});
