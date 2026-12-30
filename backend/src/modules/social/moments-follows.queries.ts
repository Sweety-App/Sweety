import type { Pool, PoolClient } from 'pg';
import { resolveAvatarId } from '../../types/contracts.js';
import { AppError } from '../../utils/errors.js';
import {
  type SqlExecutor,
  decodeCursor,
  encodeCursor,
  query,
  withTransaction,
} from '../../database/connection/pool.js';
import { recordVerifiedActivityEventTx } from '../tasks/tasks.queries.js';

export interface FollowUserSummary {
  id: string;
  username: string;
  displayName: string;
  avatarId: string;
  followedAt: string;
  isMutualFriend: boolean;
}

export interface MomentPostItem {
  id: string;
  author: {
    id: string;
    username: string;
    displayName: string;
    avatarId: string;
  };
  body: string;
  category: string;
  spaceId: string | null;
  likesCount: number;
  commentsCount: number;
  isLikedByMe: boolean;
  visibility: 'PUBLIC' | 'FRIENDS';
  createdAt: string;
}

export interface MomentCommentItem {
  id: string;
  momentId: string;
  author: {
    id: string;
    publicProfileId?: string;
    username: string;
    displayName: string;
    avatarId: string;
  };
  body: string;
  canDelete: boolean;
  createdAt: string;
}

export async function followUser(
  pool: Pool,
  followerUserId: string,
  targetUserId: string,
): Promise<{ following: boolean; alreadyFollowing: boolean }> {
  if (followerUserId === targetUserId) {
    throw new AppError(400, 'SELF_FOLLOW', 'You cannot follow yourself.');
  }

  return withTransaction(pool, async (client) => {
    const checkRes = await client.query<{ active: boolean; blocked: boolean }>(
      `SELECT
         EXISTS (SELECT 1 FROM users WHERE id = $2 AND status = 'active') AS active,
         EXISTS (
           SELECT 1 FROM user_blocks
           WHERE (blocker_user_id = $1 AND blocked_user_id = $2)
              OR (blocker_user_id = $2 AND blocked_user_id = $1)
         ) AS blocked`,
      [followerUserId, targetUserId],
    );
    const flags = checkRes.rows[0];
    if (!flags?.active) {
      throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
    }
    if (flags.blocked) {
      throw new AppError(403, 'USER_BLOCKED', 'Cannot follow a blocked user.');
    }

    const insRes = await client.query<{ created_at: Date }>(
      `INSERT INTO user_follows (follower_user_id, followed_user_id)
       VALUES ($1, $2)
       ON CONFLICT (follower_user_id, followed_user_id) DO NOTHING
       RETURNING created_at`,
      [followerUserId, targetUserId],
    );
    const newlyInserted = Boolean(insRes.rows[0]);

    if (newlyInserted) {
      const nameRes = await client.query<{ display_name: string }>(
        `SELECT display_name FROM user_profiles WHERE user_id = $1`,
        [followerUserId],
      );
      const actorName = nameRes.rows[0]?.display_name ?? 'Someone';

      await client.query(
        `INSERT INTO notifications (user_id, type, title, body, target_route)
         VALUES ($1, 'new_follower', 'New Follower', $2, $3)`,
        [targetUserId, `${actorName} started following you.`, `/users/${followerUserId}`],
      );

      await recordVerifiedActivityEventTx(client, {
        userId: followerUserId,
        eventType: 'USER_FOLLOWED',
        idempotencyKey: `follow:${targetUserId}`,
        payload: { targetUserId },
      });
      await recordVerifiedActivityEventTx(client, {
        userId: targetUserId,
        eventType: 'FOLLOWER_GAINED',
        idempotencyKey: `follower:${followerUserId}`,
        payload: { followerUserId },
      });
    }

    return { following: true, alreadyFollowing: !newlyInserted };
  });
}

export async function unfollowUser(
  pool: Pool,
  followerUserId: string,
  targetUserId: string,
): Promise<void> {
  await query(
    pool,
    `DELETE FROM user_follows WHERE follower_user_id = $1 AND followed_user_id = $2`,
    [followerUserId, targetUserId],
  );
}

