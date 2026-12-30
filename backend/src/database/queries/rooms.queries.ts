import type { Pool } from 'pg';
import {
  DISCOVER_DEFAULT_LIMIT,
  DISCOVER_MAX_LIMIT,
  ROOM_CATEGORIES,
  type ParticipantStatus,
  type RoomCategory,
  type RoomCategoryStatsItem,
  type RoomChatMessage,
  type RoomListItem,
  type RoomParticipant,
  type RoomRole,
  type SpeakerRequestItem,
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
import { assertCanRequestToSpeak, assertCanReviewSpeakerRequests } from '../../modules/rooms/room-permissions.service.js';
import {
  type CompactRoomRow,
  bumpRoomVersionTx,
  enqueueOutboxEventTx,
  recordRoomEventTx,
  requireActiveRoomMembership,
  toRoomListItem,
} from './room-helpers.js';

export { getRoomDetail, getActiveRoomMembership, requireActiveRoomMembership } from './room-helpers.js';
export {
  type ExpirationSweepResult,
  type RoomCreationPolicyOptions,
  type RoomLifecycleOptions,
  activateRoom,
  authorizeLiveKitTokenForMember,
  closeRoomByHost,
  createRoom,
  expireAbandonedRooms,
  expireAbandonedRoomsTx,
  finalizeGraceExpiredParticipantsTx,
  joinRoom,
  leaveRoom,
  processLiveKitWebhookEvent,
  processPendingOutboxEvents,
  reconnectRoomMembership,
  transferHostOwnership,
} from './room-lifecycle.queries.js';
export {
  createRoomInviteLink,
  generateRawInviteToken,
  inviteUserToRoom,
  listPendingRoomInvitations,
  listRoomInviteLinks,
  regenerateRoomInviteLink,
  resolveRoomInviteLink,
  revokeRoomInviteLink,
} from './room-invitations.queries.js';
export { moderateRoomParticipant } from './room-moderation.queries.js';

const CATEGORY_LABELS: Record<RoomCategory, string> = {
  general: 'General',
  friendship: 'Friendship',
  music: 'Music',
  languages: 'Languages',
  gaming: 'Gaming',
  chill: 'Chill',
};

async function queryLivePublicRooms(
  db: SqlExecutor,
  params: {
    viewerUserId: string;
    category?: RoomCategory | null;
    language?: string | null;
    searchPattern?: string | null;
    availableOnly?: boolean;
    friendsActive?: boolean;
    sort: 'popular' | 'recent' | 'trending';
    cursor?: string | null;
    limit?: number;
  },
): Promise<{ rooms: RoomListItem[]; nextCursor: string | null }> {
  const limit = clampPageLimit(params.limit, DISCOVER_DEFAULT_LIMIT, DISCOVER_MAX_LIMIT);
  const effectiveSort = params.sort === 'recent' ? 'recent' : 'popular';
  const cursor = decodeCursor(params.cursor);
  if (cursor && effectiveSort === 'popular' && cursor.count === undefined) {
    throw new AppError(400, 'INVALID_CURSOR', 'Invalid pagination cursor.');
  }

  const cte = `
    WITH live_rooms AS (
      SELECT
        r.id,
        r.title,
        r.category,
        r.language,
        r.cover_image_id,
        r.max_speakers,
        r.max_participants,
        r.started_at,
        h.id AS host_id,
        h.username AS host_username,
        hp.display_name AS host_display_name,
        hp.avatar_id AS host_avatar_id,
        COUNT(rp.id) FILTER (
          WHERE rp.left_at IS NULL AND rp.status IN ('pending', 'joined') AND rp.seat_index IS NOT NULL
        )::INT AS speaker_count,
        COUNT(rp.id) FILTER (
          WHERE rp.left_at IS NULL AND rp.status IN ('pending', 'joined')
        )::INT AS participant_count,
        COUNT(DISTINCT rp.user_id) FILTER (
          WHERE rp.left_at IS NULL
            AND rp.status IN ('pending', 'joined')
            AND rp.user_id <> $4
            AND EXISTS (
              SELECT 1
              FROM friendships f
              JOIN user_profiles fp ON fp.user_id = rp.user_id
              WHERE fp.show_active_status = TRUE
                AND f.user_low_id = LEAST($4::UUID, rp.user_id)
                AND f.user_high_id = GREATEST($4::UUID, rp.user_id)
            )
        )::INT AS friend_count_in_room
      FROM rooms r
      JOIN users h ON h.id = r.host_user_id
      JOIN user_profiles hp ON hp.user_id = h.id
      LEFT JOIN room_participants rp ON rp.room_id = r.id
      WHERE r.status = 'live'
        AND r.is_public = TRUE
        AND h.status = 'active'
        AND ($1::TEXT IS NULL OR r.category = $1)
        AND ($2::TEXT IS NULL OR (r.language IS NOT NULL AND lower(r.language) = lower($2)))
        AND (
          $3::TEXT IS NULL
          OR r.title ILIKE $3 ESCAPE '\\'
          OR r.category ILIKE $3 ESCAPE '\\'
          OR COALESCE(r.language, '') ILIKE $3 ESCAPE '\\'
        )
        AND NOT EXISTS (
          SELECT 1 FROM user_blocks b
          WHERE (b.blocker_user_id = $4 AND b.blocked_user_id = r.host_user_id)
             OR (b.blocker_user_id = r.host_user_id AND b.blocked_user_id = $4)
        )
        AND NOT EXISTS (
          SELECT 1 FROM room_bans rb
          WHERE rb.room_id = r.id
            AND rb.user_id = $4
            AND rb.revoked_at IS NULL
            AND (rb.expires_at IS NULL OR rb.expires_at > now())
        )
        AND NOT EXISTS (
          SELECT 1
          FROM spaces sp
          JOIN space_members ban_sm ON ban_sm.space_id = sp.id
          WHERE sp.legacy_room_id = r.id
            AND ban_sm.user_id = $4
            AND ban_sm.status = 'BANNED'
            AND (
              ban_sm.ban_is_permanent = TRUE
              OR ban_sm.ban_expires_at IS NULL
              OR ban_sm.ban_expires_at > now()
            )
        )
      GROUP BY r.id, h.id, hp.user_id
    )
    SELECT
      id,
      title,
      category,
      language,
      cover_image_id,
      friend_count_in_room,
      max_speakers,
      max_participants,
      started_at,
      host_id,
      host_username,
      host_display_name,
      host_avatar_id,
      speaker_count,
      participant_count
    FROM live_rooms`;

  const baseArgs = [
    params.category ?? null,
    params.language?.trim() || null,
    params.searchPattern ?? null,
    params.viewerUserId,
    Boolean(params.availableOnly),
    Boolean(params.friendsActive),
  ];

  const filterClause = `
    WHERE ($5::BOOLEAN = FALSE OR participant_count < max_participants)
      AND ($6::BOOLEAN = FALSE OR friend_count_in_room > 0)`;

  const res =
    effectiveSort === 'recent'
      ? await query<CompactRoomRow>(
        db,
        `${cte}
           ${filterClause}
             AND ($7::TIMESTAMPTZ IS NULL OR (started_at, id) < ($7::TIMESTAMPTZ, $8::UUID))
           ORDER BY started_at DESC, id DESC
           LIMIT $9`,
        [...baseArgs, cursor?.ts ?? null, cursor?.id ?? null, limit + 1],
      )
      : await query<CompactRoomRow>(
        db,
        `${cte}
           ${filterClause}
             AND (
               $7::INT IS NULL
               OR (participant_count, started_at, id) < ($7::INT, $8::TIMESTAMPTZ, $9::UUID)
             )
           ORDER BY participant_count DESC, started_at DESC, id DESC
           LIMIT $10`,
        [...baseArgs, cursor?.count ?? null, cursor?.ts ?? null, cursor?.id ?? null, limit + 1],
      );

  const hasMore = res.rows.length > limit;
  const slice = hasMore ? res.rows.slice(0, limit) : res.rows;
  const last = slice.at(-1);

  return {
    rooms: slice.map(toRoomListItem),
    nextCursor:
      hasMore && last
        ? encodeCursor({
          ts: last.started_at.toISOString(),
          id: last.id,
          ...(effectiveSort === 'popular' ? { count: last.participant_count } : {}),
        })
        : null,
  };
}

export async function listLiveRooms(
  db: SqlExecutor,
  viewerUserId: string,
  options: {
    category?: RoomCategory | 'all';
    sort?: 'popular' | 'recent' | 'trending';
    language?: string | null;
    q?: string | null;
    availableOnly?: boolean;
    friendsActive?: boolean;
    cursor?: string | null;
    limit?: number;
  } = {},
): Promise<{ rooms: RoomListItem[]; nextCursor: string | null }> {
  return queryLivePublicRooms(db, {
    viewerUserId,
    category: options.category && options.category !== 'all' ? options.category : null,
    language: options.language ?? null,
    searchPattern: options.q?.trim() ? `%${escapeLikePattern(options.q)}%` : null,
    availableOnly: options.availableOnly,
    friendsActive: options.friendsActive,
    sort: options.sort ?? 'popular',
    cursor: options.cursor,
    limit: options.limit,
  });
}

export async function listTrendingRooms(
  db: SqlExecutor,
  viewerUserId: string,
  options: { cursor?: string | null; limit?: number } = {},
): Promise<{ rooms: RoomListItem[]; nextCursor: string | null }> {
  return queryLivePublicRooms(db, {
    viewerUserId,
    sort: 'trending',
    cursor: options.cursor,
    limit: options.limit,
  });
}

export async function listRecentRooms(
  db: SqlExecutor,
  viewerUserId: string,
  options: { cursor?: string | null; limit?: number } = {},
): Promise<{ rooms: RoomListItem[]; nextCursor: string | null }> {
  return queryLivePublicRooms(db, {
    viewerUserId,
    sort: 'recent',
    cursor: options.cursor,
    limit: options.limit,
  });
}

export async function listRoomCategoryStats(
  db: SqlExecutor,
  viewerUserId: string,
): Promise<RoomCategoryStatsItem[]> {
  const res = await query<{
    category: RoomCategory;
    active_room_count: number;
    active_participant_count: number;
  }>(
    db,
    `WITH visible_rooms AS (
       SELECT
         r.id,
         r.category,
         COUNT(rp.id) FILTER (
           WHERE rp.left_at IS NULL AND rp.status IN ('pending', 'joined')
         )::INT AS participant_count
       FROM rooms r
       JOIN users h ON h.id = r.host_user_id
       LEFT JOIN room_participants rp ON rp.room_id = r.id
       WHERE r.status = 'live'
         AND r.is_public = TRUE
         AND h.status = 'active'
         AND NOT EXISTS (
           SELECT 1 FROM user_blocks b
           WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = r.host_user_id)
              OR (b.blocker_user_id = r.host_user_id AND b.blocked_user_id = $1)
         )
       GROUP BY r.id, r.category
     )
     SELECT
       category,
       COUNT(*)::INT AS active_room_count,
       COALESCE(SUM(participant_count), 0)::INT AS active_participant_count
     FROM visible_rooms
     GROUP BY category`,
    [viewerUserId],
  );

  const byCat = new Map(res.rows.map((row) => [row.category, row]));
  return ROOM_CATEGORIES.map((category) => {
    const stats = byCat.get(category);
    return {
      category,
      label: CATEGORY_LABELS[category],
      activeRoomCount: stats?.active_room_count ?? 0,
      activeParticipantCount: stats?.active_participant_count ?? 0,
    };
  });
}

export async function searchLiveRooms(
  db: SqlExecutor,
  viewerUserId: string,
  searchTerm: string,
  options: { cursor?: string | null; limit?: number; sort?: 'popular' | 'recent' } = {},
): Promise<{ rooms: RoomListItem[]; nextCursor: string | null }> {
  return queryLivePublicRooms(db, {
    viewerUserId,
    searchPattern: `%${escapeLikePattern(searchTerm)}%`,
    sort: options.sort === 'recent' ? 'recent' : 'popular',
    cursor: options.cursor,
    limit: options.limit,
  });
}

export async function listRoomParticipants(
  db: SqlExecutor,
  roomId: string,
  viewerUserId: string,
): Promise<{ speakers: RoomParticipant[]; listeners: RoomParticipant[]; myRole: RoomRole | null }> {
  const res = await query<{
    user_id: string;
    livekit_identity: string;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
    role: RoomRole;
    status: ParticipantStatus;
    seat_index: number | null;
    is_muted: boolean;
    joined_at: Date;
    last_seen_at: Date | null;
    role_updated_at: Date | null;
    disconnected_at: Date | null;
    pending_request_id: string | null;
  }>(
    db,
    `SELECT
       rp.user_id,
       rp.livekit_identity,
       u.username,
       up.display_name,
       up.avatar_id,
       rp.role,
       rp.status,
       rp.seat_index,
       rp.is_muted,
       rp.joined_at,
       rp.last_seen_at,
       rp.role_updated_at,
       rp.disconnected_at,
       sr.id AS pending_request_id
     FROM room_participants rp
     JOIN users u ON u.id = rp.user_id
     JOIN user_profiles up ON up.user_id = u.id
     LEFT JOIN room_speaker_requests sr
       ON sr.room_id = rp.room_id
      AND sr.user_id = rp.user_id
      AND sr.status = 'pending'
     WHERE rp.room_id = $1 AND rp.left_at IS NULL AND rp.status IN ('pending', 'joined')
     ORDER BY (sr.id IS NOT NULL AND rp.seat_index IS NULL) DESC, rp.seat_index ASC NULLS LAST, rp.joined_at ASC`,
    [roomId],
  );

  const speakers: RoomParticipant[] = [];
  const listeners: RoomParticipant[] = [];
  let myRole: RoomRole | null = null;

  for (const r of res.rows) {
    if (r.user_id === viewerUserId) myRole = r.role;
    const item: RoomParticipant = {
      userId: r.user_id,
      username: r.username ?? '',
      displayName: r.display_name,
      avatarId: resolveAvatarId(r.avatar_id),
      role: r.role,
      status: r.status,
      seatIndex: r.seat_index,
      isMuted: r.is_muted,
      isSpeaking: false,
      isDisconnected: Boolean(r.disconnected_at),
      joinedAt: r.joined_at.toISOString(),
      lastSeenAt: r.last_seen_at ? r.last_seen_at.toISOString() : null,
      roleUpdatedAt: r.role_updated_at ? r.role_updated_at.toISOString() : null,
      livekitIdentity: r.livekit_identity,
      hasPendingSpeakerRequest: Boolean(r.pending_request_id),
      pendingSpeakerRequestId: r.pending_request_id,
    };
    if (item.seatIndex !== null) speakers.push(item);
    else listeners.push(item);
  }

  return { speakers, listeners, myRole };
}

export async function listSpeakerRequests(
  db: SqlExecutor,
  roomId: string,
): Promise<{ requests: SpeakerRequestItem[]; openSeats: number; maxSpeakers: number }> {
  const roomMetaRes = await query<{ max_speakers: number; occupied_seats: number }>(
    db,
    `SELECT
       r.max_speakers,
       COUNT(rp.id) FILTER (
         WHERE rp.left_at IS NULL AND rp.status IN ('pending', 'joined') AND rp.seat_index IS NOT NULL
       )::INT AS occupied_seats
     FROM rooms r
     LEFT JOIN room_participants rp ON rp.room_id = r.id
     WHERE r.id = $1
     GROUP BY r.id`,
    [roomId],
  );
  const meta = roomMetaRes.rows[0];
  if (!meta) throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');

  const reqRes = await query<{
    id: string;
    status: 'pending' | 'approved' | 'rejected' | 'cancelled';
    created_at: Date;
    user_id: string;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
  }>(
    db,
    `SELECT
       sr.id,
       sr.status,
       sr.created_at,
       u.id AS user_id,
       u.username,
       up.display_name,
       up.avatar_id
     FROM room_speaker_requests sr
     JOIN room_participants rp
       ON rp.room_id = sr.room_id
      AND rp.user_id = sr.user_id
      AND rp.left_at IS NULL
      AND rp.status IN ('pending', 'joined')
     JOIN users u ON u.id = sr.user_id
     JOIN user_profiles up ON up.user_id = u.id
     WHERE sr.room_id = $1 AND sr.status = 'pending'
     ORDER BY sr.created_at ASC`,
    [roomId],
  );

  return {
    requests: reqRes.rows.map((r) => ({
      id: r.id,
      status: r.status,
      user: {
        id: r.user_id,
        username: r.username ?? '',
        displayName: r.display_name,
        avatarId: resolveAvatarId(r.avatar_id),
      },
      createdAt: r.created_at.toISOString(),
      requestedAt: r.created_at.toISOString(),
    })),
    openSeats: Math.max(0, meta.max_speakers - meta.occupied_seats),
    maxSpeakers: meta.max_speakers,
  };
}

export async function requestToSpeak(
  pool: Pool,
  input: { roomId: string; userId: string },
): Promise<{
  requestId: string;
  requested: true;
  alreadyPending: boolean;
  status: 'pending';
  requestedAt: string;
}> {
  return withTransaction(pool, async (client) => {
    await client.query(`SELECT id FROM rooms WHERE id = $1 FOR UPDATE`, [input.roomId]);
    const membership = await requireActiveRoomMembership(client, input.roomId, input.userId, {
      allowedRoomStatuses: ['live'],
      requireMember: true,
      notMemberMessage: 'Join the room before requesting to speak.',
    });
    assertCanRequestToSpeak(membership.role);

    const existingRes = await client.query<{ id: string; created_at: Date }>(
      `SELECT id, created_at
       FROM room_speaker_requests
       WHERE room_id = $1 AND user_id = $2 AND status = 'pending'`,
      [input.roomId, input.userId],
    );
    if (existingRes.rows[0]) {
      return {
        requestId: existingRes.rows[0].id,
        requested: true,
        alreadyPending: true,
        status: 'pending',
        requestedAt: existingRes.rows[0].created_at.toISOString(),
      };
    }

    const insertRes = await client.query<{ id: string; created_at: Date }>(
      `INSERT INTO room_speaker_requests (room_id, user_id, status)
       VALUES ($1, $2, 'pending')
       RETURNING id, created_at`,
      [input.roomId, input.userId],
    );

    const roomVersion = await bumpRoomVersionTx(client, input.roomId);

    await recordRoomEventTx(client, {
      roomId: input.roomId,
      actorId: input.userId,
      userId: input.userId,
      eventType: 'speaker_request.created',
      roomVersion,
      metadata: { requestId: insertRes.rows[0]!.id },
    });

    return {
      requestId: insertRes.rows[0]!.id,
      requested: true,
      alreadyPending: false,
      status: 'pending',
      requestedAt: insertRes.rows[0]!.created_at.toISOString(),
    };
  });
}

export async function cancelSpeakerRequest(
  pool: Pool,
  input: { roomId: string; userId: string },
): Promise<{ cancelled: boolean }> {
  return withTransaction(pool, async (client) => {
    const res = await client.query<{ id: string }>(
      `UPDATE room_speaker_requests
       SET status = 'cancelled', resolved_at = now()
       WHERE room_id = $1 AND user_id = $2 AND status = 'pending'
       RETURNING id`,
      [input.roomId, input.userId],
    );
    const cancelledId = res.rows[0]?.id;
    if (cancelledId) {
      const roomVersion = await bumpRoomVersionTx(client, input.roomId);
      await recordRoomEventTx(client, {
        roomId: input.roomId,
        actorId: input.userId,
        userId: input.userId,
        eventType: 'speaker_request.cancelled',
        roomVersion,
        metadata: { requestId: cancelledId },
      });
    }
    return { cancelled: Boolean(cancelledId) };
  });
}

export async function rejectSpeakerRequest(
  pool: Pool,
  input: { roomId: string; requestId: string; reviewerUserId: string },
): Promise<{ rejected: true; targetUserId: string }> {
  return withTransaction(pool, async (client) => {
    await client.query(`SELECT id FROM rooms WHERE id = $1 FOR UPDATE`, [input.roomId]);
    const reviewer = await requireActiveRoomMembership(client, input.roomId, input.reviewerUserId, {
      allowedRoomStatuses: ['live'],
      requireMember: true,
    });
    assertCanReviewSpeakerRequests(reviewer.role);

    const reqRes = await client.query<{ user_id: string }>(
      `UPDATE room_speaker_requests
       SET status = 'rejected', reviewed_by_user_id = $3, resolved_at = now()
       WHERE id = $1 AND room_id = $2 AND status = 'pending'
       RETURNING user_id`,
      [input.requestId, input.roomId, input.reviewerUserId],
    );
    const targetUserId = reqRes.rows[0]?.user_id;
    if (!targetUserId) {
      throw new AppError(404, 'REQUEST_NOT_FOUND', 'Pending speaker request not found.');
    }

    const roomVersion = await bumpRoomVersionTx(client, input.roomId);

    await recordRoomEventTx(client, {
      roomId: input.roomId,
      actorId: input.reviewerUserId,
      userId: targetUserId,
      eventType: 'speaker_request.rejected',
      roomVersion,
      metadata: { requestId: input.requestId, targetUserId },
    });

    await client.query(
      `INSERT INTO notifications (user_id, type, title, body, target_route)
       VALUES ($1, 'moderation_notice', 'Speaker request declined', 'Your request to speak on stage was declined for now.', $2)`,
      [targetUserId, `/room/${input.roomId}`],
    );

    return { rejected: true, targetUserId };
  });
}

export async function approveSpeakerRequest(
  pool: Pool,
  input: { roomId: string; requestId: string; reviewerUserId: string },
): Promise<{ promotedUserId: string; seatIndex: number }> {
  try {
    return await withTransaction(pool, async (client) => {
      const roomRes = await client.query<{
        max_speakers: number;
        livekit_room_name: string;
      }>(`SELECT max_speakers, livekit_room_name FROM rooms WHERE id = $1 FOR UPDATE`, [
        input.roomId,
      ]);
      const room = roomRes.rows[0];
      if (!room) {
        throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
      }

      const reviewer = await requireActiveRoomMembership(client, input.roomId, input.reviewerUserId, {
        allowedRoomStatuses: ['live'],
        requireMember: true,
      });
      assertCanReviewSpeakerRequests(reviewer.role);

      const occupiedRes = await client.query<{ seat_index: number }>(
        `SELECT seat_index FROM room_participants
         WHERE room_id = $1 AND left_at IS NULL AND status IN ('pending', 'joined') AND seat_index IS NOT NULL`,
        [input.roomId],
      );
      const usedSeats = new Set(occupiedRes.rows.map((r) => r.seat_index));
      let openSeat: number | null = null;
      for (let i = 0; i < room.max_speakers; i += 1) {
        if (!usedSeats.has(i)) {
          openSeat = i;
          break;
        }
      }
      if (openSeat === null) {
        throw new AppError(409, 'STAGE_FULL', 'All speaker seats are currently occupied.');
      }

      const reqRes = await client.query<{ user_id: string }>(
        `UPDATE room_speaker_requests
         SET status = 'approved', reviewed_by_user_id = $3, resolved_at = now()
         WHERE id = $1 AND room_id = $2 AND status = 'pending'
         RETURNING user_id`,
        [input.requestId, input.roomId, input.reviewerUserId],
      );
      const targetUserId = reqRes.rows[0]?.user_id;
      if (!targetUserId) {
        throw new AppError(404, 'REQUEST_NOT_FOUND', 'Pending speaker request not found.');
      }

      const partRes = await client.query<{
        id: string;
        role: RoomRole;
        livekit_identity: string;
      }>(
        `UPDATE room_participants
         SET role = CASE WHEN role = 'listener' THEN 'speaker' ELSE role END,
             seat_index = $3,
             is_muted = TRUE,
             role_updated_at = now(),
             role_updated_by = $4,
             updated_at = now()
         WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL AND status IN ('pending', 'joined')
         RETURNING id, role, livekit_identity`,
        [input.roomId, targetUserId, openSeat, input.reviewerUserId],
      );
      const promotedRow = partRes.rows[0];
      if (!promotedRow) {
        throw new AppError(409, 'USER_NOT_IN_ROOM', 'Requester is no longer in the room.');
      }

      const roomVersion = await bumpRoomVersionTx(client, input.roomId);

      await enqueueOutboxEventTx(client, {
        roomId: input.roomId,
        eventType: 'livekit.update_participant',
        targetUserId,
        targetIdentity: promotedRow.livekit_identity,
        operationKey: `speaker_req:${input.requestId}:promote`,
        payload: {
          livekitRoomName: room.livekit_room_name,
          identity: promotedRow.livekit_identity,
          userId: targetUserId,
          role: promotedRow.role,
          seatIndex: openSeat,
        },
      });

      await client.query(
        `INSERT INTO room_moderation_events (room_id, actor_user_id, target_user_id, action)
         VALUES ($1, $2, $3, 'promote_speaker')`,
        [input.roomId, input.reviewerUserId, targetUserId],
      );

      await recordRoomEventTx(client, {
        roomId: input.roomId,
        actorId: input.reviewerUserId,
        userId: targetUserId,
        eventType: 'speaker_request.approved',
        roomVersion,
        metadata: { requestId: input.requestId, targetUserId, role: promotedRow.role, seatIndex: openSeat },
      });

      await client.query(
        `INSERT INTO notifications (user_id, type, title, body, target_route)
         VALUES ($1, 'speaker_approved', 'Speaker request approved', 'You have been invited to speak on stage.', $2)`,
        [targetUserId, `/room/${input.roomId}`],
      );

      return { promotedUserId: targetUserId, seatIndex: openSeat };
    });
  } catch (error) {
    mapPgError(error, {
      uq_room_participants_active_seat: { message: 'Selected speaker seat was already claimed.' },
    });
  }
}

export async function listRoomMessages(
  db: SqlExecutor,
  roomId: string,
  viewerUserId: string,
  options: { cursor?: string | null; after?: string | null; limit?: number } = {},
): Promise<{ messages: RoomChatMessage[]; nextCursor: string | null; syncCursor: string | null }> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
  const afterCursor = decodeCursor(options.after);
  const beforeCursor = afterCursor ? null : decodeCursor(options.cursor);

  const selectColumns = `
       m.id,
       m.room_id,
       m.kind,
       m.body,
       m.created_at,
       to_char(m.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_ts,
       u.id AS sender_id,
       u.username AS sender_username,
       up.display_name AS sender_display_name,
       up.avatar_id AS sender_avatar_id`;

  const baseFromWhere = `
     FROM room_messages m
     JOIN users u ON u.id = m.sender_user_id
     JOIN user_profiles up ON up.user_id = u.id
     WHERE m.room_id = $1
       AND NOT EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE (b.blocker_user_id = $2 AND b.blocked_user_id = m.sender_user_id)
            OR (b.blocker_user_id = m.sender_user_id AND b.blocked_user_id = $2)
       )`;

  type RoomMessageRow = {
    id: string;
    room_id: string;
    kind: 'text' | 'gift' | 'system';
    body: string;
    created_at: Date;
    cursor_ts: string;
    sender_id: string;
    sender_username: string | null;
    sender_display_name: string;
    sender_avatar_id: string | null;
  };

  const toDto = (r: RoomMessageRow): RoomChatMessage => ({
    id: r.id,
    roomId: r.room_id,
    kind: r.kind,
    sender: {
      id: r.sender_id,
      username: r.sender_username ?? '',
      displayName: r.sender_display_name,
      avatarId: resolveAvatarId(r.sender_avatar_id),
    },
    body: r.body,
    createdAt: r.created_at.toISOString(),
  });

  if (afterCursor) {
    const res = await query<RoomMessageRow>(
      db,
      `SELECT ${selectColumns}
       ${baseFromWhere}
         AND (m.created_at, m.id) > ($3::TIMESTAMPTZ, $4::UUID)
       ORDER BY m.created_at ASC, m.id ASC
       LIMIT $5`,
      [roomId, viewerUserId, afterCursor.ts, afterCursor.id, limit],
    );
    const newest = res.rows.at(-1);
    return {
      messages: res.rows.map(toDto),
      nextCursor: null,
      syncCursor: newest
        ? encodeCursor({ ts: newest.cursor_ts, id: newest.id })
        : options.after ?? null,
    };
  }

  const res = await query<RoomMessageRow>(
    db,
    `SELECT ${selectColumns}
     ${baseFromWhere}
       AND ($3::TIMESTAMPTZ IS NULL OR (m.created_at, m.id) < ($3::TIMESTAMPTZ, $4::UUID))
     ORDER BY m.created_at DESC, m.id DESC
     LIMIT $5`,
    [roomId, viewerUserId, beforeCursor?.ts ?? null, beforeCursor?.id ?? null, limit + 1],
  );

  const hasMore = res.rows.length > limit;
  const slice = hasMore ? res.rows.slice(0, limit) : res.rows;
  const oldest = slice.at(-1);
  const newest = slice[0];

  return {
    messages: slice.map(toDto).reverse(),
    nextCursor:
      hasMore && oldest ? encodeCursor({ ts: oldest.cursor_ts, id: oldest.id }) : null,
    syncCursor: newest ? encodeCursor({ ts: newest.cursor_ts, id: newest.id }) : null,
  };
}

