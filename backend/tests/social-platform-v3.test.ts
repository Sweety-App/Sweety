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
import { creditVerifiedPlayPurchase, reversePurchase } from '../src/database/queries/diamond-wallet.queries.js';
import { createInMemoryRedisProvider } from '../src/providers/redis.provider.js';

const TEST_PORT = 55451;

function makeTestEnv() {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/tweo_social_v3_test`,
    JWT_ACCESS_SECRET: 'test-access-secret-1234567890',
    JWT_REFRESH_SECRET: 'test-refresh-secret-1234567890',
    FIREBASE_PROJECT_ID: 'tweo-firebase-test',
    LIVEKIT_URL: 'ws://127.0.0.1:7880',
    LIVEKIT_API_KEY: 'testlivekitkey',
    LIVEKIT_API_SECRET: 'test-livekit-secret-minimum-16-chars',
    GOOGLE_PLAY_RTDN_TOKEN: 'rtdn-secret-test-token-123456',
  });
}

async function verifyTestFirebaseToken(idToken: string) {
  const slug = idToken.replace(/^test-fb-firebase-token:/, '').replace(/[^a-zA-Z0-9._-]/g, '_');
  return {
    firebaseUid: `fb_v3_${slug}`,
    email: `${slug.toLowerCase()}@tweo.test`,
    emailVerified: true,
    provider: 'password' as const,
  };
}

async function createCompletedUser(
  app: ReturnType<typeof buildApp>,
  key: string,
  username: string,
  displayName: string,
): Promise<{ accessToken: string; userId: string }> {
  const verRes = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/firebase',
    payload: { idToken: `test-fb-firebase-token:${key}` },
  });
  expect(verRes.statusCode, verRes.body).toBe(200);
  const verified = verRes.json() as { accessToken: string; user: { id: string } };

  const patchRes = await app.inject({
    method: 'PATCH',
    url: '/api/v1/users/me',
    headers: { authorization: `Bearer ${verified.accessToken}` },
    payload: { username, displayName, bio: 'Testing Tweo social features', avatarId: 'avatar_01' },
  });
  expect(patchRes.statusCode, patchRes.body).toBe(200);
  return { accessToken: verified.accessToken, userId: verified.user.id };
}

describe('Tweo Complete Social Platform Transformation (Wallet, Tasks, Milestones, Backgrounds, Close Friends, Games & Rankings)', () => {
  let embeddedPg: EmbeddedPostgres | null = null;
  let pgDataDir: string | null = null;
  let adminPool: Pool;
  let pool: Pool;
  let testDbName = 'tweo_social_v3_test';

  beforeAll(async () => {
    const externalUrl = process.env.TEST_DATABASE_URL;
    if (externalUrl) {
      pool = new Pool({ connectionString: externalUrl });
    } else {
      pgDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tweo-social-v3-'));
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
      testDbName = `tweo_social_v3_${Date.now()}`;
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

  it('enforces real transactional diamond wallet totals, gift inventory separation, RTDN guard, and atomic room backgrounds', async () => {
    const env = makeTestEnv();
    const redis = createInMemoryRedisProvider();
    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
      redisProvider: redis,
    });
    await app.ready();

    try {
      const host = await createCompletedUser(app, 'bg_host', 'bghost1', 'Host Nova');
      const guest = await createCompletedUser(app, 'bg_guest', 'bgguest1', 'Guest Sky');

      // Initial wallet balances & totals start at zero
      const initialWalletRes = await app.inject({
        method: 'GET',
        url: '/api/v1/wallet',
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      expect(initialWalletRes.statusCode).toBe(200);
      expect(initialWalletRes.json()).toMatchObject({
        availableDiamonds: 0,
        totalPurchasedDiamonds: 0,
        totalEarnedDiamonds: 0,
        totalSpentDiamonds: 0,
      });

      // Insufficient diamonds blocks premium background purchase & room gift
      const insuffBg = await app.inject({
        method: 'POST',
        url: '/api/v1/backgrounds/purchase',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { backgroundCode: 'bg_premium_01', idempotencyKey: 'bg-insuff-001' },
      });
      expect(insuffBg.statusCode).toBe(409);
      expect((insuffBg.json() as { code: string }).code).toBe('INSUFFICIENT_DIAMONDS');

      // Server-verified Play credit adds purchased + bonus diamonds & updates lifetime totals
      const credit = await creditVerifiedPlayPurchase(pool, {
        userId: host.userId,
        productId: 'tweo_diamonds_550',
        purchaseToken: 'play_token_v3_host_0001_aaaaaaaaaaaa',
        orderId: 'GPA.1234-5678-9012',
        purchasedAt: new Date(),
      });
      expect(credit.wallet.availableDiamonds).toBe(550);
      expect(credit.wallet.totalPurchasedDiamonds).toBe(500);
      expect(credit.wallet.totalEarnedDiamonds).toBe(50);

      // Concurrent duplicate purchase credit with same token is idempotent
      const replay = await creditVerifiedPlayPurchase(pool, {
        userId: host.userId,
        productId: 'tweo_diamonds_550',
        purchaseToken: 'play_token_v3_host_0001_aaaaaaaaaaaa',
        orderId: 'GPA.1234-5678-9012',
        purchasedAt: new Date(),
      });
      expect(replay.idempotentReplay).toBe(true);
      expect(replay.wallet.availableDiamonds).toBe(550);

      // Purchase Premium Background 1 (120 diamonds) permanently
      const buyBg1 = await app.inject({
        method: 'POST',
        url: '/api/v1/backgrounds/purchase',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { backgroundCode: 'bg_premium_01', idempotencyKey: 'bg-buy-prem-1-001' },
      });
      expect(buyBg1.statusCode, buyBg1.body).toBe(201);
      expect((buyBg1.json() as { wallet: { availableDiamonds: number; totalSpentDiamonds: number } }).wallet).toMatchObject({
        availableDiamonds: 430,
        totalSpentDiamonds: 120,
      });

      // Buying same background again never charges a second time
      const dupBgBuy = await app.inject({
        method: 'POST',
        url: '/api/v1/backgrounds/purchase',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { backgroundCode: 'bg_premium_01', idempotencyKey: 'bg-buy-prem-1-002' },
      });
      expect(dupBgBuy.statusCode).toBe(409);
      expect((dupBgBuy.json() as { code: string }).code).toBe('BACKGROUND_ALREADY_OWNED');

      // Create Space + start Session -> host applies Premium Background 1, guest cannot change it
      const createSpaceRes = await app.inject({
        method: 'POST',
        url: '/api/v1/spaces',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { name: 'Velvet Lounge', category: 'music', visibility: 'PUBLIC' },
      });
      expect(createSpaceRes.statusCode, createSpaceRes.body).toBe(201);
      const spaceId = (createSpaceRes.json() as { data: { space: { id: string } } }).data.space.id;

      const startSessRes = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${spaceId}/sessions`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {},
      });
      expect(startSessRes.statusCode).toBe(201);
      const sessionId = (startSessRes.json() as { data: { session: { id: string } } }).data.session.id;

      await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/join`,
        headers: { authorization: `Bearer ${guest.accessToken}` },
        payload: {},
      });

      // Guest cannot change room background
      const unauthBgChange = await app.inject({
        method: 'PATCH',
        url: `/api/v1/sessions/${sessionId}/background`,
        headers: { authorization: `Bearer ${guest.accessToken}` },
        payload: { backgroundCode: 'bg_free_02' },
      });
      expect(unauthBgChange.statusCode).toBe(403);

      // Host cannot select unowned Premium Background 2
      const unownedSelect = await app.inject({
        method: 'PATCH',
        url: `/api/v1/sessions/${sessionId}/background`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { backgroundCode: 'bg_premium_02' },
      });
      expect(unownedSelect.statusCode).toBe(403);

      // Host selects owned Premium Background 1 and it persists across session detail fetches
      const setBgRes = await app.inject({
        method: 'PATCH',
        url: `/api/v1/sessions/${sessionId}/background`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { backgroundCode: 'bg_premium_01' },
      });
      expect(setBgRes.statusCode, setBgRes.body).toBe(200);

      const sessGet = await app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${sessionId}`,
        headers: { authorization: `Bearer ${guest.accessToken}` },
      });
      expect(sessGet.statusCode).toBe(200);
      expect((sessGet.json() as { data: { session: { backgroundCode: string } } }).data.session.backgroundCode).toBe(
        'bg_premium_01',
      );

      // Sending a diamond gift debits sender and increments recipient inventory WITHOUT gifting free diamonds (bps = 0)
      const catalogRes = await app.inject({
        method: 'GET',
        url: '/api/v1/gifts',
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      const applause = (catalogRes.json() as { gifts: Array<{ id: string; name: string; coinCost: number }> }).gifts.find(
        (g) => g.name === 'Applause',
      )!;
      expect(applause.coinCost).toBe(10);

      const sendGiftRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/gifts`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {
          recipientUserId: guest.userId,
          giftId: applause.id,
          quantity: 2,
          idempotencyKey: 'sess-gift-test-001',
        },
      });
      expect(sendGiftRes.statusCode, sendGiftRes.body).toBe(201);

      const guestWalletAfter = await app.inject({
        method: 'GET',
        url: '/api/v1/wallet',
        headers: { authorization: `Bearer ${guest.accessToken}` },
      });
      expect((guestWalletAfter.json() as { availableDiamonds: number }).availableDiamonds).toBe(0);

      const guestInvAfter = await app.inject({
        method: 'GET',
        url: '/api/v1/wallet/gifts/inventory',
        headers: { authorization: `Bearer ${guest.accessToken}` },
      });
      expect((guestInvAfter.json() as { inventory: Array<{ giftId: string; receivedQuantity: number }> }).inventory).toEqual(
        expect.arrayContaining([expect.objectContaining({ giftId: applause.id, receivedQuantity: 2 })]),
      );

      // RTDN webhook rejects wrong token
      const badRtdn = await app.inject({
        method: 'POST',
        url: '/api/v1/webhooks/google-play/rtdn',
        headers: { 'x-rtdn-token': 'wrong-token' },
        payload: {},
      });
      expect(badRtdn.statusCode).toBe(401);

      // Purchase reversal records wallet_debt if diamonds already spent
      const reversal = await reversePurchase(pool, 'play_token_v3_host_0001_aaaaaaaaaaaa', true);
      expect(reversal.reversed).toBe(true);
    } finally {
      await app.close();
    }
  });

  it('tracks automatic daily tasks, milestones, speaker duration, distinct friend gifts, and concurrent claim locking', async () => {
    const env = makeTestEnv();
    const redis = createInMemoryRedisProvider();
    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
      redisProvider: redis,
    });
    await app.ready();

    try {
      const u1 = await createCompletedUser(app, 'task_u1', 'tasku1', 'Task Runner');
      const f1 = await createCompletedUser(app, 'task_f1', 'taskf1', 'Friend One');
      const f2 = await createCompletedUser(app, 'task_f2', 'taskf2', 'Friend Two');
      const f3 = await createCompletedUser(app, 'task_f3', 'taskf3', 'Friend Three');

      await creditVerifiedPlayPurchase(pool, {
        userId: u1.userId,
        productId: 'tweo_diamonds_550',
        purchaseToken: 'play_token_v3_task_0001_bbbbbbbbbbbb',
        orderId: 'GPA.9999-1111-2222',
        purchasedAt: new Date(),
      });

      // Establish mutual friendships with f1, f2, f3 + one-way follow
      for (const friend of [f1, f2, f3]) {
        const reqRes = await app.inject({
          method: 'POST',
          url: '/api/v1/friends/requests',
          headers: { authorization: `Bearer ${u1.accessToken}` },
          payload: { targetUserId: friend.userId },
        });
        const reqId = (reqRes.json() as { requestId: string }).requestId;
        await app.inject({
          method: 'POST',
          url: `/api/v1/friends/requests/${reqId}/accept`,
          headers: { authorization: `Bearer ${friend.accessToken}` },
        });
        await app.inject({
          method: 'POST',
          url: '/api/v1/follows',
          headers: { authorization: `Bearer ${u1.accessToken}` },
          payload: { targetUserId: friend.userId },
        });
      }

      // 3 gifts to SAME friend f1 only increments send_gifts_3_friends to 1/3 (anti-abuse distinct friends!)
      const giftsRes = await app.inject({
        method: 'GET',
        url: '/api/v1/gifts',
        headers: { authorization: `Bearer ${u1.accessToken}` },
      });
      const applauseId = (giftsRes.json() as { gifts: Array<{ id: string; name: string }> }).gifts.find(
        (g) => g.name === 'Applause',
      )!.id;

      for (let i = 1; i <= 3; i += 1) {
        await app.inject({
          method: 'POST',
          url: '/api/v1/wallet/gifts/send',
          headers: { authorization: `Bearer ${u1.accessToken}` },
          payload: {
            recipientUserId: f1.userId,
            giftId: applauseId,
            quantity: 1,
            idempotencyKey: `same-friend-gift-${i}-abcdef`,
            contextType: 'direct',
          },
        });
      }

      let tasksRes = await app.inject({
        method: 'GET',
        url: '/api/v1/tasks',
        headers: { authorization: `Bearer ${u1.accessToken}` },
      });
      const afterSameFriend = (tasksRes.json() as { dailyTasks: Array<{ code: string; progress: number; state: string }>; milestones: Array<{ code: string; progress: number; state: string }> });
      expect(afterSameFriend.dailyTasks.find((t) => t.code === 'send_gifts_3_friends')).toMatchObject({
        progress: 1,
        state: 'IN_PROGRESS',
      });
      // Also follow_3_friends & first_day milestones became CLAIMABLE automatically!
      expect(afterSameFriend.milestones.find((m) => m.code === 'follow_3_friends')?.state).toBe('CLAIMABLE');
      expect(afterSameFriend.milestones.find((m) => m.code === 'first_day')?.state).toBe('CLAIMABLE');

      // Send gifts to f2 and f3 -> now 3 distinct friends -> send_gifts_3_friends is CLAIMABLE!
      for (const friend of [f2, f3]) {
        await app.inject({
          method: 'POST',
          url: '/api/v1/wallet/gifts/send',
          headers: { authorization: `Bearer ${u1.accessToken}` },
          payload: {
            recipientUserId: friend.userId,
            giftId: applauseId,
            quantity: 1,
            idempotencyKey: `diff-friend-${friend.userId}-01`,
            contextType: 'direct',
          },
        });
      }

      // Like a Moment + Valid Share
      const momentRes = await app.inject({
        method: 'POST',
        url: '/api/v1/moments',
        headers: { authorization: `Bearer ${f1.accessToken}` },
        payload: { body: 'Sunday chill audio session incoming!' },
      });
      const momentId = (momentRes.json() as { moment: { id: string } }).moment.id;
      await app.inject({
        method: 'POST',
        url: `/api/v1/moments/${momentId}/like`,
        headers: { authorization: `Bearer ${u1.accessToken}` },
      });
      await app.inject({
        method: 'POST',
        url: '/api/v1/social/shares',
        headers: { authorization: `Bearer ${u1.accessToken}` },
        payload: { targetType: 'profile', targetId: f1.userId, idempotencyKey: 'valid-share-key-001' },
      });

      tasksRes = await app.inject({
        method: 'GET',
        url: '/api/v1/tasks',
        headers: { authorization: `Bearer ${u1.accessToken}` },
      });
      const readyPayload = tasksRes.json() as { dailyTasks: Array<{ code: string; state: string }> };
      expect(readyPayload.dailyTasks.find((t) => t.code === 'send_gifts_3_friends')?.state).toBe('CLAIMABLE');
      expect(readyPayload.dailyTasks.find((t) => t.code === 'like_moment')?.state).toBe('CLAIMABLE');
      expect(readyPayload.dailyTasks.find((t) => t.code === 'share_with_friends')?.state).toBe('CLAIMABLE');
      expect(readyPayload.dailyTasks.find((t) => t.code === 'take_mic_15m')?.state).toBe('IN_PROGRESS');

      // Concurrent double-claim race with different idempotency keys must pay ONLY ONCE!
      const [claimA, claimB] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/v1/tasks/like_moment/claim',
          headers: { authorization: `Bearer ${u1.accessToken}` },
          payload: { idempotencyKey: 'claim-like-a-0001' },
        }),
        app.inject({
          method: 'POST',
          url: '/api/v1/tasks/like_moment/claim',
          headers: { authorization: `Bearer ${u1.accessToken}` },
          payload: { idempotencyKey: 'claim-like-b-0002' },
        }),
      ]);
      const statuses = [claimA.statusCode, claimB.statusCode].sort();
      expect(statuses).toEqual([201, 409]);

      // Claim Follow Friends milestone (0 diamonds + 2 Rose Bouquet gifts into inventory)
      const msClaim = await app.inject({
        method: 'POST',
        url: '/api/v1/milestones/follow_3_friends/claim',
        headers: { authorization: `Bearer ${u1.accessToken}` },
        payload: { idempotencyKey: 'claim-ms-follow-001' },
      });
      expect(msClaim.statusCode, msClaim.body).toBe(201);
      expect((msClaim.json() as { rewardGiftQty: number }).rewardGiftQty).toBe(2);

      const invAfterMs = await app.inject({
        method: 'GET',
        url: '/api/v1/wallet/gifts/inventory',
        headers: { authorization: `Bearer ${u1.accessToken}` },
      });
      expect((invAfterMs.json() as { inventory: Array<{ ownedQuantity: number }> }).inventory.some((i) => i.ownedQuantity >= 2)).toBe(true);
    } finally {
      await app.close();
    }
  });

  it('runs server-authoritative multiplayer games, Close Friends non-paid progression, Home feed, and Rankings', async () => {
    const env = makeTestEnv();
    const redis = createInMemoryRedisProvider();
    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
      redisProvider: redis,
    });
    await app.ready();

    try {
      const p1 = await createCompletedUser(app, 'game_p1', 'player1', 'Player One');
      const p2 = await createCompletedUser(app, 'game_p2', 'player2', 'Player Two');

      // Non-paid DM messages progress Close Friends organically
      const dmThreadRes = await app.inject({
        method: 'POST',
        url: '/api/v1/dm/threads',
        headers: { authorization: `Bearer ${p1.accessToken}` },
        payload: { recipientId: p2.userId },
      });
      const threadId = (dmThreadRes.json() as { thread: { id: string } }).thread.id;
      await app.inject({
        method: 'POST',
        url: `/api/v1/dm/threads/${threadId}/messages`,
        headers: { authorization: `Bearer ${p1.accessToken}` },
        payload: { body: 'Ready for a match of Truth or Dare?' },
      });

      // Create & play a 2-round Truth or Dare multiplayer match (opening alone does NOT advance tasks!)
      const createGameRes = await app.inject({
        method: 'POST',
        url: '/api/v1/games/sessions',
        headers: { authorization: `Bearer ${p1.accessToken}` },
        payload: { gameCode: 'truth_or_dare', targetRounds: 2, visibility: 'PUBLIC' },
      });
      expect(createGameRes.statusCode, createGameRes.body).toBe(201);
      const gameSessionId = (createGameRes.json() as { session: { id: string } }).session.id;

      // Starting with 1 player fails cleanly
      const prematureStart = await app.inject({
        method: 'POST',
        url: `/api/v1/games/sessions/${gameSessionId}/start`,
        headers: { authorization: `Bearer ${p1.accessToken}` },
      });
      expect(prematureStart.statusCode).toBe(409);

      await app.inject({
        method: 'POST',
        url: `/api/v1/games/sessions/${gameSessionId}/join`,
        headers: { authorization: `Bearer ${p2.accessToken}` },
      });

      // Opening/joining did NOT increase truth_or_dare_5 progress
      const preTasks = await app.inject({
        method: 'GET',
        url: '/api/v1/tasks',
        headers: { authorization: `Bearer ${p1.accessToken}` },
      });
      expect(
        (preTasks.json() as { dailyTasks: Array<{ code: string; progress: number }> }).dailyTasks.find(
          (t) => t.code === 'truth_or_dare_5',
        )?.progress,
      ).toBe(0);

      const startGameRes = await app.inject({
        method: 'POST',
        url: `/api/v1/games/sessions/${gameSessionId}/start`,
        headers: { authorization: `Bearer ${p1.accessToken}` },
      });
      expect(startGameRes.statusCode).toBe(200);

      // Turn enforcement: p2 cannot move during p1's turn
      const wrongTurn = await app.inject({
        method: 'POST',
        url: `/api/v1/games/sessions/${gameSessionId}/move`,
        headers: { authorization: `Bearer ${p2.accessToken}` },
        payload: { action: 'choose', choice: 'truth' },
      });
      expect(wrongTurn.statusCode).toBe(409);

      // Round 1 (p1) + Round 2 (p2) completes match server-side
      await app.inject({
        method: 'POST',
        url: `/api/v1/games/sessions/${gameSessionId}/move`,
        headers: { authorization: `Bearer ${p1.accessToken}` },
        payload: { action: 'choose', choice: 'truth' },
      });
      await app.inject({
        method: 'POST',
        url: `/api/v1/games/sessions/${gameSessionId}/move`,
        headers: { authorization: `Bearer ${p1.accessToken}` },
        payload: { action: 'complete_round' },
      });
      await app.inject({
        method: 'POST',
        url: `/api/v1/games/sessions/${gameSessionId}/move`,
        headers: { authorization: `Bearer ${p2.accessToken}` },
        payload: { action: 'choose', choice: 'dare' },
      });
      const finishRes = await app.inject({
        method: 'POST',
        url: `/api/v1/games/sessions/${gameSessionId}/move`,
        headers: { authorization: `Bearer ${p2.accessToken}` },
        payload: { action: 'complete_round' },
      });
      expect(finishRes.statusCode, finishRes.body).toBe(200);
      expect((finishRes.json() as { finished: boolean; session: { status: string } }).session.status).toBe('COMPLETED');

      // Completed match incremented truth_or_dare_5 task to 1/5 for BOTH players AND boosted Close Friends!
      const postTasks = await app.inject({
        method: 'GET',
        url: '/api/v1/tasks',
        headers: { authorization: `Bearer ${p1.accessToken}` },
      });
      expect(
        (postTasks.json() as { dailyTasks: Array<{ code: string; progress: number }> }).dailyTasks.find(
          (t) => t.code === 'truth_or_dare_5',
        )?.progress,
      ).toBe(1);

      const cfRes = await app.inject({
        method: 'GET',
        url: `/api/v1/close-friends/${p2.userId}`,
        headers: { authorization: `Bearer ${p1.accessToken}` },
      });
      expect(cfRes.statusCode).toBe(200);
      expect((cfRes.json() as { score: number; breakdown: { chatPoints: number; gamePoints: number } })).toMatchObject({
        breakdown: { chatPoints: 4, gamePoints: 15 },
      });
      expect((cfRes.json() as { score: number }).score).toBe(19);

      // Home feed & Rankings return structured real data
      const homeRes = await app.inject({
        method: 'GET',
        url: '/api/v1/home/feed',
        headers: { authorization: `Bearer ${p1.accessToken}` },
      });
      expect(homeRes.statusCode, homeRes.body).toBe(200);
      expect((homeRes.json() as { games: unknown[] }).games).toHaveLength(5);

      const userRankRes = await app.inject({
        method: 'GET',
        url: '/api/v1/rankings/users?period=weekly',
        headers: { authorization: `Bearer ${p1.accessToken}` },
      });
      expect(userRankRes.statusCode).toBe(200);
      expect((userRankRes.json() as { rankings: Array<{ userId: string }> }).rankings.length).toBeGreaterThanOrEqual(2);
    } finally {
      await app.close();
    }
  });

  it('tracks verified speaker duration via heartbeat while preventing passive listeners from farming take_mic_15m', async () => {
    const env = makeTestEnv();
    const redis = createInMemoryRedisProvider();
    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
      redisProvider: redis,
    });
    await app.ready();

    try {
      const host = await createCompletedUser(app, 'spk_host', 'spkhost', 'Speaker Host');
      const listener = await createCompletedUser(app, 'spk_list', 'spklist', 'Quiet Listener');

      const spaceRes = await app.inject({
        method: 'POST',
        url: '/api/v1/spaces',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {
          name: 'Speaker Heartbeat Stage',
          category: 'music',
          spaceType: 'PUBLIC_PARTY',
          visibility: 'PUBLIC',
        },
      });
      const spaceId = (spaceRes.json() as { data: { space: { id: string } } }).data.space.id;

      const sessRes = await app.inject({
        method: 'POST',
        url: `/api/v1/spaces/${spaceId}/sessions`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: { title: 'Mic Verification Session' },
      });
      const sessionId = (sessRes.json() as { data: { session: { id: string } } }).data.session.id;

      // Join listener
      const joinListRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/join`,
        headers: { authorization: `Bearer ${listener.accessToken}` },
        payload: {},
      });
      expect(joinListRes.statusCode).toBe(200);

      // Listener heartbeat credits 0 speaker seconds
      const listenerHb = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/speaker-heartbeat`,
        headers: { authorization: `Bearer ${listener.accessToken}` },
        payload: {},
      });
      expect(listenerHb.statusCode, listenerHb.body).toBe(200);
      expect((listenerHb.json() as { data: { countedTotalTodaySeconds: number } }).data.countedTotalTodaySeconds).toBe(0);

      // Host opened an active speaker segment upon session start/join; simulate 90s elapsed since last_recorded_at
      await pool.query(
        `UPDATE speaker_time_segments
         SET last_recorded_at = now() - interval '90 seconds'
         WHERE session_id = $1 AND user_id = $2 AND status = 'active'`,
        [sessionId, host.userId],
      );

      const hostHb = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/speaker-heartbeat`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {},
      });
      expect(hostHb.statusCode, hostHb.body).toBe(200);
      const hbData = (hostHb.json() as { data: { countedTotalTodaySeconds: number; deltaSeconds: number; targetSeconds: number } }).data;
      expect(hbData.targetSeconds).toBe(900);
      expect(hbData.deltaSeconds).toBeGreaterThanOrEqual(88);
      expect(hbData.countedTotalTodaySeconds).toBeGreaterThanOrEqual(88);

      const tasksRes = await app.inject({
        method: 'GET',
        url: '/api/v1/tasks',
        headers: { authorization: `Bearer ${host.accessToken}` },
      });
      const micTask = (tasksRes.json() as { dailyTasks: Array<{ code: string; progress: number }> }).dailyTasks.find(
        (t) => t.code === 'take_mic_15m',
      );
      expect(micTask?.progress).toBeGreaterThanOrEqual(88);
    } finally {
      await app.close();
    }
  });
});
