import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { DEFAULT_AVATAR_ID, type AuthSessionItem, type UserMe } from '../../types/contracts.js';
import { AppError, mapPgError } from '../../utils/errors.js';
import { type SqlExecutor, query, withTransaction } from '../connection/pool.js';
import { getUserMe } from './users.queries.js';

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function hashOtpCode(code: string, salt: string): string {
  return crypto.createHash('sha256').update(`${salt}:${code}`).digest('hex');
}

export async function enforceOtpRequestLimits(
  db: SqlExecutor,
  input: {
    phoneE164: string;
    cooldownSeconds: number;
    windowMinutes: number;
    maxPerWindow: number;
  },
): Promise<void> {
  const recentRes = await query<{ seconds_since_last: number | null; count_in_window: number }>(
    db,
    `SELECT
       EXTRACT(EPOCH FROM (now() - MAX(created_at)))::INT AS seconds_since_last,
       COUNT(*) FILTER (
         WHERE created_at > now() - ($2::INT * INTERVAL '1 minute')
       )::INT AS count_in_window
     FROM auth_otp_challenges
     WHERE phone_e164 = $1`,
    [input.phoneE164, input.windowMinutes],
  );

  const stats = recentRes.rows[0];
  if (!stats) return;

  if (
    stats.seconds_since_last !== null &&
    stats.seconds_since_last >= 0 &&
    stats.seconds_since_last < input.cooldownSeconds
  ) {
    const retryAfter = input.cooldownSeconds - stats.seconds_since_last;
    throw new AppError(
      429,
      'RESEND_COOLDOWN',
      `Please wait ${retryAfter} seconds before requesting another code.`,
      undefined,
      retryAfter,
    );
  }

  if (stats.count_in_window >= input.maxPerWindow) {
    throw new AppError(
      429,
      'RATE_LIMITED',
      'Too many verification requests for this phone number. Try again later.',
    );
  }
}

export async function createOtpChallenge(
  db: SqlExecutor,
  input: { phoneE164: string; code: string; expiresAt: Date; externalSessionInfo?: string },
): Promise<{ challengeId: string }> {
  const salt = crypto.randomBytes(16).toString('hex');
  const codeHash = input.externalSessionInfo
    ? `firebase:${input.externalSessionInfo}`
    : hashOtpCode(input.code, salt);

  const res = await query<{ id: string }>(
    db,
    `INSERT INTO auth_otp_challenges (phone_e164, code_hash, salt, expires_at)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [input.phoneE164, codeHash, salt, input.expiresAt],
  );
  return { challengeId: res.rows[0]!.id };
}

async function upsertUserAndCreateSession(
  client: PoolClient,
  input: {
    phoneNumber: string;
    refreshToken: string;
    sessionExpiresAt: Date;
    deviceLabel?: string;
  },
): Promise<{ isNewUser: boolean; user: UserMe; sessionId: string }> {
  const existingUserRes = await client.query<{
    id: string;
    status: 'active' | 'suspended' | 'banned';
  }>(`SELECT id, status FROM users WHERE phone_e164 = $1 FOR UPDATE`, [input.phoneNumber]);

  let userId: string;
  let isNewUser = false;

  if (existingUserRes.rows[0]) {
    const existing = existingUserRes.rows[0];
    if (existing.status !== 'active') {
      throw new AppError(403, 'ACCOUNT_RESTRICTED', 'Your account has been suspended.');
    }
    userId = existing.id;
  } else {
    isNewUser = true;
    const createdRes = await client.query<{ id: string }>(
      `INSERT INTO users (phone_e164, profile_completed)
       VALUES ($1, FALSE)
       RETURNING id`,
      [input.phoneNumber],
    );
    userId = createdRes.rows[0]!.id;

    const settingsRes = await client.query<{ welcome_demo_coins: number }>(
      `SELECT welcome_demo_coins FROM platform_settings WHERE id = 1`,
    );
    const welcomeCoins = settingsRes.rows[0]?.welcome_demo_coins ?? 1000;

    await client.query(
      `INSERT INTO user_profiles (user_id, display_name, avatar_id)
       VALUES ($1, $2, $3)`,
      [userId, 'New Member', DEFAULT_AVATAR_ID],
    );

    await client.query(
      `INSERT INTO wallet_accounts (user_id, coin_balance)
       VALUES ($1, $2)`,
      [userId, welcomeCoins],
    );

    if (welcomeCoins > 0) {
      await client.query(
        `INSERT INTO wallet_transactions
          (user_id, entry_type, delta, balance_after, description, reference_id, idempotency_key)
         VALUES ($1, 'welcome_grant', $2, $2, 'Welcome demo coins', $3, $4)`,
        [userId, welcomeCoins, userId, `welcome:${userId}`],
      );
    }
  }

  const sessionRes = await client.query<{ id: string }>(
    `INSERT INTO auth_sessions (user_id, refresh_token_hash, device_label, expires_at)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [userId, sha256Hex(input.refreshToken), input.deviceLabel ?? null, input.sessionExpiresAt],
  );

  const user = await getUserMe(client, userId);
  if (!user) {
    throw new AppError(500, 'USER_LOAD_FAILED', 'Unable to load created account.');
  }

  return { isNewUser, user, sessionId: sessionRes.rows[0]!.id };
}

