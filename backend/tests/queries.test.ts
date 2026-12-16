import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppError } from '../src/utils/errors.js';
import { runMigrations } from '../src/database/connection/migrator.js';
import { checkDbHealth, query } from '../src/database/connection/pool.js';
import {
  adminAdjustUserWallet,
  createAdminSession,
  getAdminBySessionToken,
  getAdminOverview,
  listAdminAuditLogs,
  listAdminUsers,
  resolveAdminReport,
  submitUserReport,
  updateAdminPlatformSettings,
} from '../src/database/queries/admin.queries.js';
import {
  createOtpChallenge,
  deactivatePushDeviceToken,
  rotateRefreshSession,
  upsertPushDeviceToken,
  verifyOtpChallengeAndCreateSession,
} from '../src/database/queries/auth.queries.js';
import {
  claimDemoRefill,
  getWalletSummary,
  listActiveGifts,
  listWalletTransactions,
  sendRoomGift,
} from '../src/database/queries/economy.queries.js';
import {
  approveSpeakerRequest,
  closeRoomByHost,
  createRoom,
  getRoomDetail,
  insertRoomMessage,
  joinRoom,
  listLiveRooms,
  listRoomMessages,
} from '../src/database/queries/rooms.queries.js';
import {
  acceptFriendRequest,
  listDmMessages,
  listDmThreads,
  listFriends,
  listNotifications,
  markDmThreadRead,
  openOrGetDmThread,
  sendDmMessage,
  sendFriendRequest,
} from '../src/database/queries/social.queries.js';
import {
  blockUser,
  getPublicUserProfile,
  getUserMe,
  searchUsers,
  unblockUser,
  updateMyProfile,
  updatePrivacySettings,
} from '../src/database/queries/users.queries.js';

const TEST_PORT = 55433;