export async function listFollowing(
  db: SqlExecutor,
  viewerUserId: string,
  targetUserId: string,
  options: { cursor?: string | null; limit?: number } = {},
): Promise<{ users: FollowUserSummary[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 100);
  const cursor = decodeCursor(options.cursor);
  const res = await query<{
    id: string;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
    created_at: Date;
    is_mutual: boolean;
  }>(
    db,
    `SELECT u.id, u.username, up.display_name, up.avatar_id, uf.created_at,
            EXISTS (
              SELECT 1 FROM friendships f
              WHERE f.user_low_id = LEAST($1::UUID, u.id)
                AND f.user_high_id = GREATEST($1::UUID, u.id)
            ) AS is_mutual
     FROM user_follows uf
     JOIN users u ON u.id = uf.followed_user_id
     JOIN user_profiles up ON up.user_id = u.id
     WHERE uf.follower_user_id = $2
       AND u.status = 'active'
       AND NOT EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = u.id)
            OR (b.blocker_user_id = u.id AND b.blocked_user_id = $1)
       )
       AND ($3::TIMESTAMPTZ IS NULL OR (uf.created_at, u.id) < ($3::TIMESTAMPTZ, $4::UUID))
     ORDER BY uf.created_at DESC, u.id DESC
     LIMIT $5`,
    [viewerUserId, targetUserId, cursor?.ts ?? null, cursor?.id ?? null, limit + 1],
  );

  const hasMore = res.rows.length > limit;
  const slice = hasMore ? res.rows.slice(0, limit) : res.rows;
  const last = slice.at(-1);
  return {
    users: slice.map((r) => ({
      id: r.id,
      username: r.username ?? '',
      displayName: r.display_name,
      avatarId: resolveAvatarId(r.avatar_id),
      followedAt: r.created_at.toISOString(),
      isMutualFriend: r.is_mutual,
    })),
    nextCursor: hasMore && last ? encodeCursor({ ts: last.created_at.toISOString(), id: last.id }) : null,
  };
}

export async function listFollowers(
  db: SqlExecutor,
  viewerUserId: string,
  targetUserId: string,
  options: { cursor?: string | null; limit?: number } = {},
): Promise<{ users: FollowUserSummary[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 100);
  const cursor = decodeCursor(options.cursor);
  const res = await query<{
    id: string;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
    created_at: Date;
    is_mutual: boolean;
  }>(
    db,
    `SELECT u.id, u.username, up.display_name, up.avatar_id, uf.created_at,
            EXISTS (
              SELECT 1 FROM friendships f
              WHERE f.user_low_id = LEAST($1::UUID, u.id)
                AND f.user_high_id = GREATEST($1::UUID, u.id)
            ) AS is_mutual
     FROM user_follows uf
     JOIN users u ON u.id = uf.follower_user_id
     JOIN user_profiles up ON up.user_id = u.id
     WHERE uf.followed_user_id = $2
       AND u.status = 'active'
       AND NOT EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = u.id)
            OR (b.blocker_user_id = u.id AND b.blocked_user_id = $1)
       )
       AND ($3::TIMESTAMPTZ IS NULL OR (uf.created_at, u.id) < ($3::TIMESTAMPTZ, $4::UUID))
     ORDER BY uf.created_at DESC, u.id DESC
     LIMIT $5`,
    [viewerUserId, targetUserId, cursor?.ts ?? null, cursor?.id ?? null, limit + 1],
  );

  const hasMore = res.rows.length > limit;
  const slice = hasMore ? res.rows.slice(0, limit) : res.rows;
  const last = slice.at(-1);
  return {
    users: slice.map((r) => ({
      id: r.id,
      username: r.username ?? '',
      displayName: r.display_name,
      avatarId: resolveAvatarId(r.avatar_id),
      followedAt: r.created_at.toISOString(),
      isMutualFriend: r.is_mutual,
    })),
    nextCursor: hasMore && last ? encodeCursor({ ts: last.created_at.toISOString(), id: last.id }) : null,
  };
}

