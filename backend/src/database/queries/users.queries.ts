import type { Pool } from 'pg';
import {
  type BlockedUserItem,
  DEFAULT_AVATAR_ID,
  type DbAuthProvider,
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
  lockUserPair,
  query,
  withTransaction,
} from '../connection/pool.js';
import { recordVerifiedActivityEventTx } from '../../modules/tasks/tasks.queries.js';

interface UserMeRow {
  id: string;
  public_profile_id: string | null;
  firebase_uid: string | null;
  email: string | null;
  email_verified: boolean;
  auth_provider: DbAuthProvider;
  last_login_at: Date | null;
  username: string | null;
  status: 'active' | 'suspended' | 'banned';
  profile_completed: boolean;
  created_at: Date;
  display_name: string;
  bio: string;
  avatar_id: string;
  profile_photo_url: string | null;
  role: 'user' | 'moderator' | 'admin';
  coin_balance: number;
  xp_total?: string | number;
  xp_level?: number;
  new_tag_mic_bonus_claimed?: boolean;
  followers_count?: number;
  following_count?: number;
}

export function toUserMeDto(row: UserMeRow): UserMe {
  return {
    id: row.id,
    ...(row.public_profile_id ? { publicProfileId: row.public_profile_id } : {}),
    firebaseUid: row.firebase_uid,
    email: row.email,
    emailVerified: row.email_verified,
    authProvider: row.auth_provider,
    profilePhotoUrl: row.profile_photo_url,
    lastLoginAt: row.last_login_at ? row.last_login_at.toISOString() : null,
    username: row.username ?? '',
    displayName: row.display_name,
    bio: row.bio,
    avatarId: resolveAvatarId(row.avatar_id),
    role: row.role ?? 'user',
    status: row.status,
    coinBalance: row.coin_balance,
    ...(row.xp_total !== undefined ? { xpTotal: Number(row.xp_total) } : {}),
    ...(row.xp_level !== undefined ? { xpLevel: row.xp_level } : {}),
    ...(row.new_tag_mic_bonus_claimed !== undefined
      ? { newTagMicBonusClaimed: Boolean(row.new_tag_mic_bonus_claimed) }
      : {}),
    followersCount: row.followers_count ?? 0,
    followingCount: row.following_count ?? 0,
    profileCompleted: row.profile_completed,
    createdAt: row.created_at.toISOString(),
  };
}

