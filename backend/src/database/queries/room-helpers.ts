import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import { resolveRoomPermissions } from '../../modules/rooms/room-permissions.service.js';
import {
  type AvatarId,
  type CoverImageId,
  type HostLeavePolicy,
  type ParticipantStatus,
  type RoomCategory,
  type RoomDetail,
  type RoomListItem,
  type RoomParticipant,
  type RoomRole,
  type RoomStatus,
  type RoomVisibility,
  type UserSummary,
  resolveAvatarId,
} from '../../types/contracts.js';
import { AppError } from '../../utils/errors.js';
import { type SqlExecutor, query } from '../connection/pool.js';
import { sha256Hex } from './auth.queries.js';

export const ACTIVE_PARTICIPANT_PREDICATE_SQL =
  "left_at IS NULL AND status IN ('pending', 'joined')";

export interface ActiveRoomMembership {
  roomId: string;
  roomStatus: RoomStatus;
  roomVersion: number;
  hostUserId: string;
  isPublic: boolean;
  maxSpeakers: number;
  maxParticipants: number;
  livekitRoomName: string;
  participantId: string | null;
  userId: string;
  username: string;
  userStatus: string;
  role: RoomRole | null;
  status: ParticipantStatus | null;
  seatIndex: number | null;
  isMuted: boolean;
  livekitIdentity: string | null;
  lastSeenAt: Date | null;
  disconnectedAt: Date | null;
  reconnectGraceExpiresAt: Date | null;
  isBanned: boolean;
}

export interface CompactRoomRow {
  id: string;
  title: string;
  category: RoomCategory;
  language: string | null;
  cover_image_id: CoverImageId | null;
  friend_count_in_room?: number;
  max_speakers: number;
  max_participants: number;
  started_at: Date;
  host_id: string;
  host_username: string | null;
  host_display_name: string;
  host_avatar_id: string | null;
  speaker_count: number;
  participant_count: number;
}

export function generateOpaqueLiveKitRoomName(): string {
  return `vr_${crypto.randomBytes(16).toString('hex')}`;
}

export function generateOpaqueParticipantIdentity(): string {
  return `lk_${crypto.randomBytes(16).toString('hex')}`;
}

export function toRoomListItem(row: CompactRoomRow): RoomListItem {
  const availableSpeakerSeats = Math.max(0, row.max_speakers - row.speaker_count);
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    ...(row.language ? { language: row.language } : {}),
    ...(row.cover_image_id ? { coverImageId: row.cover_image_id } : {}),
    ...(row.friend_count_in_room && row.friend_count_in_room > 0
      ? { friendCountInRoom: row.friend_count_in_room }
      : {}),
    maxSpeakers: row.max_speakers,
    speakerCount: row.speaker_count,
    availableSpeakerSeats,
    maxParticipants: row.max_participants,
    participantCount: row.participant_count,
    host: {
      id: row.host_id,
      username: row.host_username ?? '',
      displayName: row.host_display_name,
      avatarId: resolveAvatarId(row.host_avatar_id),
    },
    startedAt: row.started_at.toISOString(),
  };
}

export async function isUserBannedFromRoom(
  db: SqlExecutor,
  roomId: string,
  userId: string,
): Promise<boolean> {
  const res = await query<{ banned: boolean }>(
    db,
    `SELECT (
       EXISTS (
         SELECT 1
         FROM room_bans rb
         WHERE rb.room_id = $1
           AND rb.user_id = $2
           AND rb.revoked_at IS NULL
           AND (rb.expires_at IS NULL OR rb.expires_at > now())
       )
       OR (
         NOT EXISTS (
           SELECT 1 FROM room_bans rb_any
           WHERE rb_any.room_id = $1 AND rb_any.user_id = $2
         )
         AND (
           SELECT rme.action
           FROM room_moderation_events rme
           WHERE rme.room_id = $1
             AND rme.target_user_id = $2
             AND rme.action IN ('room_ban', 'room_unban')
           ORDER BY rme.created_at DESC
           LIMIT 1
         ) = 'room_ban'
       )
       OR (
         EXISTS (
           SELECT 1
           FROM spaces s
           JOIN space_members sm
             ON sm.space_id = s.id
            AND sm.user_id = $2
            AND sm.status = 'BANNED'
            AND (sm.ban_is_permanent = TRUE OR sm.ban_expires_at IS NULL OR sm.ban_expires_at > now())
           WHERE s.legacy_room_id = $1
         )
       )
     ) AS banned`,
    [roomId, userId],
  );
  return Boolean(res.rows[0]?.banned);
}

