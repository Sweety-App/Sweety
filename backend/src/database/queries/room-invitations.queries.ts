import crypto from 'node:crypto';
import type { Pool } from 'pg';
import {
  type CreatedRoomInviteLink,
  type RoomCategory,
  type RoomDetail,
  type RoomInvitationItem,
  type RoomInviteLinkSummary,
  type RoomRole,
  type RoomStatus,
  resolveAvatarId,
} from '../../types/contracts.js';
import { AppError } from '../../utils/errors.js';
import { type SqlExecutor, query, withTransaction } from '../connection/pool.js';
import { sha256Hex } from './auth.queries.js';
import {
  getRoomDetail,
  hasBlockedRelationship,
  isUserBannedFromRoom,
  recordRoomEventTx,
} from './room-helpers.js';

export function generateRawInviteToken(): string {
  // 24 random bytes = 192 bits of cryptographic entropy (>= 128-bit requirement)
  return crypto.randomBytes(24).toString('base64url');
}

function buildShareUrls(publicAppLinkBaseUrl: string, rawToken: string): {
  inviteUrl: string;
  deepLinkUrl: string;
} {
  const cleanBase = publicAppLinkBaseUrl.replace(/\/+$/, '');
  return {
    inviteUrl: `${cleanBase}/join/${rawToken}`,
    deepLinkUrl: `cadence://join/${rawToken}`,
  };
}

function toInviteLinkSummary(row: {
  id: string;
  room_id: string;
  expires_at: Date;
  max_uses: number;
  used_count: number;
  revoked_at: Date | null;
  created_at: Date;
}): RoomInviteLinkSummary {
  return {
    id: row.id,
    roomId: row.room_id,
    expiresAt: row.expires_at.toISOString(),
    maxUses: row.max_uses,
    usedCount: row.used_count,
    remainingUses: Math.max(0, row.max_uses - row.used_count),
    revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
  };
}

export interface ValidatedInviteLinkRow {
  id: string;
  room_id: string;
  room_status: RoomStatus;
  room_host_user_id: string;
  expires_at: Date;
  max_uses: number;
  used_count: number;
  revoked_at: Date | null;
  created_at: Date;
  already_redeemed: boolean;
}

/** Shared validator ensuring an invite token link is authentic, unrevoked, unexpired, within use limits, and permitted for the caller. */
export async function validateInviteLinkForUserTx(
  db: SqlExecutor,
  params: {
    tokenHash: string;
    viewerUserId: string;
    expectedRoomId?: string;
    lockLinkRow?: boolean;
  },
): Promise<ValidatedInviteLinkRow> {
  const lockClause = params.lockLinkRow ? ' FOR UPDATE OF ril' : '';
  const res = await query<{
    id: string;
    room_id: string;
    room_status: RoomStatus;
    room_host_user_id: string;
    expires_at: Date;
    max_uses: number;
    used_count: number;
    revoked_at: Date | null;
    created_at: Date;
    already_redeemed: boolean;
  }>(
    db,
    `SELECT
       ril.id,
       ril.room_id,
       r.status AS room_status,
       r.host_user_id AS room_host_user_id,
       ril.expires_at,
       ril.max_uses,
       ril.used_count,
       ril.revoked_at,
       ril.created_at,
       EXISTS (
         SELECT 1 FROM room_invite_link_redemptions rir
         WHERE rir.invitation_link_id = ril.id AND rir.user_id = $2
       ) AS already_redeemed
     FROM room_invite_links ril
     JOIN rooms r ON r.id = ril.room_id
     WHERE ril.token_hash = $1${lockClause}`,
    [params.tokenHash, params.viewerUserId],
  );

  const row = res.rows[0];
  if (!row) {
    throw new AppError(404, 'INVITATION_INVALID', 'This room invitation link is invalid.');
  }
  if (params.expectedRoomId && row.room_id !== params.expectedRoomId) {
    throw new AppError(
      403,
      'INVITATION_ROOM_MISMATCH',
      'This invitation does not grant access to the requested room.',
    );
  }
  if (row.revoked_at !== null) {
    throw new AppError(410, 'INVITATION_REVOKED', 'This room invitation has been revoked.');
  }
  if (row.expires_at.getTime() <= Date.now()) {
    throw new AppError(410, 'INVITATION_EXPIRED', 'This room invitation has expired.');
  }
  if (row.room_status === 'ended') {
    throw new AppError(410, 'ROOM_ENDED', 'This room has ended.');
  }
  if (row.room_status === 'expired') {
    throw new AppError(410, 'ROOM_EXPIRED', 'This room expired due to inactivity.');
  }
  if (await hasBlockedRelationship(db, params.viewerUserId, row.room_host_user_id)) {
    throw new AppError(403, 'ROOM_BLOCKED', 'You cannot access this room.');
  }
  if (await isUserBannedFromRoom(db, row.room_id, params.viewerUserId)) {
    throw new AppError(403, 'ROOM_BANNED', 'You have been removed from this room.');
  }
  if (!row.already_redeemed && row.used_count >= row.max_uses) {
    throw new AppError(
      410,
      'INVITATION_EXHAUSTED',
      'This room invitation link has reached its maximum number of uses.',
    );
  }

  return row;
}

