import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { type SqlExecutor, query, withTransaction } from '../../database/connection/pool.js';
import { getUserMe } from '../../database/queries/users.queries.js';
import type { UserMe } from '../../types/contracts.js';
import { AppError, mapPgError } from '../../utils/errors.js';

export const AUTH_PROVIDERS = ['password', 'google', 'facebook'] as const;
export type AuthProvider = (typeof AUTH_PROVIDERS)[number];

export const DB_AUTH_PROVIDERS = ['password', 'google', 'facebook', 'legacy_phone'] as const;
export type DbAuthProvider = (typeof DB_AUTH_PROVIDERS)[number];

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('Enter a valid email address.')
  .max(254, 'Email address cannot exceed 254 characters.');

export const firebaseAuthSchema = z
  .object({
    idToken: z.string().trim().min(20, 'Valid Firebase ID token is required.'),
    deviceLabel: z.string().trim().max(80).optional(),
  })
  .strict();

export const refreshSessionSchema = z
  .object({
    refreshToken: z.string().min(16, 'Refresh token is required.'),
  })
  .strict();

export const logoutSchema = z
  .object({
    refreshToken: z.string().min(16).optional(),
  })
  .strict();

export interface AuthSessionItem {
  id: string;
  deviceLabel: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string;
  isCurrent: boolean;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  isNewUser: boolean;
  user: UserMe;
}

export interface VerifiedFirebaseIdentity {
  firebaseUid: string;
  email: string | null;
  emailVerified: boolean;
  provider: AuthProvider;
  displayName?: string | null;
  photoUrl?: string | null;
}

const DEFAULT_AVATAR_ID = 'avatar_01';

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function sanitizeDisplayName(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/\s+/g, ' ').slice(0, 40);
  return trimmed.length >= 2 ? trimmed : null;
}

function sanitizePhotoUrl(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^https?:\/\/\S+$/i.test(trimmed)) return null;
  return trimmed.slice(0, 512);
}

/**
 * Authoritatively creates or synchronizes the PostgreSQL backup/application user record
 * using a server-verified Firebase Authentication identity and issues an application session.
 */
