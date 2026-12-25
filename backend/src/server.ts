import { buildApp } from './app.js';
import { parseEnv } from './config/env.js';
import {
  checkDbHealth,
  closeDbPool,
  createDbPool,
  verifyInitialDbConnection,
} from './database/connection/pool.js';

async function main(): Promise<void> {
  const env = parseEnv(process.env);
  const pool = createDbPool(env);
  // Check database connectivity safely at startup without crashing HTTP health reporting if down
  await verifyInitialDbConnection(pool, env);

  const app = buildApp({
    env,
    pool,
    checkReadiness: () => checkDbHealth(pool),
  });

  if (env.NODE_ENV !== 'test') {
    void pool
      .query<{
        has_user_follows: boolean;
        has_auth_sessions: boolean;
        has_auth_refresh_tokens: boolean;
        has_auth_session_events: boolean;
      }>(
        `SELECT
           to_regclass('public.user_follows') IS NOT NULL AS has_user_follows,
           to_regclass('public.auth_sessions') IS NOT NULL AS has_auth_sessions,
           to_regclass('public.auth_refresh_tokens') IS NOT NULL AS has_auth_refresh_tokens,
           to_regclass('public.auth_session_events') IS NOT NULL AS has_auth_session_events`,
      )
      .then((res) => {
        const row = res.rows[0];
        if (
          row &&
          (!row.has_user_follows ||
            !row.has_auth_sessions ||
            !row.has_auth_refresh_tokens ||
            !row.has_auth_session_events)
        ) {
          app.log.error(
            {
              module: 'database_schema',
              ...row,
            },
            'Database schema is behind pending migrations. Run "npm run db:migrate:prod" to apply pending SQL migrations safely.',
          );
        }
      })
      .catch(() => { });
  }

  if (!env.REDIS_URL && env.NODE_ENV !== 'test') {
    app.log.warn(
      { module: 'room_management', redisConfigured: false },
      'REDIS_URL is not configured; Redis presence and cross-instance Pub/Sub are disabled.',
    );
  }

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, 'Shutting down API service');
    try {
      await app.close();
      await closeDbPool(pool, env);
      process.exit(0);
    } catch (error) {
      app.log.error({ err: error }, 'Error during shutdown');
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ host: env.HOST, port: env.PORT });
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
