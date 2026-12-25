import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { AppError, isPgError } from '../../utils/errors.js';

export type SqlExecutor = Pool | PoolClient;

export interface TransactionOptions {
  isolationLevel?: 'READ COMMITTED' | 'SERIALIZABLE';
  maxRetries?: number;
}

export interface DbHealthResult {
  ok: boolean;
  latencyMs: number;
}

export interface KeysetCursor {
  ts: string;
  id: string;
  count?: number;
}

const cursorSchema = z.object({
  ts: z.string().datetime({ offset: true }),
  id: z.string().uuid(),
  count: z.number().int().min(0).optional(),
});

function sanitizeDbErrorSummary(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    const label = typeof code === 'string' && code ? `${error.name} (${code})` : error.name;
    // Strip any embedded connection URI / credentials just in case driver includes them
    const safeMsg = error.message
      .replace(/postgres(?:ql)?:\/\/[^\s]+/gi, '[REDACTED_DB_URI]')
      .replace(/password=[^\s&]+/gi, 'password=[REDACTED]');
    return `${label}: ${safeMsg}`;
  }
  return 'Unknown database error';
}

export function logDatabaseDiagnostic(
  event:
    | 'Connection initialization started'
    | 'Connection successful'
    | 'Connection failed'
    | 'Query execution failed'
    | 'Connection closed',
  details?: string,
  nodeEnv = process.env.NODE_ENV,
): void {
  if (nodeEnv === 'test') return;
  const line = details ? `[DATABASE]\n${event}\nDetails: ${details}` : `[DATABASE]\n${event}`;
  if (event === 'Connection failed' || event === 'Query execution failed') {
    console.error(line);
  } else {
    console.info(line);
  }
}

export function createDbPool(env: AppEnv): Pool {
  logDatabaseDiagnostic('Connection initialization started', undefined, env.NODE_ENV);

  const pool = new Pool({
    connectionString: env.DATABASE_URL,
    max: env.NODE_ENV === 'production' ? 20 : 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: env.NODE_ENV === 'test' ? 5_000 : 15_000,
    statement_timeout: 15_000,
    query_timeout: 15_000,
  });

  pool.on('error', (err) => {
    logDatabaseDiagnostic('Connection failed', sanitizeDbErrorSummary(err), env.NODE_ENV);
  });

  return pool;
}

export async function verifyInitialDbConnection(pool: Pool, env: AppEnv): Promise<boolean> {
  try {
    const res = await pool.query<{ ok: number }>('SELECT 1 AS ok');
    const ok = res.rows[0]?.ok === 1;
    if (ok) {
      logDatabaseDiagnostic('Connection successful', undefined, env.NODE_ENV);
    } else {
      logDatabaseDiagnostic(
        'Connection failed',
        'Probe query returned unexpected result',
        env.NODE_ENV,
      );
    }
    return ok;
  } catch (error) {
    logDatabaseDiagnostic('Connection failed', sanitizeDbErrorSummary(error), env.NODE_ENV);
    return false;
  }
}

export async function closeDbPool(pool: Pool, env?: AppEnv): Promise<void> {
  await pool.end();
  logDatabaseDiagnostic('Connection closed', undefined, env?.NODE_ENV);
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  db: SqlExecutor,
  sql: string,
  params: readonly unknown[] = [],
): Promise<QueryResult<T>> {
  try {
    return await db.query<T>(sql, [...params]);
  } catch (error) {
    logDatabaseDiagnostic('Query execution failed', sanitizeDbErrorSummary(error));
    throw error;
  }
}

export async function withTransaction<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>,
  options: TransactionOptions = {},
): Promise<T> {
  const isolation = options.isolationLevel ?? 'READ COMMITTED';
  const maxRetries = options.maxRetries ?? (isolation === 'SERIALIZABLE' ? 2 : 0);

  let attempt = 0;
  while (true) {
    let client: PoolClient;
    try {
      client = await pool.connect();
    } catch (error) {
      logDatabaseDiagnostic('Connection failed', sanitizeDbErrorSummary(error));
      throw error;
    }

    try {
      await client.query(`BEGIN ISOLATION LEVEL ${isolation}`);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      const isTransientConflict = isPgError(error, '40001') || isPgError(error, '40P01');
      if (isTransientConflict && attempt < maxRetries) {
        attempt += 1;
        continue;
      }
      logDatabaseDiagnostic('Query execution failed', sanitizeDbErrorSummary(error));
      throw error;
    } finally {
      client.release();
    }
  }
}

export async function checkDbHealth(pool: Pool): Promise<DbHealthResult> {
  const start = performance.now();
  try {
    const res = await pool.query<{ ok: number }>('SELECT 1 AS ok');
    const latencyMs = Math.round((performance.now() - start) * 100) / 100;
    return {
      ok: res.rows[0]?.ok === 1,
      latencyMs,
    };
  } catch (error) {
    logDatabaseDiagnostic('Query execution failed', sanitizeDbErrorSummary(error));
    const latencyMs = Math.round((performance.now() - start) * 100) / 100;
    return { ok: false, latencyMs };
  }
}

export function encodeCursor(cursor: KeysetCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

export function decodeCursor(raw?: string | null): KeysetCursor | null {
  if (!raw) return null;
  try {
    const json = Buffer.from(raw, 'base64url').toString('utf8');
    const parsed = cursorSchema.safeParse(JSON.parse(json));
    if (!parsed.success) {
      throw new AppError(400, 'INVALID_CURSOR', 'Invalid pagination cursor.');
    }
    return parsed.data;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(400, 'INVALID_CURSOR', 'Invalid pagination cursor.');
  }
}

export function clampPageLimit(limit: number | undefined, defaultLimit: number, maxLimit: number): number {
  return Math.min(Math.max(limit ?? defaultLimit, 1), maxLimit);
}

export function escapeLikePattern(raw: string): string {
  return raw.trim().replace(/[\\%_]/g, '\\$&');
}

export async function lockUserPair(
  client: PoolClient,
  userA: string,
  userB: string,
): Promise<[string, string]> {
  const [low, high] = userA < userB ? [userA, userB] : [userB, userA];
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`, [low, high]);
  return [low, high];
}
