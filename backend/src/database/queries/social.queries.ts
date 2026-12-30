import type { Pool, PoolClient } from 'pg';
import {
  type DmMessage,
  type DmThreadSummary,
  type FriendDetails,
  type FriendItem,
  type FriendRequestItem,
  type NotificationItem,
  type RelationshipStatusResponse,
  type SendFriendRequestResponse,
  resolveAvatarId,
} from '../../types/contracts.js';
import { AppError, mapPgError } from '../../utils/errors.js';
import {
  type SqlExecutor,
  decodeCursor,
  encodeCursor,
  lockUserPair,
  query,
  withTransaction,
} from '../connection/pool.js';
import { recordCloseFriendSignalTx } from '../../modules/social/close-friends.service.js';
import { recordVerifiedActivityEventTx } from '../../modules/tasks/tasks.queries.js';

export async function listFriends(
  db: SqlExecutor,
  userId: string,
  options: { cursor?: string | null; limit?: number } = {},
): Promise<{ friends: FriendItem[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 100);
  const cursor = decodeCursor(options.cursor);

  const res = await query<{
    friend_id: string;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
    bio: string;
    friends_since: Date;
    is_online: boolean;
  }>(
    db,
    `SELECT
       u.id AS friend_id,
       u.username,
       up.display_name,
       up.avatar_id,
       up.bio,
       f.created_at AS friends_since,
       (
         up.show_active_status AND EXISTS (
           SELECT 1 FROM room_participants rp
           JOIN rooms r ON r.id = rp.room_id
           WHERE rp.user_id = u.id AND rp.left_at IS NULL AND r.status = 'live'
         )
       ) AS is_online
     FROM friendships f
     JOIN users u ON u.id = CASE WHEN f.user_low_id = $1 THEN f.user_high_id ELSE f.user_low_id END
     JOIN user_profiles up ON up.user_id = u.id
     WHERE (f.user_low_id = $1 OR f.user_high_id = $1)
       AND u.status = 'active'
       AND ($2::TIMESTAMPTZ IS NULL OR (f.created_at, u.id) < ($2::TIMESTAMPTZ, $3::UUID))
     ORDER BY f.created_at DESC, u.id DESC
     LIMIT $4`,
    [userId, cursor?.ts ?? null, cursor?.id ?? null, limit + 1],
  );

  const hasMore = res.rows.length > limit;
  const slice = hasMore ? res.rows.slice(0, limit) : res.rows;
  const last = slice.at(-1);

  return {
    friends: slice.map((r) => ({
      id: r.friend_id,
      username: r.username ?? '',
      displayName: r.display_name,
      avatarId: resolveAvatarId(r.avatar_id),
      bio: r.bio,
      friendsSince: r.friends_since.toISOString(),
      isOnline: r.is_online,
    })),
    nextCursor:
      hasMore && last
        ? encodeCursor({ ts: last.friends_since.toISOString(), id: last.friend_id })
        : null,
  };
}

export async function listIncomingFriendRequests(
  db: SqlExecutor,
  userId: string,
  options: { cursor?: string | null; limit?: number } = {},
): Promise<{ requests: FriendRequestItem[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 100);
  const cursor = decodeCursor(options.cursor);

  const res = await query<{
    id: string;
    created_at: Date;
    updated_at: Date;
    peer_id: string;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
  }>(
    db,
    `SELECT
       fr.id,
       fr.created_at,
       fr.updated_at,
       u.id AS peer_id,
       u.username,
       up.display_name,
       up.avatar_id
     FROM friend_requests fr
     JOIN users u ON u.id = fr.sender_user_id
     JOIN user_profiles up ON up.user_id = u.id
     WHERE fr.status = 'pending'
       AND fr.receiver_user_id = $1
       AND u.status = 'active'
       AND NOT EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = u.id)
            OR (b.blocker_user_id = u.id AND b.blocked_user_id = $1)
       )
       AND ($2::TIMESTAMPTZ IS NULL OR (fr.created_at, fr.id) < ($2::TIMESTAMPTZ, $3::UUID))
     ORDER BY fr.created_at DESC, fr.id DESC
     LIMIT $4`,
    [userId, cursor?.ts ?? null, cursor?.id ?? null, limit + 1],
  );

  const hasMore = res.rows.length > limit;
  const slice = hasMore ? res.rows.slice(0, limit) : res.rows;
  const last = slice.at(-1);

  return {
    requests: slice.map((r) => ({
      id: r.id,
      direction: 'incoming',
      user: {
        id: r.peer_id,
        username: r.username ?? '',
        displayName: r.display_name,
        avatarId: resolveAvatarId(r.avatar_id),
      },
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
    })),
    nextCursor:
      hasMore && last ? encodeCursor({ ts: last.created_at.toISOString(), id: last.id }) : null,
  };
}

