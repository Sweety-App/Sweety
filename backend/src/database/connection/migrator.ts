import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Pool } from 'pg';

const MIGRATION_LOCK_KEY = 42_019_881;

export interface MigrationResult {
  applied: string[];
  alreadyApplied: string[];
}
// dTeAav0kG6kGXjVdef5CxrClOuu2k5up
function getDefaultMigrationsDir(): string {
  const adjacent = path.resolve(__dirname, '../migrations');
  if (fsSync.existsSync(adjacent)) return adjacent;
  return path.resolve(__dirname, '../../../src/database/migrations');
}

export async function runMigrations(
  pool: Pool,
  migrationsDir = getDefaultMigrationsDir(),
): Promise<MigrationResult> {
  const entries = await fs.readdir(migrationsDir, { withFileTypes: true });
  const migrationFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const client = await pool.connect();
  const applied: string[] = [];
  const alreadyApplied: string[] = [];

  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        checksum TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);

    const existingRows = await client.query<{ version: string; checksum: string }>(
      'SELECT version, checksum FROM schema_migrations ORDER BY version ASC',
    );
    const appliedMap = new Map(existingRows.rows.map((row) => [row.version, row.checksum]));

    for (const filename of migrationFiles) {
      const sql = await fs.readFile(path.join(migrationsDir, filename), 'utf8');
      const normalizedSql = sql.replace(/\r\n/g, '\n');
      const checksum = crypto.createHash('sha256').update(sql).digest('hex');
      const lfChecksum = crypto.createHash('sha256').update(normalizedSql).digest('hex');

      const previousChecksum = appliedMap.get(filename);
      if (previousChecksum !== undefined) {
        if (previousChecksum !== checksum && previousChecksum !== lfChecksum) {
          throw new Error(
            `Migration checksum mismatch for ${filename}. Never modify an already-applied migration.`,
          );
        }
        alreadyApplied.push(filename);
        continue;
      }

      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)', [
          filename,
          checksum,
        ]);
        await client.query('COMMIT');
        applied.push(filename);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]).catch(() => { });
    client.release();
  }

  return { applied, alreadyApplied };
}