async function assertInviteManagePermissionTx(
  db: SqlExecutor,
  roomId: string,
  actorUserId: string,
): Promise<{ status: RoomStatus }> {
  const roomRes = await query<{ id: string; status: RoomStatus; host_user_id: string }>(
    db,
    `SELECT id, status, host_user_id FROM rooms WHERE id = $1 FOR UPDATE`,
    [roomId],
  );
  const room = roomRes.rows[0];
  if (!room) {
    throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
  }
  if (room.status === 'ended' || room.status === 'expired') {
    throw new AppError(409, 'INVALID_ROOM_STATE', 'Cannot manage invitations for an ended room.');
  }

  if (room.host_user_id === actorUserId) {
    return { status: room.status };
  }

  const partRes = await query<{ role: RoomRole }>(
    db,
    `SELECT role
     FROM room_participants
     WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL AND status IN ('pending', 'joined')`,
    [roomId, actorUserId],
  );
  if (partRes.rows[0]?.role !== 'moderator') {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Only the room host or a moderator can manage invitation links.',
    );
  }

  return { status: room.status };
}

/** Generate a cryptographically random shareable invite link storing only its SHA-256 token hash. */
export async function createRoomInviteLink(
  pool: Pool,
  input: {
    roomId: string;
    creatorUserId: string;
    maxUses: number;
    expiresInMinutes: number;
    publicAppLinkBaseUrl: string;
  },
): Promise<CreatedRoomInviteLink> {
  const rawToken = generateRawInviteToken();
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + input.expiresInMinutes * 60_000);

  return withTransaction(pool, async (client) => {
    await assertInviteManagePermissionTx(client, input.roomId, input.creatorUserId);

    const insertRes = await client.query<{
      id: string;
      room_id: string;
      expires_at: Date;
      max_uses: number;
      used_count: number;
      revoked_at: Date | null;
      created_at: Date;
    }>(
      `INSERT INTO room_invite_links (room_id, token_hash, created_by, expires_at, max_uses)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, room_id, expires_at, max_uses, used_count, revoked_at, created_at`,
      [input.roomId, tokenHash, input.creatorUserId, expiresAt, input.maxUses],
    );

    const summary = toInviteLinkSummary(insertRes.rows[0]!);
    await recordRoomEventTx(client, {
      roomId: input.roomId,
      actorId: input.creatorUserId,
      eventType: 'invitation_link_created',
      metadata: {
        invitationId: summary.id,
        maxUses: summary.maxUses,
        expiresAt: summary.expiresAt,
      },
    });

    const urls = buildShareUrls(input.publicAppLinkBaseUrl, rawToken);
    return {
      invitation: summary,
      token: rawToken,
      ...urls,
    };
  });
}

