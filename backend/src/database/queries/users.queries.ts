import type { Pool } from 'pg';
import {
  type BlockedUserItem,
  DEFAULT_AVATAR_ID,
  DISCOVER_DEFAULT_LIMIT,
  DISCOVER_MAX_LIMIT,
  type PrivacySettings,
  type PublicProfile,
  type UserMe,
  type UserSummary,
  isValidAvatarId,
  resolveAvatarId,
} from '../../types/contracts.js';
import { AppError, mapPgError } from '../../utils/errors.js';
import {
  type SqlExecutor,
  clampPageLimit,
  decodeCursor,
  encodeCursor,
  escapeLikePattern,
  query,
  withTransaction,
} from '../connection/pool.js';

export function maskPhoneE164(phoneE164: string): string {
  if (phoneE164.length <= 6) return '***';
  return `${phoneE164.slice(0, 3)}****${phoneE164.slice(-4)}`;
}

interface UserMeRow {
  id: string;
  phone_e164: string;
  username: string | null;
  status: 'active' | 'suspended' | 'banned';
  profile_completed: boolean;
  created_at: Date;
  display_name: string;
  bio: string;
  avatar_id: string;
  coin_balance: number;
}

export function toUserMeDto(row: UserMeRow): UserMe {
  return {
    id: row.id,
    phoneMasked: maskPhoneE164(row.phone_e164),
    username: row.username ?? '',
    displayName: row.display_name,
    bio: row.bio,
    avatarId: resolveAvatarId(row.avatar_id),
    role: 'user',
    status: row.status,
    coinBalance: row.coin_balance,
    profileCompleted: row.profile_completed,
    createdAt: row.created_at.toISOString(),
  };
}

export async function getUserMe(db: SqlExecutor, userId: string): Promise<UserMe | null> {
  const res = await query<UserMeRow>(
    db,
    `SELECT
       u.id,
       u.phone_e164,
       u.username,
       u.status,
       u.profile_completed,
       u.created_at,
       up.display_name,
       up.bio,
       up.avatar_id,
       wa.coin_balance
     FROM users u
     JOIN user_profiles up ON up.user_id = u.id
     JOIN wallet_accounts wa ON wa.user_id = u.id
     WHERE u.id = $1`,
    [userId],
  );
  const row = res.rows[0];
  return row ? toUserMeDto(row) : null;
}

export async function updateMyProfile(
  pool: Pool,
  userId: string,
  input: {
    username?: string;
    displayName?: string;
    bio?: string;
    avatarId?: string;
  },
): Promise<UserMe> {
  if (input.avatarId !== undefined && !isValidAvatarId(input.avatarId)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Choose one of the five available avatars.', {
      avatarId: 'Invalid avatar selection.',
    });
  }

  try {
    return await withTransaction(pool, async (client) => {
      const currentRes = await client.query<{
        id: string;
        username: string | null;
        status: 'active' | 'suspended' | 'banned';
        profile_completed: boolean;
        display_name: string;
        bio: string;
        avatar_id: string;
      }>(
        `SELECT
           u.id,
           u.username,
           u.status,
           u.profile_completed,
           up.display_name,
           up.bio,
           up.avatar_id
         FROM users u
         JOIN user_profiles up ON up.user_id = u.id
         WHERE u.id = $1
         FOR UPDATE`,
        [userId],
      );

      const current = currentRes.rows[0];
      if (!current) {
        throw new AppError(404, 'USER_NOT_FOUND', 'Active user account not found.');
      }
      if (current.status !== 'active') {
        throw new AppError(403, 'ACCOUNT_RESTRICTED', 'Your account has been suspended.');
      }

      const nextUsername =
        input.username !== undefined ? input.username.toLowerCase() : current.username;
      if (!nextUsername) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Choose a username to create your profile.', {
          username: 'Username is required to complete your profile.',
        });
      }

      if (
        !current.profile_completed &&
        input.displayName === undefined &&
        current.display_name === 'New Member'
      ) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'Enter a display name to create your profile.',
          { displayName: 'Display name is required to complete your profile.' },
        );
      }

      const nextDisplayName = input.displayName ?? current.display_name;
      const nextBio = input.bio ?? current.bio;
      const nextAvatarId =
        input.avatarId !== undefined ? input.avatarId : resolveAvatarId(current.avatar_id);

      await client.query(
        `UPDATE users
         SET username = $1,
             profile_completed = TRUE,
             updated_at = now()
         WHERE id = $2`,
        [nextUsername, userId],
      );

      await client.query(
        `UPDATE user_profiles
         SET display_name = $1,
             bio = $2,
             avatar_id = $3,
             updated_at = now()
         WHERE user_id = $4`,
        [nextDisplayName, nextBio, nextAvatarId, userId],
      );

      const nextMe = await getUserMe(client, userId);
      if (!nextMe) {
        throw new AppError(404, 'USER_NOT_FOUND', 'User profile not found.');
      }
      return nextMe;
    });
  } catch (error) {
    mapPgError(error, {
      uq_users_username_lower: {
        message: 'That username is already taken.',
        fieldErrors: { username: 'This username is already taken.' },
      },
    });
  }
}

