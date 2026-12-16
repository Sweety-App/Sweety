import type { Pool } from 'pg';
import {
  type DmMessage,
  type DmThreadSummary,
  type FriendItem,
  type FriendRequestItem,
  type NotificationItem,
  resolveAvatarId,
} from '../../types/contracts.js';
import { AppError, mapPgError } from '../../utils/errors.js';
import {
  type SqlExecutor,
  decodeCursor,
  encodeCursor,
  query,
  withTransaction,
} from '../connection/pool.js';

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

export async function listFriendRequests(
  db: SqlExecutor,
  userId: string,
): Promise<{ incoming: FriendRequestItem[]; outgoing: FriendRequestItem[] }> {
  const res = await query<{
    id: string;
    direction: 'incoming' | 'outgoing';
    created_at: Date;
    peer_id: string;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
  }>(
    db,
    `SELECT
       fr.id,
       CASE WHEN fr.receiver_user_id = $1 THEN 'incoming' ELSE 'outgoing' END AS direction,
       fr.created_at,
       u.id AS peer_id,
       u.username,
       up.display_name,
       up.avatar_id
     FROM friend_requests fr
     JOIN users u ON u.id = CASE
       WHEN fr.receiver_user_id = $1 THEN fr.sender_user_id
       ELSE fr.receiver_user_id
     END
     JOIN user_profiles up ON up.user_id = u.id
     WHERE fr.status = 'pending'
       AND (fr.receiver_user_id = $1 OR fr.sender_user_id = $1)
       AND u.status = 'active'
     ORDER BY fr.created_at DESC`,
    [userId],
  );

  const incoming: FriendRequestItem[] = [];
  const outgoing: FriendRequestItem[] = [];
  for (const r of res.rows) {
    const item: FriendRequestItem = {
      id: r.id,
      direction: r.direction,
      user: {
        id: r.peer_id,
        username: r.username ?? '',
        displayName: r.display_name,
        avatarId: resolveAvatarId(r.avatar_id),
      },
      createdAt: r.created_at.toISOString(),
    };
    if (r.direction === 'incoming') incoming.push(item);
    else outgoing.push(item);
  }
  return { incoming, outgoing };
}

