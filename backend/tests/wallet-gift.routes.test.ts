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
import {
  type GiftOutboxPublisher,
  processPendingGiftOutboxEvents,
  sendRoomGift,
} from '../src/database/queries/economy.queries.js';
import { hashAdminPassword } from '../src/modules/economy/admin-wallet.routes.js';
import type { RoomGiftDeliveredEvent } from '../src/types/contracts.js';

const TEST_PORT = 55443;

function makeTestEnv() {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/sweety_wallet_gift_test`,
    JWT_ACCESS_SECRET: 'test-access-secret-1234567890',
    JWT_REFRESH_SECRET: 'test-refresh-secret-1234567890',
    FIREBASE_PROJECT_ID: 'sweety-firebase-test',
    LIVEKIT_URL: 'ws://127.0.0.1:7880',
    LIVEKIT_API_KEY: 'testlivekitkey',
    LIVEKIT_API_SECRET: 'test-livekit-secret-minimum-16-chars',
  });
}

async function verifyTestFirebaseToken(idToken: string) {
  const slug = idToken.replace(/^test-fb:/, '').replace(/[^a-zA-Z0-9._-]/g, '_');
  return {
    firebaseUid: `fb_${slug}`,
    email: `${slug.toLowerCase()}@sweety.test`,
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
    payload: { idToken: `test-fb:wallet_gift_${identityKey}` },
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

  constructor(url: string) {
    this.ws = new WebSocket(url);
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
    timeoutMs = 4000,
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

async function assertLedgerMatchesWallet(pool: Pool, userId: string): Promise<number> {
  const res = await pool.query<{
    wallet_balance: number;
    ledger_sum: number;
    bad_equations: number;
  }>(
    `SELECT
       wa.coin_balance AS wallet_balance,
       COALESCE((SELECT SUM(wt.delta)::INT FROM wallet_transactions wt WHERE wt.user_id = wa.user_id AND wt.status = 'completed'), 0) AS ledger_sum,
       COALESCE((SELECT COUNT(*)::INT FROM wallet_transactions wt WHERE wt.user_id = wa.user_id AND (wt.balance_after <> wt.balance_before + wt.delta OR wt.balance_before < 0 OR wt.balance_after < 0)), 0) AS bad_equations
     FROM wallet_accounts wa
     WHERE wa.user_id = $1`,
    [userId],
  );
  const row = res.rows[0]!;
  expect(row.bad_equations).toBe(0);
  expect(row.wallet_balance).toBeGreaterThanOrEqual(0);
  expect(row.wallet_balance).toBe(row.ledger_sum);
  return row.wallet_balance;
}

describe('Virtual Gift System and Demo Wallet Integration & Concurrency Tests', () => {
  let embeddedPg: EmbeddedPostgres | null = null;
  let pgDataDir: string | null = null;
  let adminPool: Pool;
  let pool: Pool;
  let testDbName = 'sweety_wallet_gift_test';

  beforeAll(async () => {
    const externalUrl = process.env.TEST_DATABASE_URL;
    if (externalUrl) {
      pool = new Pool({ connectionString: externalUrl });
    } else {
      pgDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sweety-wallet-gift-pg-'));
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
      testDbName = `sweety_wallet_gift_${Date.now()}`;
      await adminPool.query(`CREATE DATABASE ${testDbName}`);
      pool = new Pool({
        connectionString: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/${testDbName}`,
        max: 25,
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
    if (pgDataDir) {
      await fs.rm(pgDataDir, { recursive: true, force: true }).catch(() => {});
    }
  }, 30_000);

  it('covers wallet allocation, catalogue/categories, recipient eligibility, authoritative pricing, history/details, and admin grants', async () => {
    const env = makeTestEnv();
    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
    });

    const host = await createCompletedUser(app, 'wg_host_1', {
      username: 'wg_host',
      displayName: 'Host Aarav',
      bio: 'Room host',
      avatarId: 'avatar_01',
    });
    const sender = await createCompletedUser(app, 'wg_sender_1', {
      username: 'wg_sender',
      displayName: 'Sender Maya',
      bio: 'Listener & gifter',
      avatarId: 'avatar_02',
    });
    const blockedPeer = await createCompletedUser(app, 'wg_blocked_1', {
      username: 'wg_blocked',
      displayName: 'Blocked Kabir',
      bio: 'Blocked peer',
      avatarId: 'avatar_03',
    });
    const outsider = await createCompletedUser(app, 'wg_outsider_1', {
      username: 'wg_outsider',
      displayName: 'Outsider Riya',
      bio: 'Not in room',
      avatarId: 'avatar_04',
    });

    // Initial welcome allocation is created exactly once (re-login does not duplicate)
    const reAuthRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/firebase',
      payload: { idToken: 'test-fb:wallet_gift_wg_sender_1' },
    });
    expect(reAuthRes.statusCode).toBe(200);
    await assertLedgerMatchesWallet(pool, sender.userId);
    const welcomeRows = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::INT AS cnt FROM wallet_transactions WHERE user_id = $1 AND entry_type = 'welcome_grant'`,
      [sender.userId],
    );
    expect(welcomeRows.rows[0]?.cnt).toBe(1);

    // Wallet summary & single tx details + owner isolation
    const walletRes = await app.inject({
      method: 'GET',
      url: '/api/v1/wallet',
      headers: { authorization: `Bearer ${sender.accessToken}` },
    });
    expect(walletRes.statusCode).toBe(200);
    const walletBody = walletRes.json() as { walletId: string; coinBalance: number };
    expect(walletBody.walletId).toBeTruthy();
    expect(walletBody.coinBalance).toBe(1000);

    const txListRes = await app.inject({
      method: 'GET',
      url: '/api/v1/wallet/transactions',
      headers: { authorization: `Bearer ${sender.accessToken}` },
    });
    expect(txListRes.statusCode).toBe(200);
    const txList = (txListRes.json() as { transactions: Array<{ id: string; balanceBefore: number; balanceAfter: number }> }).transactions;
    expect(txList[0]?.balanceBefore).toBe(0);
    expect(txList[0]?.balanceAfter).toBe(1000);

    // Other user cannot read sender's wallet transaction details
    const stolenTxRes = await app.inject({
      method: 'GET',
      url: `/api/v1/wallet/transactions/${txList[0]!.id}`,
      headers: { authorization: `Bearer ${host.accessToken}` },
    });
    expect(stolenTxRes.statusCode).toBe(404);

    // Gift categories, active catalogue & inactive rejection
    const catRes = await app.inject({
      method: 'GET',
      url: '/api/v1/gifts/categories',
      headers: { authorization: `Bearer ${sender.accessToken}` },
    });
    expect(catRes.statusCode).toBe(200);
    const cats = (catRes.json() as { categories: Array<{ category: string; giftCount: number }> }).categories;
    expect(cats.map((c) => c.category)).toEqual(
      expect.arrayContaining(['appreciation', 'celebration', 'spotlight', 'vip']),
    );

    const catalogRes = await app.inject({
      method: 'GET',
      url: '/api/v1/gifts?category=appreciation',
      headers: { authorization: `Bearer ${sender.accessToken}` },
    });
    expect(catalogRes.statusCode).toBe(200);
    const appGifts = (catalogRes.json() as { gifts: Array<{ id: string; name: string; coinCost: number; category: string }> }).gifts;
    expect(appGifts.length).toBeGreaterThanOrEqual(2);
    const chosenGift = appGifts.find((g) => g.name === 'Warm Coffee') ?? appGifts[0]!;

    const giftDetailRes = await app.inject({
      method: 'GET',
      url: `/api/v1/gifts/${chosenGift.id}`,
      headers: { authorization: `Bearer ${sender.accessToken}` },
    });
    expect(giftDetailRes.statusCode).toBe(200);
    expect((giftDetailRes.json() as { gift: { id: string } }).gift.id).toBe(chosenGift.id);

    // Seed inactive gift directly to test inactive rejection
    const inactiveRes = await pool.query<{ id: string }>(
      `INSERT INTO gifts (name, description, icon_key, coin_cost, tier, category, display_order, active)
       VALUES ('Retired Star', 'Old inactive gift', 'star', 50, 'standard', 'vip', 999, FALSE)
       RETURNING id`,
    );
    const inactiveGiftId = inactiveRes.rows[0]!.id;

    // Create & join room
    const roomCreate = await app.inject({
      method: 'POST',
      url: '/api/v1/rooms',
      headers: { authorization: `Bearer ${host.accessToken}` },
      payload: {
        title: 'Gift Economy Stage',
        category: 'music',
        isPublic: true,
        maxSpeakers: 4,
      },
    });
    expect(roomCreate.statusCode).toBe(201);
    const roomId = (roomCreate.json() as { room: { id: string } }).room.id;

    await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/join`,
      headers: { authorization: `Bearer ${sender.accessToken}` },
      payload: {},
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/join`,
      headers: { authorization: `Bearer ${blockedPeer.accessToken}` },
      payload: {},
    });

    // Block blockedPeer so server excludes them from eligible gift recipients & rejects gifts
    await app.inject({
      method: 'POST',
      url: '/api/v1/blocks',
      headers: { authorization: `Bearer ${sender.accessToken}` },
      payload: { targetUserId: blockedPeer.userId },
    });

    const eligRes = await app.inject({
      method: 'GET',
      url: `/api/v1/rooms/${roomId}/gift-recipients`,
      headers: { authorization: `Bearer ${sender.accessToken}` },
    });
    expect(eligRes.statusCode).toBe(200);
    const eligIds = (eligRes.json() as { recipients: Array<{ userId: string }> }).recipients.map(
      (r) => r.userId,
    );
    expect(eligIds).toContain(host.userId);
    expect(eligIds).not.toContain(sender.userId);
    expect(eligIds).not.toContain(blockedPeer.userId);
    expect(eligIds).not.toContain(outsider.userId);

    // Reject self-gift, outsider recipient, blocked recipient, inactive gift
    const selfGift = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/gifts`,
      headers: { authorization: `Bearer ${sender.accessToken}` },
      payload: { recipientUserId: sender.userId, giftId: chosenGift.id, quantity: 1, idempotencyKey: 'self-gift-check-1' },
    });
    expect(selfGift.statusCode).toBe(400);

    const outGift = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/gifts`,
      headers: { authorization: `Bearer ${sender.accessToken}` },
      payload: { recipientUserId: outsider.userId, giftId: chosenGift.id, quantity: 1, idempotencyKey: 'out-gift-check-1' },
    });
    expect(outGift.statusCode).toBe(409);

    const blkGift = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/gifts`,
      headers: { authorization: `Bearer ${sender.accessToken}` },
      payload: { recipientUserId: blockedPeer.userId, giftId: chosenGift.id, quantity: 1, idempotencyKey: 'blk-gift-check-1' },
    });
    expect(blkGift.statusCode).toBe(403);

    const inactGift = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/gifts`,
      headers: { authorization: `Bearer ${sender.accessToken}` },
      payload: { recipientUserId: host.userId, giftId: inactiveGiftId, quantity: 1, idempotencyKey: 'inact-gift-check-1' },
    });
    expect(inactGift.statusCode).toBe(409);

    // Successful send records snapshot price BEFORE admin updates catalogue price
    const sendOk = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/gifts`,
      headers: { authorization: `Bearer ${sender.accessToken}` },
      payload: {
        recipientUserId: host.userId,
        giftId: chosenGift.id,
        quantity: 2,
        idempotencyKey: 'historic-price-gift-1',
      },
    });
    expect(sendOk.statusCode).toBe(201);
    const sendOkJson = sendOk.json() as {
      giftTransactionId: string;
      walletTransactionId: string;
      balanceBefore: number;
      newBalance: number;
      totalCost: number;
    };
    expect(sendOkJson.balanceBefore).toBe(1000);
    expect(sendOkJson.totalCost).toBe(chosenGift.coinCost * 2);
    expect(sendOkJson.newBalance).toBe(1000 - chosenGift.coinCost * 2);

    // Update gift price via admin & verify historic gift transaction kept original cost
    const adminPass = 'AdminStrongPass2026!';
    const modPass = 'ModeratorStrongPass2026!';
    await pool.query(
      `INSERT INTO admin_users (email, username, display_name, password_hash, role)
       VALUES
         ('superadmin@sweety.app', 'superadmin', 'Super Admin', $1, 'admin'),
         ('mod@sweety.app', 'mod_ops', 'Room Moderator', $2, 'moderator')`,
      [hashAdminPassword(adminPass), hashAdminPassword(modPass)],
    );

    const modLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/auth/login',
      payload: { email: 'mod@sweety.app', password: modPass },
    });
    expect(modLogin.statusCode).toBe(200);
    const modCookie = modLogin.headers['set-cookie'] as string;

    // Moderator CANNOT grant coins (403) and mobile user CANNOT grant coins (401)
    const mobAdminTry = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/wallet/grants',
      headers: { authorization: `Bearer ${sender.accessToken}` },
      payload: { targetUserId: sender.userId, amount: 500, reason: 'Unauthorized attempt' },
    });
    expect(mobAdminTry.statusCode).toBe(401);

    const modGrantTry = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/wallet/grants',
      headers: { cookie: modCookie },
      payload: { targetUserId: sender.userId, amount: 500, reason: 'Moderator cannot grant coins' },
    });
    expect(modGrantTry.statusCode).toBe(403);

    // Admin login succeeds -> grants coins & raises catalogue price
    const adminLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/auth/login',
      payload: { email: 'superadmin@sweety.app', password: adminPass },
    });
    expect(adminLogin.statusCode).toBe(200);
    const adminCookie = adminLogin.headers['set-cookie'] as string;

    const adminGrant = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/wallet/grants',
      headers: { cookie: adminCookie },
      payload: {
        targetUserId: sender.userId,
        amount: 300,
        reason: 'Creator appreciation beta grant',
        idempotencyKey: 'admin-grant-idem-1',
      },
    });
    expect(adminGrant.statusCode).toBe(201);
    expect((adminGrant.json() as { newBalance: number }).newBalance).toBe(
      1000 - chosenGift.coinCost * 2 + 300,
    );

    const adminGiftEdit = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/gifts/${chosenGift.id}`,
      headers: { cookie: adminCookie },
      payload: {
        name: chosenGift.name,
        description: 'Updated price item',
        iconKey: 'coffee',
        coinCost: 999,
        tier: 'featured',
        category: 'appreciation',
        displayOrder: 20,
        active: true,
      },
    });
    expect(adminGiftEdit.statusCode).toBe(200);

    // Sent & received gift history + receipt detail preserve snapshot cost & isolate walletTransactionId
    const sentHistRes = await app.inject({
      method: 'GET',
      url: '/api/v1/gifts/history/sent',
      headers: { authorization: `Bearer ${sender.accessToken}` },
    });
    expect(sentHistRes.statusCode).toBe(200);
    const sentItems = (sentHistRes.json() as { gifts: Array<{ id: string; unitCoinCost: number; walletTransactionId?: string }> }).gifts;
    expect(sentItems[0]?.unitCoinCost).toBe(chosenGift.coinCost);
    expect(sentItems[0]?.walletTransactionId).toBe(sendOkJson.walletTransactionId);

    const recvHistRes = await app.inject({
      method: 'GET',
      url: '/api/v1/gifts/history/received',
      headers: { authorization: `Bearer ${host.accessToken}` },
    });
    expect(recvHistRes.statusCode).toBe(200);
    const recvItems = (recvHistRes.json() as { gifts: Array<{ id: string; unitCoinCost: number; walletTransactionId?: string }> }).gifts;
    expect(recvItems[0]?.unitCoinCost).toBe(chosenGift.coinCost);
    expect(recvItems[0]?.walletTransactionId).toBeUndefined();

    const receiptRes = await app.inject({
      method: 'GET',
      url: `/api/v1/gifts/transactions/${sendOkJson.giftTransactionId}`,
      headers: { authorization: `Bearer ${host.accessToken}` },
    });
    expect(receiptRes.statusCode).toBe(200);

    // Restore gift price cleanly so later tests see clean pricing
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/gifts/${chosenGift.id}`,
      headers: { cookie: adminCookie },
      payload: {
        name: chosenGift.name,
        description: 'Treat the host or speaker to a coffee',
        iconKey: 'coffee',
        coinCost: chosenGift.coinCost,
        tier: 'standard',
        category: 'appreciation',
        displayOrder: 20,
        active: true,
      },
    });

    await assertLedgerMatchesWallet(pool, sender.userId);
    await assertLedgerMatchesWallet(pool, host.userId);
    await app.close();
  });

  it('enforces insufficient balance, idempotency conflict, parallel overspend protection, rollback, concurrent admin grants, eligibility race, and WebSocket outbox recovery', async () => {
    const env = makeTestEnv();
    const app = buildApp({
      env,
      pool,
      checkReadiness: () => checkDbHealth(pool),
      verifyFirebaseToken: verifyTestFirebaseToken,
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    const host = await createCompletedUser(app, 'conc_host', {
      username: 'conc_host',
      displayName: 'Concurrent Host',
      bio: 'Host',
      avatarId: 'avatar_01',
    });
    const sender = await createCompletedUser(app, 'conc_sender', {
      username: 'conc_sender',
      displayName: 'Concurrent Gifter',
      bio: 'Sender',
      avatarId: 'avatar_02',
    });
    const rando = await createCompletedUser(app, 'conc_rando', {
      username: 'conc_rando',
      displayName: 'Concurrent Listener',
      bio: 'Listener',
      avatarId: 'avatar_03',
    });

    const roomRes = await app.inject({
      method: 'POST',
      url: '/api/v1/rooms',
      headers: { authorization: `Bearer ${host.accessToken}` },
      payload: { title: 'Concurrency Audio Lab', category: 'tech', isPublic: true, maxSpeakers: 4 },
    });
    const roomId = (roomRes.json() as { room: { id: string } }).room.id;

    await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/join`,
      headers: { authorization: `Bearer ${sender.accessToken}` },
      payload: {},
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/join`,
      headers: { authorization: `Bearer ${rando.accessToken}` },
      payload: {},
    });

    // Connect host WS subscriber to verify real-time `room.gift.delivered` broadcast
    const wsClient = new TestWsClient(`ws://127.0.0.1:${port}/ws?token=${host.accessToken}`);
    await wsClient.waitForOpen();
    await wsClient.nextEvent((e) => e.type === 'connected');
    wsClient.sendJson({ type: 'room.subscribe', roomId });
    await wsClient.nextEvent((e) => e.type === 'room.subscribed' && e.roomId === roomId);

    const giftsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/gifts',
      headers: { authorization: `Bearer ${sender.accessToken}` },
    });
    const allGifts = (giftsRes.json() as { gifts: Array<{ id: string; name: string; coinCost: number }> }).gifts;
    const crownGift = allGifts.find((g) => g.coinCost === 500) ?? allGifts.at(-1)!;
    const trophyGift = allGifts.find((g) => g.coinCost === 250) ?? allGifts[0]!;

    // 1. Insufficient balance commits nothing
    const overRes = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/gifts`,
      headers: { authorization: `Bearer ${sender.accessToken}` },
      payload: {
        recipientUserId: host.userId,
        giftId: crownGift.id,
        quantity: 3, // 1500 > 1000
        idempotencyKey: 'insuff-check-1',
      },
    });
    expect(overRes.statusCode).toBe(409);
    expect(await assertLedgerMatchesWallet(pool, sender.userId)).toBe(1000);

    // 2. Rollback on simulated failure leaves zero partial wallet/gift/outbox/notification rows
    await expect(
      sendRoomGift(
        pool,
        {
          roomId,
          senderUserId: sender.userId,
          recipientUserId: host.userId,
          giftId: trophyGift.id,
          quantity: 1,
          idempotencyKey: 'rollback-sim-key-1',
        },
        {
          beforeCommitForTest: () => {
            throw new Error('Simulated crash before commit');
          },
        },
      ),
    ).rejects.toThrow('Simulated crash before commit');
    expect(await assertLedgerMatchesWallet(pool, sender.userId)).toBe(1000);
    const rolledBackGift = await pool.query(
      `SELECT id FROM gift_transactions WHERE sender_user_id = $1 AND idempotency_key = 'rollback-sim-key-1'`,
      [sender.userId],
    );
    expect(rolledBackGift.rowCount).toBe(0);

    // 3. Reusing same idempotencyKey with identical payload replays safely & emits WS event once;
    // reusing SAME key with DIFFERENT payload rejects with 409 IDEMPOTENCY_CONFLICT!
    const dupRes1 = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/gifts`,
      headers: { authorization: `Bearer ${sender.accessToken}` },
      payload: {
        recipientUserId: host.userId,
        giftId: trophyGift.id,
        quantity: 1,
        idempotencyKey: 'idem-same-key-001',
      },
    });
    expect(dupRes1.statusCode).toBe(201);
    const wsGiftEv = await wsClient.nextEvent((e) => e.type === 'room.gift.delivered');
    expect((wsGiftEv.gift as RoomGiftDeliveredEvent).giftTransactionId).toBe(
      (dupRes1.json() as { giftTransactionId: string }).giftTransactionId,
    );

    const dupReplay = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/gifts`,
      headers: { authorization: `Bearer ${sender.accessToken}` },
      payload: {
        recipientUserId: host.userId,
        giftId: trophyGift.id,
        quantity: 1,
        idempotencyKey: 'idem-same-key-001',
      },
    });
    expect(dupReplay.statusCode).toBe(201);
    expect((dupReplay.json() as { idempotentReplay: boolean }).idempotentReplay).toBe(true);

    const payloadConflict = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${roomId}/gifts`,
      headers: { authorization: `Bearer ${sender.accessToken}` },
      payload: {
        recipientUserId: rando.userId, // changed recipient!
        giftId: trophyGift.id,
        quantity: 1,
        idempotencyKey: 'idem-same-key-001',
      },
    });
    expect(payloadConflict.statusCode).toBe(409);
    expect((payloadConflict.json() as { code: string }).code).toBe('IDEMPOTENCY_CONFLICT');
    expect(await assertLedgerMatchesWallet(pool, sender.userId)).toBe(1000 - trophyGift.coinCost);

    // 4. Parallel concurrent gift sends exceeding remaining balance cannot overspend
    // Remaining balance is 750; send 5 parallel requests of 250 coins -> max 3 can succeed!
    const parallelSends = await Promise.all(
      [1, 2, 3, 4, 5].map((idx) =>
        app.inject({
          method: 'POST',
          url: `/api/v1/rooms/${roomId}/gifts`,
          headers: { authorization: `Bearer ${sender.accessToken}` },
          payload: {
            recipientUserId: host.userId,
            giftId: trophyGift.id,
            quantity: 1,
            idempotencyKey: `parallel-overspend-${idx}`,
          },
        }),
      ),
    );
    const successCount = parallelSends.filter((r) => r.statusCode === 201).length;
    const rejectCount = parallelSends.filter((r) => r.statusCode === 409).length;
    expect(successCount).toBe(3);
    expect(rejectCount).toBe(2);
    expect(await assertLedgerMatchesWallet(pool, sender.userId)).toBe(0);

    // 5. Concurrent administrative grants and gift debits preserve exact ledger consistency
    const adminLoginRes = await pool.query<{ id: string }>(
      `INSERT INTO admin_users (email, username, display_name, password_hash, role)
       VALUES ('concadmin@sweety.app', 'conc_admin', 'Conc Admin', $1, 'admin')
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [hashAdminPassword('ConcAdminPass2026!')],
    );
    let adminCookie: string;
    if (adminLoginRes.rowCount && adminLoginRes.rowCount > 0) {
      const l = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/auth/login',
        payload: { email: 'concadmin@sweety.app', password: 'ConcAdminPass2026!' },
      });
      adminCookie = l.headers['set-cookie'] as string;
    } else {
      const l = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/auth/login',
        payload: { email: 'superadmin@sweety.app', password: 'AdminStrongPass2026!' },
      });
      adminCookie = l.headers['set-cookie'] as string;
    }

    // Seed 500 coins, then race +300 admin grants and -250 gift debits concurrently
    await app.inject({
      method: 'POST',
      url: '/api/v1/admin/wallet/grants',
      headers: { cookie: adminCookie },
      payload: { targetUserId: sender.userId, amount: 500, reason: 'Pre-race seed' },
    });

    await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/v1/admin/wallet/grants',
        headers: { cookie: adminCookie },
        payload: { targetUserId: sender.userId, amount: 300, reason: 'Concurrent bonus A' },
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/gifts`,
        headers: { authorization: `Bearer ${sender.accessToken}` },
        payload: {
          recipientUserId: host.userId,
          giftId: trophyGift.id,
          quantity: 1,
          idempotencyKey: 'conc-admin-vs-gift-1',
        },
      }),
      app.inject({
        method: 'POST',
        url: '/api/v1/admin/wallet/grants',
        headers: { cookie: adminCookie },
        payload: { targetUserId: sender.userId, amount: 200, reason: 'Concurrent bonus B' },
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/gifts`,
        headers: { authorization: `Bearer ${sender.accessToken}` },
        payload: {
          recipientUserId: host.userId,
          giftId: trophyGift.id,
          quantity: 1,
          idempotencyKey: 'conc-admin-vs-gift-2',
        },
      }),
    ]);
    await assertLedgerMatchesWallet(pool, sender.userId);

    // 6. Concurrent recipient leaving vs gift send preserves consistent state
    const [leaveRes, giftToRando] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/leave`,
        headers: { authorization: `Bearer ${rando.accessToken}` },
        payload: {},
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/gifts`,
        headers: { authorization: `Bearer ${sender.accessToken}` },
        payload: {
          recipientUserId: rando.userId,
          giftId: trophyGift.id,
          quantity: 1,
          idempotencyKey: 'conc-leave-race-1',
        },
      }),
    ]);
    expect(leaveRes.statusCode).toBe(204);
    expect([201, 409]).toContain(giftToRando.statusCode);
    await assertLedgerMatchesWallet(pool, sender.userId);

    // 7. Realtime publish failure keeps committed gift intact and outbox recovers cleanly
    const commitRes = await sendRoomGift(pool, {
      roomId,
      senderUserId: sender.userId,
      recipientUserId: host.userId,
      giftId: trophyGift.id,
      quantity: 1,
      idempotencyKey: 'outbox-recovery-gift-1',
    });
    expect(commitRes.deliveryStatus).toBe('committed');

    const failingPublisher: GiftOutboxPublisher = {
      async broadcastRoomGiftDelivered() {
        throw new Error('Transient WebSocket failure');
      },
      async broadcastRoomMessage() {},
    };
    const firstFlush = await processPendingGiftOutboxEvents(pool, failingPublisher);
    expect(firstFlush.failed).toBeGreaterThanOrEqual(1);

    // Gift stays committed in DB; wallet balance matches ledger!
    await assertLedgerMatchesWallet(pool, sender.userId);
    const giftRowAfterFail = await pool.query<{ delivery_status: string }>(
      `SELECT delivery_status FROM gift_transactions WHERE id = $1`,
      [commitRes.giftTransactionId],
    );
    expect(giftRowAfterFail.rows[0]?.delivery_status).toBe('committed');

    // Recover using immediate outbox retry (`available_at = now()`) & live WS delivery
    await pool.query(
      `UPDATE room_outbox_events SET available_at = now() WHERE event_type = 'room.gift.delivered' AND status = 'pending'`,
    );
    let recoveredCount = 0;
    const recoveringPublisher: GiftOutboxPublisher = {
      async broadcastRoomGiftDelivered(_rId, event) {
        if (event.giftTransactionId === commitRes.giftTransactionId) {
          recoveredCount += 1;
        }
      },
      async broadcastRoomMessage() {},
    };
    const secondFlush = await processPendingGiftOutboxEvents(pool, recoveringPublisher);
    expect(secondFlush.processed).toBeGreaterThanOrEqual(1);
    expect(recoveredCount).toBe(1);

    const giftRowRecovered = await pool.query<{ delivery_status: string }>(
      `SELECT delivery_status FROM gift_transactions WHERE id = $1`,
      [commitRes.giftTransactionId],
    );
    expect(giftRowRecovered.rows[0]?.delivery_status).toBe('delivered');

    wsClient.close();
    await app.close();
  });
});
