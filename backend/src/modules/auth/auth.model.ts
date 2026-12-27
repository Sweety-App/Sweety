import crypto from 'node:crypto';
import { type App, cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { DatabaseError, type Pool, type PoolClient } from 'pg';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { type SqlExecutor, query, withTransaction } from '../../database/connection/pool.js';
import { getAuthUserCore, getUserFollowCounts } from '../../database/queries/users.queries.js';
import { allocatePublicProfileIdTx } from '../../database/queries/public-id.queries.js';
import type { RedisProvider } from '../../providers/redis.provider.js';
import type { UserMe } from '../../types/contracts.js';
import { AppError, mapPgError } from '../../utils/errors.js';

export type FirebaseTokenVerifier = (idToken: string) => Promise<VerifiedFirebaseIdentity>;

export const AUTH_PROVIDERS = ['password', 'google'] as const;
export type AuthProvider = (typeof AUTH_PROVIDERS)[number];

export const DB_AUTH_PROVIDERS = ['password', 'google', 'facebook', 'legacy_phone'] as const;
export type DbAuthProvider = (typeof DB_AUTH_PROVIDERS)[number];

export const DEVICE_PLATFORMS = ['android', 'ios', 'web', 'unknown'] as const;
export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number];

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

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
    deviceId: z.string().trim().min(2).max(128).optional(),
    deviceName: z.string().trim().min(1).max(80).optional(),
    platform: z.enum(DEVICE_PLATFORMS).optional(),
    installId: z.string().trim().min(2).max(128).optional(),
  })
  .strict();

export const refreshSessionSchema = z
  .object({
    refreshToken: z.string().min(16, 'Refresh token is required.'),
    deviceId: z.string().trim().min(2).max(128).optional(),
    deviceName: z.string().trim().min(1).max(80).optional(),
    platform: z.enum(DEVICE_PLATFORMS).optional(),
    installId: z.string().trim().min(2).max(128).optional(),
  })
  .strict();

export const logoutSchema = z
  .object({
    refreshToken: z.string().min(16).optional(),
    deviceId: z.string().trim().min(2).max(128).optional(),
    installId: z.string().trim().min(2).max(128).optional(),
  })
  .strict();

export interface AuthSessionItem {
  id: string;
  deviceId: string;
  deviceName: string | null;
  deviceLabel: string | null;
  platform: DevicePlatform;
  createdAt: string;
  lastUsedAt: string | null;
  lastActivityAt: string;
  lastRotatedAt: string | null;
  expiresAt: string;
  isCurrent: boolean;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds?: number;
  sessionId?: string;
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

