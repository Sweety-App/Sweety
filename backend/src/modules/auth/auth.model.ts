import crypto from 'node:crypto';
import { type App, cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { type SqlExecutor, query, withTransaction } from '../../database/connection/pool.js';
import { getUserMe } from '../../database/queries/users.queries.js';
import type { UserMe } from '../../types/contracts.js';
import { AppError, mapPgError } from '../../utils/errors.js';

export type FirebaseTokenVerifier = (idToken: string) => Promise<VerifiedFirebaseIdentity>;

export const AUTH_PROVIDERS = ['password', 'google'] as const;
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

function mapFirebaseSignInProvider(rawProvider: unknown): AuthProvider {
  if (typeof rawProvider !== 'string' || !rawProvider.trim()) {
    throw new AppError(
      401,
      'MISSING_AUTH_PROVIDER',
      'Firebase token is missing sign-in provider information.',
    );
  }
  if (rawProvider === 'password') return 'password';
  if (rawProvider === 'google.com') return 'google';
  throw new AppError(
    401,
    'UNSUPPORTED_AUTH_PROVIDER',
    'Only Email/Password and Google Sign-In are supported.',
  );
}

function getOrInitializeFirebaseAdminApp(env: AppEnv): App {
  if (!env.FIREBASE_PROJECT_ID) {
    throw new AppError(
      503,
      'FIREBASE_NOT_CONFIGURED',
      'Firebase authentication is not configured on the server.',
    );
  }

  const appName = `tweo-firebase-admin:${env.FIREBASE_PROJECT_ID}`;
  const existing = getApps().find((app) => app.name === appName);
  if (existing) return existing;

  const hasServiceAccount = Boolean(env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY);
  return initializeApp(
    hasServiceAccount
      ? {
        projectId: env.FIREBASE_PROJECT_ID,
        credential: cert({
          projectId: env.FIREBASE_PROJECT_ID,
          clientEmail: env.FIREBASE_CLIENT_EMAIL!,
          privateKey: env.FIREBASE_PRIVATE_KEY!.replace(/\\n/g, '\n'),
        }),
      }
      : {
        projectId: env.FIREBASE_PROJECT_ID,
      },
    appName,
  );
}

/**
 * Verifies a Firebase ID token signature, expiry, issuer, audience, and revocation status
 * through Firebase Admin SDK and validates its provider claim.
 */
// export async function verifyFirebaseIdTokenWithAdmin(
//   idToken: string,
//   env: AppEnv,
// ): Promise<VerifiedFirebaseIdentity> {
//   const adminApp = getOrInitializeFirebaseAdminApp(env);
//   try {
//     const decoded = await getAuth(adminApp).verifyIdToken(idToken, true);
//     const provider = mapFirebaseSignInProvider(decoded.firebase?.sign_in_provider);

//     if (!decoded.uid) {
//       throw new AppError(401, 'INVALID_FIREBASE_TOKEN', 'Firebase token missing subject UID.');
//     }

//     return {
//       firebaseUid: decoded.uid,
//       email: typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : null,
//       emailVerified: Boolean(decoded.email_verified),
//       provider,
//       displayName: typeof decoded.name === 'string' ? decoded.name : null,
//       photoUrl: typeof decoded.picture === 'string' ? decoded.picture : null,
//     };
//   } catch (error) {
//     if (error instanceof AppError) throw error;
//     const errCode =
//       typeof error === 'object' && error !== null && 'code' in error
//         ? String((error as { code?: unknown }).code ?? '')
//         : '';
//     if (errCode === 'auth/id-token-expired') {
//       throw new AppError(401, 'TOKEN_EXPIRED', 'Firebase session token has expired.');
//     }
//     if (errCode === 'auth/id-token-revoked') {
//       throw new AppError(401, 'SESSION_REVOKED', 'Firebase session has been revoked.');
//     }
//     throw new AppError(401, 'INVALID_FIREBASE_TOKEN', 'Invalid or expired Firebase ID token.');
//   }
// }


export async function verifyFirebaseIdTokenWithAdmin(
  idToken: string,
  env: AppEnv,
): Promise<VerifiedFirebaseIdentity> {
  const adminApp = getOrInitializeFirebaseAdminApp(env);

  try {
    const decoded = await getAuth(adminApp).verifyIdToken(idToken, true);

    const provider = mapFirebaseSignInProvider(
      decoded.firebase?.sign_in_provider,
    );

    if (!decoded.uid) {
      throw new AppError(
        401,
        'INVALID_FIREBASE_TOKEN',
        'Firebase token missing subject UID.',
      );
    }

    return {
      firebaseUid: decoded.uid,
      email:
        typeof decoded.email === 'string'
          ? decoded.email.trim().toLowerCase()
          : null,
      emailVerified: Boolean(decoded.email_verified),
      provider,
      displayName: typeof decoded.name === 'string' ? decoded.name : null,
      photoUrl: typeof decoded.picture === 'string' ? decoded.picture : null,
    };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }

    const errCode =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code ?? '')
        : 'unknown';

    const errMessage =
      error instanceof Error ? error.message : 'Unknown Firebase error';

    // Safe diagnostic logging. Never log the actual ID token.
    console.error('[Firebase Admin] ID token verification failed:', {
      code: errCode,
      message: errMessage,
    });

    if (errCode === 'auth/id-token-expired') {
      throw new AppError(
        401,
        'TOKEN_EXPIRED',
        'Firebase session token has expired.',
      );
    }

    if (errCode === 'auth/id-token-revoked') {
      throw new AppError(
        401,
        'SESSION_REVOKED',
        'Firebase session has been revoked.',
      );
    }

    if (errCode === 'auth/argument-error') {
      throw new AppError(
        401,
        'INVALID_FIREBASE_TOKEN',
        'Firebase ID token is malformed.',
      );
    }

    throw new AppError(
      401,
      'INVALID_FIREBASE_TOKEN',
      'Invalid or expired Firebase ID token.',
    );
  }
}


