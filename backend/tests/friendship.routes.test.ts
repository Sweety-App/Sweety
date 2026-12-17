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

const TEST_PORT = 55442;

function makeTestEnv() {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/cadence_friendship_test`,
    JWT_ACCESS_SECRET: 'test-access-secret-1234567890',
    JWT_REFRESH_SECRET: 'test-refresh-secret-1234567890',
    FIREBASE_PROJECT_ID: 'cadence-firebase-test',
  });
}

async function verifyTestFirebaseToken(idToken: string) {
  const slug = idToken.replace(/^test-firebase-id-token:/, '').replace(/[^a-zA-Z0-9._-]/g, '_');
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
    payload: { idToken: `test-firebase-id-token:${identityKey}` },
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
      const matchIdx = this.waiters.findIndex((w) => !w.predicate || w.predicate(parsed));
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

  close(): void {
    this.ws.terminate();
  }
}

describe('Complete Friendship Module: Lifecycle, Permissions, Concurrency, Blocking, Search, DM & WebSockets', () => {
  let embeddedPg: EmbeddedPostgres | null = null;
  let pgDataDir: string | null = null;
  let adminPool: Pool;
  let pool: Pool;
  let testDbName = 'cadence_friendship_test';

  beforeAll(async () => {
    const externalUrl = process.env.TEST_DATABASE_URL;
    if (externalUrl) {
      pool = new Pool({ connectionString: externalUrl });
    } else {
      pgDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cadence-friendship-pg-'));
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
      testDbName = `cadence_friendship_${Date.now()}`;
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

  it('enforces friend request transitions, authorization, pagination, search/profile state, DM reuse & blocking', async () => {
    const app = buildApp({
      env: makeTestEnv(),
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
    });

    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const wsOrigin = address.replace(/^http/i, 'ws');

    try {
      // Unauthenticated requests are rejected
      expect((await app.inject({ method: 'GET', url: '/api/v1/friends' })).statusCode).toBe(401);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/v1/friends/requests',
            payload: { targetUserId: '11111111-1111-4111-8111-111111111111' },
          })
        ).statusCode,
      ).toBe(401);

      const alice = await createCompletedUser(app, 'fr_alice', {
        username: 'fr_alice',
        displayName: 'Alice Friend',
        bio: 'Alice bio',
        avatarId: 'avatar_01',
      });
      const bob = await createCompletedUser(app, 'fr_bob', {
        username: 'fr_bob',
        displayName: 'Bob Friend',
        bio: 'Bob bio',
        avatarId: 'avatar_02',
      });
      const charlie = await createCompletedUser(app, 'fr_charlie', {
        username: 'fr_charlie',
        displayName: 'Charlie Outsider',
        bio: 'Charlie bio',
        avatarId: 'avatar_03',
      });
      const diana = await createCompletedUser(app, 'fr_diana', {
        username: 'fr_diana',
        displayName: 'Diana Extra',
        bio: 'Diana bio',
        avatarId: 'avatar_04',
      });

      // Set Bob's DM policy to 'friends' to test DM gating
      await app.inject({
        method: 'PATCH',
        url: '/api/v1/users/me/privacy',
        headers: { authorization: `Bearer ${bob.accessToken}` },
        payload: { dmPolicy: 'friends', roomInvitePolicy: 'friends', showActiveStatus: true },
      });

      // Connect Bob to WebSocket to observe real-time relationship events
      const bobWs = new TestWsClient(`${wsOrigin}/ws`, {
        authorization: `Bearer ${bob.accessToken}`,
      });
      await bobWs.waitForOpen();
      await bobWs.nextEvent((e) => e.type === 'connected');

      // 1. Self-request rejected
      const selfReq = await app.inject({
        method: 'POST',
        url: '/api/v1/friends/requests',
        headers: { authorization: `Bearer ${alice.accessToken}` },
        payload: { targetUserId: alice.userId },
      });
      expect(selfReq.statusCode).toBe(400);

      // 2. Alice cannot open DM with Bob while not friends
      const preFriendDm = await app.inject({
        method: 'POST',
        url: '/api/v1/dm/threads',
        headers: { authorization: `Bearer ${alice.accessToken}` },
        payload: { recipientId: bob.userId },
      });
      expect(preFriendDm.statusCode).toBe(403);
      expect(preFriendDm.json()).toMatchObject({ code: 'DM_FRIENDS_ONLY' });

      // 3. Alice sends friend request to Bob -> WebSocket + notification + search + profile + status
      const sendRes = await app.inject({
        method: 'POST',
        url: '/api/v1/friends/requests',
        headers: { authorization: `Bearer ${alice.accessToken}` },
        payload: { targetUserId: bob.userId },
      });
      expect(sendRes.statusCode).toBe(201);
      const sendBody = sendRes.json() as {
        requestId: string;
        status: string;
        state: string;
        crossedRequestAccepted: boolean;
      };
      expect(sendBody.status).toBe('pending');
      expect(sendBody.state).toBe('PENDING');
      expect(sendBody.crossedRequestAccepted).toBe(false);

      const wsSentEvt = await bobWs.nextEvent(
        (e) => e.type === 'social.relationship.updated' && e.kind === 'request_sent',
      );
      expect(wsSentEvt).toMatchObject({
        type: 'social.relationship.updated',
        kind: 'request_sent',
        peerUserId: alice.userId,
        requestId: sendBody.requestId,
      });

      // Duplicate request prevented
      const dupRes = await app.inject({
        method: 'POST',
        url: '/api/v1/friends/requests',
        headers: { authorization: `Bearer ${alice.accessToken}` },
        payload: { targetUserId: bob.userId },
      });
      expect(dupRes.statusCode).toBe(409);

      // Search shows relationship state without extra calls
      const searchAliceForBob = await app.inject({
        method: 'GET',
        url: '/api/v1/search?type=users&q=fr_bob',
        headers: { authorization: `Bearer ${alice.accessToken}` },
      });
      expect(searchAliceForBob.statusCode).toBe(200);
      expect(searchAliceForBob.json()).toMatchObject({
        users: [
          {
            id: bob.userId,
            relationship: 'outgoing_pending',
            friendRequestId: sendBody.requestId,
          },
        ],
      });

      // Relationship status endpoint for Alice & Bob
      const statusAlice = await app.inject({
        method: 'GET',
        url: `/api/v1/friends/status/${bob.userId}`,
        headers: { authorization: `Bearer ${alice.accessToken}` },
      });
      expect(statusAlice.statusCode).toBe(200);
      expect(statusAlice.json()).toMatchObject({
        state: 'PENDING',
        relationship: 'outgoing_pending',
        direction: 'outgoing',
        friendRequestId: sendBody.requestId,
        canCancelRequest: true,
        canAcceptRequest: false,
      });

      // Paginated incoming & outgoing request lists
      const bobIncomingRes = await app.inject({
        method: 'GET',
        url: '/api/v1/friends/requests/incoming?limit=10',
        headers: { authorization: `Bearer ${bob.accessToken}` },
      });
      expect(bobIncomingRes.statusCode).toBe(200);
      expect(bobIncomingRes.json()).toMatchObject({
        requests: [{ id: sendBody.requestId, direction: 'incoming', user: { id: alice.userId } }],
      });

      const aliceOutgoingRes = await app.inject({
        method: 'GET',
        url: '/api/v1/friends/requests/outgoing?limit=10',
        headers: { authorization: `Bearer ${alice.accessToken}` },
      });
      expect(aliceOutgoingRes.statusCode).toBe(200);
      expect(aliceOutgoingRes.json()).toMatchObject({
        requests: [{ id: sendBody.requestId, direction: 'outgoing', user: { id: bob.userId } }],
      });

      // 4. Permission checks on pending request:
      // Alice cannot accept her own outgoing request
      const selfAccept = await app.inject({
        method: 'POST',
        url: `/api/v1/friends/requests/${sendBody.requestId}/accept`,
        headers: { authorization: `Bearer ${alice.accessToken}` },
        payload: {},
      });
      expect(selfAccept.statusCode).toBe(403);

      // Charlie cannot accept or cancel or reject Bob/Alice's request
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/api/v1/friends/requests/${sendBody.requestId}/accept`,
            headers: { authorization: `Bearer ${charlie.accessToken}` },
            payload: {},
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/api/v1/friends/requests/${sendBody.requestId}/reject`,
            headers: { authorization: `Bearer ${charlie.accessToken}` },
            payload: {},
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await app.inject({
            method: 'DELETE',
            url: `/api/v1/friends/requests/${sendBody.requestId}`,
            headers: { authorization: `Bearer ${bob.accessToken}` },
          })
        ).statusCode,
      ).toBe(403);

      // 5. Alice cancels request -> state returns to NONE -> Alice cannot cancel again -> new request rejected by Bob
      const cancelRes = await app.inject({
        method: 'DELETE',
        url: `/api/v1/friends/requests/${sendBody.requestId}`,
        headers: { authorization: `Bearer ${alice.accessToken}` },
      });
      expect(cancelRes.statusCode).toBe(204);

      const secondCancelRes = await app.inject({
        method: 'DELETE',
        url: `/api/v1/friends/requests/${sendBody.requestId}`,
        headers: { authorization: `Bearer ${alice.accessToken}` },
      });
      expect(secondCancelRes.statusCode).toBe(409);

      const reSendRes = await app.inject({
        method: 'POST',
        url: '/api/v1/friends/requests',
        headers: { authorization: `Bearer ${alice.accessToken}` },
        payload: { targetUserId: bob.userId },
      });
      expect(reSendRes.statusCode).toBe(201);
      const reqId2 = (reSendRes.json() as { requestId: string }).requestId;

      const rejectRes = await app.inject({
        method: 'POST',
        url: `/api/v1/friends/requests/${reqId2}/reject`,
        headers: { authorization: `Bearer ${bob.accessToken}` },
        payload: {},
      });
      expect(rejectRes.statusCode).toBe(204);

      const acceptAfterReject = await app.inject({
        method: 'POST',
        url: `/api/v1/friends/requests/${reqId2}/accept`,
        headers: { authorization: `Bearer ${bob.accessToken}` },
        payload: {},
      });
      expect(acceptAfterReject.statusCode).toBe(409);

      // 6. Alice sends request again, Bob sends crossed request back -> automatically resolves to FRIENDS!
      const req3 = await app.inject({
        method: 'POST',
        url: '/api/v1/friends/requests',
        headers: { authorization: `Bearer ${alice.accessToken}` },
        payload: { targetUserId: bob.userId },
      });
      expect(req3.statusCode).toBe(201);
      const req3Id = (req3.json() as { requestId: string }).requestId;

      const crossedRes = await app.inject({
        method: 'POST',
        url: '/api/v1/friends/requests',
        headers: { authorization: `Bearer ${bob.accessToken}` },
        payload: { targetUserId: alice.userId },
      });
      expect(crossedRes.statusCode).toBe(200);
      expect(crossedRes.json()).toMatchObject({
        requestId: req3Id,
        status: 'accepted',
        state: 'FRIENDS',
        crossedRequestAccepted: true,
      });

      // Subsequent request while already friends fails with 409 ALREADY_FRIENDS
      const alreadyFriendReq = await app.inject({
        method: 'POST',
        url: '/api/v1/friends/requests',
        headers: { authorization: `Bearer ${alice.accessToken}` },
        payload: { targetUserId: bob.userId },
      });
      expect(alreadyFriendReq.statusCode).toBe(409);

      // 7. Paginated friends list & Friend detail endpoint
      // Make Alice also friends with Diana so pagination (limit=1) returns 2 pages
      const dReq = await app.inject({
        method: 'POST',
        url: '/api/v1/friends/requests',
        headers: { authorization: `Bearer ${diana.accessToken}` },
        payload: { targetUserId: alice.userId },
      });
      const dReqId = (dReq.json() as { requestId: string }).requestId;
      await app.inject({
        method: 'POST',
        url: `/api/v1/friends/requests/${dReqId}/accept`,
        headers: { authorization: `Bearer ${alice.accessToken}` },
        payload: {},
      });

      const page1Res = await app.inject({
        method: 'GET',
        url: '/api/v1/friends?limit=1',
        headers: { authorization: `Bearer ${alice.accessToken}` },
      });
      expect(page1Res.statusCode).toBe(200);
      const page1 = page1Res.json() as { friends: Array<{ id: string }>; nextCursor: string | null };
      expect(page1.friends).toHaveLength(1);
      expect(page1.nextCursor).not.toBeNull();

      const page2Res = await app.inject({
        method: 'GET',
        url: `/api/v1/friends?limit=5&cursor=${encodeURIComponent(page1.nextCursor!)}`,
        headers: { authorization: `Bearer ${alice.accessToken}` },
      });
      expect(page2Res.statusCode).toBe(200);
      const page2 = page2Res.json() as { friends: Array<{ id: string }>; nextCursor: string | null };
      expect([...page1.friends, ...page2.friends].map((f) => f.id).sort()).toEqual(
        [bob.userId, diana.userId].sort(),
      );

      const bobDetailRes = await app.inject({
        method: 'GET',
        url: `/api/v1/friends/${bob.userId}`,
        headers: { authorization: `Bearer ${alice.accessToken}` },
      });
      expect(bobDetailRes.statusCode).toBe(200);
      expect(bobDetailRes.json()).toMatchObject({
        friend: { id: bob.userId, canMessage: true },
      });

      const nonFriendDetailRes = await app.inject({
        method: 'GET',
        url: `/api/v1/friends/${charlie.userId}`,
        headers: { authorization: `Bearer ${alice.accessToken}` },
      });
      expect(nonFriendDetailRes.statusCode).toBe(404);

      // 8. Direct conversation with friend reuses exact same thread without duplicates
      const dm1 = await app.inject({
        method: 'POST',
        url: '/api/v1/dm/threads',
        headers: { authorization: `Bearer ${alice.accessToken}` },
        payload: { recipientId: bob.userId },
      });
      expect(dm1.statusCode).toBe(200);
      const threadId1 = (dm1.json() as { thread: { id: string } }).thread.id;

      const dm2 = await app.inject({
        method: 'POST',
        url: '/api/v1/dm/threads',
        headers: { authorization: `Bearer ${bob.accessToken}` },
        payload: { recipientId: alice.userId },
      });
      expect(dm2.statusCode).toBe(200);
      expect((dm2.json() as { thread: { id: string } }).thread.id).toBe(threadId1);

      // 9. Remove non-friend returns 404; removing existing friend succeeds cleanly
      expect(
        (
          await app.inject({
            method: 'DELETE',
            url: `/api/v1/friends/${charlie.userId}`,
            headers: { authorization: `Bearer ${alice.accessToken}` },
          })
        ).statusCode,
      ).toBe(404);

      const removeDianaRes = await app.inject({
        method: 'DELETE',
        url: `/api/v1/friends/${diana.userId}`,
        headers: { authorization: `Bearer ${alice.accessToken}` },
      });
      expect(removeDianaRes.statusCode).toBe(204);

      // 10. Blocking removes friendship, cancels pending requests, blocks new/accept requests,
      // and unblocking does NOT restore the previous friendship automatically!
      const blockRes = await app.inject({
        method: 'POST',
        url: '/api/v1/blocks',
        headers: { authorization: `Bearer ${alice.accessToken}` },
        payload: { targetUserId: bob.userId },
      });
      expect(blockRes.statusCode).toBe(204);

      const blockedReqA = await app.inject({
        method: 'POST',
        url: '/api/v1/friends/requests',
        headers: { authorization: `Bearer ${alice.accessToken}` },
        payload: { targetUserId: bob.userId },
      });
      expect(blockedReqA.statusCode).toBe(403);

      const blockedReqB = await app.inject({
        method: 'POST',
        url: '/api/v1/friends/requests',
        headers: { authorization: `Bearer ${bob.accessToken}` },
        payload: { targetUserId: alice.userId },
      });
      expect(blockedReqB.statusCode).toBe(403);

      // Accept blocked check: Charlie sends to Diana, then Diana blocks Charlie; accept must fail
      const cToD = await app.inject({
        method: 'POST',
        url: '/api/v1/friends/requests',
        headers: { authorization: `Bearer ${charlie.accessToken}` },
        payload: { targetUserId: diana.userId },
      });
      const cToDId = (cToD.json() as { requestId: string }).requestId;
      await app.inject({
        method: 'POST',
        url: '/api/v1/blocks',
        headers: { authorization: `Bearer ${diana.accessToken}` },
        payload: { targetUserId: charlie.userId },
      });
      const acceptBlockedRes = await app.inject({
        method: 'POST',
        url: `/api/v1/friends/requests/${cToDId}/accept`,
        headers: { authorization: `Bearer ${diana.accessToken}` },
        payload: {},
      });
      expect(acceptBlockedRes.statusCode).toBeGreaterThanOrEqual(403);

      // Unblocking Bob leaves relationship at NONE (no automatic friendship restoration)
      await app.inject({
        method: 'DELETE',
        url: `/api/v1/blocks/${bob.userId}`,
        headers: { authorization: `Bearer ${alice.accessToken}` },
      });
      const postUnblockStatus = await app.inject({
        method: 'GET',
        url: `/api/v1/friends/status/${bob.userId}`,
        headers: { authorization: `Bearer ${alice.accessToken}` },
      });
      expect(postUnblockStatus.statusCode).toBe(200);
      expect(postUnblockStatus.json()).toMatchObject({
        state: 'NONE',
        relationship: 'none',
        isBlocked: false,
      });

      bobWs.close();
    } finally {
      await app.close();
    }
  });

  it('prevents race conditions under simultaneous crossed requests, duplicate sends, concurrent accept/reject, and removals', async () => {
    const app = buildApp({
      env: makeTestEnv(),
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
    });

    try {
      const u1 = await createCompletedUser(app, 'conc_u1', {
        username: 'conc_u1',
        displayName: 'Conc User 1',
        bio: '',
        avatarId: 'avatar_01',
      });
      const u2 = await createCompletedUser(app, 'conc_u2', {
        username: 'conc_u2',
        displayName: 'Conc User 2',
        bio: '',
        avatarId: 'avatar_02',
      });
      const u3 = await createCompletedUser(app, 'conc_u3', {
        username: 'conc_u3',
        displayName: 'Conc User 3',
        bio: '',
        avatarId: 'avatar_03',
      });
      const u4 = await createCompletedUser(app, 'conc_u4', {
        username: 'conc_u4',
        displayName: 'Conc User 4',
        bio: '',
        avatarId: 'avatar_04',
      });

      // 1. Concurrent identical sends u1 -> u2: strictly 1 created, rest 409
      const dupResults = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/v1/friends/requests',
          headers: { authorization: `Bearer ${u1.accessToken}` },
          payload: { targetUserId: u2.userId },
        }),
        app.inject({
          method: 'POST',
          url: '/api/v1/friends/requests',
          headers: { authorization: `Bearer ${u1.accessToken}` },
          payload: { targetUserId: u2.userId },
        }),
        app.inject({
          method: 'POST',
          url: '/api/v1/friends/requests',
          headers: { authorization: `Bearer ${u1.accessToken}` },
          payload: { targetUserId: u2.userId },
        }),
      ]);
      const createdCount = dupResults.filter((r) => r.statusCode === 201).length;
      const conflictCount = dupResults.filter((r) => r.statusCode === 409).length;
      expect(createdCount).toBe(1);
      expect(conflictCount).toBe(2);

      // 2. Concurrent double-accept u1 <-> u2: strictly 1 returns 204, other returns 409
      const u1u2Req = dupResults.find((r) => r.statusCode === 201)!.json() as { requestId: string };
      const [acceptA, acceptB] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/v1/friends/requests/${u1u2Req.requestId}/accept`,
          headers: { authorization: `Bearer ${u2.accessToken}` },
          payload: {},
        }),
        app.inject({
          method: 'POST',
          url: `/api/v1/friends/requests/${u1u2Req.requestId}/accept`,
          headers: { authorization: `Bearer ${u2.accessToken}` },
          payload: {},
        }),
      ]);
      expect([acceptA.statusCode, acceptB.statusCode].sort()).toEqual([204, 409]);

      // Verify exactly 1 canonical friendship row exists
      const [low12, high12] = u1.userId < u2.userId ? [u1.userId, u2.userId] : [u2.userId, u1.userId];
      const fRows12 = await pool.query(
        `SELECT * FROM friendships WHERE user_low_id = $1 AND user_high_id = $2`,
        [low12, high12],
      );
      expect(fRows12.rows).toHaveLength(1);

      // 3. Concurrent crossed requests (u3 -> u4 AND u4 -> u3 simultaneously)
      const [cross1, cross2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/v1/friends/requests',
          headers: { authorization: `Bearer ${u3.accessToken}` },
          payload: { targetUserId: u4.userId },
        }),
        app.inject({
          method: 'POST',
          url: '/api/v1/friends/requests',
          headers: { authorization: `Bearer ${u4.accessToken}` },
          payload: { targetUserId: u3.userId },
        }),
      ]);
      expect([cross1.statusCode, cross2.statusCode].sort()).toEqual([200, 201]);

      const [low34, high34] = u3.userId < u4.userId ? [u3.userId, u4.userId] : [u4.userId, u3.userId];
      const fRows34 = await pool.query(
        `SELECT * FROM friendships WHERE user_low_id = $1 AND user_high_id = $2`,
        [low34, high34],
      );
      expect(fRows34.rows).toHaveLength(1);
      const pendingRows34 = await pool.query(
        `SELECT id FROM friend_requests
         WHERE status = 'pending'
           AND LEAST(sender_user_id, receiver_user_id) = $1
           AND GREATEST(sender_user_id, receiver_user_id) = $2`,
        [low34, high34],
      );
      expect(pendingRows34.rows).toHaveLength(0);

      // 4. Simultaneous accept vs reject (u1 -> u3)
      const send13 = await app.inject({
        method: 'POST',
        url: '/api/v1/friends/requests',
        headers: { authorization: `Bearer ${u1.accessToken}` },
        payload: { targetUserId: u3.userId },
      });
      const req13Id = (send13.json() as { requestId: string }).requestId;
      const [raceAccept, raceReject] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/v1/friends/requests/${req13Id}/accept`,
          headers: { authorization: `Bearer ${u3.accessToken}` },
          payload: {},
        }),
        app.inject({
          method: 'POST',
          url: `/api/v1/friends/requests/${req13Id}/reject`,
          headers: { authorization: `Bearer ${u3.accessToken}` },
          payload: {},
        }),
      ]);
      expect([raceAccept.statusCode, raceReject.statusCode].sort()).toEqual([204, 409]);

      // Verify DB state matches whichever won
      const req13State = await pool.query<{ status: string }>(
        `SELECT status FROM friend_requests WHERE id = $1`,
        [req13Id],
      );
      const [low13, high13] = u1.userId < u3.userId ? [u1.userId, u3.userId] : [u3.userId, u1.userId];
      const fRows13 = await pool.query(
        `SELECT * FROM friendships WHERE user_low_id = $1 AND user_high_id = $2`,
        [low13, high13],
      );
      if (req13State.rows[0]?.status === 'accepted') {
        expect(fRows13.rows).toHaveLength(1);
      } else {
        expect(req13State.rows[0]?.status).toBe('declined');
        expect(fRows13.rows).toHaveLength(0);
      }

      // 5. Concurrent removal u1 <-> u2: strictly 1 returns 204 and 1 returns 404
      const [remA, remB] = await Promise.all([
        app.inject({
          method: 'DELETE',
          url: `/api/v1/friends/${u2.userId}`,
          headers: { authorization: `Bearer ${u1.accessToken}` },
        }),
        app.inject({
          method: 'DELETE',
          url: `/api/v1/friends/${u1.userId}`,
          headers: { authorization: `Bearer ${u2.accessToken}` },
        }),
      ]);
      expect([remA.statusCode, remB.statusCode].sort()).toEqual([204, 404]);

      // 6. Verify PostgreSQL canonical constraint rejects non-ordered insert
      await expect(
        pool.query(`INSERT INTO friendships (user_low_id, user_high_id) VALUES ($1, $2)`, [
          high12,
          low12,
        ]),
      ).rejects.toMatchObject({ code: '23514' });
    } finally {
      await app.close();
    }
  });
});