interface PublicProfileRow {
  id: string;
  username: string | null;
  display_name: string;
  bio: string;
  avatar_id: string;
  created_at: Date;
  dm_policy: PrivacySettings['dmPolicy'];
  room_invite_policy: PrivacySettings['roomInvitePolicy'];
  show_active_status: boolean;
  friend_count: number;
  viewer_blocked_target: boolean;
  target_blocked_viewer: boolean;
  is_friend: boolean;
  has_outgoing_request: boolean;
  has_incoming_request: boolean;
  active_room_id: string | null;
}

export async function getPublicUserProfile(
  db: SqlExecutor,
  viewerUserId: string,
  targetUserId: string,
): Promise<PublicProfile | null> {
  const res = await query<PublicProfileRow>(
    db,
    `SELECT
       u.id,
       u.username,
       up.display_name,
       up.bio,
       up.avatar_id,
       u.created_at,
       up.dm_policy,
       up.room_invite_policy,
       up.show_active_status,
       (
         SELECT COUNT(*)::INT
         FROM friendships f
         WHERE f.user_low_id = u.id OR f.user_high_id = u.id
       ) AS friend_count,
       EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE b.blocker_user_id = $1 AND b.blocked_user_id = u.id
       ) AS viewer_blocked_target,
       EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE b.blocker_user_id = u.id AND b.blocked_user_id = $1
       ) AS target_blocked_viewer,
       EXISTS (
         SELECT 1 FROM friendships f
         WHERE f.user_low_id = LEAST($1::UUID, u.id)
           AND f.user_high_id = GREATEST($1::UUID, u.id)
       ) AS is_friend,
       EXISTS (
         SELECT 1 FROM friend_requests fr
         WHERE fr.sender_user_id = $1
           AND fr.receiver_user_id = u.id
           AND fr.status = 'pending'
       ) AS has_outgoing_request,
       EXISTS (
         SELECT 1 FROM friend_requests fr
         WHERE fr.sender_user_id = u.id
           AND fr.receiver_user_id = $1
           AND fr.status = 'pending'
       ) AS has_incoming_request,
       (
         SELECT rp.room_id
         FROM room_participants rp
         JOIN rooms r ON r.id = rp.room_id
         WHERE rp.user_id = u.id
           AND rp.left_at IS NULL
           AND r.status = 'live'
           AND (
             r.is_public = TRUE
             OR r.host_user_id = $1
             OR EXISTS (
               SELECT 1 FROM room_participants mp
               WHERE mp.room_id = r.id AND mp.user_id = $1 AND mp.left_at IS NULL
             )
           )
         LIMIT 1
       ) AS active_room_id
     FROM users u
     JOIN user_profiles up ON up.user_id = u.id
     WHERE u.id = $2
       AND u.status = 'active'
       AND (u.id = $1 OR u.profile_completed = TRUE)`,
    [viewerUserId, targetUserId],
  );

  const row = res.rows[0];
  if (!row) return null;

  const isSelf = viewerUserId === row.id;
  const isBlocked = !isSelf && (row.viewer_blocked_target || row.target_blocked_viewer);

  const relationship: PublicProfile['relationship'] = isSelf
    ? 'self'
    : isBlocked
      ? 'blocked'
      : row.is_friend
        ? 'friends'
        : row.has_outgoing_request
          ? 'outgoing_pending'
          : row.has_incoming_request
            ? 'incoming_pending'
            : 'none';

  const revealPresence = !isBlocked && (isSelf || (row.is_friend && row.show_active_status));
  const canMessage = !isSelf && !isBlocked && (row.dm_policy === 'everyone' || row.is_friend);
  const canInviteToRoom =
    !isSelf && !isBlocked && (row.room_invite_policy === 'everyone' || row.is_friend);

  return {
    id: row.id,
    username: row.username ?? '',
    displayName: row.display_name,
    bio: isBlocked ? '' : row.bio,
    avatarId: isBlocked ? DEFAULT_AVATAR_ID : resolveAvatarId(row.avatar_id),
    createdAt: row.created_at.toISOString(),
    friendCount: isBlocked ? 0 : row.friend_count,
    relationship,
    ...(isBlocked ? { blockedByViewer: row.viewer_blocked_target } : {}),
    isOnline: revealPresence && Boolean(row.active_room_id),
    activeRoomId: revealPresence ? row.active_room_id : null,
    canMessage,
    canInviteToRoom,
  };
}