export async function listOutgoingFriendRequests(
  db: SqlExecutor,
  userId: string,
  options: { cursor?: string | null; limit?: number } = {},
): Promise<{ requests: FriendRequestItem[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 100);
  const cursor = decodeCursor(options.cursor);

  const res = await query<{
    id: string;
    created_at: Date;
    updated_at: Date;
    peer_id: string;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
  }>(
    db,
    `SELECT
       fr.id,
       fr.created_at,
       fr.updated_at,
       u.id AS peer_id,
       u.username,
       up.display_name,
       up.avatar_id
     FROM friend_requests fr
     JOIN users u ON u.id = fr.receiver_user_id
     JOIN user_profiles up ON up.user_id = u.id
     WHERE fr.status = 'pending'
       AND fr.sender_user_id = $1
       AND u.status = 'active'
       AND NOT EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = u.id)
            OR (b.blocker_user_id = u.id AND b.blocked_user_id = $1)
       )
       AND ($2::TIMESTAMPTZ IS NULL OR (fr.created_at, fr.id) < ($2::TIMESTAMPTZ, $3::UUID))
     ORDER BY fr.created_at DESC, fr.id DESC
     LIMIT $4`,
    [userId, cursor?.ts ?? null, cursor?.id ?? null, limit + 1],
  );

  const hasMore = res.rows.length > limit;
  const slice = hasMore ? res.rows.slice(0, limit) : res.rows;
  const last = slice.at(-1);

  return {
    requests: slice.map((r) => ({
      id: r.id,
      direction: 'outgoing',
      user: {
        id: r.peer_id,
        username: r.username ?? '',
        displayName: r.display_name,
        avatarId: resolveAvatarId(r.avatar_id),
      },
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
    })),
    nextCursor:
      hasMore && last ? encodeCursor({ ts: last.created_at.toISOString(), id: last.id }) : null,
  };
}

export async function listFriendRequests(
  db: SqlExecutor,
  userId: string,
): Promise<{ incoming: FriendRequestItem[]; outgoing: FriendRequestItem[] }> {
  const [incomingPage, outgoingPage] = await Promise.all([
    listIncomingFriendRequests(db, userId, { limit: 100 }),
    listOutgoingFriendRequests(db, userId, { limit: 100 }),
  ]);
  return { incoming: incomingPage.requests, outgoing: outgoingPage.requests };
}

export async function getFriendDetails(
  db: SqlExecutor,
  userId: string,
  friendUserId: string,
): Promise<FriendDetails | null> {
  if (userId === friendUserId) return null;
  const res = await query<{
    friend_id: string;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
    bio: string;
    friends_since: Date;
    friend_count: number;
    show_active_status: boolean;
    dm_policy: 'everyone' | 'friends';
    room_invite_policy: 'everyone' | 'friends';
    is_blocked: boolean;
    active_room_id: string | null;
  }>(
    db,
    `SELECT
       u.id AS friend_id,
       u.username,
       up.display_name,
       up.avatar_id,
       up.bio,
       f.created_at AS friends_since,
       (
         SELECT COUNT(*)::INT FROM friendships fc
         WHERE fc.user_low_id = u.id OR fc.user_high_id = u.id
       ) AS friend_count,
       up.show_active_status,
       up.dm_policy,
       up.room_invite_policy,
       EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = u.id)
            OR (b.blocker_user_id = u.id AND b.blocked_user_id = $1)
       ) AS is_blocked,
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
     FROM friendships f
     JOIN users u ON u.id = $2
     JOIN user_profiles up ON up.user_id = u.id
     WHERE f.user_low_id = LEAST($1::UUID, $2::UUID)
       AND f.user_high_id = GREATEST($1::UUID, $2::UUID)
       AND u.status = 'active'`,
    [userId, friendUserId],
  );

  const row = res.rows[0];
  if (!row || row.is_blocked) return null;

  return {
    id: row.friend_id,
    username: row.username ?? '',
    displayName: row.display_name,
    avatarId: resolveAvatarId(row.avatar_id),
    bio: row.bio,
    friendsSince: row.friends_since.toISOString(),
    friendCount: row.friend_count,
    isOnline: row.show_active_status && Boolean(row.active_room_id),
    activeRoomId: row.show_active_status ? row.active_room_id : null,
    canMessage: true,
    canInviteToRoom: true,
  };
}

export async function getRelationshipStatus(
  db: SqlExecutor,
  viewerUserId: string,
  targetUserId: string,
): Promise<RelationshipStatusResponse | null> {
  if (viewerUserId === targetUserId) {
    return {
      userId: targetUserId,
      state: 'NONE',
      relationship: 'self',
      direction: null,
      friendRequestId: null,
      friendsSince: null,
      isBlocked: false,
      blockedByViewer: false,
      canSendRequest: false,
      canAcceptRequest: false,
      canRejectRequest: false,
      canCancelRequest: false,
      canRemoveFriend: false,
      canMessage: false,
      canInviteToRoom: false,
    };
  }

  const res = await query<{
    id: string;
    dm_policy: 'everyone' | 'friends';
    room_invite_policy: 'everyone' | 'friends';
    viewer_blocked_target: boolean;
    target_blocked_viewer: boolean;
    friends_since: Date | null;
    outgoing_request_id: string | null;
    incoming_request_id: string | null;
  }>(
    db,
    `SELECT
       u.id,
       up.dm_policy,
       up.room_invite_policy,
       EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE b.blocker_user_id = $1 AND b.blocked_user_id = u.id
       ) AS viewer_blocked_target,
       EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE b.blocker_user_id = u.id AND b.blocked_user_id = $1
       ) AS target_blocked_viewer,
       (
         SELECT f.created_at FROM friendships f
         WHERE f.user_low_id = LEAST($1::UUID, u.id)
           AND f.user_high_id = GREATEST($1::UUID, u.id)
         LIMIT 1
       ) AS friends_since,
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
     WHERE u.id = $2
       AND u.status = 'active'
       AND u.profile_completed = TRUE`,
    [viewerUserId, targetUserId],
  );

  const row = res.rows[0];
  if (!row) return null;

  const isBlocked = row.viewer_blocked_target || row.target_blocked_viewer;
  const isFriend = !isBlocked && Boolean(row.friends_since);
  const hasOutgoing = !isBlocked && !isFriend && Boolean(row.outgoing_request_id);
  const hasIncoming = !isBlocked && !isFriend && Boolean(row.incoming_request_id);

  const relationship: RelationshipStatusResponse['relationship'] = isBlocked
    ? 'blocked'
    : isFriend
      ? 'friends'
      : hasOutgoing
        ? 'outgoing_pending'
        : hasIncoming
          ? 'incoming_pending'
          : 'none';

  const state: RelationshipStatusResponse['state'] = isBlocked
    ? 'BLOCKED'
    : isFriend
      ? 'FRIENDS'
      : hasOutgoing || hasIncoming
        ? 'PENDING'
        : 'NONE';

  return {
    userId: row.id,
    state,
    relationship,
    direction: hasIncoming ? 'incoming' : hasOutgoing ? 'outgoing' : null,
    friendRequestId: !isBlocked ? (row.incoming_request_id ?? row.outgoing_request_id ?? null) : null,
    friendsSince: isFriend && row.friends_since ? row.friends_since.toISOString() : null,
    isBlocked,
    blockedByViewer: row.viewer_blocked_target,
    canSendRequest: relationship === 'none',
    canAcceptRequest: relationship === 'incoming_pending',
    canRejectRequest: relationship === 'incoming_pending',
    canCancelRequest: relationship === 'outgoing_pending',
    canRemoveFriend: relationship === 'friends',
    canMessage: !isBlocked && (row.dm_policy === 'everyone' || isFriend),
    canInviteToRoom: !isBlocked && (row.room_invite_policy === 'everyone' || isFriend),
  };
}