export async function createMoment(
  pool: Pool,
  input: {
    authorUserId: string;
    body: string;
    category?: string;
    visibility?: 'PUBLIC' | 'FRIENDS';
    spaceId?: string | null;
  },
): Promise<MomentPostItem> {
  return withTransaction(pool, async (client) => {
    if (input.spaceId) {
      const spRes = await client.query<{
        id: string;
        status: string;
        visibility: string;
        owner_user_id: string;
        member_role: string | null;
        member_status: string | null;
        ban_is_permanent: boolean | null;
        ban_expires_at: Date | null;
      }>(
        `SELECT s.id, s.status, s.visibility, s.owner_user_id,
                sm.role AS member_role, sm.status AS member_status,
                sm.ban_is_permanent, sm.ban_expires_at
         FROM spaces s
         LEFT JOIN LATERAL (
           SELECT role, status, ban_is_permanent, ban_expires_at
           FROM space_members
           WHERE space_id = s.id AND user_id = $2
           ORDER BY (status = 'ACTIVE') DESC, updated_at DESC
           LIMIT 1
         ) sm ON TRUE
         WHERE s.id = $1`,
        [input.spaceId, input.authorUserId],
      );
      const sp = spRes.rows[0];
      if (!sp) {
        throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');
      }
      if (sp.status !== 'ACTIVE') {
        throw new AppError(409, 'SPACE_NOT_ACTIVE', 'Cannot link a Moment to an inactive Space.');
      }
      const isActivelyBanned =
        sp.member_status === 'BANNED' &&
        (Boolean(sp.ban_is_permanent) || !sp.ban_expires_at || sp.ban_expires_at.getTime() > Date.now());
      if (isActivelyBanned) {
        throw new AppError(403, 'SPACE_BANNED', 'You are blocked from this Space.');
      }
      if (sp.visibility !== 'PUBLIC' && sp.owner_user_id !== input.authorUserId && sp.member_status !== 'ACTIVE') {
        throw new AppError(403, 'PRIVATE_SPACE_FORBIDDEN', 'Join the Space before sharing Moments to it.');
      }
    }

    const ins = await client.query<{
      id: string;
      body: string;
      category: string;
      space_id: string | null;
      likes_count: number;
      comments_count: number;
      visibility: 'PUBLIC' | 'FRIENDS';
      created_at: Date;
    }>(
      `INSERT INTO moments (author_user_id, body, category, space_id, visibility)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, body, category, space_id, likes_count, comments_count, visibility, created_at`,
      [
        input.authorUserId,
        input.body.trim(),
        input.category ?? 'general',
        input.spaceId ?? null,
        input.visibility ?? 'PUBLIC',
      ],
    );
    const authorRes = await client.query<{
      username: string | null;
      display_name: string;
      avatar_id: string | null;
    }>(
      `SELECT u.username, up.display_name, up.avatar_id
       FROM users u JOIN user_profiles up ON up.user_id = u.id
       WHERE u.id = $1`,
      [input.authorUserId],
    );
    const author = authorRes.rows[0]!;
    const row = ins.rows[0]!;

    await recordVerifiedActivityEventTx(client, {
      userId: input.authorUserId,
      eventType: 'FIRST_DAY_COMPLETED',
      idempotencyKey: `first_day:${input.authorUserId}`,
      payload: { source: 'moment_created', momentId: row.id },
    });

    return {
      id: row.id,
      author: {
        id: input.authorUserId,
        username: author.username ?? '',
        displayName: author.display_name,
        avatarId: resolveAvatarId(author.avatar_id),
      },
      body: row.body,
      category: row.category,
      spaceId: row.space_id,
      likesCount: row.likes_count,
      commentsCount: row.comments_count,
      isLikedByMe: false,
      visibility: row.visibility,
      createdAt: row.created_at.toISOString(),
    };
  });
}