export async function verifyOtpChallengeAndCreateSession(
  pool: Pool,
  input: {
    phoneNumber: string;
    challengeId: string;
    code: string;
    refreshToken: string;
    sessionExpiresAt: Date;
    deviceLabel?: string;
    verifyExternalSession?: (sessionInfo: string, code: string) => Promise<{ phoneNumber: string }>;
  },
): Promise<{ isNewUser: boolean; user: UserMe; sessionId: string }> {
  try {
    const outcome = await withTransaction<
      | { ok: true; value: { isNewUser: boolean; user: UserMe; sessionId: string } }
      | { ok: false; error: AppError }
    >(pool, async (client) => {
      const challengeRes = await client.query<{
        id: string;
        phone_e164: string;
        code_hash: string;
        salt: string;
        attempt_count: number;
        expires_at: Date;
        consumed_at: Date | null;
      }>(
        `SELECT id, phone_e164, code_hash, salt, attempt_count, expires_at, consumed_at
         FROM auth_otp_challenges
         WHERE id = $1
         FOR UPDATE`,
        [input.challengeId],
      );

      const challenge = challengeRes.rows[0];
      if (!challenge || challenge.phone_e164 !== input.phoneNumber) {
        return {
          ok: false,
          error: new AppError(400, 'INVALID_OTP_CHALLENGE', 'Invalid verification challenge.'),
        };
      }
      if (challenge.consumed_at !== null) {
        return {
          ok: false,
          error: new AppError(
            400,
            'OTP_ALREADY_USED',
            'This verification code has already been used.',
          ),
        };
      }
      if (challenge.expires_at.getTime() < Date.now()) {
        return {
          ok: false,
          error: new AppError(
            400,
            'OTP_EXPIRED',
            'Verification code has expired. Request a new one.',
          ),
        };
      }
      if (challenge.attempt_count >= 5) {
        return {
          ok: false,
          error: new AppError(
            429,
            'OTP_ATTEMPTS_EXCEEDED',
            'Too many incorrect attempts. Request a new verification code.',
          ),
        };
      }

      if (challenge.code_hash.startsWith('firebase:')) {
        if (!input.verifyExternalSession) {
          return {
            ok: false,
            error: new AppError(
              500,
              'AUTH_PROVIDER_MISCONFIGURED',
              'Firebase verifier unavailable.',
            ),
          };
        }
        const sessionInfo = challenge.code_hash.slice('firebase:'.length);
        try {
          const verified = await input.verifyExternalSession(sessionInfo, input.code);
          if (verified.phoneNumber !== challenge.phone_e164) {
            await client.query(
              `UPDATE auth_otp_challenges
               SET attempt_count = LEAST(5, attempt_count + 1)
               WHERE id = $1`,
              [challenge.id],
            );
            return {
              ok: false,
              error: new AppError(401, 'INVALID_OTP_CODE', 'Incorrect verification code.'),
            };
          }
        } catch (err) {
          await client.query(
            `UPDATE auth_otp_challenges
             SET attempt_count = LEAST(5, attempt_count + 1)
             WHERE id = $1`,
            [challenge.id],
          );
          return {
            ok: false,
            error:
              err instanceof AppError
                ? err
                : new AppError(401, 'INVALID_OTP_CODE', 'Incorrect verification code.'),
          };
        }
      } else {
        const candidateHash = hashOtpCode(input.code, challenge.salt);
        const matches = crypto.timingSafeEqual(
          Buffer.from(candidateHash, 'hex'),
          Buffer.from(challenge.code_hash, 'hex'),
        );

        if (!matches) {
          await client.query(
            `UPDATE auth_otp_challenges
             SET attempt_count = LEAST(5, attempt_count + 1)
             WHERE id = $1`,
            [challenge.id],
          );
          return {
            ok: false,
            error: new AppError(401, 'INVALID_OTP_CODE', 'Incorrect verification code.'),
          };
        }
      }

      await client.query(`UPDATE auth_otp_challenges SET consumed_at = now() WHERE id = $1`, [
        challenge.id,
      ]);

      const value = await upsertUserAndCreateSession(client, {
        phoneNumber: input.phoneNumber,
        refreshToken: input.refreshToken,
        sessionExpiresAt: input.sessionExpiresAt,
        deviceLabel: input.deviceLabel,
      });
      return { ok: true, value };
    });

    if (!outcome.ok) throw outcome.error;
    return outcome.value;
  } catch (error) {
    mapPgError(error);
  }
}