async function createFriendshipAndResolveRequest(
  client: PoolClient,
  input: {
    requestId: string;
    senderUserId: string;
    receiverUserId: string;
    low: string;
    high: string;
  },
): Promise<void> {
  await client.query(
    `UPDATE friend_requests
     SET status = 'accepted', responded_at = now(), updated_at = now()
     WHERE id = $1`,
    [input.requestId],
  );

  await client.query(
    `INSERT INTO friendships (user_low_id, user_high_id)
     VALUES ($1, $2)
     ON CONFLICT (user_low_id, user_high_id) DO NOTHING`,
    [input.low, input.high],
  );

  await client.query(
    `INSERT INTO notifications (user_id, type, title, body, target_route)
     VALUES ($1, 'friend_accepted', 'Friend request accepted', 'You have a new friend connection.', '/friends')`,
    [input.senderUserId],
  );
}

export async function sendFriendRequest(
  pool: Pool,
  senderUserId: string,
  targetUserId: string,
): Promise<SendFriendRequestResponse> {
  if (senderUserId === targetUserId) {
    throw new AppError(400, 'INVALID_ACTION', 'You cannot send a friend request to yourself.');
  }

  try {
    return await withTransaction(pool, async (client) => {
      const [low, high] = await lockUserPair(client, senderUserId, targetUserId);

      const checkRes = await client.query<{
        sender_active: boolean;
        target_active: boolean;
        is_blocked: boolean;
        already_friends: boolean;
      }>(
        `SELECT
           EXISTS (SELECT 1 FROM users WHERE id = $1 AND status = 'active') AS sender_active,
           EXISTS (SELECT 1 FROM users WHERE id = $2 AND status = 'active') AS target_active,
           EXISTS (
             SELECT 1 FROM user_blocks
             WHERE (blocker_user_id = $1 AND blocked_user_id = $2)
                OR (blocker_user_id = $2 AND blocked_user_id = $1)
           ) AS is_blocked,
           EXISTS (
             SELECT 1 FROM friendships
             WHERE user_low_id = $3 AND user_high_id = $4
           ) AS already_friends`,
        [senderUserId, targetUserId, low, high],
      );

      const flags = checkRes.rows[0];
      if (!flags?.sender_active) {
        throw new AppError(403, 'ACCOUNT_RESTRICTED', 'Your account cannot send friend requests.');
      }
      if (!flags.target_active) {
        throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
      }
      if (flags.is_blocked) {
        throw new AppError(403, 'USER_BLOCKED', 'Cannot send friend request.');
      }
      if (flags.already_friends) {
        throw new AppError(409, 'ALREADY_FRIENDS', 'You are already friends with this user.');
      }

      const pendingRes = await client.query<{
        id: string;
        sender_user_id: string;
        receiver_user_id: string;
      }>(
        `SELECT id, sender_user_id, receiver_user_id
         FROM friend_requests
         WHERE status = 'pending'
           AND (
             (sender_user_id = $1 AND receiver_user_id = $2)
             OR (sender_user_id = $2 AND receiver_user_id = $1)
           )
         FOR UPDATE`,
        [senderUserId, targetUserId],
      );

      const existing = pendingRes.rows[0];
      if (existing) {
        if (existing.sender_user_id === senderUserId) {
          throw new AppError(
            409,
            'FRIEND_REQUEST_ALREADY_PENDING',
            'A friend request is already pending between you and this user.',
          );
        }

        // Explicit crossed-request policy: sending back to someone who already requested you
        // atomically accepts their incoming request and forms the canonical friendship.
        await createFriendshipAndResolveRequest(client, {
          requestId: existing.id,
          senderUserId: existing.sender_user_id,
          receiverUserId: existing.receiver_user_id,
          low,
          high,
        });
        return {
          requestId: existing.id,
          status: 'accepted',
          state: 'FRIENDS',
          crossedRequestAccepted: true,
        };
      }

      const reqRes = await client.query<{ id: string }>(
        `INSERT INTO friend_requests (sender_user_id, receiver_user_id, status)
         VALUES ($1, $2, 'pending')
         RETURNING id`,
        [senderUserId, targetUserId],
      );

      await client.query(
        `INSERT INTO notifications (user_id, type, title, body, target_route)
         VALUES ($1, 'friend_request', 'New friend request', 'Someone sent you a friend request.', '/friends/requests')`,
        [targetUserId],
      );

      return {
        requestId: reqRes.rows[0]!.id,
        status: 'pending',
        state: 'PENDING',
        crossedRequestAccepted: false,
      };
    });
  } catch (error) {
    mapPgError(error, {
      uq_friend_requests_pending_pair: {
        message: 'A friend request is already pending between you and this user.',
      },
    });
  }
}