async function assertAccessibleMoment(
  db: SqlExecutor | PoolClient,
  momentId: string,
  viewerUserId: string,
  forUpdate = false,
): Promise<{
  id: string;
  author_user_id: string;
  visibility: 'PUBLIC' | 'FRIENDS';
  likes_count: number;
  comments_count: number;
  body: string;
  category: string;
  space_id: string | null;
  created_at: Date;
}> {
  const lockSql = forUpdate ? 'FOR UPDATE OF m' : '';
  const mRes = await query<{
    id: string;
    author_user_id: string;
    visibility: 'PUBLIC' | 'FRIENDS';
    likes_count: number;
    comments_count: number;
    body: string;
    category: string;
    space_id: string | null;
    created_at: Date;
    author_status: string;
    is_blocked: boolean;
    is_friend: boolean;
  }>(
    db,
    `SELECT
       m.id, m.author_user_id, m.visibility, m.likes_count, m.comments_count,
       m.body, m.category, m.space_id, m.created_at,
       u.status AS author_status,
       EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE (b.blocker_user_id = $2 AND b.blocked_user_id = m.author_user_id)
            OR (b.blocker_user_id = m.author_user_id AND b.blocked_user_id = $2)
       ) AS is_blocked,
       EXISTS (
         SELECT 1 FROM friendships f
         WHERE f.user_low_id = LEAST($2::UUID, m.author_user_id)
           AND f.user_high_id = GREATEST($2::UUID, m.author_user_id)
       ) AS is_friend
     FROM moments m
     JOIN users u ON u.id = m.author_user_id
     WHERE m.id = $1 AND m.status = 'active'
     ${lockSql}`,
    [momentId, viewerUserId],
  );
  const moment = mRes.rows[0];
  if (!moment || moment.author_status !== 'active') {
    throw new AppError(404, 'MOMENT_NOT_FOUND', 'Moment not found.');
  }
  if (moment.is_blocked) {
    throw new AppError(403, 'USER_BLOCKED', 'Cannot interact with this post.');
  }
  if (moment.visibility === 'FRIENDS' && moment.author_user_id !== viewerUserId && !moment.is_friend) {
    throw new AppError(403, 'MOMENT_FORBIDDEN', 'Only friends can access this Moment.');
  }
  return moment;
}

export async function getMomentById(
  db: SqlExecutor,
  momentId: string,
  viewerUserId: string,
): Promise<MomentPostItem> {
  const m = await assertAccessibleMoment(db, momentId, viewerUserId, false);
  const authorRes = await query<{
    username: string | null;
    display_name: string;
    avatar_id: string | null;
    is_liked: boolean;
  }>(
    db,
    `SELECT u.username, up.display_name, up.avatar_id,
            EXISTS (SELECT 1 FROM moment_likes ml WHERE ml.moment_id = $1 AND ml.user_id = $3) AS is_liked
     FROM users u
     JOIN user_profiles up ON up.user_id = u.id
     WHERE u.id = $2`,
    [momentId, m.author_user_id, viewerUserId],
  );
  const a = authorRes.rows[0]!;
  return {
    id: m.id,
    author: {
      id: m.author_user_id,
      username: a.username ?? '',
      displayName: a.display_name,
      avatarId: resolveAvatarId(a.avatar_id),
    },
    body: m.body,
    category: m.category,
    spaceId: m.space_id,
    likesCount: m.likes_count,
    commentsCount: m.comments_count,
    isLikedByMe: Boolean(a.is_liked),
    visibility: m.visibility,
    createdAt: m.created_at.toISOString(),
  };
}