export async function getPrivacySettings(
  db: SqlExecutor,
  userId: string,
): Promise<PrivacySettings | null> {
  const res = await query<{
    dm_policy: PrivacySettings['dmPolicy'];
    room_invite_policy: PrivacySettings['roomInvitePolicy'];
    show_active_status: boolean;
  }>(
    db,
    `SELECT dm_policy, room_invite_policy, show_active_status
     FROM user_profiles
     WHERE user_id = $1`,
    [userId],
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    dmPolicy: row.dm_policy,
    roomInvitePolicy: row.room_invite_policy,
    showActiveStatus: row.show_active_status,
  };
}

export async function updatePrivacySettings(
  db: SqlExecutor,
  userId: string,
  settings: PrivacySettings,
): Promise<PrivacySettings> {
  const res = await query<{
    dm_policy: PrivacySettings['dmPolicy'];
    room_invite_policy: PrivacySettings['roomInvitePolicy'];
    show_active_status: boolean;
  }>(
    db,
    `UPDATE user_profiles
     SET dm_policy = $1,
         room_invite_policy = $2,
         show_active_status = $3,
         updated_at = now()
     WHERE user_id = $4
     RETURNING dm_policy, room_invite_policy, show_active_status`,
    [settings.dmPolicy, settings.roomInvitePolicy, settings.showActiveStatus, userId],
  );
  const row = res.rows[0];
  if (!row) {
    throw new AppError(404, 'USER_NOT_FOUND', 'User profile not found.');
  }
  return {
    dmPolicy: row.dm_policy,
    roomInvitePolicy: row.room_invite_policy,
    showActiveStatus: row.show_active_status,
  };
}