export async function acceptFriendRequest(
  pool: Pool,
  requestId: string,
  receiverUserId: string,
): Promise<{ requestId: string; senderUserId: string; receiverUserId: string }> {
  return withTransaction(pool, async (client) => {
    const peekRes = await client.query<{ sender_user_id: string; receiver_user_id: string }>(
      `SELECT sender_user_id, receiver_user_id FROM friend_requests WHERE id = $1`,
      [requestId],
    );
    const peek = peekRes.rows[0];
    if (!peek) {
      throw new AppError(404, 'REQUEST_NOT_FOUND', 'Friend request not found.');
    }

    const [low, high] = await lockUserPair(client, peek.sender_user_id, peek.receiver_user_id);

    const lockedRes = await client.query<{
      id: string;
      sender_user_id: string;
      receiver_user_id: string;
      status: 'pending' | 'accepted' | 'declined' | 'cancelled';
    }>(
      `SELECT id, sender_user_id, receiver_user_id, status
       FROM friend_requests
       WHERE id = $1
       FOR UPDATE`,
      [requestId],
    );

    const row = lockedRes.rows[0];
    if (!row) {
      throw new AppError(404, 'REQUEST_NOT_FOUND', 'Friend request not found.');
    }
    if (row.sender_user_id === receiverUserId) {
      throw new AppError(403, 'FORBIDDEN', 'You cannot accept your own friend request.');
    }
    if (row.receiver_user_id !== receiverUserId) {
      throw new AppError(403, 'FORBIDDEN', 'Only the recipient can accept this friend request.');
    }
    if (row.status !== 'pending') {
      throw new AppError(409, 'REQUEST_ALREADY_RESOLVED', 'This friend request has already been resolved.');
    }

    const guardRes = await client.query<{
      sender_active: boolean;
      receiver_active: boolean;
      is_blocked: boolean;
    }>(
      `SELECT
         EXISTS (SELECT 1 FROM users WHERE id = $1 AND status = 'active') AS sender_active,
         EXISTS (SELECT 1 FROM users WHERE id = $2 AND status = 'active') AS receiver_active,
         EXISTS (
           SELECT 1 FROM user_blocks
           WHERE (blocker_user_id = $1 AND blocked_user_id = $2)
              OR (blocker_user_id = $2 AND blocked_user_id = $1)
         ) AS is_blocked`,
      [row.sender_user_id, row.receiver_user_id],
    );
    const guard = guardRes.rows[0];
    if (guard?.is_blocked) {
      throw new AppError(403, 'USER_BLOCKED', 'Cannot accept friend request while a block is active.');
    }
    if (!guard?.sender_active || !guard.receiver_active) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Requester account is unavailable.');
    }

    await createFriendshipAndResolveRequest(client, {
      requestId: row.id,
      senderUserId: row.sender_user_id,
      receiverUserId: row.receiver_user_id,
      low,
      high,
    });

    return {
      requestId: row.id,
      senderUserId: row.sender_user_id,
      receiverUserId: row.receiver_user_id,
    };
  });
}

export async function declineFriendRequest(
  pool: Pool,
  requestId: string,
  receiverUserId: string,
): Promise<{ requestId: string; senderUserId: string; receiverUserId: string }> {
  return withTransaction(pool, async (client) => {
    const peekRes = await client.query<{ sender_user_id: string; receiver_user_id: string }>(
      `SELECT sender_user_id, receiver_user_id FROM friend_requests WHERE id = $1`,
      [requestId],
    );
    const peek = peekRes.rows[0];
    if (!peek) {
      throw new AppError(404, 'REQUEST_NOT_FOUND', 'Friend request not found.');
    }

    await lockUserPair(client, peek.sender_user_id, peek.receiver_user_id);

    const lockedRes = await client.query<{
      id: string;
      sender_user_id: string;
      receiver_user_id: string;
      status: 'pending' | 'accepted' | 'declined' | 'cancelled';
    }>(
      `SELECT id, sender_user_id, receiver_user_id, status
       FROM friend_requests
       WHERE id = $1
       FOR UPDATE`,
      [requestId],
    );

    const row = lockedRes.rows[0];
    if (!row) {
      throw new AppError(404, 'REQUEST_NOT_FOUND', 'Friend request not found.');
    }
    if (row.receiver_user_id !== receiverUserId) {
      throw new AppError(403, 'FORBIDDEN', 'Only the recipient can reject this friend request.');
    }
    if (row.status !== 'pending') {
      throw new AppError(409, 'REQUEST_ALREADY_RESOLVED', 'This friend request has already been resolved.');
    }

    await client.query(
      `UPDATE friend_requests
       SET status = 'declined', responded_at = now(), updated_at = now()
       WHERE id = $1`,
      [row.id],
    );

    return {
      requestId: row.id,
      senderUserId: row.sender_user_id,
      receiverUserId: row.receiver_user_id,
    };
  });
}