export async function listRoomInviteLinks(
  db: SqlExecutor,
  roomId: string,
  requesterUserId: string,
): Promise<RoomInviteLinkSummary[]> {
  const permRes = await query<{ host_user_id: string; my_role: RoomRole | null }>(
    db,
    `SELECT
       r.host_user_id,
       (
         SELECT rp.role FROM room_participants rp
         WHERE rp.room_id = r.id
           AND rp.user_id = $2
           AND rp.left_at IS NULL
           AND rp.status IN ('pending', 'joined')
         LIMIT 1
       ) AS my_role
     FROM rooms r
     WHERE r.id = $1`,
    [roomId, requesterUserId],
  );
  const perm = permRes.rows[0];
  if (!perm) {
    throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
  }
  if (perm.host_user_id !== requesterUserId && perm.my_role !== 'moderator') {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Only the room host or a moderator can view invitation links.',
    );
  }

  const res = await query<{
    id: string;
    room_id: string;
    expires_at: Date;
    max_uses: number;
    used_count: number;
    revoked_at: Date | null;
    created_at: Date;
  }>(
    db,
    `SELECT id, room_id, expires_at, max_uses, used_count, revoked_at, created_at
     FROM room_invite_links
     WHERE room_id = $1
     ORDER BY created_at DESC
     LIMIT 25`,
    [roomId],
  );

  return res.rows.map(toInviteLinkSummary);
}