export async function syncFirebaseUserAndCreateSession(
  pool: Pool,
  input: {
    identity: VerifiedFirebaseIdentity;
    refreshToken: string;
    sessionExpiresAt: Date;
    deviceLabel?: string;
  },
): Promise<{ isNewUser: boolean; user: UserMe; sessionId: string }> {
  const { identity } = input;
  const normalizedEmail = identity.email ? identity.email.trim().toLowerCase() : null;

  if (identity.provider === 'password') {
    if (!normalizedEmail) {
      throw new AppError(401, 'INVALID_FIREBASE_TOKEN', 'Verified account email is missing.');
    }
    if (!identity.emailVerified) {
      throw new AppError(
        403,
        'EMAIL_NOT_VERIFIED',
        'Please verify your email address via the verification email before continuing.',
      );
    }
  }

  const sanitizedName = sanitizeDisplayName(identity.displayName);
  const sanitizedPhoto = sanitizePhotoUrl(identity.photoUrl);

  try {
    return await withTransaction(pool, async (client: PoolClient) => {
      const uidRes = await client.query<{
        id: string;
        status: 'active' | 'suspended' | 'banned';
        email: string | null;
        email_verified: boolean;
        profile_completed: boolean;
      }>(
        `SELECT id, status, email, email_verified, profile_completed
         FROM users
         WHERE firebase_uid = $1
         FOR UPDATE`,
        [identity.firebaseUid],
      );

      let userId: string;
      let isNewUser = false;

      if (uidRes.rows[0]) {
        const existing = uidRes.rows[0];
        if (existing.status !== 'active') {
          throw new AppError(403, 'ACCOUNT_RESTRICTED', 'Your account has been suspended.');
        }
        userId = existing.id;

        if (normalizedEmail && normalizedEmail !== existing.email?.toLowerCase()) {
          const emailCollision = await client.query<{ id: string }>(
            `SELECT id FROM users WHERE lower(email) = lower($1) AND id <> $2`,
            [normalizedEmail, userId],
          );
          if (emailCollision.rows[0]) {
            throw new AppError(
              409,
              'ACCOUNT_PROVIDER_CONFLICT',
              'Another account already uses this email address.',
            );
          }
        }

        await client.query(
          `UPDATE users
           SET email = COALESCE($2, email),
               email_verified = CASE WHEN $3 THEN TRUE ELSE email_verified END,
               auth_provider = $4,
               last_login_at = now(),
               updated_at = now()
           WHERE id = $1`,
          [userId, normalizedEmail, identity.emailVerified, identity.provider],
        );

        await client.query(
          `UPDATE user_profiles
           SET profile_photo_url = COALESCE($2, profile_photo_url),
               display_name = CASE
                 WHEN $3::TEXT IS NOT NULL AND display_name = 'New Member' THEN $3::TEXT
                 ELSE display_name
               END,
               updated_at = now()
           WHERE user_id = $1`,
          [userId, sanitizedPhoto, !existing.profile_completed ? sanitizedName : null],
        );
      } else {
        if (normalizedEmail) {
          const existingByEmailRes = await client.query<{
            id: string;
            firebase_uid: string | null;
            auth_provider: DbAuthProvider;
          }>(
            `SELECT id, firebase_uid, auth_provider
             FROM users
             WHERE lower(email) = lower($1)
             FOR UPDATE`,
            [normalizedEmail],
          );

          const emailOwner = existingByEmailRes.rows[0];
          if (emailOwner) {
            if (!emailOwner.firebase_uid) {
              throw new AppError(
                409,
                'ACCOUNT_RECOVERY_REQUIRED',
                'An existing profile matches this email and requires administrator identity relinking.',
              );
            }
            throw new AppError(
              409,
              'ACCOUNT_PROVIDER_CONFLICT',
              'An account with this email already exists under another sign-in provider. Sign in with your original method.',
            );
          }
        }

        isNewUser = true;
        const createdRes = await client.query<{ id: string }>(
          `INSERT INTO users
             (firebase_uid, email, email_verified, auth_provider, profile_completed, last_login_at)
           VALUES ($1, $2, $3, $4, FALSE, now())
           RETURNING id`,
          [identity.firebaseUid, normalizedEmail, identity.emailVerified, identity.provider],
        );
        userId = createdRes.rows[0]!.id;

        const settingsRes = await client.query<{ welcome_demo_coins: number }>(
          `SELECT welcome_demo_coins FROM platform_settings WHERE id = 1`,
        );
        const welcomeCoins = settingsRes.rows[0]?.welcome_demo_coins ?? 1000;

        await client.query(
          `INSERT INTO user_profiles (user_id, display_name, avatar_id, profile_photo_url)
           VALUES ($1, $2, $3, $4)`,
          [userId, sanitizedName ?? 'New Member', DEFAULT_AVATAR_ID, sanitizedPhoto],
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
        throw new AppError(500, 'USER_LOAD_FAILED', 'Unable to load synchronized user account.');
      }

      return { isNewUser, user, sessionId: sessionRes.rows[0]!.id };
    });
  } catch (error) {
    mapPgError(error, {
      uq_users_firebase_uid: {
        message: 'This Firebase account is already registered.',
      },
      uq_users_email_lower: {
        message: 'An account with this email already exists.',
      },
    });
  }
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

export async function revokeAllUserSessions(db: SqlExecutor, userId: string): Promise<number> {
  const res = await query<{ id: string }>(
    db,
    `UPDATE auth_sessions
     SET revoked_at = now()
     WHERE user_id = $1 AND revoked_at IS NULL
     RETURNING id`,
    [userId],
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