export async function cancelFriendRequest(
  pool: Pool,
  requestId: string,
  senderUserId: string,
): Promise<{ requestId: string; senderUserId: string; receiverUserId: string }> {
  return withTransaction(pool, async (client) => {
    const peekRes = await client.query<{ sender_user_id: string; receiver_user_id: string }>(
      `SELECT sender_user_id, receiver_user_id FROM friend_requests WHERE id = $1`,
      [requestId],
    );
    const peek = peekRes.rows[0];
    if (!peek) {
      throw new AppError(404, 'REQUEST_NOT_FOUND', 'Friend request not found.');
    }

    await lockUserPair(client, peek.sender_user_id, peek.receiver_user_id);

    const lockedRes = await client.query<{
      id: string;
      sender_user_id: string;
      receiver_user_id: string;
      status: 'pending' | 'accepted' | 'declined' | 'cancelled';
    }>(
      `SELECT id, sender_user_id, receiver_user_id, status
       FROM friend_requests
       WHERE id = $1
       FOR UPDATE`,
      [requestId],
    );

    const row = lockedRes.rows[0];
    if (!row) {
      throw new AppError(404, 'REQUEST_NOT_FOUND', 'Friend request not found.');
    }
    if (row.sender_user_id !== senderUserId) {
      throw new AppError(403, 'FORBIDDEN', 'Only the sender can cancel this friend request.');
    }
    if (row.status !== 'pending') {
      throw new AppError(409, 'REQUEST_ALREADY_RESOLVED', 'This friend request has already been resolved.');
    }

    await client.query(
      `UPDATE friend_requests
       SET status = 'cancelled', responded_at = now(), updated_at = now()
       WHERE id = $1`,
      [row.id],
    );

    return {
      requestId: row.id,
      senderUserId: row.sender_user_id,
      receiverUserId: row.receiver_user_id,
    };
  });
}

export async function removeFriend(
  pool: Pool,
  userId: string,
  friendUserId: string,
): Promise<void> {
  if (userId === friendUserId) {
    throw new AppError(400, 'INVALID_ACTION', 'Invalid friend target.');
  }

  await withTransaction(pool, async (client) => {
    const [low, high] = await lockUserPair(client, userId, friendUserId);
    const res = await client.query(
      `DELETE FROM friendships
       WHERE user_low_id = $1 AND user_high_id = $2`,
      [low, high],
    );
    if ((res.rowCount ?? 0) === 0) {
      throw new AppError(404, 'FRIENDSHIP_NOT_FOUND', 'You are not currently friends with this user.');
    }
  });
}

interface DmThreadRow {
  id: string;
  sort_ts: Date;
  last_message_at: Date | null;
  peer_id: string;
  peer_public_profile_id: string | null;
  peer_username: string | null;
  peer_display_name: string;
  peer_avatar_id: string | null;
  last_message_body: string | null;
  unread_count: number;
  is_blocked: boolean;
}

function mapDmThreadRow(r: DmThreadRow): DmThreadSummary {
  return {
    id: r.id,
    peer: {
      id: r.peer_id,
      ...(r.peer_public_profile_id ? { publicProfileId: r.peer_public_profile_id } : {}),
      username: r.peer_username ?? '',
      displayName: r.peer_display_name,
      avatarId: resolveAvatarId(r.peer_avatar_id),
    },
    lastMessageBody: r.last_message_body,
    lastMessageAt: r.last_message_at ? r.last_message_at.toISOString() : null,
    unreadCount: r.unread_count,
    isBlocked: r.is_blocked,
  };
}

const DM_THREAD_SELECT = `
  SELECT
    c.id,
    COALESCE(c.last_message_at, c.created_at) AS sort_ts,
    c.last_message_at,
    peer.id AS peer_id,
    peer.public_profile_id AS peer_public_profile_id,
    peer.username AS peer_username,
    peer_prof.display_name AS peer_display_name,
    peer_prof.avatar_id AS peer_avatar_id,
    (
      SELECT dm.body FROM direct_messages dm
      WHERE dm.conversation_id = c.id
      ORDER BY dm.created_at DESC, dm.id DESC
      LIMIT 1
    ) AS last_message_body,
    (
      SELECT COUNT(*)::INT FROM direct_messages dm
      WHERE dm.conversation_id = c.id
        AND dm.sender_user_id <> $1
        AND dm.created_at > COALESCE(me_member.last_read_at, '1970-01-01T00:00:00Z'::TIMESTAMPTZ)
    ) AS unread_count,
    EXISTS (
      SELECT 1 FROM user_blocks b
      WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = peer.id)
         OR (b.blocker_user_id = peer.id AND b.blocked_user_id = $1)
    ) AS is_blocked
  FROM conversation_members me_member
  JOIN conversations c ON c.id = me_member.conversation_id
  JOIN conversation_members peer_member
    ON peer_member.conversation_id = c.id AND peer_member.user_id <> $1
  JOIN users peer ON peer.id = peer_member.user_id
  JOIN user_profiles peer_prof ON peer_prof.user_id = peer.id`;

export async function getDmThreadForUser(
  db: SqlExecutor,
  conversationId: string,
  userId: string,
): Promise<DmThreadSummary | null> {
  const res = await query<DmThreadRow>(
    db,
    `${DM_THREAD_SELECT}
     WHERE me_member.user_id = $1 AND c.id = $2
     LIMIT 1`,
    [userId, conversationId],
  );
  const row = res.rows[0];
  return row ? mapDmThreadRow(row) : null;
}