export async function listMoments(
  db: SqlExecutor,
  viewerUserId: string,
  options: { feed?: 'all' | 'following' | 'mine'; authorId?: string; cursor?: string | null; limit?: number } = {},
): Promise<{ moments: MomentPostItem[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 50);
  const cursor = decodeCursor(options.cursor);
  const feed = options.feed ?? 'all';

  const res = await query<{
    id: string;
    author_id: string;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
    body: string;
    category: string;
    space_id: string | null;
    likes_count: number;
    comments_count: number;
    is_liked: boolean;
    visibility: 'PUBLIC' | 'FRIENDS';
    created_at: Date;
  }>(
    db,
    `SELECT
       m.id, m.author_user_id AS author_id, u.username, up.display_name, up.avatar_id,
       m.body, m.category, m.space_id, m.likes_count, m.comments_count, m.visibility, m.created_at,
       EXISTS (SELECT 1 FROM moment_likes ml WHERE ml.moment_id = m.id AND ml.user_id = $1) AS is_liked
     FROM moments m
     JOIN users u ON u.id = m.author_user_id
     JOIN user_profiles up ON up.user_id = u.id
     WHERE m.status = 'active'
       AND u.status = 'active'
       AND NOT EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = u.id)
            OR (b.blocker_user_id = u.id AND b.blocked_user_id = $1)
       )
       AND (
         m.visibility = 'PUBLIC'
         OR m.author_user_id = $1
         OR EXISTS (
           SELECT 1 FROM friendships f
           WHERE f.user_low_id = LEAST($1::UUID, m.author_user_id)
             AND f.user_high_id = GREATEST($1::UUID, m.author_user_id)
         )
       )
       AND ($2::UUID IS NULL OR m.author_user_id = $2)
       AND (
         $3::TEXT <> 'mine' OR m.author_user_id = $1
       )
       AND (
         $3::TEXT <> 'following'
         OR m.author_user_id = $1
         OR EXISTS (SELECT 1 FROM user_follows uf WHERE uf.follower_user_id = $1 AND uf.followed_user_id = m.author_user_id)
         OR EXISTS (
           SELECT 1 FROM friendships f
           WHERE f.user_low_id = LEAST($1::UUID, m.author_user_id)
             AND f.user_high_id = GREATEST($1::UUID, m.author_user_id)
         )
       )
       AND ($4::TIMESTAMPTZ IS NULL OR (m.created_at, m.id) < ($4::TIMESTAMPTZ, $5::UUID))
     ORDER BY m.created_at DESC, m.id DESC
     LIMIT $6`,
    [viewerUserId, options.authorId ?? null, feed, cursor?.ts ?? null, cursor?.id ?? null, limit + 1],
  );

  const hasMore = res.rows.length > limit;
  const slice = hasMore ? res.rows.slice(0, limit) : res.rows;
  const last = slice.at(-1);
  return {
    moments: slice.map((r) => ({
      id: r.id,
      author: {
        id: r.author_id,
        username: r.username ?? '',
        displayName: r.display_name,
        avatarId: resolveAvatarId(r.avatar_id),
      },
      body: r.body,
      category: r.category,
      spaceId: r.space_id,
      likesCount: r.likes_count,
      commentsCount: r.comments_count,
      isLikedByMe: Boolean(r.is_liked),
      visibility: r.visibility,
      createdAt: r.created_at.toISOString(),
    })),
    nextCursor: hasMore && last ? encodeCursor({ ts: last.created_at.toISOString(), id: last.id }) : null,
  };
}

export async function likeMoment(
  pool: Pool,
  momentId: string,
  userId: string,
): Promise<{ liked: boolean; likesCount: number }> {
  return withTransaction(pool, async (client) => {
    const moment = await assertAccessibleMoment(client, momentId, userId, true);

    const ins = await client.query<{ moment_id: string }>(
      `INSERT INTO moment_likes (moment_id, user_id)
       VALUES ($1, $2)
       ON CONFLICT (moment_id, user_id) DO NOTHING
       RETURNING moment_id`,
      [momentId, userId],
    );
    let likesCount = moment.likes_count;
    if (ins.rows[0]) {
      const upd = await client.query<{ likes_count: number }>(
        `UPDATE moments SET likes_count = likes_count + 1, updated_at = now()
         WHERE id = $1 RETURNING likes_count`,
        [momentId],
      );
      likesCount = upd.rows[0]!.likes_count;

      if (moment.author_user_id !== userId) {
        const likerRes = await client.query<{ display_name: string }>(
          `SELECT display_name FROM user_profiles WHERE user_id = $1`,
          [userId],
        );
        const likerName = likerRes.rows[0]?.display_name ?? 'Someone';
        await client.query(
          `INSERT INTO notifications (user_id, type, title, body, target_route)
           VALUES ($1, 'moment_like', 'New Moment Like', $2, '/moments')`,
          [moment.author_user_id, `${likerName} liked your moment.`],
        );

        await recordVerifiedActivityEventTx(client, {
          userId,
          eventType: 'POST_LIKED',
          idempotencyKey: `like:${momentId}`,
          payload: { momentId },
        });
        await recordVerifiedActivityEventTx(client, {
          userId: moment.author_user_id,
          eventType: 'POST_LIKE_RECEIVED',
          idempotencyKey: `liked_by:${momentId}:${userId}`,
          payload: { momentId, likerUserId: userId },
        });
      }
    }
    return { liked: true, likesCount };
  });
}

