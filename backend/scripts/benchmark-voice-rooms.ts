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

const TIERS = [5, 10, 25, 50, 100, 250] as const;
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
    DATABASE_URL: `postgresql://postgres:postgres_bench_pw@127.0.0.1:${BENCHMARK_PORT}/cadence_bench`,
    JWT_ACCESS_SECRET: 'bench-access-secret-minimum-32-chars!!',
    JWT_REFRESH_SECRET: 'bench-refresh-secret-minimum-32-chars!!',
    OTP_PROVIDER: 'dev',
    LIVEKIT_URL: 'wss://bench.livekit.cloud',
    LIVEKIT_API_KEY: 'bench_livekit_key',
    LIVEKIT_API_SECRET: 'bench_livekit_secret_minimum_32_characters',
  });

  const pgDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cadence-lk-bench-'));
  const pg = new EmbeddedPostgres({
    databaseDir: pgDir,
    user: 'postgres',
    password: 'postgres_bench_pw',
    port: BENCHMARK_PORT,
    persistent: false,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => {},
  });

  await pg.initialise();
  await pg.start();

  const adminPool = new Pool({
    connectionString: `postgresql://postgres:postgres_bench_pw@127.0.0.1:${BENCHMARK_PORT}/postgres`,
  });
  await adminPool.query(`CREATE DATABASE cadence_bench`);
  const pool = new Pool({
    connectionString: `postgresql://postgres:postgres_bench_pw@127.0.0.1:${BENCHMARK_PORT}/cadence_bench`,
    max: 30,
  });

  await runMigrations(pool);
  const baseAdapter = createLiveKitAdapter(env);
  const mockSfuAdapter: LiveKitAdapter = {
    ...baseAdapter,
    ensureRoomCreated: async () => {},
    updateParticipantPermissions: async () => {},
    muteParticipantAudio: async () => {},
    removeParticipant: async () => {},
    deleteRoom: async () => {},
  };

  const app = buildApp({
    env,
    pool,
    checkReadiness: () => checkDbHealth(pool),
    livekitAdapter: mockSfuAdapter,
  });
  await app.ready();

  try {
    const allUsers = await seedUsers(pool, env, 250);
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
          category: 'TECH',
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

      const wallMs = performance.now() - wallBefore;
      const cpuDelta = process.cpuUsage(cpuBefore);
      const mem = process.memoryUsage();

      const joinSuccessCount = 1 + joinStatuses.filter((s) => s === 200).length;
      const tokenSuccessCount = tokenStatuses.filter((s) => s === 200).length;

      joinLatencies.sort((a, b) => a - b);
      tokenLatencies.sort((a, b) => a - b);

      results.push({
        participants: tier,
        joinSuccessRatePct: Math.round((joinSuccessCount / tier) * 10000) / 100,
        tokenSuccessCount,
        joinLatencyP50Ms: percentile(joinLatencies, 50),
        joinLatencyP95Ms: percentile(joinLatencies, 95),
        tokenGenP50Ms: percentile(tokenLatencies, 50),
        tokenGenP95Ms: percentile(tokenLatencies, 95),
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

    console.log(JSON.stringify({ benchmark: 'control-plane-and-token-generation', results }, null, 2));
  } finally {
    await app.close();
    await pool.end();
    await adminPool.end();
    await pg.stop();
    await fs.rm(pgDir, { recursive: true, force: true }).catch(() => {});
  }
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