export async function listDmThreadsPage(
  db: SqlExecutor,
  userId: string,
  options: { cursor?: string | null; limit?: number } = {},
): Promise<{ threads: DmThreadSummary[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 100);
  const cursor = decodeCursor(options.cursor);

  const res = await query<DmThreadRow>(
    db,
    `${DM_THREAD_SELECT}
     WHERE me_member.user_id = $1
       AND (
         $2::TIMESTAMPTZ IS NULL
         OR (COALESCE(c.last_message_at, c.created_at), c.id) < ($2::TIMESTAMPTZ, $3::UUID)
       )
     ORDER BY COALESCE(c.last_message_at, c.created_at) DESC, c.id DESC
     LIMIT $4`,
    [userId, cursor?.ts ?? null, cursor?.id ?? null, limit + 1],
  );

  const hasMore = res.rows.length > limit;
  const slice = hasMore ? res.rows.slice(0, limit) : res.rows;
  const last = slice.at(-1);

  return {
    threads: slice.map(mapDmThreadRow),
    nextCursor:
      hasMore && last ? encodeCursor({ ts: last.sort_ts.toISOString(), id: last.id }) : null,
  };
}

export async function listDmThreads(db: SqlExecutor, userId: string): Promise<DmThreadSummary[]> {
  const page = await listDmThreadsPage(db, userId, { limit: 100 });
  return page.threads;
}

export async function openOrGetDmThread(
  pool: Pool,
  userId: string,
  recipientId: string,
): Promise<DmThreadSummary> {
  if (userId === recipientId) {
    throw new AppError(400, 'INVALID_ACTION', 'Cannot start a conversation with yourself.');
  }

  return withTransaction(pool, async (client) => {
    const recipientRes = await client.query<{
      id: string;
      username: string | null;
      display_name: string;
      avatar_id: string | null;
      dm_policy: 'everyone' | 'friends';
      is_blocked: boolean;
      is_friend: boolean;
    }>(
      `SELECT
         u.id,
         u.username,
         up.display_name,
         up.avatar_id,
         up.dm_policy,
         EXISTS (
           SELECT 1 FROM user_blocks b
           WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = u.id)
              OR (b.blocker_user_id = u.id AND b.blocked_user_id = $1)
         ) AS is_blocked,
         EXISTS (
           SELECT 1 FROM friendships f
           WHERE f.user_low_id = LEAST($1::UUID, u.id)
             AND f.user_high_id = GREATEST($1::UUID, u.id)
         ) AS is_friend
       FROM users u
       JOIN user_profiles up ON up.user_id = u.id
       WHERE u.id = $2 AND u.status = 'active'`,
      [userId, recipientId],
    );

    const peer = recipientRes.rows[0];
    if (!peer) throw new AppError(404, 'USER_NOT_FOUND', 'Recipient not found.');
    if (peer.is_blocked) throw new AppError(403, 'USER_BLOCKED', 'Messaging is blocked.');
    if (peer.dm_policy === 'friends' && !peer.is_friend) {
      throw new AppError(403, 'DM_FRIENDS_ONLY', 'This user only accepts messages from friends.');
    }

    const [low, high] = userId < recipientId ? [userId, recipientId] : [recipientId, userId];

    const convRes = await client.query<{ id: string }>(
      `INSERT INTO conversations (direct_pair_low, direct_pair_high)
       VALUES ($1, $2)
       ON CONFLICT (direct_pair_low, direct_pair_high)
       DO UPDATE SET direct_pair_low = EXCLUDED.direct_pair_low
       RETURNING id`,
      [low, high],
    );
    const conv = convRes.rows[0]!;

    await client.query(
      `INSERT INTO conversation_members (conversation_id, user_id)
       VALUES ($1, $2), ($1, $3)
       ON CONFLICT (conversation_id, user_id) DO NOTHING`,
      [conv.id, userId, recipientId],
    );

    const summary = await getDmThreadForUser(client, conv.id, userId);
    if (summary) return summary;

    return {
      id: conv.id,
      peer: {
        id: peer.id,
        username: peer.username ?? '',
        displayName: peer.display_name,
        avatarId: resolveAvatarId(peer.avatar_id),
      },
      lastMessageBody: null,
      lastMessageAt: null,
      unreadCount: 0,
      isBlocked: false,
    };
  });
}

export async function listDmMessages(
  db: SqlExecutor,
  conversationId: string,
  userId: string,
  options: { cursor?: string | null; after?: string | null; limit?: number } = {},
): Promise<{
  thread: DmThreadSummary;
  messages: DmMessage[];
  nextCursor: string | null;
  syncCursor: string | null;
}> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
  const afterCursor = decodeCursor(options.after);
  const beforeCursor = afterCursor ? null : decodeCursor(options.cursor);

  const thread = await getDmThreadForUser(db, conversationId, userId);
  if (!thread) {
    throw new AppError(403, 'FORBIDDEN', 'You are not a member of this conversation.');
  }

  type DmRow = {
    id: string;
    conversation_id: string;
    sender_user_id: string;
    body: string;
    created_at: Date;
    cursor_ts: string;
  };

  const toDto = (r: DmRow): DmMessage => ({
    id: r.id,
    threadId: r.conversation_id,
    senderId: r.sender_user_id,
    body: r.body,
    createdAt: r.created_at.toISOString(),
  });

  if (afterCursor) {
    const res = await query<DmRow>(
      db,
      `SELECT
         id,
         conversation_id,
         sender_user_id,
         body,
         created_at,
         to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_ts
       FROM direct_messages
       WHERE conversation_id = $1
         AND (created_at, id) > ($2::TIMESTAMPTZ, $3::UUID)
       ORDER BY created_at ASC, id ASC
       LIMIT $4`,
      [conversationId, afterCursor.ts, afterCursor.id, limit],
    );
    const newest = res.rows.at(-1);
    return {
      thread,
      messages: res.rows.map(toDto),
      nextCursor: null,
      syncCursor: newest
        ? encodeCursor({ ts: newest.cursor_ts, id: newest.id })
        : options.after ?? null,
    };
  }

  const res = await query<DmRow>(
    db,
    `SELECT
       id,
       conversation_id,
       sender_user_id,
       body,
       created_at,
       to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_ts
     FROM direct_messages
     WHERE conversation_id = $1
       AND ($2::TIMESTAMPTZ IS NULL OR (created_at, id) < ($2::TIMESTAMPTZ, $3::UUID))
     ORDER BY created_at DESC, id DESC
     LIMIT $4`,
    [conversationId, beforeCursor?.ts ?? null, beforeCursor?.id ?? null, limit + 1],
  );

  const hasMore = res.rows.length > limit;
  const slice = hasMore ? res.rows.slice(0, limit) : res.rows;
  const oldest = slice.at(-1);
  const newest = slice[0];

  return {
    thread,
    messages: slice.map(toDto).reverse(),
    nextCursor:
      hasMore && oldest ? encodeCursor({ ts: oldest.cursor_ts, id: oldest.id }) : null,
    syncCursor: newest ? encodeCursor({ ts: newest.cursor_ts, id: newest.id }) : null,
  };
}

