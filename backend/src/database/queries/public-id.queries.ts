import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import { AppError } from '../../utils/errors.js';

const PROFILE_STRIDE = 73129; // gcd(73129, 100000) = 1
const PROFILE_CAPACITY = 100_000;

const SPACE_STRIDE = 613; // gcd(613, 1000) = 1
const SPACE_CAPACITY = 1_000;

/**
 * Atomically allocates a unique permanent 9-digit public Profile ID:
 *   `YY + HH + UUUUU` (strictly UTC, zero silent wrap-around on suffix exhaustion).
 */
export async function allocatePublicProfileIdTx(
  client: PoolClient,
  capturedUtc?: Date,
): Promise<string> {
  const tsRes = await client.query<{ bucket: string }>(
    `SELECT to_char(COALESCE($1::timestamptz, now()) AT TIME ZONE 'UTC', 'YYHH24') AS bucket`,
    [capturedUtc ? capturedUtc.toISOString() : null],
  );
  const bucket = tsRes.rows[0]!.bucket;
  const initialSeed = crypto.randomInt(0, PROFILE_CAPACITY);

  await client.query(
    `INSERT INTO public_id_allocators (scope, bucket_key, next_seq, stride, seed)
     VALUES ('profile', $1, 0, $2, $3)
     ON CONFLICT (scope, bucket_key) DO NOTHING`,
    [bucket, PROFILE_STRIDE, initialSeed],
  );

  for (let attempts = 0; attempts < PROFILE_CAPACITY; attempts += 1) {
    const seqRes = await client.query<{ seq: number; stride: number; seed: number }>(
      `UPDATE public_id_allocators
       SET next_seq = next_seq + 1
       WHERE scope = 'profile' AND bucket_key = $1
       RETURNING (next_seq - 1) AS seq, stride, seed`,
      [bucket],
    );
    const row = seqRes.rows[0]!;
    if (row.seq >= PROFILE_CAPACITY) {
      throw new AppError(
        503,
        'PROFILE_ID_CAPACITY_EXHAUSTED',
        `Public Profile ID suffix capacity (${PROFILE_CAPACITY}) exhausted for UTC hour bucket ${bucket}.`,
      );
    }

    const suffixNum = (row.seq * row.stride + row.seed) % PROFILE_CAPACITY;
    const candidate = `${bucket}${String(suffixNum).padStart(5, '0')}`;

    const collisionRes = await client.query<{ exists: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM users WHERE public_profile_id = $1) AS exists`,
      [candidate],
    );
    if (!collisionRes.rows[0]?.exists) {
      return candidate;
    }
  }

  throw new AppError(
    503,
    'PROFILE_ID_CAPACITY_EXHAUSTED',
    `Public Profile ID suffix capacity (${PROFILE_CAPACITY}) exhausted for UTC hour bucket ${bucket}.`,
  );
}

/**
 * Atomically allocates a unique permanent 9-digit public Space ID:
 *   `28 + OO + MM + UUU` (UTC, where `OO` = last two digits of owner's authoritative Profile ID).
 * Fails loudly when all 1,000 combinations for the owner/minute bucket are exhausted.
 */
export async function allocatePublicSpaceIdTx(
  client: PoolClient,
  ownerUserId: string,
  capturedUtc?: Date,
): Promise<string> {
  const ownerRes = await client.query<{ public_profile_id: string | null }>(
    `SELECT public_profile_id FROM users WHERE id = $1 FOR UPDATE`,
    [ownerUserId],
  );
  const owner = ownerRes.rows[0];
  if (!owner) {
    throw new AppError(404, 'USER_NOT_FOUND', 'Space owner user not found.');
  }

  let ownerPublicProfileId = owner.public_profile_id;
  if (!ownerPublicProfileId) {
    ownerPublicProfileId = await allocatePublicProfileIdTx(client, capturedUtc);
    await client.query(`UPDATE users SET public_profile_id = $2 WHERE id = $1`, [
      ownerUserId,
      ownerPublicProfileId,
    ]);
  }

  const tsRes = await client.query<{ mm: string }>(
    `SELECT to_char(COALESCE($1::timestamptz, now()) AT TIME ZONE 'UTC', 'MI') AS mm`,
    [capturedUtc ? capturedUtc.toISOString() : null],
  );
  const oo = ownerPublicProfileId.slice(-2);
  const mm = tsRes.rows[0]!.mm;
  const bucket = `28${oo}${mm}`;
  const initialSeed = crypto.randomInt(0, SPACE_CAPACITY);

  await client.query(
    `INSERT INTO public_id_allocators (scope, bucket_key, next_seq, stride, seed)
     VALUES ('space', $1, 0, $2, $3)
     ON CONFLICT (scope, bucket_key) DO NOTHING`,
    [bucket, SPACE_STRIDE, initialSeed],
  );

  for (let attempts = 0; attempts < SPACE_CAPACITY; attempts += 1) {
    const seqRes = await client.query<{ seq: number; stride: number; seed: number }>(
      `UPDATE public_id_allocators
       SET next_seq = next_seq + 1
       WHERE scope = 'space' AND bucket_key = $1
       RETURNING (next_seq - 1) AS seq, stride, seed`,
      [bucket],
    );
    const row = seqRes.rows[0]!;
    if (row.seq >= SPACE_CAPACITY) {
      throw new AppError(
        409,
        'SPACE_ID_CAPACITY_EXHAUSTED',
        `Space ID capacity (${SPACE_CAPACITY}) exhausted for prefix ${bucket}. Retry in the next minute.`,
      );
    }

    const suffixNum = (row.seq * row.stride + row.seed) % SPACE_CAPACITY;
    const candidate = `${bucket}${String(suffixNum).padStart(3, '0')}`;

    const collisionRes = await client.query<{ exists: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM spaces WHERE public_space_id = $1) AS exists`,
      [candidate],
    );
    if (!collisionRes.rows[0]?.exists) {
      return candidate;
    }
  }

  throw new AppError(
    409,
    'SPACE_ID_CAPACITY_EXHAUSTED',
    `Space ID capacity (${SPACE_CAPACITY}) exhausted for prefix ${bucket}. Retry in the next minute.`,
  );
}