async function syncOrCreateFirebaseUserInTx(
  client: PoolClient,
  identity: VerifiedFirebaseIdentity,
): Promise<{ isNewUser: boolean; user: UserMe }> {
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
          (user_id, entry_type, status, delta, balance_before, balance_after, description, reference_id, idempotency_key, actor_user_id, metadata)
         VALUES ($1, 'welcome_grant', 'completed', $2, 0, $2, 'Welcome demo coins', $3, $4, $1, '{"source":"onboarding"}'::jsonb)`,
        [userId, welcomeCoins, userId, `welcome:${userId}`],
      );
    }
  }

  const user = await getUserMe(client, userId);
  if (!user) {
    throw new AppError(500, 'USER_LOAD_FAILED', 'Unable to load synchronized user account.');
  }

  return { isNewUser, user };
}

/**
 * Resolves or provisions the corresponding PostgreSQL user for a Firebase-verified request
 * without issuing duplicate `auth_sessions` records on every API request.
 */
export async function resolveOrSyncFirebaseUser(
  pool: Pool,
  identity: VerifiedFirebaseIdentity,
): Promise<{ isNewUser: boolean; user: UserMe }> {
  try {
    return await withTransaction(pool, (client) => syncOrCreateFirebaseUserInTx(client, identity));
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
  try {
    return await withTransaction(pool, async (client: PoolClient) => {
      const { isNewUser, user } = await syncOrCreateFirebaseUserInTx(client, input.identity);
      const sessionRes = await client.query<{ id: string }>(
        `INSERT INTO auth_sessions (user_id, refresh_token_hash, device_label, expires_at)
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [
          user.id,
          sha256Hex(input.refreshToken),
          input.deviceLabel ?? null,
          input.sessionExpiresAt,
        ],
      );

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

/**
 * Deactivates and scrubs PII from a deleted account while retaining wallet ledger integrity.
 */
export async function deleteUserAccount(pool: Pool, userId: string): Promise<void> {
  await withTransaction(pool, async (client) => {
    const existingRes = await client.query<{ id: string }>(
      `SELECT id FROM users WHERE id = $1 FOR UPDATE`,
      [userId],
    );
    if (!existingRes.rows[0]) {
      throw new AppError(404, 'USER_NOT_FOUND', 'User account not found.');
    }

    await client.query(
      `UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );
    await client.query(
      `UPDATE device_push_tokens SET is_active = FALSE, updated_at = now() WHERE user_id = $1`,
      [userId],
    );
    await client.query(
      `UPDATE rooms
       SET status = 'ended', ended_at = now(), updated_at = now()
       WHERE host_user_id = $1 AND status IN ('created', 'live')`,
      [userId],
    );
    const affectedRooms = await client.query<{ room_id: string }>(
      `UPDATE room_participants
       SET left_at = now(),
           status = 'left',
           seat_index = NULL,
           pending_expires_at = NULL,
           disconnected_at = NULL,
           reconnect_grace_expires_at = NULL,
           updated_at = now()
       WHERE user_id = $1 AND left_at IS NULL
       RETURNING room_id`,
      [userId],
    );
    await client.query(`DELETE FROM room_speaker_requests WHERE user_id = $1`, [userId]);
    for (const roomId of [...new Set(affectedRooms.rows.map((r) => r.room_id))]) {
      await client.query(
        `UPDATE rooms
         SET cached_participant_count = (
               SELECT COUNT(*)::INT FROM room_participants rp
               WHERE rp.room_id = $1 AND rp.left_at IS NULL AND rp.status IN ('pending', 'joined')
             ),
             version = version + 1,
             updated_at = now()
         WHERE id = $1`,
        [roomId],
      );
    }
    await client.query(
      `DELETE FROM friend_requests WHERE sender_user_id = $1 OR receiver_user_id = $1`,
      [userId],
    );
    await client.query(
      `DELETE FROM friendships WHERE user_low_id = $1 OR user_high_id = $1`,
      [userId],
    );
    await client.query(
      `UPDATE user_profiles
       SET display_name = 'Deleted User',
           bio = '',
           profile_photo_url = NULL,
           show_active_status = FALSE,
           updated_at = now()
       WHERE user_id = $1`,
      [userId],
    );
    await client.query(
      `UPDATE users
       SET status = 'suspended',
           firebase_uid = NULL,
           email = NULL,
           email_verified = FALSE,
           username = NULL,
           profile_completed = FALSE,
           updated_at = now()
       WHERE id = $1`,
      [userId],
    );
  });
}

export async function validateActiveAccessSession(
  db: SqlExecutor,
  userId: string,
  sessionId: string,
): Promise<{ role: 'user' | 'moderator' | 'admin' }> {
  const res = await query<{
    status: 'active' | 'suspended' | 'banned';
    role: 'user' | 'moderator' | 'admin';
    revoked_at: Date | null;
    expires_at: Date;
  }>(
    db,
    `SELECT u.status, u.role, s.revoked_at, s.expires_at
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
  return { role: row.role ?? 'user' };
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