export async function sendDmMessageResult(
  pool: Pool,
  input: {
    conversationId: string;
    senderUserId: string;
    body: string;
    idempotencyKey?: string | null;
  },
): Promise<{ message: DmMessage; recipientUserId: string; created: boolean; cursor: string }> {
  const idempotencyKey = input.idempotencyKey?.trim() || null;

  return withTransaction(pool, async (client) => {
    const peerRes = await client.query<{
      peer_id: string;
      peer_status: string;
      dm_policy: 'everyone' | 'friends';
      is_friend: boolean;
      is_blocked: boolean;
    }>(
      `SELECT
         peer.user_id AS peer_id,
         u.status AS peer_status,
         COALESCE(up.dm_policy, 'everyone') AS dm_policy,
         EXISTS (
           SELECT 1 FROM friendships f
           WHERE f.user_low_id = LEAST($2::UUID, peer.user_id)
             AND f.user_high_id = GREATEST($2::UUID, peer.user_id)
         ) AS is_friend,
         EXISTS (
           SELECT 1 FROM user_blocks b
           WHERE (b.blocker_user_id = $2 AND b.blocked_user_id = peer.user_id)
              OR (b.blocker_user_id = peer.user_id AND b.blocked_user_id = $2)
         ) AS is_blocked
       FROM conversation_members me
       JOIN conversation_members peer
         ON peer.conversation_id = me.conversation_id AND peer.user_id <> $2
       JOIN users u ON u.id = peer.user_id
       LEFT JOIN user_profiles up ON up.user_id = u.id
       WHERE me.conversation_id = $1 AND me.user_id = $2`,
      [input.conversationId, input.senderUserId],
    );

    const peer = peerRes.rows[0];
    if (!peer) throw new AppError(403, 'FORBIDDEN', 'Conversation not accessible.');
    if (peer.is_blocked) throw new AppError(403, 'USER_BLOCKED', 'Messaging is blocked.');
    if (peer.peer_status !== 'active') {
      throw new AppError(403, 'USER_UNAVAILABLE', 'This recipient account is currently unavailable.');
    }
    if (peer.dm_policy === 'friends' && !peer.is_friend) {
      throw new AppError(403, 'DM_FRIENDS_ONLY', 'This user only accepts messages from friends.');
    }

    const selectExisting = async (): Promise<{ message: DmMessage; cursor: string } | null> => {
      if (!idempotencyKey) return null;
      const existingRes = await client.query<{
        id: string;
        body: string;
        created_at: Date;
        cursor_ts: string;
      }>(
        `SELECT
           id,
           body,
           created_at,
           to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_ts
         FROM direct_messages
         WHERE conversation_id = $1 AND sender_user_id = $2 AND idempotency_key = $3`,
        [input.conversationId, input.senderUserId, idempotencyKey],
      );
      const existing = existingRes.rows[0];
      if (!existing) return null;
      return {
        cursor: encodeCursor({ ts: existing.cursor_ts, id: existing.id }),
        message: {
          id: existing.id,
          threadId: input.conversationId,
          senderId: input.senderUserId,
          body: existing.body,
          createdAt: existing.created_at.toISOString(),
        },
      };
    };

    const existingBeforeInsert = await selectExisting();
    if (existingBeforeInsert) {
      return {
        message: existingBeforeInsert.message,
        cursor: existingBeforeInsert.cursor,
        recipientUserId: peer.peer_id,
        created: false,
      };
    }

    const rateRes = await client.query<{ recent_count: number; max_per_10s: number }>(
      `SELECT
         (
           SELECT COUNT(*)::INT
           FROM direct_messages dm
           WHERE dm.conversation_id = $1
             AND dm.sender_user_id = $2
             AND dm.created_at >= now() - interval '10 seconds'
         ) AS recent_count,
         COALESCE(
           (SELECT dm_messages_per_10s FROM platform_settings WHERE id = 1),
           8
         )::INT AS max_per_10s`,
      [input.conversationId, input.senderUserId],
    );
    const rateRow = rateRes.rows[0];
    if (rateRow && rateRow.recent_count >= rateRow.max_per_10s) {
      throw new AppError(
        429,
        'DM_RATE_LIMITED',
        `Slow down — up to ${rateRow.max_per_10s} direct messages every 10 seconds are allowed.`,
      );
    }

    const msgRes = await client.query<{
      id: string;
      created_at: Date;
      cursor_ts: string;
    }>(
      `INSERT INTO direct_messages (conversation_id, sender_user_id, body, idempotency_key)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (conversation_id, sender_user_id, idempotency_key)
       WHERE idempotency_key IS NOT NULL
       DO NOTHING
       RETURNING
         id,
         created_at,
         to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_ts`,
      [input.conversationId, input.senderUserId, input.body, idempotencyKey],
    );
    const msg = msgRes.rows[0];
    if (!msg) {
      const raceExisting = await selectExisting();
      if (raceExisting) {
        return {
          message: raceExisting.message,
          cursor: raceExisting.cursor,
          recipientUserId: peer.peer_id,
          created: false,
        };
      }
      throw new AppError(500, 'DM_INSERT_FAILED', 'Could not send direct message.');
    }

    await client.query(
      `UPDATE conversations
       SET last_message_at = GREATEST(COALESCE(last_message_at, $2), $2)
       WHERE id = $1`,
      [input.conversationId, msg.created_at],
    );
    await client.query(
      `UPDATE conversation_members
       SET last_read_at = GREATEST(COALESCE(last_read_at, $3), $3)
       WHERE conversation_id = $1 AND user_id = $2`,
      [input.conversationId, input.senderUserId, msg.created_at],
    );

    await recordCloseFriendSignalTx(client, {
      actorUserId: input.senderUserId,
      targetUserId: peer.peer_id,
      signalType: 'dm_message',
      dedupKey: `dm:${msg.id}`,
      metadata: { conversationId: input.conversationId },
    });
    await recordVerifiedActivityEventTx(client, {
      userId: input.senderUserId,
      eventType: 'FIRST_DAY_COMPLETED',
      idempotencyKey: `first_day:${input.senderUserId}`,
      payload: { source: 'dm_message' },
    });

    return {
      created: true,
      cursor: encodeCursor({ ts: msg.cursor_ts, id: msg.id }),
      recipientUserId: peer.peer_id,
      message: {
        id: msg.id,
        threadId: input.conversationId,
        senderId: input.senderUserId,
        body: input.body,
        createdAt: msg.created_at.toISOString(),
      },
    };
  });
}