export async function getActiveRoomMembership(
  db: SqlExecutor,
  roomId: string,
  userId: string,
): Promise<ActiveRoomMembership | null> {
  const res = await query<{
    room_id: string;
    room_status: RoomStatus;
    room_version: string | number;
    host_user_id: string;
    is_public: boolean;
    max_speakers: number;
    max_participants: number;
    livekit_room_name: string;
    participant_id: string | null;
    username: string | null;
    user_status: string;
    role: RoomRole | null;
    participant_status: ParticipantStatus | null;
    seat_index: number | null;
    is_muted: boolean | null;
    livekit_identity: string | null;
    last_seen_at: Date | null;
    disconnected_at: Date | null;
    reconnect_grace_expires_at: Date | null;
  }>(
    db,
    `SELECT
       r.id AS room_id,
       r.status AS room_status,
       r.version AS room_version,
       r.host_user_id,
       r.is_public,
       r.max_speakers,
       r.max_participants,
       r.livekit_room_name,
       rp.id AS participant_id,
       u.username,
       u.status AS user_status,
       rp.role,
       rp.status AS participant_status,
       rp.seat_index,
       rp.is_muted,
       rp.livekit_identity,
       rp.last_seen_at,
       rp.disconnected_at,
       rp.reconnect_grace_expires_at
     FROM rooms r
     JOIN users u ON u.id = $2
     LEFT JOIN room_participants rp
       ON rp.room_id = r.id
      AND rp.user_id = $2
      AND rp.left_at IS NULL
      AND rp.status IN ('pending', 'joined')
     WHERE r.id = $1`,
    [roomId, userId],
  );
  const row = res.rows[0];
  if (!row) return null;

  const isBanned = await isUserBannedFromRoom(db, roomId, userId);

  return {
    roomId: row.room_id,
    roomStatus: row.room_status,
    roomVersion: Number(row.room_version ?? 1),
    hostUserId: row.host_user_id,
    isPublic: row.is_public,
    maxSpeakers: row.max_speakers,
    maxParticipants: row.max_participants,
    livekitRoomName: row.livekit_room_name,
    participantId: row.participant_id,
    userId,
    username: row.username ?? 'Tweo Member',
    userStatus: row.user_status,
    role: row.role,
    status: row.participant_status,
    seatIndex: row.seat_index,
    isMuted: row.is_muted ?? true,
    livekitIdentity: row.livekit_identity,
    lastSeenAt: row.last_seen_at,
    disconnectedAt: row.disconnected_at,
    reconnectGraceExpiresAt: row.reconnect_grace_expires_at,
    isBanned,
  };
}

export async function requireActiveRoomMembership(
  db: SqlExecutor,
  roomId: string,
  userId: string,
  options: {
    allowedRoomStatuses?: RoomStatus[];
    requireMember?: boolean;
    allowedRoles?: RoomRole[];
    notMemberMessage?: string;
    forbiddenMessage?: string;
  } = {},
): Promise<ActiveRoomMembership> {
  const membership = await getActiveRoomMembership(db, roomId, userId);
  if (!membership) {
    throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
  }
  if (membership.userStatus !== 'active') {
    throw new AppError(403, 'ACCOUNT_RESTRICTED', 'Your account cannot access this room.');
  }

  const allowedStatuses = options.allowedRoomStatuses ?? ['live'];
  if (!allowedStatuses.includes(membership.roomStatus)) {
    if (membership.roomStatus === 'created') {
      throw new AppError(409, 'ROOM_NOT_ACTIVE', 'This room has not started yet.');
    }
    if (membership.roomStatus === 'ended') {
      throw new AppError(410, 'ROOM_ENDED', 'This room has ended.');
    }
    if (membership.roomStatus === 'expired') {
      throw new AppError(410, 'ROOM_EXPIRED', 'This room expired due to inactivity.');
    }
  }

  if (membership.isBanned) {
    throw new AppError(403, 'ROOM_BANNED', 'You have been removed from this room.');
  }

  const requireMember = options.requireMember ?? true;
  if (requireMember && (!membership.role || !membership.livekitIdentity || !membership.participantId)) {
    throw new AppError(
      403,
      'NOT_ROOM_MEMBER',
      options.notMemberMessage ?? 'Join the room before accessing this resource.',
    );
  }

  if (options.allowedRoles && (!membership.role || !options.allowedRoles.includes(membership.role))) {
    throw new AppError(
      403,
      'FORBIDDEN',
      options.forbiddenMessage ?? 'You do not have permission for this room action.',
    );
  }

  return membership;
}