export async function verifyFirebasePhoneAndCreateSession(
  pool: Pool,
  input: {
    phoneNumber: string;
    refreshToken: string;
    sessionExpiresAt: Date;
    deviceLabel?: string;
  },
): Promise<{ isNewUser: boolean; user: UserMe; sessionId: string }> {
  try {
    return await withTransaction(pool, (client) => upsertUserAndCreateSession(client, input));
  } catch (error) {
    mapPgError(error);
  }
}

export async function rotateRefreshSession(
  pool: Pool,
  input: {
    currentRefreshToken: string;
    nextRefreshToken: string;
    nextExpiresAt: Date;
  },
): Promise<{ userId: string; sessionId: string }> {
  const outcome = await withTransaction<
    { ok: true; value: { userId: string; sessionId: string } } | { ok: false; error: AppError }
  >(pool, async (client) => {
    const tokenHash = sha256Hex(input.currentRefreshToken);
    const sessionRes = await client.query<{
      id: string;
      user_id: string;
      expires_at: Date;
      revoked_at: Date | null;
      status: 'active' | 'suspended' | 'banned';
    }>(
      `SELECT s.id, s.user_id, s.expires_at, s.revoked_at, u.status
       FROM auth_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.refresh_token_hash = $1
       FOR UPDATE`,
      [tokenHash],
    );

    const session = sessionRes.rows[0];
    if (!session) {
      return { ok: false, error: new AppError(401, 'INVALID_SESSION', 'Session is invalid.') };
    }

    if (session.revoked_at !== null) {
      await client.query(
        `UPDATE auth_sessions SET revoked_at = now()
         WHERE user_id = $1 AND revoked_at IS NULL`,
        [session.user_id],
      );
      return {
        ok: false,
        error: new AppError(401, 'SESSION_REVOKED', 'Session has been revoked.'),
      };
    }

    if (session.expires_at.getTime() < Date.now()) {
      return {
        ok: false,
        error: new AppError(401, 'SESSION_EXPIRED', 'Session expired. Sign in again.'),
      };
    }

    if (session.status !== 'active') {
      return {
        ok: false,
        error: new AppError(403, 'ACCOUNT_RESTRICTED', 'Your account has been suspended.'),
      };
    }

    await client.query(
      `UPDATE auth_sessions
       SET revoked_at = now(), last_used_at = now()
       WHERE id = $1`,
      [session.id],
    );

    const nextSessionRes = await client.query<{ id: string }>(
      `INSERT INTO auth_sessions (user_id, refresh_token_hash, expires_at)
       VALUES ($1, $2, $3)
       RETURNING id`,
      [session.user_id, sha256Hex(input.nextRefreshToken), input.nextExpiresAt],
    );

    return { ok: true, value: { userId: session.user_id, sessionId: nextSessionRes.rows[0]!.id } };
  });

  if (!outcome.ok) throw outcome.error;
  return outcome.value;
}