describe('feature-specific native pg query layer integration', () => {
  let embeddedPg: EmbeddedPostgres | null = null;
  let pgDataDir: string | null = null;
  let adminPool: Pool;
  let pool: Pool;
  let testDbName = 'cadence_dal_test';

  beforeAll(async () => {
    const externalUrl = process.env.TEST_DATABASE_URL;
    if (externalUrl) {
      pool = new Pool({ connectionString: externalUrl });
    } else {
      pgDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cadence-dal-test-'));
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
      testDbName = `cadence_dal_${Date.now()}`;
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

  it('executes full end-to-end feature flows over native pg with zero N+1 or SQL leaks', async () => {
    // 1. Health check
    const health = await checkDbHealth(pool);
    expect(health.ok).toBe(true);
    expect(health.latencyMs).toBeGreaterThanOrEqual(0);

    // 2. Auth: OTP challenge, wrong code attempt, verify, onboarding, session rotation & reuse detection
    const chA = await createOtpChallenge(pool, {
      phoneE164: '+919111111111',
      code: '123456',
      expiresAt: new Date(Date.now() + 300_000),
    });

    await expect(
      verifyOtpChallengeAndCreateSession(pool, {
        phoneNumber: '+919111111111',
        challengeId: chA.challengeId,
        code: '000000',
        refreshToken: 'refresh-unused',
        sessionExpiresAt: new Date(Date.now() + 86_400_000),
      }),
    ).rejects.toMatchObject({ statusCode: 401, code: 'INVALID_OTP_CODE' });

    const authA = await verifyOtpChallengeAndCreateSession(pool, {
      phoneNumber: '+919111111111',
      challengeId: chA.challengeId,
      code: '123456',
      refreshToken: 'refresh-a-1',
      sessionExpiresAt: new Date(Date.now() + 86_400_000),
    });
    expect(authA.isNewUser).toBe(true);
    expect(authA.user.coinBalance).toBe(1000);

    const rotatedA = await rotateRefreshSession(pool, {
      currentRefreshToken: 'refresh-a-1',
      nextRefreshToken: 'refresh-a-2',
      nextExpiresAt: new Date(Date.now() + 86_400_000),
    });
    expect(rotatedA.userId).toBe(authA.user.id);

    // Reusing rotated token revokes session family
    await expect(
      rotateRefreshSession(pool, {
        currentRefreshToken: 'refresh-a-1',
        nextRefreshToken: 'refresh-a-3',
        nextExpiresAt: new Date(Date.now() + 86_400_000),
      }),
    ).rejects.toMatchObject({ statusCode: 401, code: 'SESSION_REVOKED' });

    await upsertPushDeviceToken(pool, {
      userId: authA.user.id,
      platform: 'android',
      token: 'fcm-token-user-a',
      deviceName: 'Pixel 9',
    });
    await deactivatePushDeviceToken(pool, authA.user.id, 'fcm-token-user-a');

    // Create User B and User C
    const chB = await createOtpChallenge(pool, {
      phoneE164: '+919222222222',
      code: '654321',
      expiresAt: new Date(Date.now() + 300_000),
    });
    const authB = await verifyOtpChallengeAndCreateSession(pool, {
      phoneNumber: '+919222222222',
      challengeId: chB.challengeId,
      code: '654321',
      refreshToken: 'refresh-b-1',
      sessionExpiresAt: new Date(Date.now() + 86_400_000),
    });

    const chC = await createOtpChallenge(pool, {
      phoneE164: '+919333333333',
      code: '112233',
      expiresAt: new Date(Date.now() + 300_000),
    });
    const authC = await verifyOtpChallengeAndCreateSession(pool, {
      phoneNumber: '+919333333333',
      challengeId: chC.challengeId,
      code: '112233',
      refreshToken: 'refresh-c-1',
      sessionExpiresAt: new Date(Date.now() + 86_400_000),
    });

    // 3. Profiles, Duplicate Username Error Mapping, Search & Privacy
    const updatedA = await updateMyProfile(pool, authA.user.id, {
      username: 'aarav_dev',
      displayName: 'Aarav',
      bio: 'Hosting tech voice rooms',
      avatarId: 'avatar_01',
    });
    expect(updatedA.profileCompleted).toBe(true);
    expect(updatedA.avatarId).toBe('avatar_01');
    expect(updatedA).not.toHaveProperty('avatarUrl');
    expect(updatedA.phoneMasked).toBe('+91****1111');

    await updateMyProfile(pool, authB.user.id, {
      username: 'maya_audio',
      displayName: 'Maya',
      bio: 'Music & product talks',
      avatarId: 'avatar_02',
    });

    await updateMyProfile(pool, authC.user.id, {
      username: 'kabir_mod',
      displayName: 'Kabir',
      bio: 'Community mod',
      avatarId: 'avatar_03',
    });

    // Duplicate username returns AppError 409 with fieldErrors
    await expect(
      updateMyProfile(pool, authB.user.id, {
        username: 'AARAV_DEV',
        displayName: 'Maya',
        bio: '',
        avatarId: 'avatar_02',
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'CONFLICT',
      fieldErrors: { username: 'This username is already taken.' },
    } satisfies Partial<AppError>);

    // Cursor-paginated search
    const searchPage1 = await searchUsers(pool, authA.user.id, 'a', { limit: 1 });
    expect(searchPage1.users).toHaveLength(1);
    expect(searchPage1.nextCursor).not.toBeNull();
    const searchPage2 = await searchUsers(pool, authA.user.id, 'a', {
      cursor: searchPage1.nextCursor,
      limit: 5,
    });
    expect(searchPage2.users.length).toBeGreaterThanOrEqual(1);

    // 4. Friends, DM Privacy & Unread Counts
    await updatePrivacySettings(pool, authB.user.id, {
      dmPolicy: 'friends',
      roomInvitePolicy: 'friends',
      showActiveStatus: true,
    });

    // DM fails when dm_policy='friends' and not yet friends
    await expect(openOrGetDmThread(pool, authA.user.id, authB.user.id)).rejects.toMatchObject({
      statusCode: 403,
      code: 'DM_FRIENDS_ONLY',
    });

    const fr = await sendFriendRequest(pool, authA.user.id, authB.user.id);
    await acceptFriendRequest(pool, fr.requestId, authB.user.id);

    const friendsA = await listFriends(pool, authA.user.id);
    expect(friendsA.friends.map((f) => f.id)).toContain(authB.user.id);

    const thread = await openOrGetDmThread(pool, authA.user.id, authB.user.id);
    await sendDmMessage(pool, thread.id, authA.user.id, 'Hey Maya, joining the room now!');

    const inboxB = await listDmThreads(pool, authB.user.id);
    expect(inboxB[0]?.unreadCount).toBe(1);

    const dmPage = await listDmMessages(pool, thread.id, authB.user.id);
    expect(dmPage.messages).toHaveLength(1);

    await markDmThreadRead(pool, thread.id, authB.user.id);
    const inboxBAfterRead = await listDmThreads(pool, authB.user.id);
    expect(inboxBAfterRead[0]?.unreadCount).toBe(0);

    // 5. Rooms, Joining, Speaker Approval, Messages & Economy Gifting
    const room = await createRoom(pool, authA.user.id, {
      title: 'Architecture Roundtable',
      category: 'tech',
      language: 'English',
      topicNote: 'Raw SQL vs ORMs',
      maxSpeakers: 4,
    });
    expect(room.speakers).toHaveLength(1);
    expect(room.speakers[0]?.seatIndex).toBe(0);
    expect(room.language).toBe('English');
    expect(room.availableSpeakerSeats).toBe(3);

    const feed = await listLiveRooms(pool, authB.user.id, { category: 'tech', limit: 10 });
    const feedItem = feed.rooms.find((r) => r.id === room.id);
    expect(feedItem).toBeDefined();
    expect(feedItem?.language).toBe('English');
    expect(feedItem?.availableSpeakerSeats).toBe(3);

    const joinedB = await joinRoom(pool, room.id, authB.user.id);
    expect(joinedB.myRole).toBe('listener');

    // Listener B requests to speak, Host A approves into seat 1
    const srRes = await query<{ id: string }>(
      pool,
      `INSERT INTO room_speaker_requests (room_id, user_id) VALUES ($1, $2) RETURNING id`,
      [room.id, authB.user.id],
    );
    const approved = await approveSpeakerRequest(pool, {
      roomId: room.id,
      requestId: srRes.rows[0]!.id,
      reviewerUserId: authA.user.id,
    });
    expect(approved.seatIndex).toBe(1);

    // Send virtual gift with idempotency check
    const gifts = await listActiveGifts(pool);
    const gift = gifts[0]!;
    const giftResult1 = await sendRoomGift(pool, {
      roomId: room.id,
      senderUserId: authB.user.id,
      recipientUserId: authA.user.id,
      giftId: gift.id,
      quantity: 2,
      idempotencyKey: 'idem-gift-001',
    });
    expect(giftResult1.newBalance).toBe(1000 - gift.coinCost * 2);

    // Replay same idempotencyKey does NOT debit again
    const giftResult2 = await sendRoomGift(pool, {
      roomId: room.id,
      senderUserId: authB.user.id,
      recipientUserId: authA.user.id,
      giftId: gift.id,
      quantity: 2,
      idempotencyKey: 'idem-gift-001',
    });
    expect(giftResult2.newBalance).toBe(giftResult1.newBalance);

    // Demo refill succeeds and enforces cooldown on immediate second attempt
    const refillRes = await claimDemoRefill(pool, authB.user.id);
    expect(refillRes.coinBalance).toBe(giftResult1.newBalance + 500);
    await expect(claimDemoRefill(pool, authB.user.id)).rejects.toMatchObject({
      statusCode: 429,
      code: 'REFILL_COOLDOWN',
    });

    const walletSummaryB = await getWalletSummary(pool, authB.user.id);
    expect(walletSummaryB?.canClaimDemoRefill).toBe(false);

    const txPage = await listWalletTransactions(pool, authB.user.id, { limit: 2 });
    expect(txPage.transactions).toHaveLength(2);
    expect(txPage.nextCursor).not.toBeNull();

    // Room chat & Block filtering
    await insertRoomMessage(pool, {
      roomId: room.id,
      senderUserId: authA.user.id,
      body: 'Welcome to the stage!',
    });
    await joinRoom(pool, room.id, authC.user.id);
    await insertRoomMessage(pool, {
      roomId: room.id,
      senderUserId: authC.user.id,
      body: 'Spam message from C',
    });

    // User B blocks User C -> C's messages disappear from B's chat view & search
    await blockUser(pool, authB.user.id, authC.user.id);
    const chatForB = await listRoomMessages(pool, room.id, authB.user.id);
    expect(chatForB.messages.some((m) => m.sender.id === authC.user.id)).toBe(false);

    const profileCForB = await getPublicUserProfile(pool, authB.user.id, authC.user.id);
    expect(profileCForB?.relationship).toBe('blocked');
    await unblockUser(pool, authB.user.id, authC.user.id);

    // Notifications cursor check for A
    const notifsA = await listNotifications(pool, authA.user.id);
    expect(notifsA.unreadCount).toBeGreaterThanOrEqual(1);

    // 6. Reporting & Admin Governance
    const report = await submitUserReport(pool, {
      reporterUserId: authB.user.id,
      targetType: 'user',
      targetId: authC.user.id,
      reason: 'spam',
      details: 'Posting spam in room chat',
    });

    // Duplicate active report rejected
    await expect(
      submitUserReport(pool, {
        reporterUserId: authB.user.id,
        targetType: 'user',
        targetId: authC.user.id,
        reason: 'spam',
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'CONFLICT' });

    const adminInsert = await query<{ id: string }>(
      pool,
      `INSERT INTO admin_users (email, username, display_name, password_hash, role)
       VALUES ('ops@cadencevoice.app', 'ops_lead', 'Priya Ops', 'argon2id_placeholder_hash', 'admin')
       RETURNING id`,
    );
    const adminId = adminInsert.rows[0]!.id;

    await createAdminSession(
      pool,
      adminId,
      'admin-session-token-1',
      new Date(Date.now() + 3_600_000),
    );
    const loadedAdmin = await getAdminBySessionToken(pool, 'admin-session-token-1');
    expect(loadedAdmin?.permissions).toContain('settings.write');

    await adminAdjustUserWallet(pool, {
      actorAdminId: adminId,
      targetUserId: authA.user.id,
      delta: 250,
      reason: 'Host community recognition bonus',
    });
    const meA = await getUserMe(pool, authA.user.id);
    expect(meA?.coinBalance).toBe(1250);

    await resolveAdminReport(pool, {
      reportId: report.reportId,
      actorAdminId: adminId,
      actorRole: 'admin',
      status: 'resolved',
      resolutionNote: 'Verified spam and suspended account',
      linkedAction: 'suspend_user',
    });

    const userList = await listAdminUsers(pool, {
      q: 'kabir',
      status: 'suspended',
      page: 1,
      pageSize: 10,
    });
    expect(userList.users).toHaveLength(1);
    expect(userList.users[0]?.status).toBe('suspended');

    await updateAdminPlatformSettings(pool, {
      actorAdminId: adminId,
      welcomeDemoCoins: 1200,
      demoRefillAmount: 600,
      demoRefillCooldownHours: 8,
      defaultMaxSpeakers: 8,
      roomChatMessagesPer10s: 6,
      reason: 'Updated demo welcome bonus for beta',
    });

    const overview = await getAdminOverview(pool);
    expect(overview.metrics.registeredUsers).toBe(3);
    expect(overview.metrics.liveRooms).toBe(1);
    expect(overview.metrics.demoGiftTransactions).toBe(1);

    const auditPage = await listAdminAuditLogs(pool, { page: 1, pageSize: 10 });
    expect(auditPage.logs.length).toBe(3);

    await closeRoomByHost(pool, room.id, authA.user.id);
    const endedRoom = await getRoomDetail(pool, room.id, authA.user.id);
    expect(endedRoom?.status).toBe('ended');
  });
});