export async function unlikeMoment(
  pool: Pool,
  momentId: string,
  userId: string,
): Promise<{ liked: boolean; likesCount: number }> {
  return withTransaction(pool, async (client) => {
    const moment = await assertAccessibleMoment(client, momentId, userId, true);
    const del = await client.query<{ moment_id: string }>(
      `DELETE FROM moment_likes WHERE moment_id = $1 AND user_id = $2 RETURNING moment_id`,
      [momentId, userId],
    );
    if (del.rows[0]) {
      const upd = await client.query<{ likes_count: number }>(
        `UPDATE moments SET likes_count = GREATEST(0, likes_count - 1), updated_at = now()
         WHERE id = $1 RETURNING likes_count`,
        [momentId],
      );
      return { liked: false, likesCount: upd.rows[0]?.likes_count ?? 0 };
    }
    return { liked: false, likesCount: moment.likes_count };
  });
}

export async function deleteMoment(
  pool: Pool,
  momentId: string,
  actorUserId: string,
): Promise<{ deleted: true; momentId: string }> {
  return withTransaction(pool, async (client) => {
    const mRes = await client.query<{ id: string; author_user_id: string }>(
      `SELECT id, author_user_id
       FROM moments
       WHERE id = $1 AND status = 'active'
       FOR UPDATE`,
      [momentId],
    );
    const moment = mRes.rows[0];
    if (!moment) {
      throw new AppError(404, 'MOMENT_NOT_FOUND', 'Moment not found.');
    }

    if (moment.author_user_id !== actorUserId && !(await isPlatformStaffUser(client, actorUserId))) {
      throw new AppError(403, 'FORBIDDEN', 'You cannot delete this Moment.');
    }

    await client.query(
      `UPDATE moments SET status = 'deleted', updated_at = now() WHERE id = $1`,
      [momentId],
    );
    return { deleted: true, momentId };
  });
}

async function isPlatformStaffUser(db: SqlExecutor, userId: string): Promise<boolean> {
  const res = await query<{ role: string }>(db, `SELECT role FROM users WHERE id = $1`, [userId]);
  const role = res.rows[0]?.role ?? 'user';
  return role === 'admin' || role === 'moderator';
}

export async function listMomentComments(
  db: SqlExecutor,
  momentId: string,
  viewerUserId: string,
  options: { cursor?: string | null; limit?: number } = {},
): Promise<{ comments: MomentCommentItem[]; nextCursor: string | null }> {
  const moment = await assertAccessibleMoment(db, momentId, viewerUserId, false);
  const isStaff = await isPlatformStaffUser(db, viewerUserId);

  const limit = Math.min(Math.max(options.limit ?? 20, 1), 50);
  const cursor = decodeCursor(options.cursor);

  const res = await query<{
    id: string;
    moment_id: string;
    author_user_id: string;
    public_profile_id: string | null;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
    body: string;
    created_at: Date;
  }>(
    db,
    `SELECT mc.id, mc.moment_id, mc.author_user_id, u.public_profile_id, u.username,
            COALESCE(NULLIF(btrim(up.display_name), ''), u.username, 'User') AS display_name,
            up.avatar_id, mc.body, mc.created_at
     FROM moment_comments mc
     JOIN users u ON u.id = mc.author_user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     WHERE mc.moment_id = $1
       AND mc.status = 'active'
       AND u.status = 'active'
       AND NOT EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE (b.blocker_user_id = $2 AND b.blocked_user_id = mc.author_user_id)
            OR (b.blocker_user_id = mc.author_user_id AND b.blocked_user_id = $2)
       )
       AND ($3::TIMESTAMPTZ IS NULL OR (mc.created_at, mc.id) < ($3::TIMESTAMPTZ, $4::UUID))
     ORDER BY mc.created_at DESC, mc.id DESC
     LIMIT $5`,
    [momentId, viewerUserId, cursor?.ts ?? null, cursor?.id ?? null, limit + 1],
  );

  const hasMore = res.rows.length > limit;
  const slice = hasMore ? res.rows.slice(0, limit) : res.rows;
  const last = slice.at(-1);

  return {
    comments: slice.map((r) => ({
      id: r.id,
      momentId: r.moment_id,
      author: {
        id: r.author_user_id,
        ...(r.public_profile_id ? { publicProfileId: r.public_profile_id } : {}),
        username: r.username ?? '',
        displayName: r.display_name,
        avatarId: resolveAvatarId(r.avatar_id),
      },
      body: r.body,
      canDelete: r.author_user_id === viewerUserId || moment.author_user_id === viewerUserId || isStaff,
      createdAt: r.created_at.toISOString(),
    })),
    nextCursor: hasMore && last ? encodeCursor({ ts: last.created_at.toISOString(), id: last.id }) : null,
  };
}