export async function revokeRoomInviteLink(
  pool: Pool,
  input: { roomId: string; invitationId: string; actorUserId: string },
): Promise<RoomInviteLinkSummary> {
  return withTransaction(pool, async (client) => {
    await assertInviteManagePermissionTx(client, input.roomId, input.actorUserId);

    const res = await client.query<{
      id: string;
      room_id: string;
      expires_at: Date;
      max_uses: number;
      used_count: number;
      revoked_at: Date | null;
      created_at: Date;
    }>(
      `UPDATE room_invite_links
       SET revoked_at = COALESCE(revoked_at, now())
       WHERE id = $1 AND room_id = $2
       RETURNING id, room_id, expires_at, max_uses, used_count, revoked_at, created_at`,
      [input.invitationId, input.roomId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new AppError(404, 'INVITATION_NOT_FOUND', 'Invitation link not found for this room.');
    }

    await recordRoomEventTx(client, {
      roomId: input.roomId,
      actorId: input.actorUserId,
      eventType: 'invitation_link_revoked',
      metadata: { invitationId: row.id },
    });

    return toInviteLinkSummary(row);
  });
}

export async function regenerateRoomInviteLink(
  pool: Pool,
  input: {
    roomId: string;
    invitationId: string;
    actorUserId: string;
    maxUses?: number;
    expiresInMinutes?: number;
    publicAppLinkBaseUrl: string;
  },
): Promise<CreatedRoomInviteLink> {
  const rawToken = generateRawInviteToken();
  const tokenHash = sha256Hex(rawToken);

  return withTransaction(pool, async (client) => {
    await assertInviteManagePermissionTx(client, input.roomId, input.actorUserId);

    const prevRes = await client.query<{
      id: string;
      max_uses: number;
      expires_at: Date;
      created_at: Date;
    }>(
      `UPDATE room_invite_links
       SET revoked_at = COALESCE(revoked_at, now())
       WHERE id = $1 AND room_id = $2
       RETURNING id, max_uses, expires_at, created_at`,
      [input.invitationId, input.roomId],
    );
    const prev = prevRes.rows[0];
    if (!prev) {
      throw new AppError(404, 'INVITATION_NOT_FOUND', 'Invitation link not found for this room.');
    }

    const inheritedMinutes = Math.max(
      5,
      Math.round((prev.expires_at.getTime() - prev.created_at.getTime()) / 60_000),
    );
    const nextMaxUses = input.maxUses ?? prev.max_uses;
    const nextExpiresAt = new Date(
      Date.now() + (input.expiresInMinutes ?? inheritedMinutes) * 60_000,
    );

    const insertRes = await client.query<{
      id: string;
      room_id: string;
      expires_at: Date;
      max_uses: number;
      used_count: number;
      revoked_at: Date | null;
      created_at: Date;
    }>(
      `INSERT INTO room_invite_links (room_id, token_hash, created_by, expires_at, max_uses)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, room_id, expires_at, max_uses, used_count, revoked_at, created_at`,
      [input.roomId, tokenHash, input.actorUserId, nextExpiresAt, nextMaxUses],
    );

    const summary = toInviteLinkSummary(insertRes.rows[0]!);
    await recordRoomEventTx(client, {
      roomId: input.roomId,
      actorId: input.actorUserId,
      eventType: 'invitation_link_regenerated',
      metadata: {
        replacedInvitationId: prev.id,
        newInvitationId: summary.id,
        maxUses: summary.maxUses,
        expiresAt: summary.expiresAt,
      },
    });

    const urls = buildShareUrls(input.publicAppLinkBaseUrl, rawToken);
    return {
      invitation: summary,
      token: rawToken,
      ...urls,
    };
  });
}

/** Resolve an invitation token for preview without consuming a single use until actual join redemption. */
export async function resolveRoomInviteLink(
  pool: Pool,
  input: { rawToken: string; viewerUserId: string },
): Promise<{ room: RoomDetail; invitation: RoomInviteLinkSummary }> {
  const tokenHash = sha256Hex(input.rawToken);
  const linkRow = await validateInviteLinkForUserTx(pool, {
    tokenHash,
    viewerUserId: input.viewerUserId,
  });

  if (linkRow.room_status === 'created' && linkRow.room_host_user_id !== input.viewerUserId) {
    throw new AppError(409, 'ROOM_NOT_ACTIVE', 'This room has not started yet.');
  }

  const room = await getRoomDetail(pool, linkRow.room_id, input.viewerUserId, {
    invitationToken: input.rawToken,
  });
  if (!room) {
    throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
  }

  return {
    room,
    invitation: toInviteLinkSummary({
      id: linkRow.id,
      room_id: linkRow.room_id,
      expires_at: linkRow.expires_at,
      max_uses: linkRow.max_uses,
      used_count: linkRow.used_count,
      revoked_at: linkRow.revoked_at,
      created_at: linkRow.created_at,
    }),
  };
}

/** Create a direct in-app invitation for a specific user (enforcing host/mod permission, blocks, bans, and target privacy). */
export async function inviteUserToRoom(
  pool: Pool,
  input: { roomId: string; inviterUserId: string; targetUserId: string },
): Promise<{ invitationId: string }> {
  if (input.inviterUserId === input.targetUserId) {
    throw new AppError(400, 'INVALID_ACTION', 'You cannot invite yourself to a room.');
  }

  return withTransaction(pool, async (client) => {
    const roomCheck = await client.query<{
      id: string;
      title: string;
      status: RoomStatus;
      host_user_id: string;
      is_public: boolean;
    }>(
      `SELECT id, title, status, host_user_id, is_public
       FROM rooms
       WHERE id = $1
       FOR UPDATE`,
      [input.roomId],
    );
    const room = roomCheck.rows[0];
    if (!room) {
      throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
    }
    if (room.status === 'ended' || room.status === 'expired') {
      throw new AppError(409, 'INVALID_ROOM_STATE', 'Cannot invite users to an ended room.');
    }

    const inviterPartRes = await client.query<{ role: RoomRole }>(
      `SELECT role FROM room_participants
       WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL AND status IN ('pending', 'joined')`,
      [input.roomId, input.inviterUserId],
    );
    const inviterIsHost = room.host_user_id === input.inviterUserId;
    const inviterRole = inviterPartRes.rows[0]?.role ?? null;

    if (!room.is_public) {
      if (!inviterIsHost && inviterRole !== 'moderator') {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Only the host or a room moderator can invite users to a private room.',
        );
      }
    } else if (!inviterIsHost && !inviterRole) {
      throw new AppError(403, 'FORBIDDEN', 'Join the room before inviting other members.');
    }

    const targetRes = await client.query<{
      id: string;
      status: string;
      profile_completed: boolean;
      room_invite_policy: 'everyone' | 'friends';
    }>(
      `SELECT u.id, u.status, u.profile_completed, up.room_invite_policy
       FROM users u
       JOIN user_profiles up ON up.user_id = u.id
       WHERE u.id = $1`,
      [input.targetUserId],
    );
    const target = targetRes.rows[0];
    if (!target || target.status !== 'active' || !target.profile_completed) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Invited user not found.');
    }

    if (
      (await hasBlockedRelationship(client, input.inviterUserId, input.targetUserId)) ||
      (await hasBlockedRelationship(client, room.host_user_id, input.targetUserId))
    ) {
      throw new AppError(403, 'FORBIDDEN', 'Cannot invite this user.');
    }

    if (await isUserBannedFromRoom(client, input.roomId, input.targetUserId)) {
      throw new AppError(403, 'ROOM_BANNED', 'Cannot invite a user who is banned from this room.');
    }

    if (target.room_invite_policy === 'friends' && !inviterIsHost) {
      const friendCheck = await client.query<{ exists: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM friendships
           WHERE user_low_id = LEAST($1::UUID, $2::UUID)
             AND user_high_id = GREATEST($1::UUID, $2::UUID)
         ) AS exists`,
        [input.inviterUserId, input.targetUserId],
      );
      if (!friendCheck.rows[0]?.exists) {
        throw new AppError(
          403,
          'INVITES_FRIENDS_ONLY',
          'This user only accepts room invitations from friends.',
        );
      }
    }

    const existingInvite = await client.query<{ id: string }>(
      `SELECT id FROM room_invitations
       WHERE room_id = $1 AND invitee_user_id = $2 AND status = 'pending'`,
      [input.roomId, input.targetUserId],
    );
    if (existingInvite.rows[0]) {
      return { invitationId: existingInvite.rows[0].id };
    }

    const insertRes = await client.query<{ id: string }>(
      `INSERT INTO room_invitations (room_id, inviter_user_id, invitee_user_id, status)
       VALUES ($1, $2, $3, 'pending')
       RETURNING id`,
      [input.roomId, input.inviterUserId, input.targetUserId],
    );

    await client.query(
      `INSERT INTO notifications (user_id, type, title, body, target_route)
       VALUES ($1, 'room_invitation', 'Room invitation', $2, $3)`,
      [
        input.targetUserId,
        `You were invited to join "${room.title}".`,
        `/room/${input.roomId}/preview`,
      ],
    );

    await recordRoomEventTx(client, {
      roomId: input.roomId,
      actorId: input.inviterUserId,
      eventType: 'user_invited',
      metadata: { targetUserId: input.targetUserId, invitationId: insertRes.rows[0]!.id },
    });

    return { invitationId: insertRes.rows[0]!.id };
  });
}

export async function listPendingRoomInvitations(
  db: SqlExecutor,
  inviteeUserId: string,
): Promise<RoomInvitationItem[]> {
  const res = await query<{
    id: string;
    room_id: string;
    room_title: string;
    room_category: RoomCategory;
    room_status: RoomStatus;
    created_at: Date;
    participant_count: number;
    inviter_id: string;
    inviter_username: string | null;
    inviter_display_name: string;
    inviter_avatar_id: string | null;
  }>(
    db,
    `SELECT
       ri.id,
       r.id AS room_id,
       r.title AS room_title,
       r.category AS room_category,
       r.status AS room_status,
       ri.created_at,
       COUNT(rp.id) FILTER (WHERE rp.left_at IS NULL AND rp.status IN ('pending', 'joined'))::INT AS participant_count,
       u.id AS inviter_id,
       u.username AS inviter_username,
       up.display_name AS inviter_display_name,
       up.avatar_id AS inviter_avatar_id
     FROM room_invitations ri
     JOIN rooms r ON r.id = ri.room_id
     JOIN users u ON u.id = ri.inviter_user_id
     JOIN user_profiles up ON up.user_id = u.id
     LEFT JOIN room_participants rp ON rp.room_id = r.id
     WHERE ri.invitee_user_id = $1
       AND ri.status = 'pending'
     GROUP BY ri.id, r.id, u.id, up.user_id
     ORDER BY ri.created_at DESC`,
    [inviteeUserId],
  );

  return res.rows.map((r) => ({
    id: r.id,
    roomId: r.room_id,
    roomTitle: r.room_title,
    roomCategory: r.room_category,
    roomStatus: r.room_status,
    participantCount: r.participant_count,
    inviter: {
      id: r.inviter_id,
      username: r.inviter_username ?? '',
      displayName: r.inviter_display_name,
      avatarId: resolveAvatarId(r.inviter_avatar_id),
    },
    createdAt: r.created_at.toISOString(),
  }));
}

export async function dismissRoomInvitation(
  db: SqlExecutor,
  invitationId: string,
  inviteeUserId: string,
): Promise<boolean> {
  const res = await query(
    db,
    `UPDATE room_invitations
     SET status = 'dismissed', responded_at = now()
     WHERE id = $1 AND invitee_user_id = $2 AND status = 'pending'`,
    [invitationId, inviteeUserId],
  );
  return (res.rowCount ?? 0) > 0;
}