export async function sendDmMessage(
  pool: Pool,
  conversationId: string,
  senderUserId: string,
  body: string,
  idempotencyKey?: string | null,
): Promise<DmMessage> {
  const res = await sendDmMessageResult(pool, {
    conversationId,
    senderUserId,
    body,
    idempotencyKey,
  });
  return res.message;
}

export async function markDmThreadRead(
  db: SqlExecutor,
  conversationId: string,
  userId: string,
): Promise<{ readAt: string }> {
  const res = await query<{ last_read_at: Date }>(
    db,
    `UPDATE conversation_members cm
     SET last_read_at = GREATEST(
       COALESCE(cm.last_read_at, '1970-01-01T00:00:00Z'::TIMESTAMPTZ),
       COALESCE((SELECT MAX(dm.created_at) FROM direct_messages dm WHERE dm.conversation_id = $1), now()),
       now()
     )
     WHERE cm.conversation_id = $1 AND cm.user_id = $2
     RETURNING cm.last_read_at`,
    [conversationId, userId],
  );
  if (!res.rows[0]) {
    throw new AppError(403, 'FORBIDDEN', 'You are not a member of this conversation.');
  }
  return { readAt: res.rows[0].last_read_at.toISOString() };
}

export async function listNotifications(
  db: SqlExecutor,
  userId: string,
  options: { cursor?: string | null; limit?: number } = {},
): Promise<{
  notifications: NotificationItem[];
  unreadCount: number;
  nextCursor: string | null;
}> {
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 100);
  const cursor = decodeCursor(options.cursor);

  const [listRes, countRes] = await Promise.all([
    query<{
      id: string;
      type: NotificationItem['type'];
      title: string;
      body: string;
      target_route: string | null;
      read_at: Date | null;
      created_at: Date;
    }>(
      db,
      `SELECT id, type, title, body, target_route, read_at, created_at
       FROM notifications
       WHERE user_id = $1
         AND ($2::TIMESTAMPTZ IS NULL OR (created_at, id) < ($2::TIMESTAMPTZ, $3::UUID))
       ORDER BY created_at DESC, id DESC
       LIMIT $4`,
      [userId, cursor?.ts ?? null, cursor?.id ?? null, limit + 1],
    ),
    query<{ unread_count: number }>(
      db,
      `SELECT COUNT(*)::INT AS unread_count
       FROM notifications
       WHERE user_id = $1 AND read_at IS NULL`,
      [userId],
    ),
  ]);

  const hasMore = listRes.rows.length > limit;
  const slice = hasMore ? listRes.rows.slice(0, limit) : listRes.rows;
  const last = slice.at(-1);

  return {
    notifications: slice.map((r) => ({
      id: r.id,
      type: r.type,
      title: r.title,
      body: r.body,
      readAt: r.read_at ? r.read_at.toISOString() : null,
      targetRoute: r.target_route,
      createdAt: r.created_at.toISOString(),
    })),
    unreadCount: countRes.rows[0]?.unread_count ?? 0,
    nextCursor:
      hasMore && last ? encodeCursor({ ts: last.created_at.toISOString(), id: last.id }) : null,
  };
}

export async function markNotificationRead(
  db: SqlExecutor,
  notificationId: string,
  userId: string,
): Promise<boolean> {
  const res = await query(
    db,
    `UPDATE notifications
     SET read_at = COALESCE(read_at, now())
     WHERE id = $1 AND user_id = $2`,
    [notificationId, userId],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function markAllNotificationsRead(
  db: SqlExecutor,
  userId: string,
): Promise<number> {
  const res = await query(
    db,
    `UPDATE notifications
     SET read_at = now()
     WHERE user_id = $1 AND read_at IS NULL`,
    [userId],
  );
  return res.rowCount ?? 0;
}
