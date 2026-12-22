import { performance } from 'node:perf_hooks';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { Pool } from 'pg';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { runMigrations } from '../src/database/connection/migrator.js';
import { checkDbHealth } from '../src/database/connection/pool.js';
import { sha256Hex } from '../src/database/queries/auth.queries.js';
import { signAccessToken } from '../src/utils/tokens.js';
import type { LiveKitAdapter } from '../src/providers/livekit.provider.js';
import { createLiveKitAdapter } from '../src/providers/livekit.provider.js';
import { createInMemoryRedisProvider } from '../src/providers/redis.provider.js';
import { createRoomEventBus } from '../src/modules/rooms/room-events.service.js';

const TIERS = [10, 50, 100] as const;
const BENCHMARK_PORT = 55449;

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Math.round(sorted[idx]! * 100) / 100;
}

async function seedUsers(
  pool: Pool,
  env: ReturnType<typeof parseEnv>,
  count: number,
): Promise<Array<{ userId: string; accessToken: string }>> {
  const users: Array<{ userId: string; accessToken: string }> = [];
  for (let i = 0; i < count; i += 1) {
    const phone = `+919890${String(i).padStart(6, '0')}`;
    const uname = `bench_${i}`;
    const uRes = await pool.query<{ id: string }>(
      `INSERT INTO users (phone_e164, username, status, profile_completed)
       VALUES ($1, $2, 'active', TRUE)
       RETURNING id`,
      [phone, uname],
    );
    const userId = uRes.rows[0]!.id;
    await pool.query(
      `INSERT INTO user_profiles (user_id, display_name, bio, avatar_id)
       VALUES ($1, $2, '', 'avatar_01')`,
      [userId, `Bench User ${i}`],
    );
    const sessRes = await pool.query<{ id: string }>(
      `INSERT INTO auth_sessions (user_id, refresh_token_hash, device_label, expires_at)
       VALUES ($1, $2, 'bench', now() + interval '7 days')
       RETURNING id`,
      [userId, sha256Hex(`refresh-${userId}-${i}`)],
    );
    const accessToken = await signAccessToken({ userId, sessionId: sessRes.rows[0]!.id }, env);
    users.push({ userId, accessToken });
  }
  return users;
}