export async function sendFriendRequest(
  pool: Pool,
  senderUserId: string,
  targetUserId: string,
): Promise<{ requestId: string }> {
  if (senderUserId === targetUserId) {
    throw new AppError(400, 'INVALID_ACTION', 'You cannot send a friend request to yourself.');
  }

  try {
    return await withTransaction(pool, async (client) => {
      const checkRes = await client.query<{
        target_exists: boolean;
        is_blocked: boolean;
        already_friends: boolean;
      }>(
        `SELECT
           EXISTS (SELECT 1 FROM users WHERE id = $2 AND status = 'active') AS target_exists,
           EXISTS (
             SELECT 1 FROM user_blocks
             WHERE (blocker_user_id = $1 AND blocked_user_id = $2)
                OR (blocker_user_id = $2 AND blocked_user_id = $1)
           ) AS is_blocked,
           EXISTS (
             SELECT 1 FROM friendships
             WHERE user_low_id = LEAST($1::UUID, $2::UUID)
               AND user_high_id = GREATEST($1::UUID, $2::UUID)
           ) AS already_friends`,
        [senderUserId, targetUserId],
      );

      const flags = checkRes.rows[0];
      if (!flags?.target_exists) throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
      if (flags.is_blocked) throw new AppError(403, 'USER_BLOCKED', 'Cannot send friend request.');
      if (flags.already_friends) {
        throw new AppError(409, 'ALREADY_FRIENDS', 'You are already friends with this user.');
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

      return { requestId: reqRes.rows[0]!.id };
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
): Promise<void> {
  await withTransaction(pool, async (client) => {
    const reqRes = await client.query<{ sender_user_id: string }>(
      `UPDATE friend_requests
       SET status = 'accepted', responded_at = now()
       WHERE id = $1 AND receiver_user_id = $2 AND status = 'pending'
       RETURNING sender_user_id`,
      [requestId, receiverUserId],
    );
    const senderId = reqRes.rows[0]?.sender_user_id;
    if (!senderId) {
      throw new AppError(404, 'REQUEST_NOT_FOUND', 'Pending friend request not found.');
    }

    const [low, high] =
      senderId < receiverUserId ? [senderId, receiverUserId] : [receiverUserId, senderId];

    await client.query(
      `INSERT INTO friendships (user_low_id, user_high_id)
       VALUES ($1, $2)
       ON CONFLICT (user_low_id, user_high_id) DO NOTHING`,
      [low, high],
    );

    await client.query(
      `INSERT INTO notifications (user_id, type, title, body, target_route)
       VALUES ($1, 'friend_accepted', 'Friend request accepted', 'You have a new friend connection.', '/friends')`,
      [senderId],
    );
  });
}

export async function removeFriend(
  db: SqlExecutor,
  userId: string,
  friendUserId: string,
): Promise<void> {
  await query(
    db,
    `DELETE FROM friendships
     WHERE user_low_id = LEAST($1::UUID, $2::UUID)
       AND user_high_id = GREATEST($1::UUID, $2::UUID)`,
    [userId, friendUserId],
  );
}

export async function listDmThreads(db: SqlExecutor, userId: string): Promise<DmThreadSummary[]> {
  const res = await query<{
    id: string;
    last_message_at: Date | null;
    peer_id: string;
    peer_username: string | null;
    peer_display_name: string;
    peer_avatar_id: string | null;
    last_message_body: string | null;
    unread_count: number;
    is_blocked: boolean;
  }>(
    db,
    `SELECT
       c.id,
       c.last_message_at,
       peer.id AS peer_id,
       peer.username AS peer_username,
       peer_prof.display_name AS peer_display_name,
       peer_prof.avatar_id AS peer_avatar_id,
       (
         SELECT dm.body FROM direct_messages dm
         WHERE dm.conversation_id = c.id
         ORDER BY dm.created_at DESC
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
     JOIN user_profiles peer_prof ON peer_prof.user_id = peer.id
     WHERE me_member.user_id = $1
     ORDER BY c.last_message_at DESC NULLS LAST, c.created_at DESC`,
    [userId],
  );

  return res.rows.map((r) => ({
    id: r.id,
    peer: {
      id: r.peer_id,
      username: r.peer_username ?? '',
      displayName: r.peer_display_name,
      avatarId: resolveAvatarId(r.peer_avatar_id),
    },
    lastMessageBody: r.last_message_body,
    lastMessageAt: r.last_message_at ? r.last_message_at.toISOString() : null,
    unreadCount: r.unread_count,
    isBlocked: r.is_blocked,
  }));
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

    const convRes = await client.query<{ id: string; last_message_at: Date | null }>(
      `INSERT INTO conversations (direct_pair_low, direct_pair_high)
       VALUES ($1, $2)
       ON CONFLICT (direct_pair_low, direct_pair_high)
       DO UPDATE SET direct_pair_low = EXCLUDED.direct_pair_low
       RETURNING id, last_message_at`,
      [low, high],
    );
    const conv = convRes.rows[0]!;

    await client.query(
      `INSERT INTO conversation_members (conversation_id, user_id)
       VALUES ($1, $2), ($1, $3)
       ON CONFLICT (conversation_id, user_id) DO NOTHING`,
      [conv.id, userId, recipientId],
    );

    return {
      id: conv.id,
      peer: {
        id: peer.id,
        username: peer.username ?? '',
        displayName: peer.display_name,
        avatarId: resolveAvatarId(peer.avatar_id),
      },
      lastMessageBody: null,
      lastMessageAt: conv.last_message_at ? conv.last_message_at.toISOString() : null,
      unreadCount: 0,
      isBlocked: false,
    };
  });
}

export async function listDmMessages(
  db: SqlExecutor,
  conversationId: string,
  userId: string,
  options: { cursor?: string | null; limit?: number } = {},
): Promise<{ messages: DmMessage[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
  const cursor = decodeCursor(options.cursor);

  const memberCheck = await query<{ exists: boolean }>(
    db,
    `SELECT EXISTS (
       SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2
     ) AS exists`,
    [conversationId, userId],
  );
  if (!memberCheck.rows[0]?.exists) {
    throw new AppError(403, 'FORBIDDEN', 'You are not a member of this conversation.');
  }

  const res = await query<{
    id: string;
    conversation_id: string;
    sender_user_id: string;
    body: string;
    created_at: Date;
  }>(
    db,
    `SELECT id, conversation_id, sender_user_id, body, created_at
     FROM direct_messages
     WHERE conversation_id = $1
       AND ($2::TIMESTAMPTZ IS NULL OR (created_at, id) < ($2::TIMESTAMPTZ, $3::UUID))
     ORDER BY created_at DESC, id DESC
     LIMIT $4`,
    [conversationId, cursor?.ts ?? null, cursor?.id ?? null, limit + 1],
  );

  const hasMore = res.rows.length > limit;
  const slice = hasMore ? res.rows.slice(0, limit) : res.rows;
  const last = slice.at(-1);

  return {
    messages: slice
      .map((r) => ({
        id: r.id,
        threadId: r.conversation_id,
        senderId: r.sender_user_id,
        body: r.body,
        createdAt: r.created_at.toISOString(),
      }))
      .reverse(),
    nextCursor:
      hasMore && last ? encodeCursor({ ts: last.created_at.toISOString(), id: last.id }) : null,
  };
}

export async function sendDmMessage(
  pool: Pool,
  conversationId: string,
  senderUserId: string,
  body: string,
): Promise<DmMessage> {
  return withTransaction(pool, async (client) => {
    const peerRes = await client.query<{ peer_id: string; is_blocked: boolean }>(
      `SELECT
         peer.user_id AS peer_id,
         EXISTS (
           SELECT 1 FROM user_blocks b
           WHERE (b.blocker_user_id = $2 AND b.blocked_user_id = peer.user_id)
              OR (b.blocker_user_id = peer.user_id AND b.blocked_user_id = $2)
         ) AS is_blocked
       FROM conversation_members me
       JOIN conversation_members peer
         ON peer.conversation_id = me.conversation_id AND peer.user_id <> $2
       WHERE me.conversation_id = $1 AND me.user_id = $2`,
      [conversationId, senderUserId],
    );

    const peer = peerRes.rows[0];
    if (!peer) throw new AppError(403, 'FORBIDDEN', 'Conversation not accessible.');
    if (peer.is_blocked) throw new AppError(403, 'USER_BLOCKED', 'Messaging is blocked.');

    const msgRes = await client.query<{ id: string; created_at: Date }>(
      `INSERT INTO direct_messages (conversation_id, sender_user_id, body)
       VALUES ($1, $2, $3)
       RETURNING id, created_at`,
      [conversationId, senderUserId, body],
    );
    const msg = msgRes.rows[0]!;

    await client.query(`UPDATE conversations SET last_message_at = $2 WHERE id = $1`, [
      conversationId,
      msg.created_at,
    ]);
    await client.query(
      `UPDATE conversation_members SET last_read_at = $3 WHERE conversation_id = $1 AND user_id = $2`,
      [conversationId, senderUserId, msg.created_at],
    );

    return {
      id: msg.id,
      threadId: conversationId,
      senderId: senderUserId,
      body,
      createdAt: msg.created_at.toISOString(),
    };
  });
}

export async function markDmThreadRead(
  db: SqlExecutor,
  conversationId: string,
  userId: string,
): Promise<void> {
  await query(
    db,
    `UPDATE conversation_members
     SET last_read_at = now()
     WHERE conversation_id = $1 AND user_id = $2`,
    [conversationId, userId],
  );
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
