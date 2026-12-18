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
import {
  mintLiveKitAccessToken,
  verifyLiveKitAccessToken,
} from '../src/modules/voice/livekit/livekit.token.service.js';
import { type LiveKitAdapter, createLiveKitAdapter } from '../src/providers/livekit.provider.js';
import { AppError } from '../src/utils/errors.js';

const TEST_PORT = 55439;

function makeTestEnv() {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/cadence_livekit_phase10`,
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

async function signWebhook(
  env: ReturnType<typeof makeTestEnv>,
  payloadObj: Record<string, unknown>,
  options?: { useBearer?: boolean; secretOverride?: string; tamperBodyDigest?: boolean },
): Promise<{ rawBody: string; authHeader: string }> {
  const rawBody = JSON.stringify(payloadObj);
  const sha256 = crypto
    .createHash('sha256')
    .update(options?.tamperBodyDigest ? `${rawBody} ` : rawBody, 'utf8')
    .digest('base64');

  const jwt = await new SignJWT({ sha256 })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(env.LIVEKIT_API_KEY)
    .setIssuedAt()
    .setExpirationTime('120s')
    .sign(new TextEncoder().encode(options?.secretOverride ?? env.LIVEKIT_API_SECRET));

  return {
    rawBody,
    authHeader: options?.useBearer === false ? jwt : `Bearer ${jwt}`,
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

describe('Phase 10 LiveKit Voice Rooms: Tokens, Roles, Moderation, Webhooks & Rollback', () => {
  let embeddedPg: EmbeddedPostgres | null = null;
  let pgDataDir: string | null = null;
  let adminPool: Pool;
  let pool: Pool;
  let testDbName = 'cadence_livekit_phase10';

  beforeAll(async () => {
    const externalUrl = process.env.TEST_DATABASE_URL;
    if (externalUrl) {
      pool = new Pool({ connectionString: externalUrl });
    } else {
      pgDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cadence-lk-p10-'));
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
      testDbName = `cadence_lk_p10_${Date.now()}`;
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

  it('enforces token auth, listener canPublish/canPublishData denial, moderator hierarchy, bans, and expiry', async () => {
    const env = makeTestEnv();
    const baseAdapter = createLiveKitAdapter(env);
    const livekitSpy: LiveKitAdapter = {
      ...baseAdapter,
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
    });

    try {
      const host = await createCompletedUser(app, '+919600010001', 'lk_host', 'LK Host');
      const speaker = await createCompletedUser(app, '+919600010002', 'lk_speaker', 'LK Speaker');
      const modA = await createCompletedUser(app, '+919600010003', 'lk_moda', 'LK Mod A');
      const modB = await createCompletedUser(app, '+919600010004', 'lk_modb', 'LK Mod B');
      const outsider = await createCompletedUser(app, '+919600010005', 'lk_out', 'LK Outsider');

      // 1. Draft room rejects /token (ROOM_NOT_ACTIVE)
      const draftCreate = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {
          title: 'Token Security Lounge',
          category: 'FRIENDSHIP',
          visibility: 'PUBLIC',
          maxSpeakers: 6,
          maxParticipants: 30,
          activateImmediately: false,
        },
      });
      expect(draftCreate.statusCode).toBe(201);
      const room = (draftCreate.json() as { room: { id: string; livekitRoomName: string } }).room;

      const draftTokRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/token`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {},
      });
      expect(draftTokRes.statusCode).toBe(409);

      // Activate room
      const activateRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/activate`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {},
      });
      expect(activateRes.statusCode).toBe(200);

      // 2. Unauthorized / non-member token checks
      const unauthTokRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/token`,
        payload: {},
      });
      expect(unauthTokRes.statusCode).toBe(401);

      const nonMemberTokRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/token`,
        headers: { authorization: `Bearer ${outsider.accessToken}` },
        payload: {},
      });
      expect(nonMemberTokRes.statusCode).toBe(403);
      expect(nonMemberTokRes.json()).toMatchObject({ code: 'NOT_ROOM_MEMBER' });

      // 3. Host token permissions (canPublish: true, canPublishData: true, ~600s TTL, opaque sub)
      const hostTokRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/token`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {},
      });
      expect(hostTokRes.statusCode).toBe(200);
      const hostTokenData = hostTokRes.json() as {
        rtcToken: string;
        participantId: string;
        role: string;
        expiresInSeconds: number;
      };
      expect(hostTokenData.role).toBe('host');
      expect(hostTokenData.expiresInSeconds).toBe(600);
      expect(hostTokenData.participantId).toMatch(/^lk_/);
      expect(hostTokenData.participantId).not.toBe(host.userId);

      const hostClaims = await verifyLiveKitAccessToken(env, hostTokenData.rtcToken);
      expect(hostClaims.sub).toBe(hostTokenData.participantId);
      expect(hostClaims.video).toMatchObject({
        room: room.livekitRoomName,
        roomJoin: true,
        canPublish: true,
        canPublishData: true,
        canSubscribe: true,
      });

      // 4. Listener join -> strictly denies canPublish AND canPublishData
      const speakerJoinRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/join`,
        headers: { authorization: `Bearer ${speaker.accessToken}` },
        payload: {},
      });
      expect(speakerJoinRes.statusCode).toBe(200);
      const speakerJoin = speakerJoinRes.json() as {
        rtcToken: string;
        participantId: string;
        role: string;
      };
      const listenerClaims = await verifyLiveKitAccessToken(env, speakerJoin.rtcToken);
      expect(listenerClaims.sub).toBe(speakerJoin.participantId);
      expect(listenerClaims.video).toMatchObject({
        canPublish: false,
        canPublishData: false,
        canSubscribe: true,
      });

      // 5. Speaker request & approval promotes listener to speaker and grants publish permissions
      const reqSpeakRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/speaker-requests`,
        headers: { authorization: `Bearer ${speaker.accessToken}` },
        payload: {},
      });
      expect(reqSpeakRes.statusCode).toBe(201);

      const listReqRes = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${room.id}/speaker-requests`,
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      expect(listReqRes.statusCode).toBe(200);
      const reqId = (listReqRes.json() as { requests: Array<{ id: string }> }).requests[0]!.id;

      const approveRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/speaker-requests/${reqId}/approve`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {},
      });
      expect(approveRes.statusCode).toBe(200);
      expect(livekitSpy.updateParticipantPermissions).toHaveBeenCalledWith({
        livekitRoomName: room.livekitRoomName,
        identity: speakerJoin.participantId,
        role: 'speaker',
      });

      const speakerTokRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/token`,
        headers: { authorization: `Bearer ${speaker.accessToken}` },
        payload: {},
      });
      const speakerClaims = await verifyLiveKitAccessToken(
        env,
        (speakerTokRes.json() as { rtcToken: string }).rtcToken,
      );
      expect(speakerClaims.video).toMatchObject({
        canPublish: true,
        canPublishData: true,
        canSubscribe: true,
      });

      // 6. Moderator restrictions & host mute/kick/ban + SFU track mute
      await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/join`,
        headers: { authorization: `Bearer ${modA.accessToken}` },
        payload: {},
      });
      const modBJoinRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/join`,
        headers: { authorization: `Bearer ${modB.accessToken}` },
        payload: {},
      });
      const modBId = (modBJoinRes.json() as { participantId: string }).participantId;

      await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/moderate`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { action: 'grant_moderator', targetUserId: modA.userId },
      });
      await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/moderate`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { action: 'grant_moderator', targetUserId: modB.userId },
      });

      // Moderator CANNOT mute/kick/demote host
      const modTargetHost = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/moderate`,
        headers: { authorization: `Bearer ${modA.accessToken}` },
        payload: { action: 'mute', targetUserId: host.userId },
      });
      expect(modTargetHost.statusCode).toBe(403);

      // Moderator CANNOT moderate peer moderator or revoke moderator
      const modTargetPeer = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/moderate`,
        headers: { authorization: `Bearer ${modA.accessToken}` },
        payload: { action: 'kick', targetUserId: modB.userId },
      });
      expect(modTargetPeer.statusCode).toBe(403);

      const modGrantFail = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/moderate`,
        headers: { authorization: `Bearer ${modA.accessToken}` },
        payload: { action: 'grant_moderator', targetUserId: speaker.userId },
      });
      expect(modGrantFail.statusCode).toBe(403);

      // Moderator CAN mute & demote speaker -> triggers LiveKit muteParticipantAudio & listener permissions
      const modMuteSpeaker = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/moderate`,
        headers: { authorization: `Bearer ${modA.accessToken}` },
        payload: { action: 'mute', targetUserId: speaker.userId },
      });
      expect(modMuteSpeaker.statusCode).toBe(200);
      expect(livekitSpy.muteParticipantAudio).toHaveBeenCalledWith({
        livekitRoomName: room.livekitRoomName,
        identity: speakerJoin.participantId,
        muted: true,
      });

      const modDemoteSpeaker = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/moderate`,
        headers: { authorization: `Bearer ${modA.accessToken}` },
        payload: { action: 'demote_listener', targetUserId: speaker.userId },
      });
      expect(modDemoteSpeaker.statusCode).toBe(200);
      expect(livekitSpy.updateParticipantPermissions).toHaveBeenCalledWith({
        livekitRoomName: room.livekitRoomName,
        identity: speakerJoin.participantId,
        role: 'listener',
      });

      // Host kicks & bans active participant modB -> removeParticipant uses opaque identity
      const banActiveRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/moderate`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { action: 'room_ban', targetUserId: modB.userId, reason: 'Rule violation' },
      });
      expect(banActiveRes.statusCode).toBe(200);
      expect(livekitSpy.removeParticipant).toHaveBeenCalledWith({
        livekitRoomName: room.livekitRoomName,
        identity: modBId,
      });

      const bannedTokRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/token`,
        headers: { authorization: `Bearer ${modB.accessToken}` },
        payload: {},
      });
      expect(bannedTokRes.statusCode).toBe(403);
      expect(bannedTokRes.json()).toMatchObject({ code: 'ROOM_BANNED' });

      // 7. Expired LiveKit access token fails verification cleanly
      const expiredRaw = await new SignJWT({
        name: 'expired_user',
        video: { room: room.livekitRoomName, roomJoin: true, canPublish: false, canSubscribe: true },
      })
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuer(env.LIVEKIT_API_KEY)
        .setSubject('lk_expired_test')
        .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
        .sign(new TextEncoder().encode(env.LIVEKIT_API_SECRET));
      await expect(verifyLiveKitAccessToken(env, expiredRaw)).rejects.toThrow();

      // Minting with 1s requested TTL clamps safely to 60s minimum
      const mintedShort = await mintLiveKitAccessToken({
        env,
        livekitRoomName: room.livekitRoomName,
        participantIdentity: 'lk_custom_short',
        username: 'short_test',
        role: 'listener',
        ttlSeconds: 10,
      });
      expect(mintedShort.expiresInSeconds).toBe(60);

      // 8. Ending room immediately blocks subsequent /token requests with 410 ROOM_ENDED
      const endRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/end`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {},
      });
      expect(endRes.statusCode).toBe(200);

      const postEndTokRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/token`,
        headers: { authorization: `Bearer ${modA.accessToken}` },
        payload: {},
      });
      expect(postEndTokRes.statusCode).toBe(410);
      expect(postEndTokRes.json()).toMatchObject({ code: 'ROOM_ENDED' });
    } finally {
      await app.close();
    }
  });

  it('verifies all WebhookReceiver lifecycle events (room_started, participant_joined, track_published, track_unpublished, participant_left, room_finished), deduplication, digest checks, and promotion rollback on SFU error', async () => {
    const env = makeTestEnv();
    const baseAdapter = createLiveKitAdapter(env);
    let failNextPermissionUpdate = false;

    const livekitSpy: LiveKitAdapter = {
      ...baseAdapter,
      enabled: true,
      ensureRoomCreated: vi.fn(async () => {}),
      updateParticipantPermissions: vi.fn(async () => {
        if (failNextPermissionUpdate) {
          failNextPermissionUpdate = false;
          throw new AppError(502, 'LIVEKIT_PROVIDER_ERROR', 'Simulated LiveKit SFU timeout');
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
    });

    try {
      const host = await createCompletedUser(app, '+919600020001', 'wh_host', 'WH Host');
      const guest = await createCompletedUser(app, '+919600020002', 'wh_guest', 'WH Guest');

      const draftRes = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {
          title: 'Webhook & Rollback Stage',
          category: 'MUSIC',
          visibility: 'PUBLIC',
          maxSpeakers: 4,
          maxParticipants: 20,
          activateImmediately: false,
        },
      });
      const room = (draftRes.json() as { room: { id: string; livekitRoomName: string } }).room;

      // Reject missing authorization & body checksum mismatch
      const missingAuth = await app.inject({
        method: 'POST',
        url: '/api/webhooks/livekit',
        headers: { 'content-type': 'application/webhook+json' },
        payload: JSON.stringify({ event: 'room_started' }),
      });
      expect(missingAuth.statusCode).toBe(401);
      expect(missingAuth.json()).toMatchObject({ code: 'WEBHOOK_SIGNATURE_MISSING' });

      const digestMismatch = await signWebhook(
        env,
        { id: 'evt-mismatch', event: 'room_started', room: { name: room.livekitRoomName } },
        { useBearer: false, tamperBodyDigest: true },
      );
      const mismatchRes = await app.inject({
        method: 'POST',
        url: '/api/webhooks/livekit',
        headers: {
          'content-type': 'application/webhook+json',
          authorization: digestMismatch.authHeader,
        },
        payload: digestMismatch.rawBody,
      });
      expect(mismatchRes.statusCode).toBe(401);
      expect(mismatchRes.json()).toMatchObject({ code: 'WEBHOOK_DIGEST_MISMATCH' });

      // Valid raw LiveKit header (without Bearer) room_started -> activates 'created' room
      const roomStartedHook = await signWebhook(
        env,
        {
          id: 'evt-room-started-1',
          event: 'room_started',
          createdAt: Math.floor(Date.now() / 1000) + 1,
          room: { name: room.livekitRoomName },
        },
        { useBearer: false },
      );
      const startedRes = await app.inject({
        method: 'POST',
        url: '/api/webhooks/livekit',
        headers: {
          'content-type': 'application/webhook+json',
          authorize: roomStartedHook.authHeader,
        },
        payload: roomStartedHook.rawBody,
      });
      expect(startedRes.statusCode).toBe(200);
      expect(startedRes.json()).toMatchObject({ ok: true, duplicate: false, applied: true });

      // Guest joins -> PENDING with opaque lk_ identity
      const guestJoinRes = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/join`,
        headers: { authorization: `Bearer ${guest.accessToken}` },
        payload: {},
      });
      expect(guestJoinRes.statusCode).toBe(200);
      const guestLkId = (guestJoinRes.json() as { participantId: string }).participantId;

      // SFU promote failure -> compensates & rolls back DB role back to 'listener'!
      failNextPermissionUpdate = true;
      const failedPromote = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/moderate`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { action: 'promote_speaker', targetUserId: guest.userId },
      });
      expect(failedPromote.statusCode).toBe(502);
      const revertedRoleRow = await pool.query<{ role: string; seat_index: number | null }>(
        `SELECT role, seat_index FROM room_participants WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL`,
        [room.id, guest.userId],
      );
      expect(revertedRoleRow.rows[0]).toEqual({ role: 'listener', seat_index: null });

      // Retry promote succeeds cleanly
      const okPromote = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${room.id}/moderate`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { action: 'promote_speaker', targetUserId: guest.userId },
      });
      expect(okPromote.statusCode).toBe(200);

      // Webhooks via opaque identity: participant_joined -> track_published -> track_unpublished -> participant_left -> room_finished
      const hookNow = Math.floor(Date.now() / 1000) + 10;
      const sendHook = async (payloadObj: Record<string, unknown>) => {
        const signed = await signWebhook(env, payloadObj, { useBearer: false });
        return app.inject({
          method: 'POST',
          url: '/api/v1/webhooks/livekit',
          headers: {
            'content-type': 'application/webhook+json',
            authorization: signed.authHeader,
          },
          payload: signed.rawBody,
        });
      };

      expect(
        (
          await sendHook({
            id: 'evt-pjoin-1',
            event: 'participant_joined',
            createdAt: hookNow,
            room: { name: room.livekitRoomName },
            participant: { identity: guestLkId, sid: 'PA_g1' },
          })
        ).json(),
      ).toMatchObject({ applied: true, duplicate: false });

      expect(
        (
          await sendHook({
            id: 'evt-tpub-1',
            event: 'track_published',
            createdAt: hookNow + 1,
            room: { name: room.livekitRoomName },
            participant: { identity: guestLkId, sid: 'PA_g1' },
            track: { sid: 'TR_audio_1', type: 'AUDIO' },
          })
        ).json(),
      ).toMatchObject({ applied: true });

      const unmutedCheck = await pool.query<{ is_muted: boolean; status: string }>(
        `SELECT is_muted, status FROM room_participants WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL`,
        [room.id, guest.userId],
      );
      expect(unmutedCheck.rows[0]).toEqual({ is_muted: false, status: 'joined' });

      expect(
        (
          await sendHook({
            id: 'evt-tunpub-1',
            event: 'track_unpublished',
            createdAt: hookNow + 2,
            room: { name: room.livekitRoomName },
            participant: { identity: guestLkId, sid: 'PA_g1' },
            track: { sid: 'TR_audio_1', type: 'AUDIO' },
          })
        ).json(),
      ).toMatchObject({ applied: true });

      const mutedCheck = await pool.query<{ is_muted: boolean }>(
        `SELECT is_muted FROM room_participants WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL`,
        [room.id, guest.userId],
      );
      expect(mutedCheck.rows[0]?.is_muted).toBe(true);

      // Duplicate track_unpublished is ignored idempotently
      const dupRes = await sendHook({
        id: 'evt-tunpub-1',
        event: 'track_unpublished',
        createdAt: hookNow + 2,
        room: { name: room.livekitRoomName },
        participant: { identity: guestLkId, sid: 'PA_g1' },
        track: { sid: 'TR_audio_1', type: 'AUDIO' },
      });
      expect(dupRes.json()).toMatchObject({ duplicate: true, applied: false });

      // participant_left updates guest row cleanly without prematurely ending live room
      await sendHook({
        id: 'evt-pleft-1',
        event: 'participant_left',
        createdAt: hookNow + 3,
        room: { name: room.livekitRoomName },
        participant: { identity: guestLkId, sid: 'PA_g1' },
      });
      const roomStillLive = await pool.query<{ status: string }>(
        `SELECT status FROM rooms WHERE id = $1`,
        [room.id],
      );
      expect(roomStillLive.rows[0]?.status).toBe('live');

      const finishedRes = await sendHook({
        id: 'evt-rfin-1',
        event: 'room_finished',
        createdAt: hookNow + 4,
        room: { name: room.livekitRoomName },
      });
      expect(finishedRes.json()).toMatchObject({ applied: true });
    } finally {
      await app.close();
    }
  });
});