export async function bumpRoomVersionTx(client: PoolClient, roomId: string): Promise<number> {
  const res = await client.query<{ version: string | number }>(
    `UPDATE rooms
     SET version = version + 1,
         last_activity_at = now(),
         updated_at = now()
     WHERE id = $1
     RETURNING version`,
    [roomId],
  );
  return Number(res.rows[0]?.version ?? 1);
}

export async function hasBlockedRelationship(
  db: SqlExecutor,
  userA: string,
  userB: string,
): Promise<boolean> {
  if (userA === userB) return false;
  const res = await query<{ blocked: boolean }>(
    db,
    `SELECT EXISTS (
       SELECT 1 FROM user_blocks b
       WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = $2)
          OR (b.blocker_user_id = $2 AND b.blocked_user_id = $1)
     ) AS blocked`,
    [userA, userB],
  );
  return Boolean(res.rows[0]?.blocked);
}

export async function recordRoomEventTx(
  db: SqlExecutor,
  input: {
    roomId: string;
    actorId?: string | null;
    userId?: string | null;
    eventType: string;
    roomVersion?: number | null;
    eventId?: string | null;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await query(
    db,
    `INSERT INTO room_events (room_id, actor_id, user_id, event_type, room_version, event_id, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      input.roomId,
      input.actorId ?? null,
      input.userId ?? input.actorId ?? null,
      input.eventType,
      input.roomVersion ?? null,
      input.eventId ?? null,
      JSON.stringify(input.metadata ?? {}),
    ],
  );
}

export async function enqueueOutboxEventTx(
  db: SqlExecutor,
  input: {
    roomId: string;
    eventType: string;
    payload: Record<string, unknown>;
    targetUserId?: string | null;
    targetIdentity?: string | null;
    operationKey?: string | null;
    maxAttempts?: number;
  },
): Promise<void> {
  const identityFromPayload =
    typeof input.payload.identity === 'string' ? input.payload.identity : null;
  await query(
    db,
    `INSERT INTO room_outbox_events (
       room_id, event_type, payload, target_user_id, target_identity, operation_key, max_attempts
     )
     VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7)
     ON CONFLICT (operation_key) WHERE operation_key IS NOT NULL DO NOTHING`,
    [
      input.roomId,
      input.eventType,
      JSON.stringify(input.payload),
      input.targetUserId ?? null,
      input.targetIdentity ?? identityFromPayload,
      input.operationKey ?? null,
      input.maxAttempts ?? 5,
    ],
  );
}

export async function syncCachedParticipantCountTx(
  client: PoolClient,
  roomId: string,
): Promise<number> {
  const res = await client.query<{ cnt: number }>(
    `UPDATE rooms r
     SET cached_participant_count = (
           SELECT COUNT(*)::INT
           FROM room_participants rp
           WHERE rp.room_id = $1
             AND rp.left_at IS NULL
             AND rp.status IN ('pending', 'joined')
         ),
         updated_at = now()
     WHERE r.id = $1
     RETURNING cached_participant_count AS cnt`,
    [roomId],
  );
  return res.rows[0]?.cnt ?? 0;
}

export async function getRoomDetail(
  db: SqlExecutor,
  roomId: string,
  viewerUserId: string,
  options: { invitationToken?: string } = {},
): Promise<RoomDetail | null> {
  const tokenHash = options.invitationToken ? sha256Hex(options.invitationToken) : null;

  const roomRes = await query<
    CompactRoomRow & {
      topic_note: string | null;
      status: RoomStatus;
      version: string | number;
      is_public: boolean;
      visibility: RoomVisibility;
      host_leave_policy: HostLeavePolicy;
      livekit_room_name: string;
      activated_at: Date | null;
      last_activity_at: Date;
      expires_at: Date | null;
      host_disconnected_at: Date | null;
      ended_at: Date | null;
      host_is_online: boolean;
      my_role: RoomRole | null;
      my_membership_status: ParticipantStatus | null;
      my_seat_index: number | null;
      my_muted: boolean | null;
      my_disconnected_at: Date | null;
      my_reconnect_grace_expires_at: Date | null;
      has_pending_request: boolean;
      pending_request_count: number;
      last_speaker_request_status: 'pending' | 'approved' | 'rejected' | 'cancelled' | null;
      is_banned: boolean;
      has_direct_invitation: boolean;
      has_link_redemption: boolean;
      has_matching_link_token: boolean;
    }
  >(
    db,
    `SELECT
       r.id,
       r.title,
       r.category,
       r.language,
       r.cover_image_id,
       r.topic_note,
       r.status,
       r.version,
       r.is_public,
       r.visibility,
       r.host_leave_policy,
       r.livekit_room_name,
       r.max_speakers,
       r.max_participants,
       r.started_at,
       r.activated_at,
       r.last_activity_at,
       r.expires_at,
       r.host_disconnected_at,
       r.ended_at,
       h.id AS host_id,
       h.username AS host_username,
       hp.display_name AS host_display_name,
       hp.avatar_id AS host_avatar_id,
       (
         (h.id = $2)
         OR (
           hp.show_active_status = TRUE
           AND EXISTS (
             SELECT 1 FROM friendships f
             WHERE f.user_low_id = LEAST($2::UUID, h.id)
               AND f.user_high_id = GREATEST($2::UUID, h.id)
           )
         )
       ) AND EXISTS (
         SELECT 1 FROM room_participants hrp
         JOIN rooms hr ON hr.id = hrp.room_id
         WHERE hrp.user_id = h.id
           AND hrp.left_at IS NULL
           AND hrp.status IN ('pending', 'joined')
           AND hr.status = 'live'
       ) AS host_is_online,
       COUNT(rp.id) FILTER (
         WHERE rp.left_at IS NULL AND rp.status IN ('pending', 'joined') AND rp.seat_index IS NOT NULL
       )::INT AS speaker_count,
       COUNT(rp.id) FILTER (
         WHERE rp.left_at IS NULL AND rp.status IN ('pending', 'joined')
       )::INT AS participant_count,
       MAX(rp.role) FILTER (
         WHERE rp.left_at IS NULL AND rp.status IN ('pending', 'joined') AND rp.user_id = $2
       ) AS my_role,
       MAX(rp.status) FILTER (
         WHERE rp.left_at IS NULL AND rp.status IN ('pending', 'joined') AND rp.user_id = $2
       ) AS my_membership_status,
       MAX(rp.seat_index) FILTER (
         WHERE rp.left_at IS NULL AND rp.status IN ('pending', 'joined') AND rp.user_id = $2
       ) AS my_seat_index,
       BOOL_OR(rp.is_muted) FILTER (
         WHERE rp.left_at IS NULL AND rp.status IN ('pending', 'joined') AND rp.user_id = $2
       ) AS my_muted,
       MAX(rp.disconnected_at) FILTER (
         WHERE rp.left_at IS NULL AND rp.status IN ('pending', 'joined') AND rp.user_id = $2
       ) AS my_disconnected_at,
       MAX(rp.reconnect_grace_expires_at) FILTER (
         WHERE rp.left_at IS NULL AND rp.status IN ('pending', 'joined') AND rp.user_id = $2
       ) AS my_reconnect_grace_expires_at,
       EXISTS (
         SELECT 1 FROM room_speaker_requests sr
         WHERE sr.room_id = r.id AND sr.user_id = $2 AND sr.status = 'pending'
       ) AS has_pending_request,
       (
         SELECT COUNT(*)::INT
         FROM room_speaker_requests sr
         JOIN room_participants srp
           ON srp.room_id = sr.room_id
          AND srp.user_id = sr.user_id
          AND srp.left_at IS NULL
          AND srp.status IN ('pending', 'joined')
         WHERE sr.room_id = r.id AND sr.status = 'pending'
       ) AS pending_request_count,
       (
         SELECT sr.status
         FROM room_speaker_requests sr
         WHERE sr.room_id = r.id AND sr.user_id = $2
         ORDER BY COALESCE(sr.resolved_at, sr.created_at) DESC, sr.created_at DESC
         LIMIT 1
       ) AS last_speaker_request_status,
       (
         EXISTS (
           SELECT 1 FROM room_bans rb
           WHERE rb.room_id = r.id
             AND rb.user_id = $2
             AND rb.revoked_at IS NULL
             AND (rb.expires_at IS NULL OR rb.expires_at > now())
         )
         OR (
           NOT EXISTS (
             SELECT 1 FROM room_bans rb_any
             WHERE rb_any.room_id = r.id AND rb_any.user_id = $2
           )
           AND (
             SELECT rme.action FROM room_moderation_events rme
             WHERE rme.room_id = r.id AND rme.target_user_id = $2 AND rme.action IN ('room_ban', 'room_unban')
             ORDER BY rme.created_at DESC
             LIMIT 1
           ) = 'room_ban'
         )
       ) AS is_banned,
       EXISTS (
         SELECT 1 FROM room_invitations ri
         WHERE ri.room_id = r.id
           AND ri.invitee_user_id = $2
           AND ri.status IN ('pending', 'accepted')
       ) AS has_direct_invitation,
       EXISTS (
         SELECT 1
         FROM room_invite_link_redemptions rir
         JOIN room_invite_links ril ON ril.id = rir.invitation_link_id
         WHERE rir.room_id = r.id
           AND rir.user_id = $2
           AND ril.revoked_at IS NULL
           AND ril.expires_at > now()
       ) AS has_link_redemption,
       CASE
         WHEN $3::TEXT IS NULL THEN FALSE
         ELSE EXISTS (
           SELECT 1
           FROM room_invite_links ril
           WHERE ril.room_id = r.id
             AND ril.token_hash = $3
             AND ril.revoked_at IS NULL
             AND ril.expires_at > now()
             AND (
               ril.used_count < ril.max_uses
               OR EXISTS (
                 SELECT 1 FROM room_invite_link_redemptions rir
                 WHERE rir.invitation_link_id = ril.id AND rir.user_id = $2
               )
             )
         )
       END AS has_matching_link_token
     FROM rooms r
     JOIN users h ON h.id = r.host_user_id
     JOIN user_profiles hp ON hp.user_id = h.id
     LEFT JOIN room_participants rp ON rp.room_id = r.id
     WHERE r.id = $1
       AND h.status = 'active'
       AND NOT EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE (b.blocker_user_id = $2 AND b.blocked_user_id = r.host_user_id)
            OR (b.blocker_user_id = r.host_user_id AND b.blocked_user_id = $2)
       )
     GROUP BY r.id, h.id, hp.user_id`,
    [roomId, viewerUserId, tokenHash],
  );

  const row = roomRes.rows[0];
  if (!row) return null;

  const isHost = row.host_id === viewerUserId;
  if (row.status === 'created' && !isHost) {
    return null;
  }

  const hasInviteAccess =
    row.has_direct_invitation || row.has_link_redemption || row.has_matching_link_token;

  if (!row.is_public) {
    if (row.is_banned) {
      throw new AppError(403, 'ROOM_BANNED', 'You have been removed from this room.');
    }
    if (!isHost && !row.my_role && !hasInviteAccess) {
      throw new AppError(
        403,
        'PRIVATE_ROOM_FORBIDDEN',
        'This room is private. A valid invitation from the host is required.',
      );
    }
  }

  const [speakersRes, recentRes] = await Promise.all([
    query<{
      user_id: string;
      livekit_identity: string;
      username: string | null;
      display_name: string;
      avatar_id: string | null;
      role: RoomRole;
      status: ParticipantStatus;
      seat_index: number;
      is_muted: boolean;
      joined_at: Date;
      last_seen_at: Date | null;
      role_updated_at: Date | null;
      disconnected_at: Date | null;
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
         rp.disconnected_at
       FROM room_participants rp
       JOIN users u ON u.id = rp.user_id
       JOIN user_profiles up ON up.user_id = u.id
       WHERE rp.room_id = $1
         AND rp.left_at IS NULL
         AND rp.status IN ('pending', 'joined')
         AND rp.seat_index IS NOT NULL
       ORDER BY rp.seat_index ASC`,
      [roomId],
    ),
    query<{
      user_id: string;
      username: string | null;
      display_name: string;
      avatar_id: string | null;
    }>(
      db,
      `SELECT
         rp.user_id,
         u.username,
         up.display_name,
         up.avatar_id
       FROM room_participants rp
       JOIN users u ON u.id = rp.user_id
       JOIN user_profiles up ON up.user_id = u.id
       WHERE rp.room_id = $1
         AND rp.left_at IS NULL
         AND rp.status IN ('pending', 'joined')
       ORDER BY (rp.seat_index IS NOT NULL) DESC, rp.joined_at ASC
       LIMIT 6`,
      [roomId],
    ),
  ]);

  const speakers: RoomParticipant[] = speakersRes.rows.map((sp) => ({
    userId: sp.user_id,
    username: sp.username ?? '',
    displayName: sp.display_name,
    avatarId: resolveAvatarId(sp.avatar_id) as AvatarId,
    role: sp.role,
    status: sp.status,
    seatIndex: sp.seat_index,
    isMuted: sp.is_muted,
    isSpeaking: false,
    isDisconnected: Boolean(sp.disconnected_at),
    joinedAt: sp.joined_at.toISOString(),
    lastSeenAt: sp.last_seen_at ? sp.last_seen_at.toISOString() : null,
    roleUpdatedAt: sp.role_updated_at ? sp.role_updated_at.toISOString() : null,
    livekitIdentity: sp.livekit_identity,
  }));

  const recentParticipants: UserSummary[] = recentRes.rows.map((p) => ({
    id: p.user_id,
    username: p.username ?? '',
    displayName: p.display_name,
    avatarId: resolveAvatarId(p.avatar_id),
  }));

  const base = toRoomListItem(row);
  return {
    ...base,
    host: {
      ...base.host,
      isOnline: row.host_is_online,
    },
    topicNote: row.topic_note,
    description: row.topic_note,
    status: row.status,
    version: Number(row.version ?? 1),
    isPublic: row.is_public,
    visibility: row.visibility,
    hostLeavePolicy: row.host_leave_policy,
    livekitRoomName: row.livekit_room_name,
    activatedAt: row.activated_at ? row.activated_at.toISOString() : null,
    lastActivityAt: row.last_activity_at.toISOString(),
    expiresAt: row.expires_at ? row.expires_at.toISOString() : null,
    hostDisconnectedAt: row.host_disconnected_at ? row.host_disconnected_at.toISOString() : null,
    endedAt: row.ended_at ? row.ended_at.toISOString() : null,
    myRole: row.my_role,
    myMembershipStatus: row.my_membership_status,
    myPermissions: row.my_role
      ? resolveRoomPermissions(row.my_role, { seatIndex: row.my_seat_index })
      : null,
    myIsDisconnected: Boolean(row.my_disconnected_at),
    myReconnectGraceExpiresAt: row.my_reconnect_grace_expires_at
      ? row.my_reconnect_grace_expires_at.toISOString()
      : null,
    mySeatIndex: row.my_seat_index,
    myMuted: row.my_muted ?? true,
    hasPendingSpeakerRequest: row.has_pending_request,
    pendingSpeakerRequestCount: row.pending_request_count,
    lastSpeakerRequestStatus: row.last_speaker_request_status ?? null,
    isBannedFromRoom: row.is_banned,
    speakers,
    recentParticipants,
    listenersCount: Math.max(0, base.participantCount - speakers.length),
  };
}
