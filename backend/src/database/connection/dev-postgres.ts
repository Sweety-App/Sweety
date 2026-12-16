import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { Pool } from 'pg';
import { runMigrations } from './migrator.js';

const PG_PORT = 5432;
const PG_SUPER_USER = 'postgres';
const PG_SUPER_PASS = 'postgres_dev_super';
const APP_USER = 'cadence';
const APP_PASS = 'cadence_dev_password';
const APP_DB = 'cadence';

async function exists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  const dataDir = path.resolve(process.cwd(), '.pgdata');
  const isInitialized = await exists(path.join(dataDir, 'PG_VERSION'));

  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: PG_SUPER_USER,
    password: PG_SUPER_PASS,
    port: PG_PORT,
    persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: (msg) => {
      if (process.env.DEBUG_PG === '1') console.log(msg);
    },
  });

  if (!isInitialized) {
    // console.log(`[db:dev] Initializing local PostgreSQL 17 cluster in ${dataDir}...`);
    await pg.initialise();
  }

  // console.log(`[db:dev] Starting PostgreSQL on 127.0.0.1:${PG_PORT}...`);
  await pg.start();

  const superPool = new Pool({
    connectionString: `postgresql://${PG_SUPER_USER}:${PG_SUPER_PASS}@127.0.0.1:${PG_PORT}/postgres`,
  });

  try {
    const roleRes = await superPool.query<{ exists: boolean }>(
      `SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname = $1) AS exists`,
      [APP_USER],
    );
    if (!roleRes.rows[0]?.exists) {
      await superPool.query(`CREATE ROLE ${APP_USER} WITH LOGIN PASSWORD '${APP_PASS}' CREATEDB`);
    }

    const dbRes = await superPool.query<{ exists: boolean }>(
      `SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname = $1) AS exists`,
      [APP_DB],
    );
    if (!dbRes.rows[0]?.exists) {
      await superPool.query(`CREATE DATABASE ${APP_DB} OWNER ${APP_USER}`);
    }
  } finally {
    await superPool.end();
  }

  const appPool = new Pool({
    connectionString: `postgresql://${APP_USER}:${APP_PASS}@127.0.0.1:${PG_PORT}/${APP_DB}`,
  });

  try {
    const migResult = await runMigrations(appPool);
    if (migResult.applied.length > 0) {
      // console.log(`[db:dev] Applied migrations: ${migResult.applied.join(', ')}`);
    } else {
      console.log(
        `[db:dev] Schema up to date (${migResult.alreadyApplied.length} migrations applied).`,
      );
    }
  } finally {
    await appPool.end();
  }

  console.log(
    `[db:dev] Ready! PostgreSQL listening at postgresql://${APP_USER}:${APP_PASS}@localhost:${PG_PORT}/${APP_DB}`,
  );
  console.log('[db:dev] Keep this terminal open while running the API. Press Ctrl+C to stop.');

  if (process.env.DB_DEV_INIT_ONLY === '1') {
    await pg.stop();
    return;
  }

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    // console.log('\n[db:dev] Stopping PostgreSQL...');
    await pg.stop();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  // Keep process alive cleanly until Ctrl+C
  setInterval(() => {
    crypto.randomBytes(0);
  }, 60_000);
}

main().catch((err) => {
  console.error('[db:dev] Failed:', err);
  process.exit(1);
});