export async function validateActiveAccessSession(
  db: SqlExecutor,
  userId: string,
  sessionId: string,
): Promise<void> {
  const res = await query<{
    status: 'active' | 'suspended' | 'banned';
    revoked_at: Date | null;
    expires_at: Date;
  }>(
    db,
    `SELECT u.status, s.revoked_at, s.expires_at
     FROM auth_sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.id = $1 AND s.user_id = $2`,
    [sessionId, userId],
  );

  const row = res.rows[0];
  if (!row || row.revoked_at !== null) {
    throw new AppError(401, 'SESSION_REVOKED', 'Session is no longer active.');
  }
  if (row.expires_at.getTime() < Date.now()) {
    throw new AppError(401, 'SESSION_EXPIRED', 'Session has expired.');
  }
  if (row.status !== 'active') {
    throw new AppError(403, 'ACCOUNT_RESTRICTED', 'Your account has been suspended.');
  }
}

export async function revokeRefreshSession(db: SqlExecutor, refreshToken: string): Promise<void> {
  await query(
    db,
    `UPDATE auth_sessions
     SET revoked_at = now()
     WHERE refresh_token_hash = $1 AND revoked_at IS NULL`,
    [sha256Hex(refreshToken)],
  );
}

export async function revokeSessionById(
  db: SqlExecutor,
  userId: string,
  sessionId: string,
): Promise<boolean> {
  const res = await query<{ id: string }>(
    db,
    `UPDATE auth_sessions
     SET revoked_at = now()
     WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
     RETURNING id`,
    [sessionId, userId],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function revokeAllUserSessions(
  db: SqlExecutor,
  userId: string,
  exceptSessionId?: string,
): Promise<number> {
  const res = await query<{ id: string }>(
    db,
    `UPDATE auth_sessions
     SET revoked_at = now()
     WHERE user_id = $1
       AND revoked_at IS NULL
       AND ($2::UUID IS NULL OR id <> $2)
     RETURNING id`,
    [userId, exceptSessionId ?? null],
  );
  return res.rowCount ?? 0;
}

export async function listActiveSessions(
  db: SqlExecutor,
  userId: string,
  currentSessionId: string,
): Promise<AuthSessionItem[]> {
  const res = await query<{
    id: string;
    device_label: string | null;
    created_at: Date;
    last_used_at: Date | null;
    expires_at: Date;
  }>(
    db,
    `SELECT id, device_label, created_at, last_used_at, expires_at
     FROM auth_sessions
     WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
     ORDER BY created_at DESC`,
    [userId],
  );

  return res.rows.map((r) => ({
    id: r.id,
    deviceLabel: r.device_label,
    createdAt: r.created_at.toISOString(),
    lastUsedAt: r.last_used_at ? r.last_used_at.toISOString() : null,
    expiresAt: r.expires_at.toISOString(),
    isCurrent: r.id === currentSessionId,
  }));
}

export async function upsertPushDeviceToken(
  db: SqlExecutor,
  input: {
    userId: string;
    platform: 'android' | 'ios';
    token: string;
    deviceName?: string;
  },
): Promise<void> {
  await query(
    db,
    `INSERT INTO device_push_tokens (user_id, platform, token, device_name, is_active)
     VALUES ($1, $2, $3, $4, TRUE)
     ON CONFLICT (token) DO UPDATE
     SET user_id = EXCLUDED.user_id,
         platform = EXCLUDED.platform,
         device_name = EXCLUDED.device_name,
         is_active = TRUE,
         updated_at = now()`,
    [input.userId, input.platform, input.token, input.deviceName ?? null],
  );
}

export async function deactivatePushDeviceToken(
  db: SqlExecutor,
  userId: string,
  token: string,
): Promise<void> {
  await query(
    db,
    `UPDATE device_push_tokens
     SET is_active = FALSE, updated_at = now()
     WHERE user_id = $1 AND token = $2`,
    [userId, token],
  );
}
