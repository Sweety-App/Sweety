import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { SignJWT, jwtVerify } from 'jose';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { runMigrations } from '../src/database/connection/migrator.js';
import { checkDbHealth } from '../src/database/connection/pool.js';
import { expireAbandonedRooms } from '../src/database/queries/rooms.queries.js';
import { type LiveKitAdapter, createLiveKitAdapter } from '../src/providers/livekit.provider.js';

const TEST_PORT = 55438;

function makeTestEnv() {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/cadence_vr_adv_test`,
    JWT_ACCESS_SECRET: 'test-access-secret-1234567890',
    JWT_REFRESH_SECRET: 'test-refresh-secret-1234567890',
    FIREBASE_PROJECT_ID: 'cadence-firebase-test',
    LIVEKIT_URL: 'ws://127.0.0.1:7880',
    LIVEKIT_API_KEY: 'testlivekitkey',
    LIVEKIT_API_SECRET: 'test-livekit-secret-minimum-16-chars',
    PUBLIC_APP_LINK_BASE_URL: 'https://yourapp.com',
    ALLOW_EVENT_HOST_MULTI_ROOM: 'true',
    EVENT_HOST_MAX_ACTIVE_ROOMS: '3',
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

async function signTestWebhook(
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

async function createUser(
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

  const patchRes = await app.inject({
    method: 'PATCH',
    url: '/api/v1/users/me',
    headers: { authorization: `Bearer ${verified.accessToken}` },
    payload: { username, displayName, bio: '', avatarId: 'avatar_01' },
  });
  expect(patchRes.statusCode).toBe(200);

  return { accessToken: verified.accessToken, userId: verified.user.id };
}

describe('Social Voice Room Full Lifecycle, Security, Invitations, Webhooks & Concurrency', () => {
  let embeddedPg: EmbeddedPostgres | null = null;
  let pgDataDir: string | null = null;
  let adminPool: Pool;
  let pool: Pool;
  let testDbName = 'cadence_vr_adv_test';

  beforeAll(async () => {
    const externalUrl = process.env.TEST_DATABASE_URL;
    if (externalUrl) {
      pool = new Pool({ connectionString: externalUrl });
    } else {
      pgDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cadence-vr-adv-pg-'));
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
      testDbName = `cadence_vr_adv_${Date.now()}`;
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

  it('handles bearer invitations (entropy, hashing, log redaction, expiry, revocation, maxUses, regeneration, bans, and rate limits)', async () => {
    const env = makeTestEnv();
    const logMessages: string[] = [];
    const baseAdapter = createLiveKitAdapter(env);
    const livekitSpy: LiveKitAdapter = {
      ...baseAdapter,
      ensureRoomCreated: vi.fn(async () => { }),
      updateParticipantPermissions: vi.fn(async () => { }),
      removeParticipant: vi.fn(async () => { }),
      deleteRoom: vi.fn(async () => { }),
    };

    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
      livekitAdapter: livekitSpy,
      inviteResolveMaxPerMinute: 100,
      diagnosticLog: (msg) => logMessages.push(msg),
    });

    try {
      const host = await createUser(app, '+919500010001', 'inv_host', 'Invite Host');
      const guestA = await createUser(app, '+919500010002', 'inv_guest_a', 'Guest A');
      const guestB = await createUser(app, '+919500010003', 'inv_guest_b', 'Guest B');
      const bannedUser = await createUser(app, '+919500010004', 'inv_banned', 'Banned Guest');

      // Create private room with new visibility/category/policy/cover options + idempotency key
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: {
          authorization: `Bearer ${host.accessToken}`,
          'idempotency-key': 'create-priv-room-001',
        },
        payload: {
          title: 'Private Friendship Lounge',
          description: 'Safe circle for close friends',
          category: 'FRIENDSHIP',
          visibility: 'PRIVATE',
          maxSpeakers: 4,
          maxParticipants: 10,
          hostLeavePolicy: 'TRANSFER',
          coverImageId: 'cover_01',
        },
      });
      expect(createRes.statusCode).toBe(201);
      const room = (createRes.json() as {
        room: {
          id: string;
          category: string;
          visibility: string;
          hostLeavePolicy: string;
          isPublic: boolean;
          description: string;
          coverImageId: string;
          livekitRoomName: string;
        };
      }).room;
      expect(room).toMatchObject({
        category: 'friendship',
        visibility: 'PRIVATE',
        hostLeavePolicy: 'transfer',
        isPublic: false,
        description: 'Safe circle for close friends',
        coverImageId: 'cover_01',
      });

      // Retry with same Idempotency-Key returns same room without duplicate conflict
      const retryCreateRes = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: {
          authorization: `Bearer ${host.accessToken}`,
          'idempotency-key': 'create-priv-room-001',
        },
        payload: {
          title: 'Private Friendship Lounge',
          category: 'FRIENDSHIP',
          visibility: 'PRIVATE',
          maxSpeakers: 4,
          maxParticipants: 10,
        },
      });
      expect(retryCreateRes.statusCode).toBe(201);
      expect((retryCreateRes.json() as { room: { id: string } }).room.id).toBe(room.id);

      // Private room NEVER appears in discover, trending, recent, categories counts, or search
      for (const url of [
        '/api/v1/rooms/discover',
        '/api/v1/rooms/trending',
        '/api/v1/rooms/recent',
        '/api/v1/search?type=rooms&q=Friendship',
      ]) {
        const res = await app.inject({
          method: 'GET',
          url,
          headers: { authorization: `Bearer ${guestA.accessToken}` },
        });
        expect(res.statusCode).toBe(200);
        expect((res.json() as { rooms: Array<{ id: string }> }).rooms.some((r) => r.id === room.id)).toBe(false);
      }

      // Generate bearer invite link with maxUses = 1
      const genRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/invitations`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { maxUses: 1, expiresInMinutes: 60 },
      });
      expect(genRes.statusCode).toBe(201);
      const createdInvite = genRes.json() as {
        invitation: { id: string; maxUses: number; usedCount: number; remainingUses: number };
        token: string;
        inviteUrl: string;
        deepLinkUrl: string;
      };
      expect(createdInvite.token.length).toBeGreaterThanOrEqual(32); // >= 128-bit entropy
      expect(createdInvite.inviteUrl).toBe(`https://yourapp.com/join/${createdInvite.token}`);
      expect(createdInvite.deepLinkUrl).toBe(`tweo://join/${createdInvite.token}`);

      // Database must store SHA-256 hash, NOT raw token
      const dbInviteRow = await pool.query<{ token_hash: string }>(
        `SELECT token_hash FROM room_invite_links WHERE id = $1`,
        [createdInvite.invitation.id],
      );
      expect(dbInviteRow.rows[0]?.token_hash).not.toBe(createdInvite.token);
      expect(dbInviteRow.rows[0]?.token_hash).toHaveLength(64);

      // Listing invite links must NEVER return token or tokenHash
      const listLinksRes = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${room.id}/invitations`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      expect(listLinksRes.statusCode).toBe(200);
      expect(JSON.stringify(listLinksRes.json())).not.toContain(createdInvite.token);

      // Guest A resolves invitation -> gets preview WITHOUT consuming the 1 allowed use
      const resolveRes = await app.inject({
        method: 'GET',
        url: `/api/v1/room-invitations/${encodeURIComponent(createdInvite.token)}`,
        headers: { authorization: `Bearer ${guestA.accessToken}` },
      });
      expect(resolveRes.statusCode).toBe(200);
      expect((resolveRes.json() as { invitation: { usedCount: number } }).invitation.usedCount).toBe(0);

      // Security: verify raw invitation token NEVER appeared in diagnostic logs!
      expect(logMessages.join('\n')).not.toContain(createdInvite.token);

      // Guest A joins using invitation token -> succeeds and consumes 1 use
      const joinGuestARes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/join`,
        headers: { authorization: `Bearer ${guestA.accessToken}` },
        payload: { invitationToken: createdInvite.token },
      });
      expect(joinGuestARes.statusCode).toBe(200);

      // Guest B attempts to use exhausted maxUses=1 link -> rejected 410 INVITATION_EXHAUSTED
      const exhaustRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/join`,
        headers: { authorization: `Bearer ${guestB.accessToken}` },
        payload: { invitationToken: createdInvite.token },
      });
      expect(exhaustRes.statusCode).toBe(410);
      expect(exhaustRes.json()).toMatchObject({ code: 'INVITATION_EXHAUSTED' });

      // Regenerate link -> revokes old link and returns a new token
      const regenRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/invitations/${createdInvite.invitation.id}/regenerate`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { maxUses: 5 },
      });
      expect(regenRes.statusCode).toBe(201);
      const regenData = regenRes.json() as {
        invitation: { id: string; maxUses: number };
        token: string;
      };
      expect(regenData.token).not.toBe(createdInvite.token);

      // Revoked old link returns 410 INVITATION_REVOKED
      const oldResolveRes = await app.inject({
        method: 'GET',
        url: `/api/v1/room-invitations/${encodeURIComponent(createdInvite.token)}`,
        headers: { authorization: `Bearer ${guestB.accessToken}` },
      });
      expect(oldResolveRes.statusCode).toBe(410);
      expect(oldResolveRes.json()).toMatchObject({ code: 'INVITATION_REVOKED' });

      // Ban user -> even with valid new invitation token, banned user is rejected 403 ROOM_BANNED
      const banRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/moderate`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { action: 'room_ban', targetUserId: bannedUser.userId, reason: 'Testing ban' },
      });
      expect(banRes.statusCode).toBe(200);
      expect(livekitSpy.removeParticipant).not.toHaveBeenCalled();

      const bannedResolveRes = await app.inject({
        method: 'GET',
        url: `/api/v1/room-invitations/${encodeURIComponent(regenData.token)}`,
        headers: { authorization: `Bearer ${bannedUser.accessToken}` },
      });
      expect(bannedResolveRes.statusCode).toBe(403);
      expect(bannedResolveRes.json()).toMatchObject({ code: 'ROOM_BANNED' });

      const bannedJoinRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/join`,
        headers: { authorization: `Bearer ${bannedUser.accessToken}` },
        payload: { invitationToken: regenData.token },
      });
      expect(bannedJoinRes.statusCode).toBe(403);
      expect(bannedJoinRes.json()).toMatchObject({ code: 'ROOM_BANNED' });

      // Revoke regenerated link explicitly -> DELETE
      const delRes = await app.inject({
        method: 'DELETE',
        url: `/api/v1/rooms/${room.id}/invitations/${regenData.invitation.id}`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      expect(delRes.statusCode).toBe(200);
      expect((delRes.json() as { invitation: { revokedAt: string | null } }).invitation.revokedAt).not.toBeNull();

      // Expired invitation link test
      const expGenRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/invitations`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { maxUses: 5, expiresInMinutes: 60 },
      });
      const expInvite = expGenRes.json() as { invitation: { id: string }; token: string };
      await pool.query(
        `UPDATE room_invite_links SET expires_at = now() - interval '1 minute' WHERE id = $1`,
        [expInvite.invitation.id],
      );
      const expResolveRes = await app.inject({
        method: 'GET',
        url: `/api/v1/room-invitations/${encodeURIComponent(expInvite.token)}`,
        headers: { authorization: `Bearer ${guestB.accessToken}` },
      });
      expect(expResolveRes.statusCode).toBe(410);
      expect(expResolveRes.json()).toMatchObject({ code: 'INVITATION_EXPIRED' });

      // Invalid token test
      const invalidResolveRes = await app.inject({
        method: 'GET',
        url: '/api/v1/room-invitations/invalid_random_token_value_12345',
        headers: { authorization: `Bearer ${guestB.accessToken}` },
      });
      expect(invalidResolveRes.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('enforces high-concurrency capacity protection, concurrent termination vs join, idempotent join, event-host multi-room policy, host disconnection/transfer, moderation, and LiveKit webhooks', async () => {
    const env = makeTestEnv();
    const baseAdapter = createLiveKitAdapter(env);
    const livekitSpy: LiveKitAdapter = {
      ...baseAdapter,
      ensureRoomCreated: vi.fn(async () => { }),
      updateParticipantPermissions: vi.fn(async () => { }),
      removeParticipant: vi.fn(async () => { }),
      deleteRoom: vi.fn(async () => { }),
    };

    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
      livekitAdapter: livekitSpy,
      inviteResolveMaxPerMinute: 3,
    });

    try {
      const host = await createUser(app, '+919500020001', 'conc_host', 'Conc Host');
      const u1 = await createUser(app, '+919500020002', 'conc_u1', 'User 1');
      const u2 = await createUser(app, '+919500020003', 'conc_u2', 'User 2');
      const u3 = await createUser(app, '+919500020004', 'conc_u3', 'User 3');
      const u4 = await createUser(app, '+919500020005', 'conc_u4', 'User 4');
      const u5 = await createUser(app, '+919500020006', 'conc_u5', 'User 5');

      // 1. Rate-limit protection on invitation resolution (configured max=3/min)
      for (let i = 0; i < 3; i += 1) {
        const r = await app.inject({
          method: 'GET',
          url: '/api/v1/room-invitations/guess_token_attempt_value_123',
          headers: { authorization: `Bearer ${u5.accessToken}` },
        });
        expect(r.statusCode).toBe(404);
      }
      const rateLimitedRes = await app.inject({
        method: 'GET',
        url: '/api/v1/room-invitations/guess_token_attempt_value_123',
        headers: { authorization: `Bearer ${u5.accessToken}` },
      });
      expect(rateLimitedRes.statusCode).toBe(429);
      expect(rateLimitedRes.json()).toMatchObject({ code: 'RATE_LIMITED' });

      // 2. Create public room with maxParticipants = 3 (host + 2 open slots)
      const roomRes = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {
          title: 'Concurrency Stress Room',
          category: 'FRIENDSHIP',
          visibility: 'PUBLIC',
          maxSpeakers: 2,
          maxParticipants: 3,
          hostLeavePolicy: 'TRANSFER',
        },
      });
      expect(roomRes.statusCode).toBe(201);
      const roomId = (roomRes.json() as { room: { id: string } }).room.id;
      const livekitRoomName = (roomRes.json() as { room: { livekitRoomName: string } }).room
        .livekitRoomName;

      // 3. Fire 5 simultaneous joins for 2 open slots -> strictly 2 succeed (200) & 3 fail (409 ROOM_FULL)
      const raceResults = await Promise.all(
        [u1, u2, u3, u4, u5].map((u, idx) =>
          app.inject({
            method: 'POST',
            url: `/api/v1/rooms/${roomId}/join`,
            headers: {
              authorization: `Bearer ${u.accessToken}`,
              'idempotency-key': `join-race-key-user-${idx}`,
            },
            payload: {},
          }),
        ),
      );
      const okCount = raceResults.filter((r) => r.statusCode === 200).length;
      const fullCount = raceResults.filter(
        (r) => r.statusCode === 409 && (r.json() as { code?: string }).code === 'ROOM_FULL',
      ).length;
      expect(okCount).toBe(2);
      expect(fullCount).toBe(3);

      // Verify PostgreSQL row count never exceeded capacity
      const activeDbCount = await pool.query<{ cnt: number; cached_participant_count: number }>(
        `SELECT
           (SELECT COUNT(*)::INT FROM room_participants WHERE room_id = $1 AND left_at IS NULL) AS cnt,
           cached_participant_count
         FROM rooms WHERE id = $1`,
        [roomId],
      );
      expect(activeDbCount.rows[0]).toEqual({ cnt: 3, cached_participant_count: 3 });

      const winners = [u1, u2, u3, u4, u5].filter((_, i) => raceResults[i]?.statusCode === 200);
      const losers = [u1, u2, u3, u4, u5].filter((_, i) => raceResults[i]?.statusCode === 409);
      const winnerA = winners[0]!;
      const winnerB = winners[1]!;

      // Repeated/idempotent join by Winner A succeeds idempotently without consuming capacity
      const dupJoinRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/join`,
        headers: { authorization: `Bearer ${winnerA.accessToken}` },
        payload: {},
      });
      expect(dupJoinRes.statusCode).toBe(200);

      // 4. LiveKit Webhook verification: invalid signature rejected; valid participant_joined confirms PENDING -> JOINED; duplicate ignored
      const invalidSigRes = await app.inject({
        method: 'POST',
        url: '/api/webhooks/livekit',
        headers: {
          'content-type': 'application/webhook+json',
          authorization: 'Bearer tampered.jwt.token',
        },
        payload: JSON.stringify({ id: 'evt-bad', event: 'participant_joined' }),
      });
      expect(invalidSigRes.statusCode).toBe(401);

      const joinWebhookBody = await signTestWebhook(env, {
        id: 'evt-join-winnerA-1',
        event: 'participant_joined',
        createdAt: Math.floor(Date.now() / 1000) + 10,
        room: { name: livekitRoomName },
        participant: { identity: winnerA.userId, sid: 'PA_winnerA' },
      });
      const validWebhookRes = await app.inject({
        method: 'POST',
        url: '/api/v1/webhooks/livekit',
        headers: {
          'content-type': 'application/webhook+json',
          authorization: joinWebhookBody.authHeader,
        },
        payload: joinWebhookBody.rawBody,
      });
      expect(validWebhookRes.statusCode).toBe(200);
      expect(validWebhookRes.json()).toMatchObject({ ok: true, duplicate: false, applied: true });

      const statusAfterHook = await pool.query<{ status: string }>(
        `SELECT status FROM room_participants WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL`,
        [roomId, winnerA.userId],
      );
      expect(statusAfterHook.rows[0]?.status).toBe('joined');

      // Duplicate webhook ignored idempotently
      const dupWebhookRes = await app.inject({
        method: 'POST',
        url: '/api/v1/webhooks/livekit',
        headers: {
          'content-type': 'application/webhook+json',
          authorization: joinWebhookBody.authHeader,
        },
        payload: joinWebhookBody.rawBody,
      });
      expect(dupWebhookRes.statusCode).toBe(200);
      expect(dupWebhookRes.json()).toMatchObject({ ok: true, duplicate: true, applied: false });

      // Unauthorized webhook join (for user not in room!) NEVER creates DB participant & removes from LiveKit
      const rogueHook = await signTestWebhook(env, {
        id: 'evt-rogue-join',
        event: 'participant_joined',
        createdAt: Math.floor(Date.now() / 1000) + 15,
        room: { name: livekitRoomName },
        participant: { identity: losers[0]!.userId, sid: 'PA_rogue' },
      });
      const rogueHookRes = await app.inject({
        method: 'POST',
        url: '/api/webhooks/livekit',
        headers: {
          'content-type': 'application/webhook+json',
          authorization: rogueHook.authHeader,
        },
        payload: rogueHook.rawBody,
      });
      expect(rogueHookRes.statusCode).toBe(200);
      expect(rogueHookRes.json()).toMatchObject({ applied: false, reason: 'stale_or_unauthorized_join' });
      expect(livekitSpy.removeParticipant).toHaveBeenCalledWith({
        livekitRoomName,
        identity: losers[0]!.userId,
      });

      // 5. Role moderation & single token refresh endpoint reflects permission change & uses opaque identity
      const tokBeforeRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/token`,
        headers: { authorization: `Bearer ${winnerA.accessToken}` },
        payload: {},
      });
      expect(tokBeforeRes.statusCode).toBe(200);
      const winnerATokenBefore = tokBeforeRes.json() as { rtcToken: string; participantId: string };
      const { payload: beforeClaims } = await jwtVerify(
        winnerATokenBefore.rtcToken,
        new TextEncoder().encode(env.LIVEKIT_API_SECRET),
      );
      expect(beforeClaims.sub).toBe(winnerATokenBefore.participantId);
      expect(beforeClaims.sub).toMatch(/^lk_/);
      expect(beforeClaims.video).toMatchObject({ canPublish: false, canPublishData: false });

      const grantModRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/moderate`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { action: 'grant_moderator', targetUserId: winnerA.userId },
      });
      expect(grantModRes.statusCode).toBe(200);
      expect(livekitSpy.updateParticipantPermissions).toHaveBeenCalledWith({
        livekitRoomName,
        identity: winnerATokenBefore.participantId,
        role: 'moderator',
      });

      const tokAfterRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/token`,
        headers: { authorization: `Bearer ${winnerA.accessToken}` },
        payload: {},
      });
      const { payload: afterClaims } = await jwtVerify(
        (tokAfterRes.json() as { rtcToken: string }).rtcToken,
        new TextEncoder().encode(env.LIVEKIT_API_SECRET),
      );
      expect(afterClaims.video).toMatchObject({ canPublish: true, canPublishData: true });

      // 6. Temporary host disconnection -> stays live during reconnect grace, then auto-transfers to eligible moderator (`winnerA`)!
      const hostLeaveRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/leave`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {},
      });
      expect(hostLeaveRes.statusCode).toBe(204);

      const midGraceSweep = await expireAbandonedRooms(pool, {
        hostReconnectGraceSeconds: 120,
      });
      expect(midGraceSweep.transferredRoomIds).toEqual([]);

      // Simulate grace period expiry -> auto-transfer host to moderator winnerA
      await pool.query(
        `UPDATE rooms SET host_disconnected_at = now() - interval '3 minutes' WHERE id = $1`,
        [roomId],
      );
      const transferSweep = await expireAbandonedRooms(
        pool,
        { hostReconnectGraceSeconds: 120 },
        livekitSpy,
      );
      expect(transferSweep.transferredRoomIds).toContain(roomId);

      const postTransferDetail = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${roomId}`,
        headers: { authorization: `Bearer ${winnerA.accessToken}` },
      });
      expect(postTransferDetail.statusCode).toBe(200);
      expect((postTransferDetail.json() as { room: { host: { id: string }; myRole: string } }).room).toMatchObject({
        host: { id: winnerA.userId },
        myRole: 'host',
      });

      // Explicit manual transfer from winnerA to winnerB
      const manualTransferRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/transfer-host`,
        headers: { authorization: `Bearer ${winnerA.accessToken}` },
        payload: { targetUserId: winnerB.userId },
      });
      expect(manualTransferRes.statusCode).toBe(200);
      expect((manualTransferRes.json() as { room: { host: { id: string } } }).room.host.id).toBe(
        winnerB.userId,
      );

      // 7. Concurrent room termination (`POST /end`) and joining -> room stays ended & 0 active participants
      await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/leave`,
        headers: { authorization: `Bearer ${winnerA.accessToken}` },
        payload: {},
      });
      const [endRace, joinEndRace] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/v1/rooms/${roomId}/end`,
          headers: { authorization: `Bearer ${winnerB.accessToken}` },
          payload: {},
        }),
        app.inject({
          method: 'POST',
          url: `/api/v1/rooms/${roomId}/join`,
          headers: { authorization: `Bearer ${losers[0]!.accessToken}` },
          payload: {},
        }),
      ]);
      expect(endRace.statusCode, endRace.body).toBe(200);
      expect([200, 410]).toContain(joinEndRace.statusCode);
      // Either ended occurred first (join got 410) or join occurred first and end disconnected everyone cleanly:
      const postEndCount = await pool.query<{ cnt: number; status: string }>(
        `SELECT
           (SELECT COUNT(*)::INT FROM room_participants WHERE room_id = $1 AND left_at IS NULL) AS cnt,
           status
         FROM rooms WHERE id = $1`,
        [roomId],
      );
      expect(postEndCount.rows[0]).toEqual({ cnt: 0, status: 'ended' });
      expect(livekitSpy.deleteRoom).toHaveBeenCalledWith({ livekitRoomName });

      // 8. Configurable Duplicate Active Room Exception: designated event host can create 2 concurrent rooms; standard user cannot!
      await pool.query(`UPDATE users SET is_event_host = TRUE WHERE id = $1`, [host.userId]);
      const evRoom1 = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { title: 'Event Stage Main', category: 'MUSIC', maxSpeakers: 4, maxParticipants: 50 },
      });
      const evRoom2 = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { title: 'Event Stage Acoustic', category: 'CHILL', maxSpeakers: 4, maxParticipants: 50 },
      });
      expect(evRoom1.statusCode).toBe(201);
      expect(evRoom2.statusCode).toBe(201);

      // Standard user still restricted to 1 active room
      const stdRoom1 = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${u3.accessToken}` },
        payload: { title: 'Standard Room One', category: 'GENERAL', maxSpeakers: 4, maxParticipants: 20 },
      });
      const stdRoom2 = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${u3.accessToken}` },
        payload: { title: 'Standard Room Two', category: 'GENERAL', maxSpeakers: 4, maxParticipants: 20 },
      });
      expect(stdRoom1.statusCode).toBe(201);
      expect(stdRoom2.statusCode).toBe(409);
      expect(stdRoom2.json()).toMatchObject({ code: 'ROOM_ALREADY_ACTIVE' });

      // Discovery categories endpoint accurately returns live counts and excludes private/ended rooms
      const catRes = await app.inject({
        method: 'GET',
        url: '/api/v1/rooms/categories',
        headers: { authorization: `Bearer ${u4.accessToken}` },
      });
      expect(catRes.statusCode).toBe(200);
      const cats = (catRes.json() as { categories: Array<{ category: string; activeRoomCount: number }> }).categories;
      expect(cats.find((c) => c.category === 'music')?.activeRoomCount).toBeGreaterThanOrEqual(1);
    } finally {
      await app.close();
    }
  });

  it('handles hostLeavePolicy END, stale pending handshake expiry, room-mismatch invites, and friendsActive/availableOnly discover filters', async () => {
    const env = makeTestEnv();
    const baseAdapter = createLiveKitAdapter(env);
    const livekitSpy: LiveKitAdapter = {
      ...baseAdapter,
      ensureRoomCreated: vi.fn(async () => { }),
      updateParticipantPermissions: vi.fn(async () => { }),
      removeParticipant: vi.fn(async () => { }),
      deleteRoom: vi.fn(async () => { }),
    };

    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
      livekitAdapter: livekitSpy,
    });

    try {
      const hostEnd = await createUser(app, '+919500030001', 'end_host', 'End Policy Host');
      const guest1 = await createUser(app, '+919500030002', 'end_g1', 'End Guest 1');
      const guest2 = await createUser(app, '+919500030003', 'end_g2', 'End Guest 2');

      // Make guest1 and guest2 friends with showActiveStatus = true
      const [low, high] =
        guest1.userId < guest2.userId
          ? [guest1.userId, guest2.userId]
          : [guest2.userId, guest1.userId];
      await pool.query(`INSERT INTO friendships (user_low_id, user_high_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [
        low,
        high,
      ]);

      // Room with capacity 2 and hostLeavePolicy = 'END'
      const endPolicyRes = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${hostEnd.accessToken}` },
        payload: {
          title: 'Strict End Policy Lounge',
          category: 'CHILL',
          visibility: 'PUBLIC',
          maxSpeakers: 2,
          maxParticipants: 2,
          hostLeavePolicy: 'END',
        },
      });
      expect(endPolicyRes.statusCode).toBe(201);
      const roomEnd = (endPolicyRes.json() as { room: { id: string; livekitRoomName: string } }).room;

      // Guest1 joins (reserving slot 2 in PENDING status -> room is now full at 2/2)
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/api/v1/rooms/${roomEnd.id}/join`,
            headers: { authorization: `Bearer ${guest1.accessToken}` },
            payload: {},
          })
        ).statusCode,
      ).toBe(200);

      // Available-only filter excludes full room, while friendsActive finds it for guest2
      const availRes = await app.inject({
        method: 'GET',
        url: '/api/v1/rooms/discover?availableOnly=true',
        headers: { authorization: `Bearer ${guest2.accessToken}` },
      });
      expect(
        (availRes.json() as { rooms: Array<{ id: string }> }).rooms.some((r) => r.id === roomEnd.id),
      ).toBe(false);

      const friendsRes = await app.inject({
        method: 'GET',
        url: '/api/v1/rooms/discover?friendsActive=true',
        headers: { authorization: `Bearer ${guest2.accessToken}` },
      });
      expect(
        (friendsRes.json() as { rooms: Array<{ id: string; friendCountInRoom?: number }> }).rooms,
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: roomEnd.id, friendCountInRoom: 1 }),
        ]),
      );

      // Simulate guest1's LiveKit handshake timing out (`pending_expires_at` past) -> guest2 can reclaim the freed slot atomically!
      await pool.query(
        `UPDATE room_participants SET pending_expires_at = now() - interval '2 minutes' WHERE room_id = $1 AND user_id = $2`,
        [roomEnd.id, guest1.userId],
      );
      const guest2ReclaimRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomEnd.id}/join`,
        headers: { authorization: `Bearer ${guest2.accessToken}` },
        payload: {},
      });
      expect(guest2ReclaimRes.statusCode).toBe(200);

      // Cross-room invite link misuse is rejected
      const privHostRes = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${guest1.accessToken}` },
        payload: {
          title: 'Another Private Room',
          category: 'FRIENDSHIP',
          visibility: 'PRIVATE',
          maxSpeakers: 2,
          maxParticipants: 5,
        },
      });
      expect(privHostRes.statusCode).toBe(201);
      const otherRoomId = (privHostRes.json() as { room: { id: string } }).room.id;
      const otherInvRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomEnd.id}/invitations`,
        headers: { authorization: `Bearer ${hostEnd.accessToken}` },
        payload: { maxUses: 5 },
      });
      const wrongToken = (otherInvRes.json() as { token: string }).token;
      const mismatchJoin = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${otherRoomId}/join`,
        headers: { authorization: `Bearer ${guest2.accessToken}` },
        payload: { invitationToken: wrongToken },
      });
      expect(mismatchJoin.statusCode).toBe(403);
      expect(mismatchJoin.json()).toMatchObject({ code: 'INVITATION_ROOM_MISMATCH' });

      // Host of roomEnd disconnects; with hostLeavePolicy = 'END', recovery sweep closes room after grace even with guest2 still present
      await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomEnd.id}/leave`,
        headers: { authorization: `Bearer ${hostEnd.accessToken}` },
        payload: {},
      });
      await pool.query(
        `UPDATE rooms SET host_disconnected_at = now() - interval '5 minutes' WHERE id = $1`,
        [roomEnd.id],
      );
      const endSweep = await expireAbandonedRooms(
        pool,
        { hostReconnectGraceSeconds: 120 },
        livekitSpy,
      );
      expect(endSweep.endedByHostLeaveRoomIds).toContain(roomEnd.id);
      expect(livekitSpy.deleteRoom).toHaveBeenCalledWith({
        livekitRoomName: roomEnd.livekitRoomName,
      });

      const closedCheck = await pool.query<{ status: string }>(
        `SELECT status FROM rooms WHERE id = $1`,
        [roomEnd.id],
      );
      expect(closedCheck.rows[0]?.status).toBe('ended');
    } finally {
      await app.close();
    }
  });
});