async function main(): Promise<void> {
  const env = parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: `postgresql://postgres:postgres_bench_pw@127.0.0.1:${BENCHMARK_PORT}/tweo_bench`,
    JWT_ACCESS_SECRET: 'bench-access-secret-minimum-32-chars!!',
    JWT_REFRESH_SECRET: 'bench-refresh-secret-minimum-32-chars!!',
    OTP_PROVIDER: 'dev',
    LIVEKIT_URL: 'wss://bench.livekit.cloud',
    LIVEKIT_API_KEY: 'bench_livekit_key',
    LIVEKIT_API_SECRET: 'bench_livekit_secret_minimum_32_characters',
  });

  const pgDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tweo-lk-bench-'));
  const pg = new EmbeddedPostgres({
    databaseDir: pgDir,
    user: 'postgres',
    password: 'postgres_bench_pw',
    port: BENCHMARK_PORT,
    persistent: false,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => { },
  });

  await pg.initialise();
  await pg.start();

  const adminPool = new Pool({
    connectionString: `postgresql://postgres:postgres_bench_pw@127.0.0.1:${BENCHMARK_PORT}/postgres`,
  });
  await adminPool.query(`CREATE DATABASE tweo_bench`);
  const pool = new Pool({
    connectionString: `postgresql://postgres:postgres_bench_pw@127.0.0.1:${BENCHMARK_PORT}/tweo_bench`,
    max: 30,
  });

  await runMigrations(pool);
  const redisProvider = createInMemoryRedisProvider();
  const baseAdapter = createLiveKitAdapter(env);
  const mockSfuAdapter: LiveKitAdapter = {
    ...baseAdapter,
    enabled: true,
    ensureRoomCreated: async () => { },
    updateParticipantPermissions: async () => { },
    muteParticipantAudio: async () => { },
    removeParticipant: async () => { },
    deleteRoom: async () => { },
  };

  const app = buildApp({
    env,
    pool,
    checkReadiness: () => checkDbHealth(pool),
    livekitAdapter: mockSfuAdapter,
    redisProvider,
  });
  await app.ready();

  try {
    const allUsers = await seedUsers(pool, env, 120);
    const results: Array<Record<string, number | string>> = [];

    for (const tier of TIERS) {
      const host = allUsers[0]!;
      const guests = allUsers.slice(1, tier);

      const createRes = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {
          title: `Benchmark Tier ${tier}`,
          category: 'general',
          visibility: 'PUBLIC',
          maxSpeakers: 8,
          maxParticipants: Math.max(tier, 10),
        },
      });
      if (createRes.statusCode !== 201) {
        throw new Error(`Create failed at tier ${tier}: ${createRes.body}`);
      }
      const roomId = (createRes.json() as { room: { id: string } }).room.id;

      const cpuBefore = process.cpuUsage();
      const wallBefore = performance.now();

      const joinLatencies: number[] = [];
      const joinStatuses = await Promise.all(
        guests.map(async (g) => {
          const t0 = performance.now();
          const r = await app.inject({
            method: 'POST',
            url: `/api/v1/rooms/${roomId}/join`,
            headers: { authorization: `Bearer ${g.accessToken}` },
            payload: {},
          });
          joinLatencies.push(performance.now() - t0);
          return r.statusCode;
        }),
      );

      const tokenLatencies: number[] = [];
      const tokenStatuses = await Promise.all(
        allUsers.slice(0, tier).map(async (u) => {
          const t0 = performance.now();
          const r = await app.inject({
            method: 'POST',
            url: `/api/v1/rooms/${roomId}/token`,
            headers: { authorization: `Bearer ${u.accessToken}` },
            payload: {},
          });
          tokenLatencies.push(performance.now() - t0);
          return r.statusCode;
        }),
      );

      const heartbeatLatencies: number[] = [];
      const heartbeatStatuses = await Promise.all(
        allUsers.slice(0, tier).map(async (u, idx) => {
          const t0 = performance.now();
          const r = await app.inject({
            method: 'POST',
            url: `/api/v1/rooms/${roomId}/heartbeat`,
            headers: { authorization: `Bearer ${u.accessToken}` },
            payload: { connectionId: `bench-conn-${tier}-${idx}` },
          });
          heartbeatLatencies.push(performance.now() - t0);
          return r.statusCode;
        }),
      );

      // Frequent role churn on stage (promote & demote up to 6 listeners sequentially)
      const roleFlipLatencies: number[] = [];
      const churnUsers = guests.slice(0, Math.min(6, guests.length));
      for (const u of churnUsers) {
        const t0 = performance.now();
        await app.inject({
          method: 'POST',
          url: `/api/v1/rooms/${roomId}/moderate`,
          headers: { authorization: `Bearer ${host.accessToken}` },
          payload: { action: 'promote_speaker', targetUserId: u.userId },
        });
        await app.inject({
          method: 'POST',
          url: `/api/v1/rooms/${roomId}/moderate`,
          headers: { authorization: `Bearer ${host.accessToken}` },
          payload: { action: 'demote_listener', targetUserId: u.userId },
        });
        roleFlipLatencies.push(performance.now() - t0);
      }

      const wallMs = performance.now() - wallBefore;
      const cpuDelta = process.cpuUsage(cpuBefore);
      const mem = process.memoryUsage();

      const joinSuccessCount = 1 + joinStatuses.filter((s) => s === 200).length;
      const tokenSuccessCount = tokenStatuses.filter((s) => s === 200).length;
      const heartbeatSuccessCount = heartbeatStatuses.filter((s) => s === 200).length;

      joinLatencies.sort((a, b) => a - b);
      tokenLatencies.sort((a, b) => a - b);
      heartbeatLatencies.sort((a, b) => a - b);
      roleFlipLatencies.sort((a, b) => a - b);

      results.push({
        participants: tier,
        joinSuccessRatePct: Math.round((joinSuccessCount / tier) * 10000) / 100,
        tokenSuccessCount,
        heartbeatSuccessCount,
        joinLatencyP50Ms: percentile(joinLatencies, 50),
        joinLatencyP95Ms: percentile(joinLatencies, 95),
        tokenGenP50Ms: percentile(tokenLatencies, 50),
        tokenGenP95Ms: percentile(tokenLatencies, 95),
        heartbeatP50Ms: percentile(heartbeatLatencies, 50),
        heartbeatP95Ms: percentile(heartbeatLatencies, 95),
        roleFlipPairP50Ms: percentile(roleFlipLatencies, 50),
        totalTierMs: Math.round(wallMs),
        cpuUserPlusSysMs: Math.round((cpuDelta.user + cpuDelta.system) / 1000),
        rssMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
      });

      await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomId}/end`,
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {},
      });
    }

    // Multi-room concurrent load + dual-instance Redis Pub/Sub event distribution
    const multiRoomCount = 3;
    const usersPerRoom = 35;
    const multiRoomIds: string[] = [];
    for (let r = 0; r < multiRoomCount; r += 1) {
      const host = allUsers[r * usersPerRoom]!;
      const cRes = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${host.accessToken}` },
        payload: {
          title: `MultiRoom Bench ${r + 1}`,
          category: 'friendship',
          visibility: 'PUBLIC',
          maxSpeakers: 6,
          maxParticipants: 50,
        },
      });
      if (cRes.statusCode !== 201) {
        throw new Error(`MultiRoom create failed: ${cRes.body}`);
      }
      multiRoomIds.push((cRes.json() as { room: { id: string } }).room.id);
    }

    const multiWallStart = performance.now();
    await Promise.all(
      multiRoomIds.flatMap((roomId, rIdx) => {
        const slice = allUsers.slice(rIdx * usersPerRoom + 1, (rIdx + 1) * usersPerRoom);
        return slice.map((u, uIdx) =>
          app
            .inject({
              method: 'POST',
              url: `/api/v1/rooms/${roomId}/join`,
              headers: { authorization: `Bearer ${u.accessToken}` },
              payload: {},
            })
            .then(() =>
              app.inject({
                method: 'POST',
                url: `/api/v1/rooms/${roomId}/heartbeat`,
                headers: { authorization: `Bearer ${u.accessToken}` },
                payload: { connectionId: `mr-${rIdx}-${uIdx}` },
              }),
            ),
        );
      }),
    );

    let deliveredCount = 0;
    const busPublisher = createRoomEventBus({ redis: redisProvider, onRoomEvent: () => { } });
    const busReplica = createRoomEventBus({
      redis: redisProvider,
      onRoomEvent: () => {
        deliveredCount += 1;
      },
    });
    const pubSubStart = performance.now();
    for (let rIdx = 0; rIdx < multiRoomIds.length; rIdx += 1) {
      for (let seq = 1; seq <= 20; seq += 1) {
        await busPublisher.publish({
          type: 'participant.online',
          roomId: multiRoomIds[rIdx]!,
          version: seq,
          data: { seq, activeConnectionsCount: seq },
        });
      }
    }
    const pubSubMs = Math.round((performance.now() - pubSubStart) * 100) / 100;
    await busPublisher.close();
    await busReplica.close();
    if (deliveredCount !== multiRoomCount * 20) {
      throw new Error(`Expected ${multiRoomCount * 20} Pub/Sub deliveries, got ${deliveredCount}`);
    }

    for (let rIdx = 0; rIdx < multiRoomIds.length; rIdx += 1) {
      await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${multiRoomIds[rIdx]!}/end`,
        headers: { authorization: `Bearer ${allUsers[rIdx * usersPerRoom]!.accessToken}` },
        payload: {},
      });
    }

    console.log(
      JSON.stringify(
        {
          benchmark: 'room-management-v2-synthetic-local',
          environment: 'embedded-postgres + in-memory-redis + mock-sfu',
          results,
          multiRoomConcurrent: {
            rooms: multiRoomCount,
            totalParticipants: multiRoomCount * usersPerRoom,
            totalMs: Math.round(performance.now() - multiWallStart),
            pubSubEventsPublished: multiRoomCount * 20,
            pubSubEventsDeliveredToReplica: deliveredCount,
            pubSubFanoutMs: pubSubMs,
          },
        },
        null,
        2,
      ),
    );
  } finally {
    await app.close();
    await pool.end();
    await adminPool.end();
    await pg.stop();
    await fs.rm(pgDir, { recursive: true, force: true }).catch(() => { });
  }
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