    if (
      errCode === 'app/network-error' ||
      errCode === 'auth/internal-error' ||
      errMessage.toLowerCase().includes('econnrefused') ||
      errMessage.toLowerCase().includes('etimedout') ||
      errMessage.toLowerCase().includes('network')
    ) {
      throw new AppError(
        503,
        'FIREBASE_UNAVAILABLE',
        'Authentication verification service is temporarily unavailable.',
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
    const publicProfileId = await allocatePublicProfileIdTx(client);
    const createdRes = await client.query<{ id: string }>(
      `INSERT INTO users
         (firebase_uid, email, email_verified, auth_provider, public_profile_id, profile_completed, last_login_at)
       VALUES ($1, $2, $3, $4, $5, FALSE, now())
       RETURNING id`,
      [
        identity.firebaseUid,
        normalizedEmail,
        identity.emailVerified,
        identity.provider,
        publicProfileId,
      ],
    );
    userId = createdRes.rows[0]!.id;

    await client.query(
      `INSERT INTO user_profiles (user_id, display_name, avatar_id, profile_photo_url)
       VALUES ($1, $2, $3, $4)`,
      [userId, sanitizedName ?? 'New Member', DEFAULT_AVATAR_ID, sanitizedPhoto],
    );

    await client.query(
      `INSERT INTO wallet_accounts (user_id, coin_balance, earned_diamonds)
       VALUES ($1, 0, 0)`,
      [userId],
    );
  }

  const coreUser = await getAuthUserCore(client, userId);
  if (!coreUser) {
    throw new AppError(500, 'USER_LOAD_FAILED', 'Unable to load synchronized user account.');
  }

  let followersCount = 0;
  let followingCount = 0;
  await client.query('SAVEPOINT sp_follow_counts');
  try {
    const counts = await getUserFollowCounts(client, userId);
    followersCount = counts.followersCount;
    followingCount = counts.followingCount;
    await client.query('RELEASE SAVEPOINT sp_follow_counts');
  } catch (err) {
    await client.query('ROLLBACK TO SAVEPOINT sp_follow_counts').catch(() => { });
    if (err instanceof DatabaseError && err.code === '42P01') {
      console.error('[AUTH_SYNC_WARN] Optional table user_follows missing in schema; returning core user:', {
        userId,
        pgCode: err.code,
      });
    } else {
      throw err;
    }
  }

  const user: UserMe = {
    ...coreUser,
    followersCount,
    followingCount,
  };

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
    deviceId?: string;
    deviceName?: string;
    platform?: DevicePlatform;
    installId?: string;
  },
): Promise<{ isNewUser: boolean; user: UserMe; sessionId: string; replacedSessionIds: string[] }> {
  try {
    return await withTransaction(pool, async (client: PoolClient) => {
      const { isNewUser, user } = await syncOrCreateFirebaseUserInTx(client, input.identity);
      const explicitDeviceId = input.deviceId?.trim();
      const resolvedDeviceId = explicitDeviceId || `dev-${crypto.randomUUID()}`;
      const resolvedDeviceName = input.deviceName?.trim() || input.deviceLabel?.trim() || null;
      const resolvedPlatform: DevicePlatform = input.platform ?? 'unknown';
      const tokenFamilyId = crypto.randomUUID();
      const tokenHash = sha256Hex(input.refreshToken);

      const replacedSessionIds: string[] = [];
      if (explicitDeviceId) {
        const replacedRes = await client.query<{ id: string }>(
          `UPDATE auth_sessions
           SET revoked_at = now(),
               revoke_reason = 'device_replaced'
           WHERE user_id = $1
             AND device_id = $2
             AND revoked_at IS NULL
           RETURNING id`,
          [user.id, resolvedDeviceId],
        );
        for (const r of replacedRes.rows) {
          replacedSessionIds.push(r.id);
        }
        if (replacedSessionIds.length > 0) {
          await client.query(
            `UPDATE auth_refresh_tokens
             SET revoked_at = now()
             WHERE session_id = ANY($1::UUID[]) AND revoked_at IS NULL`,
            [replacedSessionIds],
          );
        }
      }

      const sessionRes = await client.query<{ id: string }>(
        `INSERT INTO auth_sessions (
           user_id,
           refresh_token_hash,
           device_label,
           device_id,
           device_name,
           platform,
           install_id,
           token_family_id,
           last_activity_at,
           last_used_at,
           expires_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now(), now(), $9)
         RETURNING id`,
        [
          user.id,
          tokenHash,
          resolvedDeviceName,
          resolvedDeviceId,
          resolvedDeviceName,
          resolvedPlatform,
          input.installId ?? null,
          tokenFamilyId,
          input.sessionExpiresAt,
        ],
      );
      const sessionId = sessionRes.rows[0]!.id;

      await client.query(
        `INSERT INTO auth_refresh_tokens (
           session_id, user_id, token_family_id, token_hash, expires_at
         )
         VALUES ($1, $2, $3, $4, $5)`,
        [sessionId, user.id, tokenFamilyId, tokenHash, input.sessionExpiresAt],
      );

      await client.query(
        `INSERT INTO auth_session_events (
           session_id, user_id, event_type, device_id, platform, metadata
         )
         VALUES ($1, $2, 'session_created', $3, $4, $5::jsonb)`,
        [
          sessionId,
          user.id,
          resolvedDeviceId,
          resolvedPlatform,
          JSON.stringify({
            provider: input.identity.provider,
            replacedCount: replacedSessionIds.length,
          }),
        ],
      );

      return { isNewUser, user, sessionId, replacedSessionIds };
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
export async function deleteUserAccount(pool: Pool, userId: string): Promise<string[]> {
  return withTransaction(pool, async (client) => {
    const existingRes = await client.query<{ id: string }>(
      `SELECT id FROM users WHERE id = $1 FOR UPDATE`,
      [userId],
    );
    if (!existingRes.rows[0]) {
      throw new AppError(404, 'USER_NOT_FOUND', 'User account not found.');
    }

    const revokedRes = await client.query<{ id: string }>(
      `UPDATE auth_sessions
       SET revoked_at = now(),
           revoke_reason = 'account_deleted'
       WHERE user_id = $1 AND revoked_at IS NULL
       RETURNING id`,
      [userId],
    );
    const revokedSessionIds = revokedRes.rows.map((r) => r.id);
    if (revokedSessionIds.length > 0) {
      await client.query(
        `UPDATE auth_refresh_tokens
         SET revoked_at = COALESCE(revoked_at, now())
         WHERE user_id = $1 AND revoked_at IS NULL`,
        [userId],
      );
      await client.query(
        `INSERT INTO auth_session_events (user_id, event_type, metadata)
         VALUES ($1, 'account_deleted', $2::jsonb)`,
        [userId, JSON.stringify({ revokedCount: revokedSessionIds.length })],
      );
    }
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
    return revokedSessionIds;
  });
}

export function getSessionRevocationKey(redis: RedisProvider, sessionId: string): string {
  const prefix = redis.keyPrefix.replace(/:+$/, '');
  return `${prefix}:auth:revoked-session:${sessionId}`;
}

export function getSessionActiveCacheKey(redis: RedisProvider, sessionId: string): string {
  const prefix = redis.keyPrefix.replace(/:+$/, '');
  return `${prefix}:auth:session-active:${sessionId}`;
}

export function getSessionActivityTouchKey(redis: RedisProvider, sessionId: string): string {
  const prefix = redis.keyPrefix.replace(/:+$/, '');
  return `${prefix}:auth:act-touch:${sessionId}`;
}

/**
 * Best-effort propagation of session revocation into Redis using the active access-token TTL.
 * PostgreSQL `auth_sessions` is always updated first as the authoritative store, so Redis outages
 * degrade to a logged warning instead of causing 503 on logout or revocation.
 */
export async function revokeAccessSessionsInRedis(
  redis: RedisProvider | undefined,
  env: AppEnv,
  sessionIds: string[],
  options: { failOnUnavailable?: boolean } = {},
): Promise<void> {
  const validIds = [...new Set(sessionIds.filter((s) => Boolean(s && isUuid(s))))];
  if (validIds.length === 0) return;

  if (!redis || !redis.enabled || !redis.isReady()) {
    console.warn('[AUTH REVOCATION FALLBACK]', {
      stage: 'redis_revocation_unavailable',
      sessionCount: validIds.length,
      redisRequired: env.REDIS_REQUIRED,
      failOnUnavailableRequested: Boolean(options.failOnUnavailable),
    });
    return;
  }

  const ttlSeconds = Math.max(60, env.JWT_ACCESS_TTL_SECONDS);
  try {
    await Promise.all(
      validIds.map(async (sessionId) => {
        await redis.setEx(getSessionRevocationKey(redis, sessionId), '1', ttlSeconds);
        await redis.del(getSessionActiveCacheKey(redis, sessionId)).catch(() => { });
      }),
    );
  } catch (error) {
    console.warn('[AUTH REVOCATION FALLBACK]', {
      stage: 'redis_revocation_write_failed',
      sessionCount: validIds.length,
      errorName: error instanceof Error ? error.name : 'RedisError',
    });
  }
}

export async function validateActiveAccessSession(
  db: SqlExecutor,
  userId: string,
  sessionId: string,
  inactivityDays = 30,
): Promise<{ role: 'user' | 'moderator' | 'admin'; expiresAtMs: number }> {
  if (!isUuid(userId) || !isUuid(sessionId)) {
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid session identifier.');
  }

  const res = await query<{
    status: 'active' | 'suspended' | 'banned';
    role: 'user' | 'moderator' | 'admin';
    revoked_at: Date | null;
    expires_at: Date;
    last_activity_at: Date;
  }>(
    db,
    `SELECT u.status, u.role, s.revoked_at, s.expires_at, s.last_activity_at
     FROM auth_sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.id = $1 AND s.user_id = $2`,
    [sessionId, userId],
  );

  const row = res.rows[0];
  if (!row || row.revoked_at !== null) {
    throw new AppError(401, 'SESSION_REVOKED', 'Session is no longer active.');
  }
  const now = Date.now();
  const slidingCutoffMs = row.last_activity_at.getTime() + inactivityDays * 86_400_000;
  if (row.expires_at.getTime() < now || slidingCutoffMs < now) {
    throw new AppError(401, 'SESSION_EXPIRED', 'Session has expired due to inactivity.');
  }
  if (row.status !== 'active') {
    throw new AppError(403, 'ACCOUNT_RESTRICTED', 'Your account has been suspended.');
  }
  return {
    role: row.role ?? 'user',
    expiresAtMs: Math.min(row.expires_at.getTime(), slidingCutoffMs),
  };
}

/**
 * Throttled sliding 30-day activity update. Updates PostgreSQL at most once every 5 minutes
 * per device session to avoid per-request DB write amplification.
 */
export async function touchSessionActivityThrottled(
  pool: Pool,
  redis: RedisProvider | undefined,
  input: { userId: string; sessionId: string; refreshTtlDays: number },
): Promise<void> {
  if (!isUuid(input.userId) || !isUuid(input.sessionId)) return;

  if (redis && redis.enabled && redis.isReady()) {
    const touchKey = getSessionActivityTouchKey(redis, input.sessionId);
    const recent = await redis.get(touchKey).catch(() => null);
    if (recent !== null) return;
    await redis.setEx(touchKey, '1', 300).catch(() => { });
  }

  await query(
    pool,
    `UPDATE auth_sessions
     SET last_activity_at = now(),
         last_used_at = now(),
         expires_at = GREATEST(expires_at, now() + ($3::INTEGER * INTERVAL '1 day'))
     WHERE id = $1
       AND user_id = $2
       AND revoked_at IS NULL
       AND expires_at > now()
       AND last_activity_at < now() - INTERVAL '5 minutes'`,
    [input.sessionId, input.userId, input.refreshTtlDays],
  ).catch(() => { });
}

export async function rotateRefreshSession(
  pool: Pool,
  input: {
    currentRefreshToken: string;
    nextRefreshToken: string;
    nextExpiresAt: Date;
    deviceName?: string;
    platform?: DevicePlatform;
  },
): Promise<{
  userId: string;
  sessionId: string;
  role: 'user' | 'moderator' | 'admin';
}> {
  const tokenHash = sha256Hex(input.currentRefreshToken);
  const nextTokenHash = sha256Hex(input.nextRefreshToken);

  const outcome = await withTransaction<
    | {
      ok: true;
      value: { userId: string; sessionId: string; role: 'user' | 'moderator' | 'admin' };
    }
    | { ok: false; error: AppError; revokedSessionId?: string; userId?: string }
  >(pool, async (client) => {
    const tokenRes = await client.query<{
      token_id: string;
      session_id: string;
      user_id: string;
      token_family_id: string;
      rotated_at: Date | null;
      token_revoked_at: Date | null;
      session_revoked_at: Date | null;
      session_expires_at: Date;
      session_current_hash: string;
      device_id: string;
      platform: DevicePlatform;
      user_status: 'active' | 'suspended' | 'banned';
      user_role: 'user' | 'moderator' | 'admin';
    }>(
      `SELECT
         rt.id AS token_id,
         s.id AS session_id,
         s.user_id,
         s.token_family_id,
         rt.rotated_at,
         rt.revoked_at AS token_revoked_at,
         s.revoked_at AS session_revoked_at,
         s.expires_at AS session_expires_at,
         s.refresh_token_hash AS session_current_hash,
         s.device_id,
         s.platform,
         u.status AS user_status,
         u.role AS user_role
       FROM auth_refresh_tokens rt
       JOIN auth_sessions s ON s.id = rt.session_id
       JOIN users u ON u.id = s.user_id
       WHERE rt.token_hash = $1
       FOR UPDATE OF s, rt`,
      [tokenHash],
    );

    let row = tokenRes.rows[0];

    // Fallback lookup against auth_sessions for any pre-0020 row without token row
    if (!row) {
      const legacyRes = await client.query<{
        session_id: string;
        user_id: string;
        token_family_id: string;
        session_revoked_at: Date | null;
        session_expires_at: Date;
        session_current_hash: string;
        device_id: string;
        platform: DevicePlatform;
        user_status: 'active' | 'suspended' | 'banned';
        user_role: 'user' | 'moderator' | 'admin';
      }>(
        `SELECT
           s.id AS session_id,
           s.user_id,
           s.token_family_id,
           s.revoked_at AS session_revoked_at,
           s.expires_at AS session_expires_at,
           s.refresh_token_hash AS session_current_hash,
           s.device_id,
           s.platform,
           u.status AS user_status,
           u.role AS user_role
         FROM auth_sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.refresh_token_hash = $1
         FOR UPDATE OF s`,
        [tokenHash],
      );
      if (legacyRes.rows[0]) {
        const l = legacyRes.rows[0];
        const backfilled = await client.query<{ id: string }>(
          `INSERT INTO auth_refresh_tokens (session_id, user_id, token_family_id, token_hash, expires_at)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id`,
          [l.session_id, l.user_id, l.token_family_id, tokenHash, l.session_expires_at],
        );
        row = {
          ...l,
          token_id: backfilled.rows[0]!.id,
          rotated_at: null,
          token_revoked_at: l.session_revoked_at,
        };
      }
    }

    if (!row) {
      return { ok: false, error: new AppError(401, 'INVALID_SESSION', 'Session is invalid.') };
    }

    // Reuse / Replay Detection: revoke ONLY this compromised device session & token family (never other devices!)
    const isReused =
      row.rotated_at !== null ||
      row.token_revoked_at !== null ||
      row.session_revoked_at !== null ||
      row.session_current_hash !== tokenHash;

    if (isReused) {
      await client.query(
        `UPDATE auth_sessions
         SET revoked_at = COALESCE(revoked_at, now()),
             revoke_reason = COALESCE(revoke_reason, 'token_reuse')
         WHERE (id = $1 OR token_family_id = $2)
           AND revoked_at IS NULL`,
        [row.session_id, row.token_family_id],
      );
      await client.query(
        `UPDATE auth_refresh_tokens
         SET revoked_at = COALESCE(revoked_at, now())
         WHERE token_family_id = $1 AND revoked_at IS NULL`,
        [row.token_family_id],
      );
      await client.query(
        `INSERT INTO auth_session_events (session_id, user_id, event_type, device_id, platform, metadata)
         VALUES ($1, $2, 'token_reuse_detected', $3, $4, $5::jsonb)`,
        [
          row.session_id,
          row.user_id,
          row.device_id,
          row.platform,
          JSON.stringify({ tokenFamilyId: row.token_family_id }),
        ],
      );
      return {
        ok: false,
        revokedSessionId: row.session_id,
        userId: row.user_id,
        error: new AppError(401, 'SESSION_REVOKED', 'Session has been revoked.'),
      };
    }

    if (row.session_expires_at.getTime() < Date.now()) {
      await client.query(
        `UPDATE auth_sessions
         SET revoked_at = now(), revoke_reason = 'expired'
         WHERE id = $1 AND revoked_at IS NULL`,
        [row.session_id],
      );
      await client.query(
        `UPDATE auth_refresh_tokens SET revoked_at = now()
         WHERE session_id = $1 AND revoked_at IS NULL`,
        [row.session_id],
      );
      return {
        ok: false,
        revokedSessionId: row.session_id,
        userId: row.user_id,
        error: new AppError(401, 'SESSION_EXPIRED', 'Session expired. Sign in again.'),
      };
    }

    if (row.user_status !== 'active') {
      return {
        ok: false,
        error: new AppError(403, 'ACCOUNT_RESTRICTED', 'Your account has been suspended.'),
      };
    }

    // Rotate refresh token atomically IN-PLACE on the device session row
    const nextTokenRes = await client.query<{ id: string }>(
      `INSERT INTO auth_refresh_tokens (
         session_id, user_id, token_family_id, token_hash, expires_at
       )
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [row.session_id, row.user_id, row.token_family_id, nextTokenHash, input.nextExpiresAt],
    );
    const nextTokenId = nextTokenRes.rows[0]!.id;

    await client.query(
      `UPDATE auth_refresh_tokens
       SET rotated_at = now(),
           replaced_by_token_id = $2
       WHERE id = $1`,
      [row.token_id, nextTokenId],
    );

    const nextDeviceName = input.deviceName?.trim() || null;
    const nextPlatform = input.platform ?? null;

    await client.query(
      `UPDATE auth_sessions
       SET refresh_token_hash = $1,
           last_rotated_at = now(),
           last_used_at = now(),
           last_activity_at = now(),
           expires_at = $2,
           device_name = COALESCE($3, device_name),
           device_label = COALESCE($3, device_label),
           platform = COALESCE($4, platform)
       WHERE id = $5`,
      [nextTokenHash, input.nextExpiresAt, nextDeviceName, nextPlatform, row.session_id],
    );

    await client.query(
      `INSERT INTO auth_session_events (session_id, user_id, event_type, device_id, platform)
       VALUES ($1, $2, 'token_refreshed', $3, $4)`,
      [row.session_id, row.user_id, row.device_id, nextPlatform ?? row.platform],
    );

    return {
      ok: true,
      value: {
        userId: row.user_id,
        sessionId: row.session_id,
        role: row.user_role ?? 'user',
      },
    };
  });

  if (!outcome.ok) {
    const err = outcome.error as AppError & { revokedSessionId?: string; userId?: string };
    err.revokedSessionId = outcome.revokedSessionId;
    err.userId = outcome.userId;
    throw err;
  }
  return outcome.value;
}

export async function revokeRefreshSession(
  db: SqlExecutor,
  refreshToken: string,
): Promise<{ sessionId: string; userId: string } | null> {
  const tokenHash = sha256Hex(refreshToken);
  const res = await query<{ id: string; user_id: string; device_id: string; platform: string }>(
    db,
    `UPDATE auth_sessions s
     SET revoked_at = now(),
         revoke_reason = 'logout'
     WHERE s.revoked_at IS NULL
       AND (
         s.refresh_token_hash = $1
         OR EXISTS (
           SELECT 1 FROM auth_refresh_tokens rt
           WHERE rt.session_id = s.id AND rt.token_hash = $1
         )
       )
     RETURNING s.id, s.user_id, s.device_id, s.platform`,
    [tokenHash],
  );
  const revoked = res.rows[0];
  if (!revoked) return null;

  await query(
    db,
    `UPDATE auth_refresh_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE session_id = $1`,
    [revoked.id],
  );
  await query(
    db,
    `INSERT INTO auth_session_events (session_id, user_id, event_type, device_id, platform)
     VALUES ($1, $2, 'logout', $3, $4)`,
    [revoked.id, revoked.user_id, revoked.device_id, revoked.platform],
  );
  return { sessionId: revoked.id, userId: revoked.user_id };
}

export async function revokeSessionById(
  db: SqlExecutor,
  userId: string,
  sessionId: string,
  reason: 'logout' | 'device_revoked' = 'device_revoked',
): Promise<boolean> {
  if (!isUuid(userId) || !isUuid(sessionId)) {
    return false;
  }
  const res = await query<{ id: string; device_id: string; platform: string }>(
    db,
    `UPDATE auth_sessions
     SET revoked_at = now(),
         revoke_reason = $3
     WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
     RETURNING id, device_id, platform`,
    [sessionId, userId, reason],
  );
  const revoked = res.rows[0];
  if (!revoked) return false;

  await query(
    db,
    `UPDATE auth_refresh_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE session_id = $1`,
    [sessionId],
  );
  await query(
    db,
    `INSERT INTO auth_session_events (session_id, user_id, event_type, device_id, platform)
     VALUES ($1, $2, $3, $4, $5)`,
    [
      sessionId,
      userId,
      reason === 'logout' ? 'logout' : 'session_revoked',
      revoked.device_id,
      revoked.platform,
    ],
  );
  return true;
}

export async function revokeAllUserSessions(
  db: SqlExecutor,
  userId: string,
): Promise<{ revokedCount: number; revokedSessionIds: string[] }> {
  const res = await query<{ id: string }>(
    db,
    `UPDATE auth_sessions
     SET revoked_at = now(),
         revoke_reason = 'logout_all'
     WHERE user_id = $1 AND revoked_at IS NULL
     RETURNING id`,
    [userId],
  );
  const revokedSessionIds = res.rows.map((r) => r.id);
  if (revokedSessionIds.length > 0) {
    await query(
      db,
      `UPDATE auth_refresh_tokens
       SET revoked_at = COALESCE(revoked_at, now())
       WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );
    await query(
      db,
      `INSERT INTO auth_session_events (user_id, event_type, metadata)
       VALUES ($1, 'logout_all', $2::jsonb)`,
      [userId, JSON.stringify({ revokedCount: revokedSessionIds.length })],
    );
  }
  return { revokedCount: revokedSessionIds.length, revokedSessionIds };
}

export async function listActiveSessions(
  db: SqlExecutor,
  userId: string,
  currentSessionId: string,
): Promise<AuthSessionItem[]> {
  const res = await query<{
    id: string;
    device_id: string;
    device_name: string | null;
    device_label: string | null;
    platform: DevicePlatform;
    created_at: Date;
    last_used_at: Date | null;
    last_activity_at: Date;
    last_rotated_at: Date | null;
    expires_at: Date;
  }>(
    db,
    `SELECT
       id,
       device_id,
       device_name,
       device_label,
       platform,
       created_at,
       last_used_at,
       last_activity_at,
       last_rotated_at,
       expires_at
     FROM auth_sessions
     WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
     ORDER BY last_activity_at DESC, created_at DESC`,
    [userId],
  );

  return res.rows.map((r) => ({
    id: r.id,
    deviceId: r.device_id,
    deviceName: r.device_name ?? r.device_label,
    deviceLabel: r.device_label ?? r.device_name,
    platform: r.platform ?? 'unknown',
    createdAt: r.created_at.toISOString(),
    lastUsedAt: r.last_used_at ? r.last_used_at.toISOString() : null,
    lastActivityAt: r.last_activity_at.toISOString(),
    lastRotatedAt: r.last_rotated_at ? r.last_rotated_at.toISOString() : null,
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