export async function insertRoomMessageResult(
  pool: Pool,
  input: {
    roomId: string;
    senderUserId: string;
    body: string;
    kind?: 'text' | 'gift' | 'system';
    idempotencyKey?: string | null;
  },
): Promise<{ message: RoomChatMessage; created: boolean; cursor: string }> {
  const kind = input.kind ?? 'text';
  const idempotencyKey = input.idempotencyKey?.trim() || null;

  return withTransaction(pool, async (client) => {
    await requireActiveRoomMembership(client, input.roomId, input.senderUserId, {
      allowedRoomStatuses: ['live'],
      requireMember: true,
      notMemberMessage: 'Join the room before sending chat messages.',
    });

    const selectExisting = async (): Promise<{ message: RoomChatMessage; cursor: string } | null> => {
      if (!idempotencyKey) return null;
      const existing = await client.query<{
        id: string;
        body: string;
        kind: 'text' | 'gift' | 'system';
        created_at: Date;
        cursor_ts: string;
        username: string | null;
        display_name: string;
        avatar_id: string | null;
      }>(
        `SELECT
           m.id,
           m.body,
           m.kind,
           m.created_at,
           to_char(m.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_ts,
           u.username,
           up.display_name,
           up.avatar_id
         FROM room_messages m
         JOIN users u ON u.id = m.sender_user_id
         JOIN user_profiles up ON up.user_id = u.id
         WHERE m.room_id = $1 AND m.sender_user_id = $2 AND m.idempotency_key = $3`,
        [input.roomId, input.senderUserId, idempotencyKey],
      );
      const row = existing.rows[0];
      if (!row) return null;
      return {
        cursor: encodeCursor({ ts: row.cursor_ts, id: row.id }),
        message: {
          id: row.id,
          roomId: input.roomId,
          kind: row.kind,
          sender: {
            id: input.senderUserId,
            username: row.username ?? '',
            displayName: row.display_name,
            avatarId: resolveAvatarId(row.avatar_id),
          },
          body: row.body,
          createdAt: row.created_at.toISOString(),
        },
      };
    };

    const existingBeforeInsert = await selectExisting();
    if (existingBeforeInsert) {
      return {
        message: existingBeforeInsert.message,
        cursor: existingBeforeInsert.cursor,
        created: false,
      };
    }

    if (kind === 'text') {
      const rateRes = await client.query<{ recent_count: number; max_per_10s: number }>(
        `SELECT
           (
             SELECT COUNT(*)::INT
             FROM room_messages m
             WHERE m.room_id = $1
               AND m.sender_user_id = $2
               AND m.kind = 'text'
               AND m.created_at >= now() - interval '10 seconds'
           ) AS recent_count,
           COALESCE(
             (SELECT room_chat_messages_per_10s FROM platform_settings WHERE id = 1),
             5
           )::INT AS max_per_10s`,
        [input.roomId, input.senderUserId],
      );
      const rateRow = rateRes.rows[0];
      if (rateRow && rateRow.recent_count >= rateRow.max_per_10s) {
        throw new AppError(
          429,
          'CHAT_RATE_LIMITED',
          `Slow down — up to ${rateRow.max_per_10s} messages every 10 seconds are allowed.`,
        );
      }
    }

    const res = await client.query<{
      id: string;
      created_at: Date;
      cursor_ts: string;
      username: string | null;
      display_name: string;
      avatar_id: string | null;
    }>(
      `WITH inserted AS (
         INSERT INTO room_messages (room_id, sender_user_id, kind, body, idempotency_key)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (room_id, sender_user_id, idempotency_key)
         WHERE idempotency_key IS NOT NULL
         DO NOTHING
         RETURNING id, created_at, sender_user_id
       )
       SELECT
         i.id,
         i.created_at,
         to_char(i.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_ts,
         u.username,
         up.display_name,
         up.avatar_id
       FROM inserted i
       JOIN users u ON u.id = i.sender_user_id
       JOIN user_profiles up ON up.user_id = u.id`,
      [input.roomId, input.senderUserId, kind, input.body, idempotencyKey],
    );

    const row = res.rows[0];
    if (!row) {
      const raceExisting = await selectExisting();
      if (raceExisting) {
        return {
          message: raceExisting.message,
          cursor: raceExisting.cursor,
          created: false,
        };
      }
      throw new AppError(500, 'CHAT_INSERT_FAILED', 'Could not save room chat message.');
    }

    await client.query(
      `UPDATE rooms SET last_activity_at = now(), updated_at = now() WHERE id = $1`,
      [input.roomId],
    );

    return {
      created: true,
      cursor: encodeCursor({ ts: row.cursor_ts, id: row.id }),
      message: {
        id: row.id,
        roomId: input.roomId,
        kind,
        sender: {
          id: input.senderUserId,
          username: row.username ?? '',
          displayName: row.display_name,
          avatarId: resolveAvatarId(row.avatar_id),
        },
        body: input.body,
        createdAt: row.created_at.toISOString(),
      },
    };
  });
}