export async function createMomentComment(
  pool: Pool,
  input: { momentId: string; authorUserId: string; body: string },
): Promise<{ comment: MomentCommentItem; commentsCount: number }> {
  const trimmedBody = input.body.trim();
  if (!trimmedBody || trimmedBody.length > 300) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Comment must be between 1 and 300 characters.');
  }

  return withTransaction(pool, async (client) => {
    const moment = await assertAccessibleMoment(client, input.momentId, input.authorUserId, true);

    const ins = await client.query<{ id: string; created_at: Date }>(
      `INSERT INTO moment_comments (moment_id, author_user_id, body)
       VALUES ($1, $2, $3)
       RETURNING id, created_at`,
      [input.momentId, input.authorUserId, trimmedBody],
    );
    const commentRow = ins.rows[0]!;

    const upd = await client.query<{ comments_count: number }>(
      `UPDATE moments
       SET comments_count = comments_count + 1, updated_at = now()
       WHERE id = $1
       RETURNING comments_count`,
      [input.momentId],
    );
    const commentsCount = upd.rows[0]!.comments_count;

    const authorRes = await client.query<{
      public_profile_id: string | null;
      username: string | null;
      display_name: string;
      avatar_id: string | null;
    }>(
      `SELECT u.public_profile_id, u.username,
              COALESCE(NULLIF(btrim(up.display_name), ''), u.username, 'User') AS display_name,
              up.avatar_id
       FROM users u
       LEFT JOIN user_profiles up ON up.user_id = u.id
       WHERE u.id = $1`,
      [input.authorUserId],
    );
    const author = authorRes.rows[0]!;

    if (moment.author_user_id !== input.authorUserId) {
      await client.query(
        `INSERT INTO notifications (user_id, type, title, body, target_route)
         VALUES ($1, 'moment_comment', 'New Moment Comment', $2, '/moments')`,
        [moment.author_user_id, `${author.display_name} commented on your moment.`],
      );
    }

    return {
      commentsCount,
      comment: {
        id: commentRow.id,
        momentId: input.momentId,
        author: {
          id: input.authorUserId,
          ...(author.public_profile_id ? { publicProfileId: author.public_profile_id } : {}),
          username: author.username ?? '',
          displayName: author.display_name,
          avatarId: resolveAvatarId(author.avatar_id),
        },
        body: trimmedBody,
        canDelete: true,
        createdAt: commentRow.created_at.toISOString(),
      },
    };
  });
}