export async function getAuthUserCore(db: SqlExecutor, userId: string): Promise<UserMe | null> {
  const res = await query<UserMeRow>(
    db,
    `SELECT
       u.id,
       u.public_profile_id,
       u.firebase_uid,
       u.email,
       u.email_verified,
       u.auth_provider,
       u.last_login_at,
       u.username,
       u.role,
       u.status,
       u.profile_completed,
       u.created_at,
       up.display_name,
       up.bio,
       up.avatar_id,
       up.profile_photo_url,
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

export async function getUserFollowCounts(
  db: SqlExecutor,
  userId: string,
): Promise<{ followersCount: number; followingCount: number }> {
  const res = await query<{ followers_count: number; following_count: number }>(
    db,
    `SELECT
       (SELECT COUNT(*)::INT FROM user_follows WHERE followed_user_id = $1) AS followers_count,
       (SELECT COUNT(*)::INT FROM user_follows WHERE follower_user_id = $1) AS following_count`,
    [userId],
  );
  const row = res.rows[0];
  return {
    followersCount: row?.followers_count ?? 0,
    followingCount: row?.following_count ?? 0,
  };
}

export async function getUserMe(db: SqlExecutor, userId: string): Promise<UserMe | null> {
  const res = await query<UserMeRow>(
    db,
    `SELECT
       u.id,
       u.public_profile_id,
       u.firebase_uid,
       u.email,
       u.email_verified,
       u.auth_provider,
       u.last_login_at,
       u.username,
       u.role,
       u.status,
       u.profile_completed,
       u.created_at,
       up.display_name,
       up.bio,
       up.avatar_id,
       up.profile_photo_url,
       wa.coin_balance,
       u.xp_total,
       u.xp_level,
       (u.new_tag_mic_bonus_claimed_at IS NOT NULL) AS new_tag_mic_bonus_claimed,
       (SELECT COUNT(*)::INT FROM user_follows WHERE followed_user_id = u.id) AS followers_count,
       (SELECT COUNT(*)::INT FROM user_follows WHERE follower_user_id = u.id) AS following_count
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

      await recordVerifiedActivityEventTx(client, {
        userId,
        eventType: 'FIRST_DAY_COMPLETED',
        idempotencyKey: `first_day:${userId}`,
        payload: { source: 'profile_completed' },
      });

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
  public_profile_id: string | null;
  username: string | null;
  display_name: string;
  bio: string;
  avatar_id: string;
  created_at: Date;
  dm_policy: PrivacySettings['dmPolicy'];
  room_invite_policy: PrivacySettings['roomInvitePolicy'];
  show_active_status: boolean;
  xp_total?: string | number;
  xp_level?: number;
  friend_count: number;
  followers_count?: number;
  following_count?: number;
  is_following?: boolean;
  cf_score?: number | null;
  cf_level?: number | null;
  cf_level_name?: string | null;
  cf_badge_color?: string | null;
  viewer_blocked_target: boolean;
  target_blocked_viewer: boolean;
  is_friend: boolean;
  outgoing_request_id: string | null;
  incoming_request_id: string | null;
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
       u.public_profile_id,
       u.username,
       up.display_name,
       up.bio,
       up.avatar_id,
       u.created_at,
       up.dm_policy,
       up.room_invite_policy,
       up.show_active_status,
       u.xp_total,
       u.xp_level,
       (
         SELECT COUNT(*)::INT
         FROM friendships f
         WHERE f.user_low_id = u.id OR f.user_high_id = u.id
       ) AS friend_count,
       (SELECT COUNT(*)::INT FROM user_follows WHERE followed_user_id = u.id) AS followers_count,
       (SELECT COUNT(*)::INT FROM user_follows WHERE follower_user_id = u.id) AS following_count,
       EXISTS (
         SELECT 1 FROM user_follows uf WHERE uf.follower_user_id = $1 AND uf.followed_user_id = u.id
       ) AS is_following,
       cfs.score AS cf_score,
       cfs.level AS cf_level,
       cfl.level_name AS cf_level_name,
       cfl.badge_color AS cf_badge_color,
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
       (
         SELECT fr.id FROM friend_requests fr
         WHERE fr.sender_user_id = $1
           AND fr.receiver_user_id = u.id
           AND fr.status = 'pending'
         LIMIT 1
       ) AS outgoing_request_id,
       (
         SELECT fr.id FROM friend_requests fr
         WHERE fr.sender_user_id = u.id
           AND fr.receiver_user_id = $1
           AND fr.status = 'pending'
         LIMIT 1
       ) AS incoming_request_id,
       COALESCE(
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
         ),
         (
           SELECT sp.session_id
           FROM session_participants sp
           JOIN voice_sessions vs ON vs.id = sp.session_id
           JOIN spaces s ON s.id = vs.space_id
           WHERE sp.user_id = u.id
             AND sp.left_at IS NULL
             AND sp.status IN ('PENDING', 'JOINED', 'DISCONNECTED')
             AND vs.status IN ('OPEN', 'LIVE', 'EMPTY')
             AND s.status = 'ACTIVE'
             AND (
               s.visibility = 'PUBLIC'
               OR s.owner_user_id = $1
               OR EXISTS (
                 SELECT 1 FROM space_members sm
                 WHERE sm.space_id = s.id AND sm.user_id = $1 AND sm.status = 'ACTIVE'
               )
             )
           LIMIT 1
         )
       ) AS active_room_id
     FROM users u
     JOIN user_profiles up ON up.user_id = u.id
     LEFT JOIN close_friend_scores cfs
       ON cfs.user_low_id = LEAST($1::UUID, u.id) AND cfs.user_high_id = GREATEST($1::UUID, u.id)
     LEFT JOIN close_friend_levels cfl ON cfl.level = cfs.level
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
        : row.outgoing_request_id
          ? 'outgoing_pending'
          : row.incoming_request_id
            ? 'incoming_pending'
            : 'none';

  const friendRequestId = !isBlocked
    ? (row.outgoing_request_id ?? row.incoming_request_id ?? null)
    : null;

  const revealPresence = !isBlocked && (isSelf || (row.is_friend && row.show_active_status));
  const canMessage = !isSelf && !isBlocked && (row.dm_policy === 'everyone' || row.is_friend);
  const canInviteToRoom =
    !isSelf && !isBlocked && (row.room_invite_policy === 'everyone' || row.is_friend);

  return {
    id: row.id,
    ...(row.public_profile_id ? { publicProfileId: row.public_profile_id } : {}),
    username: row.username ?? '',
    displayName: row.display_name,
    bio: isBlocked ? '' : row.bio,
    avatarId: isBlocked ? DEFAULT_AVATAR_ID : resolveAvatarId(row.avatar_id),
    createdAt: row.created_at.toISOString(),
    ...(row.xp_total !== undefined ? { xpTotal: Number(row.xp_total) } : {}),
    ...(row.xp_level !== undefined ? { xpLevel: row.xp_level } : {}),
    friendCount: isBlocked ? 0 : row.friend_count,
    followersCount: isBlocked ? 0 : (row.followers_count ?? 0),
    followingCount: isBlocked ? 0 : (row.following_count ?? 0),
    isFollowing: isBlocked ? false : Boolean(row.is_following),
    ...(!isBlocked && !isSelf && row.cf_level
      ? {
        closeFriend: {
          score: row.cf_score ?? 0,
          level: row.cf_level,
          levelName: row.cf_level_name ?? 'New Connection',
          badgeColor: row.cf_badge_color ?? '#9C8894',
        },
      }
      : {}),
    relationship,
    ...(friendRequestId ? { friendRequestId } : {}),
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
  const trimmed = searchTerm.trim();
  const pattern = `%${escapeLikePattern(trimmed)}%`;

  const res = await query<{
    id: string;
    public_profile_id: string | null;
    username: string;
    display_name: string;
    avatar_id: string;
    created_at: Date;
    is_friend: boolean;
    outgoing_request_id: string | null;
    incoming_request_id: string | null;
  }>(
    db,
    `SELECT
       u.id,
       u.public_profile_id,
       u.username,
       up.display_name,
       up.avatar_id,
       u.created_at,
       EXISTS (
         SELECT 1 FROM friendships f
         WHERE f.user_low_id = LEAST($1::UUID, u.id)
           AND f.user_high_id = GREATEST($1::UUID, u.id)
       ) AS is_friend,
       (
         SELECT fr.id FROM friend_requests fr
         WHERE fr.sender_user_id = $1 AND fr.receiver_user_id = u.id AND fr.status = 'pending'
         LIMIT 1
       ) AS outgoing_request_id,
       (
         SELECT fr.id FROM friend_requests fr
         WHERE fr.sender_user_id = u.id AND fr.receiver_user_id = $1 AND fr.status = 'pending'
         LIMIT 1
       ) AS incoming_request_id
     FROM users u
     JOIN user_profiles up ON up.user_id = u.id
     WHERE u.status = 'active'
       AND u.profile_completed = TRUE
       AND u.username IS NOT NULL
       AND u.id <> $1
       AND (
         u.username ILIKE $2 ESCAPE '\\'
         OR up.display_name ILIKE $2 ESCAPE '\\'
         OR COALESCE(u.public_profile_id, '') ILIKE $2 ESCAPE '\\'
       )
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
    users: slice.map((r) => {
      const relationship: UserSummary['relationship'] = r.is_friend
        ? 'friends'
        : r.outgoing_request_id
          ? 'outgoing_pending'
          : r.incoming_request_id
            ? 'incoming_pending'
            : 'none';
      const friendRequestId = r.outgoing_request_id ?? r.incoming_request_id ?? null;
      return {
        id: r.id,
        ...(r.public_profile_id ? { publicProfileId: r.public_profile_id } : {}),
        username: r.username,
        displayName: r.display_name,
        avatarId: resolveAvatarId(r.avatar_id),
        relationship,
        ...(friendRequestId ? { friendRequestId } : {}),
      };
    }),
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
      await lockUserPair(client, blockerUserId, targetUserId);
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
         SET status = 'cancelled', responded_at = now(), updated_at = now()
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

export interface DiscoveryPersonItem {
  id: string;
  username: string;
  displayName: string;
  bio: string;
  avatarId: ReturnType<typeof resolveAvatarId>;
  isOnline: boolean;
  activeSessionId: string | null;
  activeSpaceId: string | null;
  activeSpaceName: string | null;
  relationship: UserSummary['relationship'];
  friendRequestId: string | null;
  interests: string[];
  createdAt: string;
}

export async function listDiscoveryPeople(
  db: SqlExecutor,
  viewerUserId: string,
  options: {
    tab?: 'for_you' | 'online' | 'following' | 'new' | 'suggested';
    cursor?: string | null;
    limit?: number;
  } = {},
): Promise<{ people: DiscoveryPersonItem[]; nextCursor: string | null }> {
  const tab = options.tab ?? 'for_you';
  const limit = clampPageLimit(options.limit, 15, 30);
  const cursor = decodeCursor(options.cursor);

  const conditions = [
    `u.status = 'active'`,
    `u.profile_completed = TRUE`,
    `u.username IS NOT NULL`,
    `u.id <> $1`,
    `NOT EXISTS (
      SELECT 1 FROM user_blocks b
      WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = u.id)
         OR (b.blocker_user_id = u.id AND b.blocked_user_id = $1)
    )`,
  ];

  const activeSubquery = `EXISTS (
    SELECT 1
    FROM session_participants sp
    JOIN voice_sessions vs ON vs.id = sp.session_id
    WHERE sp.user_id = u.id
      AND sp.left_at IS NULL
      AND sp.status IN ('PENDING', 'JOINED', 'DISCONNECTED')
      AND vs.status IN ('OPEN', 'LIVE', 'EMPTY')
  )`;

  if (tab === 'online') {
    conditions.push(activeSubquery);
  } else if (tab === 'following') {
    conditions.push(`(
      EXISTS (
        SELECT 1 FROM friendships f
        WHERE f.user_low_id = LEAST($1::UUID, u.id)
          AND f.user_high_id = GREATEST($1::UUID, u.id)
      )
      OR EXISTS (
        SELECT 1 FROM user_follows uf
        WHERE uf.follower_user_id = $1 AND uf.followed_user_id = u.id
      )
    )`);
  } else if (tab === 'suggested') {
    conditions.push(`NOT EXISTS (
      SELECT 1 FROM friendships f
      WHERE f.user_low_id = LEAST($1::UUID, u.id)
        AND f.user_high_id = GREATEST($1::UUID, u.id)
    )`);
  }

  if (cursor) {
    conditions.push(`(u.created_at, u.id) < ($2::TIMESTAMPTZ, $3::UUID)`);
  }

  const params: unknown[] = [
    viewerUserId,
    cursor?.ts ?? null,
    cursor?.id ?? null,
    limit + 1,
  ];
  const orderSql =
    tab === 'new'
      ? `ORDER BY u.created_at DESC, u.id DESC`
      : `ORDER BY is_online DESC, u.created_at DESC, u.id DESC`;

  const res = await query<{
    id: string;
    username: string;
    display_name: string;
    bio: string;
    avatar_id: string | null;
    created_at: Date;
    is_online: boolean;
    active_session_id: string | null;
    active_space_id: string | null;
    active_space_name: string | null;
    is_friend: boolean;
    outgoing_request_id: string | null;
    incoming_request_id: string | null;
    interests: string[] | null;
  }>(
    db,
    `SELECT
       u.id,
       u.username,
       up.display_name,
       up.bio,
       up.avatar_id,
       u.created_at,
       ${activeSubquery} AS is_online,
       act.session_id AS active_session_id,
       act.space_id AS active_space_id,
       act.space_name AS active_space_name,
       EXISTS (
         SELECT 1 FROM friendships f
         WHERE f.user_low_id = LEAST($1::UUID, u.id)
           AND f.user_high_id = GREATEST($1::UUID, u.id)
       ) AS is_friend,
       (
         SELECT fr.id FROM friend_requests fr
         WHERE fr.sender_user_id = $1 AND fr.receiver_user_id = u.id AND fr.status = 'pending'
         LIMIT 1
       ) AS outgoing_request_id,
       (
         SELECT fr.id FROM friend_requests fr
         WHERE fr.sender_user_id = u.id AND fr.receiver_user_id = $1 AND fr.status = 'pending'
         LIMIT 1
       ) AS incoming_request_id,
       COALESCE((
         SELECT ARRAY_AGG(DISTINCT spc.category ORDER BY spc.category)
         FROM space_members sm2
         JOIN spaces spc ON spc.id = sm2.space_id
         WHERE sm2.user_id = u.id AND sm2.status = 'ACTIVE' AND spc.status = 'ACTIVE'
       ), ARRAY[]::TEXT[]) AS interests
     FROM users u
     JOIN user_profiles up ON up.user_id = u.id
     LEFT JOIN LATERAL (
       SELECT vs.id AS session_id, vs.space_id, s.name AS space_name
       FROM session_participants sp
       JOIN voice_sessions vs ON vs.id = sp.session_id
       JOIN spaces s ON s.id = vs.space_id
       WHERE sp.user_id = u.id
         AND sp.left_at IS NULL
         AND sp.status IN ('PENDING', 'JOINED', 'DISCONNECTED')
         AND vs.status IN ('OPEN', 'LIVE', 'EMPTY')
         AND s.status = 'ACTIVE'
         AND (
           s.visibility = 'PUBLIC'
           OR s.owner_user_id = $1
           OR EXISTS (
             SELECT 1 FROM space_members smv
             WHERE smv.space_id = s.id AND smv.user_id = $1 AND smv.status = 'ACTIVE'
           )
         )
       ORDER BY sp.joined_at DESC
       LIMIT 1
     ) act ON TRUE
     WHERE ${conditions.filter((c) => !c.startsWith('(u.created_at')).join(' AND ')}
       AND ($2::TIMESTAMPTZ IS NULL OR (u.created_at, u.id) < ($2::TIMESTAMPTZ, $3::UUID))
     ${orderSql}
     LIMIT $4`,
    params,
  );

  const hasMore = res.rows.length > limit;
  const slice = hasMore ? res.rows.slice(0, limit) : res.rows;
  const last = slice.at(-1);

  return {
    people: slice.map((r) => ({
      id: r.id,
      username: r.username,
      displayName: r.display_name,
      bio: r.bio ?? '',
      avatarId: resolveAvatarId(r.avatar_id),
      isOnline: Boolean(r.is_online && r.active_session_id),
      activeSessionId: r.active_session_id,
      activeSpaceId: r.active_space_id,
      activeSpaceName: r.active_space_name,
      relationship: r.is_friend
        ? 'friends'
        : r.outgoing_request_id
          ? 'outgoing_pending'
          : r.incoming_request_id
            ? 'incoming_pending'
            : 'none',
      friendRequestId: r.outgoing_request_id ?? r.incoming_request_id ?? null,
      interests: Array.isArray(r.interests) ? r.interests.slice(0, 4) : [],
      createdAt: r.created_at.toISOString(),
    })),
    nextCursor:
      hasMore && last ? encodeCursor({ ts: last.created_at.toISOString(), id: last.id }) : null,
  };
}