export async function insertRoomMessage(
  pool: Pool,
  input: {
    roomId: string;
    senderUserId: string;
    body: string;
    kind?: 'text' | 'gift' | 'system';
    idempotencyKey?: string | null;
  },
): Promise<RoomChatMessage> {
  const res = await insertRoomMessageResult(pool, input);
  return res.message;
}


type RoomSystemMessageRow = {
  id: string;
  body: string;
  created_at: Date;
  cursor_ts: string;
  username: string | null;
  display_name: string;
  avatar_id: string | null;
};

export async function insertRoomSystemMessage(
  pool: Pool,
  input: {
    roomId: string;
    userId: string;
    body: string;
    idempotencyKey: string;
  },
): Promise<{
  message: RoomChatMessage;
  created: boolean;
  cursor: string;
}> {
  return withTransaction(pool, async (client) => {
    const result = await client.query<RoomSystemMessageRow>(
      `WITH inserted AS (
        INSERT INTO room_messages (
          room_id,
          sender_user_id,
          kind,
          body,
          idempotency_key
        )
        VALUES ($1, $2, 'system', $3, $4)
        ON CONFLICT (room_id, sender_user_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL
        DO NOTHING
        RETURNING id, body, created_at, sender_user_id
      )
      SELECT
        i.id,
        i.body,
        i.created_at,
        to_char(
          i.created_at AT TIME ZONE 'UTC',
          'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
        ) AS cursor_ts,
        u.username,
        up.display_name,
        up.avatar_id
      FROM inserted i
      JOIN users u ON u.id = i.sender_user_id
      JOIN user_profiles up ON up.user_id = u.id`,
      [
        input.roomId,
        input.userId,
        input.body,
        input.idempotencyKey,
      ],
    );

    let row: RoomSystemMessageRow | undefined = result.rows[0];

    // Check whether this system message already exists.
    if (!row) {
      const existing = await client.query<RoomSystemMessageRow>(
        `SELECT
          m.id,
          m.body,
          m.created_at,
          to_char(
            m.created_at AT TIME ZONE 'UTC',
            'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
          ) AS cursor_ts,
          u.username,
          up.display_name,
          up.avatar_id
        FROM room_messages m
        JOIN users u ON u.id = m.sender_user_id
        JOIN user_profiles up ON up.user_id = u.id
        WHERE m.room_id = $1
          AND m.sender_user_id = $2
          AND m.idempotency_key = $3`,
        [
          input.roomId,
          input.userId,
          input.idempotencyKey,
        ],
      );

      row = existing.rows[0];

      if (!row) {
        throw new AppError(
          500,
          'ROOM_SYSTEM_MESSAGE_FAILED',
          'Could not save room system message.',
        );
      }
    }

    const message: RoomChatMessage = {
      id: row.id,
      roomId: input.roomId,
      kind: 'system',
      sender: {
        id: input.userId,
        username: row.username ?? '',
        displayName: row.display_name,
        avatarId: resolveAvatarId(row.avatar_id),
      },
      body: row.body,
      createdAt: row.created_at.toISOString(),
    };

    return {
      message,
      created: result.rows.length > 0,
      cursor: encodeCursor({
        ts: row.cursor_ts,
        id: row.id,
      }),
    };
  });
}