export async function searchUsers(
  db: SqlExecutor,
  viewerUserId: string,
  searchTerm: string,
  options: { cursor?: string | null; limit?: number } = {},
): Promise<{ users: UserSummary[]; nextCursor: string | null }> {
  const limit = clampPageLimit(options.limit, DISCOVER_DEFAULT_LIMIT, DISCOVER_MAX_LIMIT);
  const cursor = decodeCursor(options.cursor);
  const pattern = `%${escapeLikePattern(searchTerm)}%`;

  const res = await query<{
    id: string;
    username: string;
    display_name: string;
    avatar_id: string;
    created_at: Date;
  }>(
    db,
    `SELECT
       u.id,
       u.username,
       up.display_name,
       up.avatar_id,
       u.created_at
     FROM users u
     JOIN user_profiles up ON up.user_id = u.id
     WHERE u.status = 'active'
       AND u.profile_completed = TRUE
       AND u.username IS NOT NULL
       AND u.id <> $1
       AND (u.username ILIKE $2 ESCAPE '\\' OR up.display_name ILIKE $2 ESCAPE '\\')
       AND NOT EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = u.id)
            OR (b.blocker_user_id = u.id AND b.blocked_user_id = $1)
       )
       AND ($3::TIMESTAMPTZ IS NULL OR (u.created_at, u.id) < ($3::TIMESTAMPTZ, $4::UUID))
     ORDER BY u.created_at DESC, u.id DESC
     LIMIT $5`,
    [viewerUserId, pattern, cursor?.ts ?? null, cursor?.id ?? null, limit + 1],
  );

  const hasMore = res.rows.length > limit;
  const slice = hasMore ? res.rows.slice(0, limit) : res.rows;
  const last = slice.at(-1);

  return {
    users: slice.map((r) => ({
      id: r.id,
      username: r.username,
      displayName: r.display_name,
      avatarId: resolveAvatarId(r.avatar_id),
    })),
    nextCursor:
      hasMore && last ? encodeCursor({ ts: last.created_at.toISOString(), id: last.id }) : null,
  };
}

export async function listBlockedUsers(
  db: SqlExecutor,
  blockerUserId: string,
): Promise<BlockedUserItem[]> {
  const res = await query<{
    id: string;
    username: string | null;
    display_name: string;
    avatar_id: string;
    created_at: Date;
  }>(
    db,
    `SELECT
       u.id,
       u.username,
       up.display_name,
       up.avatar_id,
       b.created_at
     FROM user_blocks b
     JOIN users u ON u.id = b.blocked_user_id
     JOIN user_profiles up ON up.user_id = u.id
     WHERE b.blocker_user_id = $1
     ORDER BY b.created_at DESC`,
    [blockerUserId],
  );

  return res.rows.map((r) => ({
    id: r.id,
    username: r.username ?? '',
    displayName: r.display_name,
    avatarId: resolveAvatarId(r.avatar_id),
    blockedAt: r.created_at.toISOString(),
  }));
}

export async function blockUser(
  pool: Pool,
  blockerUserId: string,
  targetUserId: string,
): Promise<void> {
  if (blockerUserId === targetUserId) {
    throw new AppError(400, 'INVALID_ACTION', 'You cannot block yourself.');
  }

  try {
    await withTransaction(pool, async (client) => {
      const targetCheck = await client.query<{ id: string }>(`SELECT id FROM users WHERE id = $1`, [
        targetUserId,
      ]);
      if (targetCheck.rowCount === 0) {
        throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
      }

      await client.query(
        `INSERT INTO user_blocks (blocker_user_id, blocked_user_id)
         VALUES ($1, $2)
         ON CONFLICT (blocker_user_id, blocked_user_id) DO NOTHING`,
        [blockerUserId, targetUserId],
      );

      await client.query(
        `DELETE FROM friendships
         WHERE user_low_id = LEAST($1::UUID, $2::UUID)
           AND user_high_id = GREATEST($1::UUID, $2::UUID)`,
        [blockerUserId, targetUserId],
      );

      await client.query(
        `UPDATE friend_requests
         SET status = 'cancelled', responded_at = now()
         WHERE status = 'pending'
           AND (
             (sender_user_id = $1 AND receiver_user_id = $2)
             OR (sender_user_id = $2 AND receiver_user_id = $1)
           )`,
        [blockerUserId, targetUserId],
      );
    });
  } catch (error) {
    mapPgError(error);
  }
}

export async function unblockUser(
  db: SqlExecutor,
  blockerUserId: string,
  targetUserId: string,
): Promise<void> {
  await query(
    db,
    `DELETE FROM user_blocks
     WHERE blocker_user_id = $1 AND blocked_user_id = $2`,
    [blockerUserId, targetUserId],
  );
}
