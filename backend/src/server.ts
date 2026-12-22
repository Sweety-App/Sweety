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