export async function deleteMomentComment(
  pool: Pool,
  input: { momentId: string; commentId: string; actorUserId: string },
): Promise<{ deleted: true; commentId: string; commentsCount: number }> {
  return withTransaction(pool, async (client) => {
    const rowRes = await client.query<{
      id: string;
      comment_author_id: string;
      moment_author_id: string;
      moment_status: string;
      comment_status: string;
      comments_count: number;
    }>(
      `SELECT mc.id,
              mc.author_user_id AS comment_author_id,
              m.author_user_id AS moment_author_id,
              m.status AS moment_status,
              mc.status AS comment_status,
              m.comments_count
       FROM moment_comments mc
       JOIN moments m ON m.id = mc.moment_id
       WHERE mc.id = $1 AND mc.moment_id = $2
       FOR UPDATE OF mc, m`,
      [input.commentId, input.momentId],
    );
    const row = rowRes.rows[0];
    if (!row || row.moment_status !== 'active' || row.comment_status !== 'active') {
      throw new AppError(404, 'COMMENT_NOT_FOUND', 'Comment not found.');
    }

    const isStaff = await isPlatformStaffUser(client, input.actorUserId);

    if (
      row.comment_author_id !== input.actorUserId &&
      row.moment_author_id !== input.actorUserId &&
      !isStaff
    ) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to delete this comment.');
    }

    await client.query(
      `UPDATE moment_comments
       SET status = 'deleted', deleted_at = now(), deleted_by_user_id = $2, updated_at = now()
       WHERE id = $1`,
      [input.commentId, input.actorUserId],
    );
    const upd = await client.query<{ comments_count: number }>(
      `UPDATE moments
       SET comments_count = GREATEST(0, comments_count - 1), updated_at = now()
       WHERE id = $1
       RETURNING comments_count`,
      [input.momentId],
    );

    return {
      deleted: true,
      commentId: input.commentId,
      commentsCount: upd.rows[0]?.comments_count ?? Math.max(0, row.comments_count - 1),
    };
  });
}

export async function recordValidatedShare(
  pool: Pool,
  input: {
    userId: string;
    targetType: 'space' | 'session' | 'game' | 'profile' | 'app';
    targetId?: string | null;
    recipientUserId?: string | null;
    channel?: string;
    idempotencyKey: string;
  },
): Promise<{ shareId: string; idempotentReplay: boolean }> {
  return withTransaction(pool, async (client) => {
    if (input.targetType === 'space' && input.targetId) {
      const exists = await client.query(`SELECT 1 FROM spaces WHERE id = $1 AND status = 'ACTIVE'`, [input.targetId]);
      if (!exists.rows[0]) throw new AppError(404, 'SPACE_NOT_FOUND', 'Shared Space not found.');
    }
    if (input.targetType === 'session' && input.targetId) {
      const exists = await client.query(`SELECT 1 FROM voice_sessions WHERE id = $1`, [input.targetId]);
      if (!exists.rows[0]) throw new AppError(404, 'SESSION_NOT_FOUND', 'Shared session not found.');
    }
    if (input.recipientUserId) {
      if (input.recipientUserId === input.userId) {
        throw new AppError(400, 'INVALID_RECIPIENT', 'Choose another user to share with.');
      }
      const exists = await client.query(`SELECT 1 FROM users WHERE id = $1 AND status = 'active'`, [input.recipientUserId]);
      if (!exists.rows[0]) throw new AppError(404, 'USER_NOT_FOUND', 'Share recipient not found.');
    }

    const ins = await client.query<{ id: string }>(
      `INSERT INTO share_actions (user_id, target_type, target_id, recipient_user_id, channel, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, idempotency_key) DO NOTHING
       RETURNING id`,
      [
        input.userId,
        input.targetType,
        input.targetId ?? null,
        input.recipientUserId ?? null,
        input.channel ?? 'in_app',
        input.idempotencyKey,
      ],
    );

    if (!ins.rows[0]) {
      const prev = await client.query<{ id: string }>(
        `SELECT id FROM share_actions WHERE user_id = $1 AND idempotency_key = $2`,
        [input.userId, input.idempotencyKey],
      );
      return { shareId: prev.rows[0]!.id, idempotentReplay: true };
    }

    const shareId = ins.rows[0].id;
    await recordVerifiedActivityEventTx(client, {
      userId: input.userId,
      eventType: 'VALID_SHARE_COMPLETED',
      idempotencyKey: `share:${shareId}`,
      payload: { shareId, targetType: input.targetType, targetId: input.targetId ?? null },
    });

    return { shareId, idempotentReplay: false };
  });
}
