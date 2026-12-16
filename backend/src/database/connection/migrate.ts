import { parseEnv } from '../../config/env.js';
import { runMigrations } from './migrator.js';
import { createDbPool } from './pool.js';

async function main(): Promise<void> {
  const env = parseEnv(process.env);
  const pool = createDbPool(env);
  try {
    const result = await runMigrations(pool);
    console.log(
      JSON.stringify({
        event: 'migrations_completed',
        applied: result.applied,
        alreadyApplied: result.alreadyApplied,
      }),
    );
  } finally {
    await pool.end();
  }
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
