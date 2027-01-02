import type { Pool, PoolClient } from 'pg';
import {
  type CoverImageId,
  type HostLeavePolicy,
  type RoomCategory,
  resolveAvatarId,
} from '../../types/contracts.js';
import { AppError, mapPgError } from '../../utils/errors.js';
import {
  type SqlExecutor,
  clampPageLimit,
  decodeCursor,
  encodeCursor,
  escapeLikePattern,
  withTransaction,
} from '../connection/pool.js';
import { sha256Hex } from './auth.queries.js';
import { allocatePublicSpaceIdTx } from './public-id.queries.js';
import { generateRawInviteToken } from './room-invitations.queries.js';
import { hasBlockedRelationship } from './room-helpers.js';
import {
  bumpSessionVersionTx,
  bumpSpaceVersionTx,
  enqueueRoom2OutboxTx,
  recordModerationActionTx,
  recordSessionEventTx,
  recordSpaceEventTx,
} from '../../modules/room2/outbox.service.js';
import {
  assertCanModifySpaceMemberRole,
  assertCanRemoveSpaceMember,
  assertSpacePermission,
  resolveSessionLiveKitGrants,
  resolveSpacePermissions,
} from '../../modules/room2/permissions.service.js';
import { syncSpeakerSegmentStateTx, recordVerifiedActivityEventTx } from '../../modules/tasks/tasks.queries.js';
import { emitSessionSystemChatMessageTx } from './session-system-messages.js';
import type {
  SessionManagementRole,
  SessionStagePosition,
  SpaceBannedMemberItem,
  SpaceDetail,
  SpaceInvitationItem,
  SpaceJoinPolicy,
  SpaceJoinRequestItem,
  SpaceMemberItem,
  SpaceRole,
  SpaceSettings,
  SpaceStatus,
  SpaceSummary,
  SpaceType,
  SpaceVisibility,
  VoiceSessionRole,
  VoiceSessionSummary,
} from '../../modules/room2/room2.types.js';
import { SESSION_MAX_PARTICIPANTS, unlockedSeatsForLevel } from '../../modules/room2/capacity.js';

export interface CreateSpaceInput {
  ownerUserId: string;
  name: string;
  description?: string | null;
  category?: RoomCategory | 'tech';
  language?: string | null;
  coverImageId?: CoverImageId | null;
  coverImageUrl?: string | null;
  spaceType?: SpaceType;
  visibility?: SpaceVisibility;
  defaultHostLeavePolicy?: HostLeavePolicy;
  settings?: Partial<SpaceSettings>;
  maxOwnedLimit?: number;
  idempotencyKey?: string;
}

function normalizeSettings(raw: unknown, spaceType: SpaceType, visibility: SpaceVisibility): SpaceSettings {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const defaultJoinPolicy: SpaceJoinPolicy =
    spaceType === 'PRIVATE_PARTY' || visibility !== 'PUBLIC' ? 'APPROVAL' : 'OPEN';
  const joinPolicy =
    obj.joinPolicy === 'OPEN' || obj.joinPolicy === 'APPROVAL' || obj.joinPolicy === 'INVITE_ONLY'
      ? obj.joinPolicy
      : defaultJoinPolicy;
  return {
    joinPolicy,
    discoverable:
      typeof obj.discoverable === 'boolean' ? obj.discoverable : visibility === 'PUBLIC',
    allowGuestSessionJoin:
      typeof obj.allowGuestSessionJoin === 'boolean'
        ? obj.allowGuestSessionJoin
        : spaceType === 'PUBLIC_PARTY',
    emptySessionGraceSeconds:
      typeof obj.emptySessionGraceSeconds === 'number' && obj.emptySessionGraceSeconds >= 10
        ? Math.floor(obj.emptySessionGraceSeconds)
        : 300,
  };
}

interface SpaceRow {
  id: string;
  public_space_id?: string | null;
  legacy_room_id: string | null;
  name: string;
  description: string | null;
  category: RoomCategory | 'tech';
  language: string | null;
  cover_image_id: CoverImageId | null;
  cover_image_url: string | null;
  background_code?: string;
  space_type: SpaceType;
  visibility: SpaceVisibility;
  status: SpaceStatus;
  owner_user_id: string;
  owner_public_profile_id?: string | null;
  owner_username: string | null;
  owner_display_name: string;
  owner_avatar_id: string | null;
  allow_multiple_active_sessions: boolean;
  default_max_speakers: number;
  default_max_participants: number;
  default_host_leave_policy: HostLeavePolicy;
  settings: unknown;
  member_count: number;
  follower_count?: number;
  is_following?: boolean;
  xp_total?: string | number;
  level?: number;
  version: string | number;
  created_at: Date;
  updated_at: Date;
  active_session_id: string | null;
  active_session_participant_count: number;
  my_role: SpaceRole | null;
  family_id: string | null;
}

function toSpaceSummary(row: SpaceRow): SpaceSummary {
  return {
    id: row.id,
    ...(row.public_space_id ? { publicSpaceId: row.public_space_id } : {}),
    legacyRoomId: row.legacy_room_id,
    name: row.name,
    description: row.description,
    category: row.category,
    language: row.language,
    coverImageId: row.cover_image_id,
    coverImageUrl: row.cover_image_url,
    backgroundCode: row.background_code ?? 'bg_free_01',
    spaceType: row.space_type,
    visibility: row.visibility,
    status: row.status,
    owner: {
      id: row.owner_user_id,
      ...(row.owner_public_profile_id ? { publicProfileId: row.owner_public_profile_id } : {}),
      username: row.owner_username ?? '',
      displayName: row.owner_display_name,
      avatarId: resolveAvatarId(row.owner_avatar_id),
    },
    memberCount: Number(row.member_count ?? 0),
    ...(row.follower_count !== undefined ? { followerCount: Number(row.follower_count) } : {}),
    ...(row.is_following !== undefined ? { isFollowing: Boolean(row.is_following) } : {}),
    hasActiveSession: Boolean(row.active_session_id),
    activeSessionId: row.active_session_id,
    activeSessionParticipantCount: Number(row.active_session_participant_count ?? 0),
    myRole: row.my_role,
    defaultMaxSpeakers: Number(row.default_max_speakers ?? unlockedSeatsForLevel(Number(row.level ?? 1))),
    xpTotal: Number(row.xp_total ?? 0),
    level: Number(row.level ?? 1),
    unlockedSeats: unlockedSeatsForLevel(Number(row.level ?? 1)),
    version: Number(row.version ?? 1),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export interface SpaceMembershipBanState {
  memberId: string | null;
  role: SpaceRole | null;
  status: string | null;
  isBanned: boolean;
  isPermanentBan: boolean;
  banExpiresAt: string | null;
}

export function buildSpaceBanError(state: {
  isPermanentBan?: boolean;
  banExpiresAt?: string | Date | null;
}): AppError {
  if (!state.isPermanentBan && state.banExpiresAt) {
    const expiresDate =
      state.banExpiresAt instanceof Date ? state.banExpiresAt : new Date(state.banExpiresAt);
    const formatted = Number.isNaN(expiresDate.getTime())
      ? 'later'
      : expiresDate.toISOString();
    return new AppError(
      403,
      'SPACE_BANNED',
      `You are temporarily kicked out of this Space for 24 hours. Access is restored at ${formatted}.`,
    );
  }
  return new AppError(403, 'SPACE_BANNED', 'You are permanently blocked from this Space.');
}

export function assertNotSpaceBanned(state: {
  isBanned: boolean;
  isPermanentBan?: boolean;
  banExpiresAt?: string | Date | null;
}): void {
  if (state.isBanned) {
    throw buildSpaceBanError(state);
  }
}

export async function getSpaceMembershipRow(
  db: SqlExecutor,
  spaceId: string,
  userId: string,
): Promise<SpaceMembershipBanState> {
  const res = await db.query<{
    id: string;
    role: SpaceRole;
    status: string;
    ban_is_permanent: boolean;
    ban_expires_at: Date | null;
    is_banned: boolean;
  }>(
    `SELECT id, role, status, ban_is_permanent, ban_expires_at,
            (
              status = 'BANNED'
              AND (
                ban_is_permanent = TRUE
                OR ban_expires_at IS NULL
                OR ban_expires_at > now()
              )
            ) AS is_banned
     FROM space_members
     WHERE space_id = $1 AND user_id = $2
     ORDER BY (status = 'ACTIVE') DESC, updated_at DESC
     LIMIT 1`,
    [spaceId, userId],
  );
  const row = res.rows[0];
  if (!row) {
    return {
      memberId: null,
      role: null,
      status: null,
      isBanned: false,
      isPermanentBan: false,
      banExpiresAt: null,
    };
  }
  if (row.status === 'ACTIVE') {
    return {
      memberId: row.id,
      role: row.role,
      status: row.status,
      isBanned: false,
      isPermanentBan: false,
      banExpiresAt: null,
    };
  }
  return {
    memberId: row.id,
    role: null,
    status: row.status,
    isBanned: Boolean(row.is_banned),
    isPermanentBan: Boolean(row.ban_is_permanent || (row.status === 'BANNED' && !row.ban_expires_at)),
    banExpiresAt: row.ban_expires_at ? row.ban_expires_at.toISOString() : null,
  };
}

export async function syncSpaceMemberCountTx(client: PoolClient, spaceId: string): Promise<number> {
  const res = await client.query<{ cnt: number }>(
    `UPDATE spaces s
     SET member_count = COALESCE((
       SELECT COUNT(*)::INT FROM space_members sm WHERE sm.space_id = s.id AND sm.status = 'ACTIVE'
     ), 0)
     WHERE s.id = $1
     RETURNING member_count AS cnt`,
    [spaceId],
  );
  return res.rows[0]?.cnt ?? 0;
}

/**
 * Atomically ensures a permanent `space_members` ACTIVE record exists when a user joins a public Space's live session.
 * Preserves existing OWNER/ADMIN/MEMBER roles, never downgrades privileged roles, and emits Space membership events
 * only when a membership actually activates or transitions into a permanent role.
 */
export async function ensurePublicSpaceMemberOnSessionJoinTx(
  client: PoolClient,
  input: {
    spaceId: string;
    ownerUserId: string;
    userId: string;
  },
): Promise<{
  status: 'ACTIVE';
  role: SpaceRole;
  changed: boolean;
}> {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`, [
    input.spaceId,
    input.userId,
  ]);

  const existingRes = await client.query<{
    id: string;
    role: SpaceRole;
    status: string;
    ban_is_permanent: boolean;
    ban_expires_at: Date | null;
  }>(
    `SELECT id, role, status, ban_is_permanent, ban_expires_at
     FROM space_members
     WHERE space_id = $1 AND user_id = $2
     ORDER BY (status = 'ACTIVE') DESC, updated_at DESC
     LIMIT 1
     FOR UPDATE`,
    [input.spaceId, input.userId],
  );

  const existing = existingRes.rows[0];
  if (
    existing?.status === 'BANNED' &&
    (existing.ban_is_permanent || !existing.ban_expires_at || existing.ban_expires_at.getTime() > Date.now())
  ) {
    throw buildSpaceBanError({
      isPermanentBan: Boolean(existing.ban_is_permanent || !existing.ban_expires_at),
      banExpiresAt: existing.ban_expires_at,
    });
  }

  let targetRole: SpaceRole;
  if (input.userId === input.ownerUserId || existing?.role === 'OWNER') {
    targetRole = 'OWNER';
  } else if (existing?.status === 'ACTIVE') {
    targetRole = existing.role === 'ADMIN' ? 'ADMIN' : 'MEMBER';
  } else {
    targetRole = 'MEMBER';
  }

  if (existing && existing.status === 'ACTIVE' && existing.role === targetRole) {
    return {
      status: 'ACTIVE',
      role: targetRole,
      changed: false,
    };
  }

  let finalRole: SpaceRole = targetRole;
  let shouldEmitJoinedEvent: boolean;

  if (existing) {
    const wasActive = existing.status === 'ACTIVE';
    await client.query(
      `UPDATE space_members
       SET status = 'ACTIVE',
           role = $2,
           joined_at = CASE WHEN status = 'ACTIVE' THEN joined_at ELSE now() END,
           left_at = NULL,
           ban_is_permanent = FALSE,
           ban_expires_at = NULL,
           ban_reason = NULL,
           banned_by = NULL,
           banned_at = NULL,
           updated_at = now()
       WHERE id = $1`,
      [existing.id, targetRole],
    );
    shouldEmitJoinedEvent = !wasActive || existing.role === 'GUEST';
  } else {
    const upsertRes = await client.query<{ inserted: boolean; role: SpaceRole }>(
      `INSERT INTO space_members (space_id, user_id, role, status)
       VALUES ($1, $2, $3, 'ACTIVE')
       ON CONFLICT (space_id, user_id) WHERE status = 'ACTIVE'
       DO UPDATE SET
         role = CASE
           WHEN space_members.role = 'OWNER' OR EXCLUDED.role = 'OWNER' THEN 'OWNER'
           WHEN space_members.role = 'ADMIN' THEN 'ADMIN'
           WHEN space_members.role = 'MEMBER' THEN 'MEMBER'
           ELSE EXCLUDED.role
         END,
         updated_at = now()
       RETURNING (xmax = 0) AS inserted, role`,
      [input.spaceId, input.userId, targetRole],
    );
    const insertedRow = upsertRes.rows[0];
    finalRole = insertedRow?.role ?? targetRole;
    shouldEmitJoinedEvent = Boolean(insertedRow?.inserted);
  }

  if (!shouldEmitJoinedEvent) {
    return {
      status: 'ACTIVE',
      role: finalRole,
      changed: false,
    };
  }

  await client.query(
    `UPDATE space_join_requests
     SET status = 'CANCELLED', updated_at = now()
     WHERE space_id = $1 AND user_id = $2 AND status = 'PENDING'`,
    [input.spaceId, input.userId],
  );

  await syncSpaceMemberCountTx(client, input.spaceId);
  const version = await bumpSpaceVersionTx(client, input.spaceId);
  const eventId = await recordSpaceEventTx(client, {
    spaceId: input.spaceId,
    actorId: input.userId,
    targetUserId: input.userId,
    eventType: 'space.member.joined',
    spaceVersion: version,
    metadata: { role: finalRole, source: 'session_join' },
  });
  await enqueueRoom2OutboxTx(client, {
    aggregateType: 'SPACE',
    aggregateId: input.spaceId,
    spaceId: input.spaceId,
    eventType: 'ws.space.member.joined',
    targetUserId: input.userId,
    payload: { eventId, actorId: input.userId, version, userId: input.userId, role: finalRole },
  });

  return {
    status: 'ACTIVE',
    role: finalRole,
    changed: true,
  };
}

const PUBLIC_SPACE_ID_REGEX = /^28\d{7}$/;

export async function getSpaceDetail(
  db: SqlExecutor,
  spaceId: string,
  viewerUserId: string,
): Promise<SpaceDetail | null> {
  const byPublicCode = PUBLIC_SPACE_ID_REGEX.test(spaceId.trim());
  const lookupCondition = byPublicCode ? `s.public_space_id = $1` : `s.id = $1`;
  const lookupParam = byPublicCode ? spaceId.trim() : spaceId;

  const res = await db.query<SpaceRow>(
    `SELECT
       s.id, s.public_space_id, s.legacy_room_id, s.name, s.description, s.category, s.language,
       s.cover_image_id, s.cover_image_url, s.background_code, s.space_type, s.visibility, s.status,
       s.owner_user_id,
       u.public_profile_id AS owner_public_profile_id,
       u.username AS owner_username,
       COALESCE(up.display_name, u.username, 'User') AS owner_display_name,
       up.avatar_id AS owner_avatar_id,
       s.allow_multiple_active_sessions,
       s.default_max_speakers, s.default_max_participants, s.default_host_leave_policy,
       s.settings, s.member_count,
       (SELECT COUNT(*)::INT FROM space_followers sf WHERE sf.space_id = s.id) AS follower_count,
       EXISTS (SELECT 1 FROM space_followers sf WHERE sf.space_id = s.id AND sf.user_id = $2) AS is_following,
       s.xp_total, s.level, s.version, s.created_at, s.updated_at,
       vs.id AS active_session_id,
       COALESCE(vs.participant_count, 0) AS active_session_participant_count,
       sm.role AS my_role,
       f.id AS family_id
     FROM spaces s
     JOIN users u ON u.id = s.owner_user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     LEFT JOIN space_members sm ON sm.space_id = s.id AND sm.user_id = $2 AND sm.status = 'ACTIVE'
     LEFT JOIN families f ON f.space_id = s.id
     LEFT JOIN LATERAL (
       SELECT vs_inner.id, vs_inner.participant_count
       FROM voice_sessions vs_inner
       WHERE vs_inner.space_id = s.id
         AND vs_inner.status = 'LIVE'
         AND EXISTS (
           SELECT 1 FROM session_participants manager
           LEFT JOIN space_members manager_member ON manager_member.space_id = manager.space_id
             AND manager_member.user_id = manager.user_id AND manager_member.status = 'ACTIVE'
           WHERE manager.session_id = vs_inner.id AND manager.left_at IS NULL
             AND manager.status IN ('JOINED', 'DISCONNECTED')
             AND ((manager.status = 'JOINED' AND manager.last_seen_at > now() - interval '90 seconds')
               OR (manager.status = 'DISCONNECTED' AND manager.reconnect_grace_expires_at > now()))
             AND (manager.user_id = s.owner_user_id OR manager_member.role = 'ADMIN')
         )
       ORDER BY vs_inner.created_at DESC
       LIMIT 1
     ) vs ON TRUE
     WHERE ${lookupCondition}`,
    [lookupParam, viewerUserId],
  );
  const row = res.rows[0];
  if (!row) return null;

  const memberCheck = await getSpaceMembershipRow(db, row.id, viewerUserId);
  if (memberCheck.isBanned) {
    throw new AppError(403, 'SPACE_BANNED', 'You have been removed from this Space.');
  }

  const hasBlock = await hasBlockedRelationship(db, viewerUserId, row.owner_user_id);
  if (hasBlock && !row.my_role) {
    return null;
  }

  if (row.visibility !== 'PUBLIC' && !row.my_role) {
    // Check whether viewer holds a pending direct invitation to allow preview
    const invRes = await db.query<{ id: string }>(
      `SELECT id FROM space_invitations
       WHERE space_id = $1 AND invitee_user_id = $2 AND status = 'PENDING' AND expires_at > now()
       LIMIT 1`,
      [row.id, viewerUserId],
    );
    if ((invRes.rowCount ?? 0) === 0) {
      throw new AppError(
        403,
        'PRIVATE_SPACE_FORBIDDEN',
        'This Space is private. Membership or an invitation is required.',
      );
    }
  }

  const settings = normalizeSettings(row.settings, row.space_type, row.visibility);

  let activeSession: VoiceSessionSummary | null = null;
  if (row.active_session_id) {
    const sessRes = await db.query<{
      id: string;
      space_id: string;
      legacy_room_id: string | null;
      title: string | null;
      status: VoiceSessionSummary['status'];
      livekit_room_name: string;
      host_user_id: string;
      started_by_user_id: string;
      max_speakers: number;
      max_participants: number;
      host_leave_policy: HostLeavePolicy;
      participant_count: number;
      version: string | number;
      started_at: Date | null;
      live_at: Date | null;
      last_activity_at: Date;
      ended_at: Date | null;
      created_at: Date;
      speaker_count: number;
    }>(
      `SELECT vs.id, vs.space_id, vs.legacy_room_id, vs.title, vs.status, vs.livekit_room_name,
              vs.host_user_id, vs.started_by_user_id, vs.max_speakers, vs.max_participants,
              vs.host_leave_policy, vs.participant_count, vs.version, vs.started_at, vs.live_at,
              vs.last_activity_at, vs.ended_at, vs.created_at,
              (SELECT COUNT(*)::INT FROM session_seats ss WHERE ss.session_id = vs.id AND ss.occupant_user_id IS NOT NULL) AS speaker_count
       FROM voice_sessions vs
       WHERE vs.id = $1`,
      [row.active_session_id],
    );
    const s = sessRes.rows[0];
    if (s) {
      activeSession = {
        id: s.id,
        spaceId: s.space_id,
        legacyRoomId: s.legacy_room_id,
        title: s.title,
        status: s.status,
        livekitRoomName: s.livekit_room_name,
        hostUserId: s.host_user_id,
        startedByUserId: s.started_by_user_id,
        maxSpeakers: s.max_speakers,
        maxParticipants: s.max_participants,
        hostLeavePolicy: s.host_leave_policy,
        participantCount: s.participant_count,
        speakerCount: s.speaker_count,
        version: Number(s.version ?? 1),
        startedAt: s.started_at ? s.started_at.toISOString() : null,
        liveAt: s.live_at ? s.live_at.toISOString() : null,
        lastActivityAt: s.last_activity_at.toISOString(),
        endedAt: s.ended_at ? s.ended_at.toISOString() : null,
        createdAt: s.created_at.toISOString(),
      };
    }
  }

  return {
    ...toSpaceSummary(row),
    allowMultipleActiveSessions: row.allow_multiple_active_sessions,
    defaultMaxSpeakers: row.default_max_speakers,
    defaultMaxParticipants: row.default_max_participants,
    defaultHostLeavePolicy: row.default_host_leave_policy,
    settings,
    permissions: resolveSpacePermissions(row.my_role, {
      visibility: row.visibility,
      isFamily: row.space_type === 'FAMILY',
      allowGuestSessionJoin: settings.allowGuestSessionJoin,
    }),
    familyId: row.family_id,
    activeSession,
  };
}

export async function createSpace(
  pool: Pool,
  input: CreateSpaceInput,
): Promise<SpaceDetail & { alreadyOwned: boolean }> {
  const spaceType: SpaceType = input.spaceType ?? 'PUBLIC_PARTY';
  const visibility: SpaceVisibility =
    input.visibility ?? (spaceType === 'PUBLIC_PARTY' ? 'PUBLIC' : 'PRIVATE');
  const maxSpeakers = unlockedSeatsForLevel(1);
  const maxParticipants = SESSION_MAX_PARTICIPANTS;
  const settings = normalizeSettings(input.settings, spaceType, visibility);

  let createdId = '';
  let alreadyOwned = false;
  try {
    await withTransaction(pool, async (client) => {
      if (input.idempotencyKey) {
        const existingIdem = await client.query<{ resource_id: string | null }>(
          `SELECT resource_id FROM api_idempotency_keys
           WHERE user_id = $1 AND scope = 'create_space' AND idempotency_key = $2`,
          [input.ownerUserId, input.idempotencyKey],
        );
        if (existingIdem.rows[0]?.resource_id) {
          createdId = existingIdem.rows[0].resource_id;
          return;
        }
      }

      // Serialize Space creation per owner so concurrent requests cannot create duplicates.
      const ownerCheck = await client.query<{ status: string }>(
        `SELECT status FROM users WHERE id = $1 FOR UPDATE`,
        [input.ownerUserId],
      );
      if (!ownerCheck.rows[0] || ownerCheck.rows[0].status !== 'active') {
        throw new AppError(403, 'ACCOUNT_RESTRICTED', 'Your account cannot create Spaces.');
      }

      // Every user owns one permanent Space. Reuse it instead of creating another.
      const ownedSpaceRes = await client.query<{ id: string }>(
        `SELECT id
         FROM spaces
         WHERE owner_user_id = $1 AND status = 'ACTIVE'
         ORDER BY created_at ASC
         LIMIT 1`,
        [input.ownerUserId],
      );
      if (ownedSpaceRes.rows[0]) {
        createdId = ownedSpaceRes.rows[0].id;
        alreadyOwned = true;
        return;
      }

      // Keep the configured limit check as an additional safeguard.
      if (input.maxOwnedLimit) {
        const countRes = await client.query<{ cnt: number }>(
          `SELECT COUNT(*)::INT AS cnt FROM spaces WHERE owner_user_id = $1 AND status = 'ACTIVE'`,
          [input.ownerUserId],
        );
        if ((countRes.rows[0]?.cnt ?? 0) >= input.maxOwnedLimit) {
          throw new AppError(409, 'SPACE_LIMIT_REACHED', 'You have reached the maximum number of active Spaces.');
        }
      }

      const publicSpaceId = await allocatePublicSpaceIdTx(client, input.ownerUserId);

      const insRes = await client.query<{ id: string }>(
        `INSERT INTO spaces (
           public_space_id, name, description, category, language, cover_image_id, cover_image_url,
           space_type, visibility, status, owner_user_id,
           default_max_speakers, default_max_participants, default_host_leave_policy, settings
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'ACTIVE', $10, $11, $12, $13, $14::jsonb)
         RETURNING id`,
        [
          publicSpaceId,
          input.name.trim(),
          input.description ?? null,
          input.category ?? 'general',
          input.language ?? null,
          input.coverImageId ?? null,
          input.coverImageUrl ?? null,
          spaceType,
          visibility,
          input.ownerUserId,
          maxSpeakers,
          maxParticipants,
          input.defaultHostLeavePolicy ?? 'transfer',
          JSON.stringify(settings),
        ],
      );
      createdId = insRes.rows[0]!.id;

      await client.query(
        `INSERT INTO space_members (space_id, user_id, role, status)
         VALUES ($1, $2, 'OWNER', 'ACTIVE')`,
        [createdId, input.ownerUserId],
      );

      await recordVerifiedActivityEventTx(client, {
        userId: input.ownerUserId,
        eventType: 'ROOM_CREATED',
        idempotencyKey: `space_created:${createdId}`,
        payload: { spaceId: createdId, name: input.name.trim(), spaceType },
      });
      await recordVerifiedActivityEventTx(client, {
        userId: input.ownerUserId,
        eventType: 'FIRST_DAY_COMPLETED',
        idempotencyKey: `first_day:${input.ownerUserId}`,
        payload: { source: 'space_created', spaceId: createdId },
      });

      const eventId = await recordSpaceEventTx(client, {
        spaceId: createdId,
        actorId: input.ownerUserId,
        eventType: 'space.created',
        spaceVersion: 1,
        metadata: { name: input.name.trim(), spaceType, visibility },
      });
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SPACE',
        aggregateId: createdId,
        spaceId: createdId,
        eventType: 'ws.space.created',
        targetUserId: input.ownerUserId,
        payload: {
          eventId,
          actorId: input.ownerUserId,
          version: 1,
          spaceId: createdId,
          name: input.name.trim(),
          spaceType,
          visibility,
        },
      });

      if (input.idempotencyKey) {
        await client.query(
          `INSERT INTO api_idempotency_keys (user_id, scope, idempotency_key, resource_id, response_payload)
           VALUES ($1, 'create_space', $2, $3, $4::jsonb)
           ON CONFLICT (user_id, scope, idempotency_key) DO NOTHING`,
          [input.ownerUserId, input.idempotencyKey, createdId, JSON.stringify({ spaceId: createdId })],
        );
      }
    });
  } catch (error) {
    mapPgError(error);
  }

  const detail = await getSpaceDetail(pool, createdId, input.ownerUserId);
  if (!detail) throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');
  return { ...detail, alreadyOwned };
}

export async function updateSpace(
  pool: Pool,
  input: {
    spaceId: string;
    actorUserId: string;
    name?: string;
    description?: string | null;
    category?: RoomCategory | 'tech';
    language?: string | null;
    coverImageId?: CoverImageId | null;
    visibility?: SpaceVisibility;
    defaultHostLeavePolicy?: HostLeavePolicy;
    settings?: Partial<SpaceSettings>;
  },
): Promise<SpaceDetail> {
  try {
    await withTransaction(pool, async (client) => {
      const spaceRes = await client.query<{
        id: string;
        status: SpaceStatus;
        space_type: SpaceType;
        visibility: SpaceVisibility;
        level: number;
        default_max_speakers: number;
        default_max_participants: number;
        settings: unknown;
      }>(
        `SELECT id, status, space_type, visibility, level, default_max_speakers, default_max_participants, settings
         FROM spaces WHERE id = $1 FOR UPDATE`,
        [input.spaceId],
      );
      const space = spaceRes.rows[0];
      if (!space) throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');
      if (space.status !== 'ACTIVE') {
        throw new AppError(409, 'SPACE_NOT_ACTIVE', 'Archived or suspended Spaces cannot be modified.');
      }

      const member = await getSpaceMembershipRow(client, input.spaceId, input.actorUserId);
      assertSpacePermission(
        member.role,
        'space.update',
        undefined,
        'Only Space owner or admins can update Space settings.',
      );

      const nextVisibility = input.visibility ?? space.visibility;
      const nextSpeakers = unlockedSeatsForLevel(space.level ?? 1);
      const nextMaxParticipants = SESSION_MAX_PARTICIPANTS;
      if (nextMaxParticipants < nextSpeakers) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'Max participants cannot be less than max speakers.',
        );
      }

      const mergedSettings = normalizeSettings(
        {
          ...(space.settings && typeof space.settings === 'object'
            ? (space.settings as Record<string, unknown>)
            : {}),
          ...(input.settings ?? {}),
        },
        space.space_type,
        nextVisibility,
      );

      const versionRes = await client.query<{ version: string | number }>(
        `UPDATE spaces
         SET name = COALESCE($2, name),
             description = CASE WHEN $3::boolean THEN $4 ELSE description END,
             category = COALESCE($5, category),
             language = CASE WHEN $6::boolean THEN $7 ELSE language END,
             cover_image_id = CASE WHEN $8::boolean THEN $9 ELSE cover_image_id END,
             visibility = $10,
             default_max_speakers = $11,
             default_max_participants = $12,
             default_host_leave_policy = COALESCE($13, default_host_leave_policy),
             settings = $14::jsonb,
             version = version + 1,
             updated_at = now()
         WHERE id = $1
         RETURNING version`,
        [
          input.spaceId,
          input.name?.trim() ?? null,
          input.description !== undefined,
          input.description ?? null,
          input.category ?? null,
          input.language !== undefined,
          input.language ?? null,
          input.coverImageId !== undefined,
          input.coverImageId ?? null,
          nextVisibility,
          nextSpeakers,
          nextMaxParticipants,
          input.defaultHostLeavePolicy ?? null,
          JSON.stringify(mergedSettings),
        ],
      );
      const version = Number(versionRes.rows[0]?.version ?? 1);

      const eventId = await recordSpaceEventTx(client, {
        spaceId: input.spaceId,
        actorId: input.actorUserId,
        eventType: 'space.updated',
        spaceVersion: version,
        metadata: {
          updatedFields: Object.keys(input).filter((k) => k !== 'spaceId' && k !== 'actorUserId'),
        },
      });
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SPACE',
        aggregateId: input.spaceId,
        spaceId: input.spaceId,
        eventType: 'ws.space.updated',
        payload: {
          eventId,
          actorId: input.actorUserId,
          version,
          spaceId: input.spaceId,
        },
      });
    });
  } catch (error) {
    mapPgError(error);
  }

  const detail = await getSpaceDetail(pool, input.spaceId, input.actorUserId);
  if (!detail) throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');
  return detail;
}

export async function archiveSpace(
  pool: Pool,
  spaceId: string,
  actorUserId: string,
): Promise<{ spaceId: string; status: SpaceStatus; closedLiveKitRoomNames: string[] }> {
  const closedLiveKitRoomNames: string[] = [];
  await withTransaction(pool, async (client) => {
    const spaceRes = await client.query<{ id: string; status: SpaceStatus }>(
      `SELECT id, status FROM spaces WHERE id = $1 FOR UPDATE`,
      [spaceId],
    );
    const space = spaceRes.rows[0];
    if (!space) throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');

    const member = await getSpaceMembershipRow(client, spaceId, actorUserId);
    assertSpacePermission(
      member.role,
      'space.archive',
      undefined,
      'Only the Space owner can archive or delete this Space.',
    );

    if (space.status === 'ARCHIVED') {
      throw new AppError(409, 'SPACE_ALREADY_ARCHIVED', 'This Space is already archived.');
    }

    const activeSessions = await client.query<{ id: string; livekit_room_name: string }>(
      `UPDATE voice_sessions
       SET status = 'CLOSED',
           ended_at = now(),
           ended_by_user_id = $2,
           ended_reason = 'space_archived',
           participant_count = 0,
           version = version + 1,
           updated_at = now()
       WHERE space_id = $1 AND status <> 'CLOSED'
       RETURNING id, livekit_room_name`,
      [spaceId, actorUserId],
    );

    for (const s of activeSessions.rows) {
      closedLiveKitRoomNames.push(s.livekit_room_name);
      await client.query(
        `UPDATE session_participants
         SET status = 'ENDED', connection_state = 'DISCONNECTED', left_at = now(), updated_at = now()
         WHERE session_id = $1 AND left_at IS NULL`,
        [s.id],
      );
      await client.query(
        `UPDATE session_seats
         SET occupant_user_id = NULL, occupant_participant_id = NULL, released_at = now(), updated_at = now()
         WHERE session_id = $1 AND occupant_user_id IS NOT NULL`,
        [s.id],
      );
      await client.query(
        `UPDATE session_speaker_requests
         SET status = 'CANCELLED', reviewed_at = now(), updated_at = now()
         WHERE session_id = $1 AND status = 'PENDING'`,
        [s.id],
      );
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: s.id,
        spaceId,
        sessionId: s.id,
        eventType: 'livekit.delete_room',
        payload: { livekitRoomName: s.livekit_room_name },
      });
    }

    const vRes = await client.query<{ version: string | number }>(
      `UPDATE spaces
       SET status = 'ARCHIVED', archived_at = now(), archived_by = $2, version = version + 1, updated_at = now()
       WHERE id = $1
       RETURNING version`,
      [spaceId, actorUserId],
    );
    const version = Number(vRes.rows[0]?.version ?? 1);

    const eventId = await recordSpaceEventTx(client, {
      spaceId,
      actorId: actorUserId,
      eventType: 'space.archived',
      spaceVersion: version,
      metadata: { archivedBy: actorUserId },
    });
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SPACE',
      aggregateId: spaceId,
      spaceId,
      eventType: 'ws.space.archived',
      payload: { eventId, actorId: actorUserId, version, spaceId },
    });
  });

  return { spaceId, status: 'ARCHIVED', closedLiveKitRoomNames };
}

export async function listSpaceMembers(
  db: SqlExecutor,
  spaceId: string,
  viewerUserId: string,
  options: { role?: SpaceRole; cursor?: string; limit?: number } = {},
): Promise<{ members: SpaceMemberItem[]; nextCursor: string | null }> {
  const detail = await getSpaceDetail(db, spaceId, viewerUserId);
  if (!detail) throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');

  const limit = clampPageLimit(options.limit, 20, 50);
  const cursor = decodeCursor(options.cursor);
  const params: unknown[] = [spaceId, limit + 1];
  const conditions = [`sm.space_id = $1`, `sm.status = 'ACTIVE'`];

  if (options.role) {
    params.push(options.role);
    conditions.push(`sm.role = $${params.length}`);
  }
  if (cursor) {
    params.push(new Date(cursor.ts), cursor.id);
    conditions.push(`(sm.joined_at, sm.id) > ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
  }

  const res = await db.query<{
    id: string;
    space_id: string;
    user_id: string;
    public_profile_id: string | null;
    role: SpaceRole;
    status: SpaceMemberItem['status'];
    joined_at: Date;
    role_updated_at: Date | null;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
  }>(
    `SELECT sm.id, sm.space_id, sm.user_id, u.public_profile_id, sm.role, sm.status, sm.joined_at, sm.role_updated_at,
            u.username, COALESCE(up.display_name, u.username, 'User') AS display_name, up.avatar_id
     FROM space_members sm
     JOIN users u ON u.id = sm.user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     WHERE ${conditions.join(' AND ')}
     ORDER BY
       CASE sm.role WHEN 'OWNER' THEN 1 WHEN 'ADMIN' THEN 2 WHEN 'MODERATOR' THEN 3 WHEN 'MEMBER' THEN 4 ELSE 5 END ASC,
       sm.joined_at ASC,
       sm.id ASC
     LIMIT $2`,
    params,
  );

  const hasMore = res.rows.length > limit;
  const rows = hasMore ? res.rows.slice(0, limit) : res.rows;
  const members: SpaceMemberItem[] = rows.map((r) => ({
    id: r.id,
    spaceId: r.space_id,
    userId: r.user_id,
    ...(r.public_profile_id ? { publicProfileId: r.public_profile_id } : {}),
    username: r.username ?? '',
    displayName: r.display_name,
    avatarId: resolveAvatarId(r.avatar_id),
    role: r.role,
    status: r.status,
    isOnline: false,
    joinedAt: r.joined_at.toISOString(),
    roleUpdatedAt: r.role_updated_at ? r.role_updated_at.toISOString() : null,
  }));

  const last = rows[rows.length - 1];
  return {
    members,
    nextCursor:
      hasMore && last ? encodeCursor({ ts: last.joined_at.toISOString(), id: last.id }) : null,
  };
}

export async function joinSpace(
  pool: Pool,
  spaceId: string,
  userId: string,
  options: { invitationToken?: string; maxFamiliesJoinedLimit?: number } = {},
): Promise<SpaceDetail> {
  try {
    await withTransaction(pool, async (client) => {
      const spaceRes = await client.query<{
        id: string;
        status: SpaceStatus;
        space_type: SpaceType;
        visibility: SpaceVisibility;
        owner_user_id: string;
        settings: unknown;
      }>(
        `SELECT id, status, space_type, visibility, owner_user_id, settings
         FROM spaces WHERE id = $1 FOR UPDATE`,
        [spaceId],
      );
      const space = spaceRes.rows[0];
      if (!space) throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');
      if (space.status !== 'ACTIVE') {
        throw new AppError(409, 'SPACE_NOT_ACTIVE', 'This Space is currently inactive.');
      }

      const actorRes = await client.query<{ status: string }>(
        `SELECT status FROM users WHERE id = $1`,
        [userId],
      );
      if (!actorRes.rows[0] || actorRes.rows[0].status !== 'active') {
        throw new AppError(403, 'ACCOUNT_RESTRICTED', 'Your account cannot join Spaces.');
      }
      if (await hasBlockedRelationship(client, userId, space.owner_user_id)) {
        throw new AppError(403, 'SPACE_BLOCKED', 'You cannot join this Space.');
      }

      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`, [
        spaceId,
        userId,
      ]);

      const existing = await getSpaceMembershipRow(client, spaceId, userId);
      assertNotSpaceBanned(existing);
      if (existing.status === 'ACTIVE') {
        return; // Idempotent active membership
      }

      const settings = normalizeSettings(space.settings, space.space_type, space.visibility);
      let assignedRole: SpaceRole = space.owner_user_id === userId ? 'OWNER' : 'MEMBER';
      let inviteRowId: string | null = null;

      if (options.invitationToken) {
        const invRes = await client.query<{
          id: string;
          proposed_role: Exclude<SpaceRole, 'OWNER'>;
          max_uses: number;
          used_count: number;
          expires_at: Date;
          status: string;
        }>(
          `SELECT id, proposed_role, max_uses, used_count, expires_at, status
           FROM space_invitations
           WHERE space_id = $1 AND token_hash = $2
           FOR UPDATE`,
          [spaceId, sha256Hex(options.invitationToken)],
        );
        const inv = invRes.rows[0];
        if (
          !inv ||
          inv.status !== 'PENDING' ||
          inv.expires_at.getTime() <= Date.now() ||
          inv.used_count >= inv.max_uses
        ) {
          throw new AppError(410, 'INVITATION_INVALID', 'Invitation is invalid, expired, or exhausted.');
        }
        assignedRole = inv.proposed_role;
        inviteRowId = inv.id;
      } else {
        // Check direct pending user invitation first
        const directInv = await client.query<{ id: string; proposed_role: Exclude<SpaceRole, 'OWNER'> }>(
          `SELECT id, proposed_role
           FROM space_invitations
           WHERE space_id = $1 AND invitee_user_id = $2 AND status = 'PENDING' AND expires_at > now()
           FOR UPDATE`,
          [spaceId, userId],
        );
        if (directInv.rows[0]) {
          inviteRowId = directInv.rows[0].id;
          assignedRole = directInv.rows[0].proposed_role;
        } else if (space.visibility !== 'PUBLIC' || settings.joinPolicy !== 'OPEN') {
          throw new AppError(
            403,
            'JOIN_REQUIRES_APPROVAL_OR_INVITE',
            settings.joinPolicy === 'INVITE_ONLY'
              ? 'This Space requires an invitation to join.'
              : 'Request approval or use an invitation to join this Space.',
          );
        }
      }

      if (space.space_type === 'FAMILY' && options.maxFamiliesJoinedLimit) {
        const famCnt = await client.query<{ cnt: number }>(
          `SELECT COUNT(*)::INT AS cnt
           FROM space_members sm
           JOIN spaces s ON s.id = sm.space_id
           WHERE sm.user_id = $1 AND sm.status = 'ACTIVE' AND s.space_type = 'FAMILY'`,
          [userId],
        );
        if ((famCnt.rows[0]?.cnt ?? 0) >= options.maxFamiliesJoinedLimit) {
          throw new AppError(409, 'FAMILY_LIMIT_REACHED', 'Maximum active Family membership limit reached.');
        }
      }

      let insertedOrActivated = true;
      if (existing.memberId) {
        await client.query(
          `UPDATE space_members
           SET status = 'ACTIVE',
               role = $2,
               joined_at = now(),
               left_at = NULL,
               ban_is_permanent = FALSE,
               ban_expires_at = NULL,
               ban_reason = NULL,
               banned_by = NULL,
               banned_at = NULL,
               updated_at = now()
           WHERE id = $1`,
          [existing.memberId, assignedRole],
        );
      } else {
        const insRes = await client.query<{ inserted: boolean }>(
          `INSERT INTO space_members (space_id, user_id, role, status)
           VALUES ($1, $2, $3, 'ACTIVE')
           ON CONFLICT (space_id, user_id) WHERE status = 'ACTIVE'
           DO UPDATE SET updated_at = now()
           RETURNING (xmax = 0) AS inserted`,
          [spaceId, userId, assignedRole],
        );
        insertedOrActivated = Boolean(insRes.rows[0]?.inserted);
      }

      if (inviteRowId) {
        await client.query(
          `UPDATE space_invitations
           SET used_count = used_count + 1,
               status = CASE WHEN invitee_user_id IS NOT NULL OR used_count + 1 >= max_uses THEN 'ACCEPTED' ELSE status END,
               responded_at = now(),
               updated_at = now()
           WHERE id = $1`,
          [inviteRowId],
        );
      }

      await client.query(
        `UPDATE space_join_requests
         SET status = 'CANCELLED', updated_at = now()
         WHERE space_id = $1 AND user_id = $2 AND status = 'PENDING'`,
        [spaceId, userId],
      );

      if (insertedOrActivated) {
        await syncSpaceMemberCountTx(client, spaceId);
        const version = await bumpSpaceVersionTx(client, spaceId);
        const eventId = await recordSpaceEventTx(client, {
          spaceId,
          actorId: userId,
          targetUserId: userId,
          eventType: 'space.member.joined',
          spaceVersion: version,
          metadata: { role: assignedRole },
        });
        await enqueueRoom2OutboxTx(client, {
          aggregateType: 'SPACE',
          aggregateId: spaceId,
          spaceId,
          eventType: 'ws.space.member.joined',
          targetUserId: userId,
          payload: { eventId, actorId: userId, version, userId, role: assignedRole },
        });
      }
    });
  } catch (error) {
    mapPgError(error);
  }

  const detail = await getSpaceDetail(pool, spaceId, userId);
  if (!detail) throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');
  return detail;
}

export async function leaveSpace(pool: Pool, spaceId: string, userId: string): Promise<void> {
  await withTransaction(pool, async (client) => {
    const member = await getSpaceMembershipRow(client, spaceId, userId);
    if (!member.memberId || member.status !== 'ACTIVE' || !member.role) {
      throw new AppError(404, 'NOT_SPACE_MEMBER', 'You are not an active member of this Space.');
    }
    if (member.role === 'OWNER') {
      throw new AppError(
        409,
        'OWNER_MUST_TRANSFER_OR_ARCHIVE',
        'Transfer Space ownership or archive the Space before leaving.',
      );
    }

    await client.query(
      `UPDATE space_members
       SET status = 'LEFT', left_at = now(), updated_at = now()
       WHERE id = $1`,
      [member.memberId],
    );

    // Sync active family_members if Family Space
    await client.query(
      `UPDATE family_members fm
       SET status = 'LEFT', left_at = now(), updated_at = now()
       FROM families f
       WHERE f.space_id = $1 AND fm.family_id = f.id AND fm.user_id = $2 AND fm.status = 'ACTIVE'`,
      [spaceId, userId],
    );

    await syncSpaceMemberCountTx(client, spaceId);
    const version = await bumpSpaceVersionTx(client, spaceId);
    const eventId = await recordSpaceEventTx(client, {
      spaceId,
      actorId: userId,
      targetUserId: userId,
      eventType: 'space.member.left',
      spaceVersion: version,
      metadata: { previousRole: member.role },
    });
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SPACE',
      aggregateId: spaceId,
      spaceId,
      eventType: 'ws.space.member.left',
      targetUserId: userId,
      payload: { eventId, actorId: userId, version, userId },
    });
  });
}

export async function changeSpaceMemberRole(
  pool: Pool,
  input: {
    spaceId: string;
    actorUserId: string;
    targetUserId: string;
    nextRole: SpaceRole;
    moderatorCanPublish?: boolean;
  },
): Promise<{ userId: string; role: SpaceRole; spaceVersion: number; affectedSessionIds: string[] }> {
  return withTransaction(pool, async (client) => {
    const spaceRes = await client.query<{
      id: string;
      status: SpaceStatus;
      owner_user_id: string;
      version: string | number;
    }>(
      `SELECT id, status, owner_user_id, version
       FROM spaces
       WHERE id = $1
       FOR UPDATE`,
      [input.spaceId],
    );
    const space = spaceRes.rows[0];
    if (!space) {
      throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');
    }
    if (space.status !== 'ACTIVE') {
      throw new AppError(409, 'SPACE_NOT_ACTIVE', 'Cannot change member roles in an inactive Space.');
    }

    const actor = await getSpaceMembershipRow(client, input.spaceId, input.actorUserId);
    const target = await getSpaceMembershipRow(client, input.spaceId, input.targetUserId);
    if (!target.memberId || target.status !== 'ACTIVE' || !target.role) {
      throw new AppError(404, 'TARGET_NOT_SPACE_MEMBER', 'Target user is not an active member.');
    }

    const effectiveActorRole: SpaceRole | null =
      space.owner_user_id === input.actorUserId
        ? 'OWNER'
        : actor.role === 'OWNER'
          ? 'ADMIN'
          : actor.role;
    const effectiveTargetCurrentRole: SpaceRole =
      space.owner_user_id === input.targetUserId ? 'OWNER' : target.role;

    assertCanModifySpaceMemberRole({
      actorRole: effectiveActorRole,
      actorUserId: input.actorUserId,
      targetUserId: input.targetUserId,
      targetCurrentRole: effectiveTargetCurrentRole,
      nextRole: input.nextRole,
    });

    if (effectiveTargetCurrentRole === input.nextRole) {
      return {
        userId: input.targetUserId,
        role: input.nextRole,
        spaceVersion: Number(space.version ?? 0),
        affectedSessionIds: [],
      };
    }

    await client.query(
      `UPDATE space_members
       SET role = $2, role_updated_at = now(), role_updated_by = $3, updated_at = now()
       WHERE id = $1`,
      [target.memberId, input.nextRole, input.actorUserId],
    );

    if (input.nextRole !== 'GUEST') {
      await client.query(
        `UPDATE family_members fm
         SET role = $3, updated_at = now()
         FROM families f
         WHERE f.space_id = $1 AND fm.family_id = f.id AND fm.user_id = $2 AND fm.status = 'ACTIVE'`,
        [input.spaceId, input.targetUserId, input.nextRole],
      );
    }

    const version = await bumpSpaceVersionTx(client, input.spaceId);
    await recordModerationActionTx(client, {
      scopeType: 'SPACE',
      spaceId: input.spaceId,
      actorUserId: input.actorUserId,
      targetUserId: input.targetUserId,
      action: 'change_role',
      metadata: { previousRole: effectiveTargetCurrentRole, nextRole: input.nextRole },
    });
    const eventId = await recordSpaceEventTx(client, {
      spaceId: input.spaceId,
      actorId: input.actorUserId,
      targetUserId: input.targetUserId,
      eventType: 'space.member.role_changed',
      spaceVersion: version,
      metadata: { previousRole: effectiveTargetCurrentRole, nextRole: input.nextRole },
    });
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SPACE',
      aggregateId: input.spaceId,
      spaceId: input.spaceId,
      eventType: 'ws.space.member.role_changed',
      targetUserId: input.targetUserId,
      payload: {
        eventId,
        actorId: input.actorUserId,
        version,
        userId: input.targetUserId,
        previousRole: effectiveTargetCurrentRole,
        nextRole: input.nextRole,
      },
    });

    const affectedSessionIds: string[] = [];
    const activeSessionsRes = await client.query<{
      session_id: string;
      livekit_room_name: string;
      participant_id: string;
      role: VoiceSessionRole;
      management_role: SessionManagementRole;
      stage_position: SessionStagePosition;
      livekit_identity: string;
      is_muted: boolean;
      seat_number: number | null;
    }>(
      `SELECT
         vs.id AS session_id,
         vs.livekit_room_name,
         sp.id AS participant_id,
         sp.role,
         sp.management_role,
         sp.stage_position,
         sp.livekit_identity,
         sp.is_muted,
         ss.seat_number
       FROM voice_sessions vs
       JOIN session_participants sp
         ON sp.session_id = vs.id
        AND sp.user_id = $2
        AND sp.left_at IS NULL
        AND sp.status IN ('PENDING', 'JOINED', 'DISCONNECTED')
       LEFT JOIN session_seats ss
         ON ss.session_id = vs.id AND ss.occupant_user_id = sp.user_id
       WHERE vs.space_id = $1
         AND vs.status <> 'CLOSED'`,
      [input.spaceId, input.targetUserId],
    );

    for (const row of activeSessionsRes.rows) {
      affectedSessionIds.push(row.session_id);
      const nextManagementRole: SessionManagementRole =
        space.owner_user_id === input.targetUserId
          ? 'OWNER'
          : row.management_role === 'HOST' ||
              row.management_role === 'CO_HOST' ||
              row.management_role === 'MODERATOR'
            ? row.management_role
            : input.nextRole === 'ADMIN'
              ? 'ADMIN'
              : 'MEMBER';
      const nextGrants = resolveSessionLiveKitGrants(row.role, {
        moderatorCanPublish: input.moderatorCanPublish,
        managementRole: nextManagementRole,
        spaceRole: input.nextRole,
        stagePosition: row.stage_position,
        diagContext: {
          userId: input.targetUserId,
          spaceId: input.spaceId,
          sessionId: row.session_id,
          source: 'changeSpaceMemberRole',
        },
      });
      const nextMuted = !nextGrants.canPublish ? true : row.is_muted;
      if (nextManagementRole !== row.management_role || (!nextGrants.canPublish && !row.is_muted)) {
        await client.query(
          `UPDATE session_participants
           SET management_role = $2,
               is_muted = $3,
               updated_at = now()
           WHERE id = $1`,
          [row.participant_id, nextManagementRole, nextMuted],
        );
      }

      const sessVersion = await bumpSessionVersionTx(client, row.session_id);
      const sessEvtId = await recordSessionEventTx(client, {
        sessionId: row.session_id,
        spaceId: input.spaceId,
        actorId: input.actorUserId,
        targetUserId: input.targetUserId,
        eventType: 'session.participant.role_changed',
        sessionVersion: sessVersion,
        metadata: {
          previousSpaceRole: effectiveTargetCurrentRole,
          spaceRole: input.nextRole,
          role: row.role,
          managementRole: nextManagementRole,
          stagePosition: row.stage_position,
        },
      });
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: row.session_id,
        spaceId: input.spaceId,
        sessionId: row.session_id,
        eventType: 'livekit.update_participant',
        targetUserId: input.targetUserId,
        targetIdentity: row.livekit_identity,
        payload: {
          livekitRoomName: row.livekit_room_name,
          identity: row.livekit_identity,
          role: row.role,
          managementRole: nextManagementRole,
          spaceRole: input.nextRole,
          stagePosition: row.stage_position,
        },
      });
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: row.session_id,
        spaceId: input.spaceId,
        sessionId: row.session_id,
        eventType: 'ws.session.participant.role_changed',
        targetUserId: input.targetUserId,
        payload: {
          eventId: sessEvtId,
          actorId: input.actorUserId,
          version: sessVersion,
          userId: input.targetUserId,
          previousRole: row.role,
          nextRole: row.role,
          managementRole: nextManagementRole,
          stagePosition: row.stage_position,
          spaceRole: input.nextRole,
          seatNumber: row.seat_number,
        },
      });
    }

    return {
      userId: input.targetUserId,
      role: input.nextRole,
      spaceVersion: version,
      affectedSessionIds,
    };
  });
}

export async function blockUserFromSpaceTx(
  client: PoolClient,
  input: {
    spaceId: string;
    actorUserId: string;
    targetUserId: string;
    permanentBlock?: boolean;
    reason?: string | null;
    removedSessionId?: string | null;
    requireExistingMembership?: boolean;
  },
): Promise<{
  banType: 'PERMANENT' | 'TEMPORARY_24H';
  banExpiresAt: string | null;
  spaceVersion: number;
}> {
  const spRes = await client.query<{ id: string; owner_user_id: string }>(
    `SELECT id, owner_user_id FROM spaces WHERE id = $1 FOR UPDATE`,
    [input.spaceId],
  );
  const space = spRes.rows[0];
  if (!space) throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');
  if (input.targetUserId === space.owner_user_id) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot remove or block the original Space owner.');
  }

  const actor = await getSpaceMembershipRow(client, input.spaceId, input.actorUserId);
  const targetRes = await client.query<{ id: string; role: SpaceRole; status: string }>(
    `SELECT id, role, status
     FROM space_members
     WHERE space_id = $1 AND user_id = $2
     ORDER BY (status = 'ACTIVE') DESC, updated_at DESC
     LIMIT 1
     FOR UPDATE`,
    [input.spaceId, input.targetUserId],
  );
  const targetRow = targetRes.rows[0];

  if (input.requireExistingMembership && !targetRow) {
    throw new AppError(404, 'TARGET_NOT_SPACE_MEMBER', 'Target user is not an active member.');
  }

  assertCanRemoveSpaceMember({
    actorRole: actor.role,
    actorUserId: input.actorUserId,
    targetUserId: input.targetUserId,
    targetCurrentRole: targetRow?.role ?? 'GUEST',
  });

  const isPermanent = Boolean(input.permanentBlock);
  const trimmedReason = input.reason?.trim() ? input.reason.trim().slice(0, 300) : null;
  let banExpiresAt: string | null;

  if (targetRow) {
    const upd = await client.query<{ ban_expires_at: Date | null }>(
      `UPDATE space_members
       SET status = 'BANNED',
           ban_is_permanent = $2,
           ban_expires_at = CASE WHEN $2 THEN NULL ELSE now() + interval '24 hours' END,
           ban_reason = $3,
           banned_by = $4,
           banned_at = now(),
           left_at = COALESCE(left_at, now()),
           updated_at = now()
       WHERE id = $1
       RETURNING ban_expires_at`,
      [targetRow.id, isPermanent, trimmedReason, input.actorUserId],
    );
    banExpiresAt = upd.rows[0]?.ban_expires_at
      ? upd.rows[0].ban_expires_at.toISOString()
      : null;
  } else {
    const ins = await client.query<{ ban_expires_at: Date | null }>(
      `INSERT INTO space_members (
         space_id, user_id, role, status, ban_is_permanent, ban_expires_at,
         ban_reason, banned_by, banned_at, left_at
       )
       VALUES (
         $1, $2, 'GUEST', 'BANNED', $3,
         CASE WHEN $3 THEN NULL ELSE now() + interval '24 hours' END,
         $4, $5, now(), now()
       )
       RETURNING ban_expires_at`,
      [input.spaceId, input.targetUserId, isPermanent, trimmedReason, input.actorUserId],
    );
    banExpiresAt = ins.rows[0]?.ban_expires_at
      ? ins.rows[0].ban_expires_at.toISOString()
      : null;
  }

  // Revoke pending direct invitations and reject pending join requests so blocked users cannot rejoin.
  await client.query(
    `UPDATE space_invitations
     SET status = 'REVOKED', revoked_at = now(), updated_at = now()
     WHERE space_id = $1 AND invitee_user_id = $2 AND status = 'PENDING'`,
    [input.spaceId, input.targetUserId],
  );
  await client.query(
    `UPDATE space_join_requests
     SET status = 'REJECTED', reviewed_by = $3, reviewed_at = now(),
         rejection_reason = COALESCE(rejection_reason, 'User blocked from space'), updated_at = now()
     WHERE space_id = $1 AND user_id = $2 AND status = 'PENDING'`,
    [input.spaceId, input.targetUserId, input.actorUserId],
  );

  await client.query(
    `UPDATE family_members fm
     SET status = 'BANNED', left_at = now(), updated_at = now()
     FROM families f
     WHERE f.space_id = $1 AND fm.family_id = f.id AND fm.user_id = $2 AND fm.status = 'ACTIVE'`,
    [input.spaceId, input.targetUserId],
  );

  await syncSpaceMemberCountTx(client, input.spaceId);
  const spaceVersion = await bumpSpaceVersionTx(client, input.spaceId);

  await recordModerationActionTx(client, {
    scopeType: 'SPACE',
    spaceId: input.spaceId,
    sessionId: input.removedSessionId ?? null,
    actorUserId: input.actorUserId,
    targetUserId: input.targetUserId,
    action: isPermanent ? 'space_ban_permanent' : 'space_kick_24h',
    reason: trimmedReason,
    metadata: { isPermanent, banExpiresAt },
  });
  const eventId = await recordSpaceEventTx(client, {
    spaceId: input.spaceId,
    actorId: input.actorUserId,
    targetUserId: input.targetUserId,
    eventType: 'space.member.removed',
    spaceVersion,
    metadata: {
      banned: true,
      isPermanent,
      banExpiresAt,
      removedSessionId: input.removedSessionId ?? null,
    },
  });
  await enqueueRoom2OutboxTx(client, {
    aggregateType: 'SPACE',
    aggregateId: input.spaceId,
    spaceId: input.spaceId,
    sessionId: input.removedSessionId ?? null,
    eventType: 'ws.space.member.removed',
    targetUserId: input.targetUserId,
    payload: {
      eventId,
      actorId: input.actorUserId,
      version: spaceVersion,
      userId: input.targetUserId,
      banned: true,
      isPermanent,
      banExpiresAt,
    },
  });

  return {
    banType: isPermanent ? 'PERMANENT' : 'TEMPORARY_24H',
    banExpiresAt,
    spaceVersion,
  };
}

export async function removeSpaceMember(
  pool: Pool,
  input: {
    spaceId: string;
    actorUserId: string;
    targetUserId: string;
    ban?: boolean;
    permanentBlock?: boolean;
    reason?: string;
  },
): Promise<{
  removedUserId: string;
  banType: 'PERMANENT' | 'TEMPORARY_24H';
  banExpiresAt: string | null;
  removedSessionId: string | null;
  removedLiveKitRoomName: string | null;
  removedLiveKitIdentity: string | null;
}> {
  return withTransaction(pool, async (client) => {
    const activeSessRes = await client.query<{
      participant_id: string;
      session_id: string;
      livekit_room_name: string;
      livekit_identity: string;
    }>(
      `SELECT sp.id AS participant_id, sp.session_id, vs.livekit_room_name, sp.livekit_identity
       FROM session_participants sp
       JOIN voice_sessions vs ON vs.id = sp.session_id
       WHERE sp.space_id = $1 AND sp.user_id = $2 AND sp.left_at IS NULL
       LIMIT 1`,
      [input.spaceId, input.targetUserId],
    );
    const activePart = activeSessRes.rows[0] ?? null;

    const banRes = await blockUserFromSpaceTx(client, {
      spaceId: input.spaceId,
      actorUserId: input.actorUserId,
      targetUserId: input.targetUserId,
      permanentBlock: Boolean(input.permanentBlock ?? input.ban),
      reason: input.reason,
      removedSessionId: activePart?.session_id ?? null,
      requireExistingMembership: !activePart,
    });

    // Also evict user from any active voice session inside this Space atomically.
    let removedSessionId: string | null = null;
    let removedLiveKitRoomName: string | null = null;
    let removedLiveKitIdentity: string | null = null;

    if (activePart) {
      removedSessionId = activePart.session_id;
      removedLiveKitRoomName = activePart.livekit_room_name;
      removedLiveKitIdentity = activePart.livekit_identity;

      await client.query(
        `UPDATE session_participants
         SET status = 'REMOVED',
             connection_state = 'DISCONNECTED',
             left_at = now(),
             role = 'LISTENER',
             stage_position = 'LISTENER',
             is_muted = TRUE,
             updated_at = now()
         WHERE id = $1`,
        [activePart.participant_id],
      );
      await syncSpeakerSegmentStateTx(client, {
        sessionId: activePart.session_id,
        userId: input.targetUserId,
        role: 'LISTENER',
        shouldCountActiveSpeaker: false,
      });
      await client.query(
        `UPDATE session_seats
         SET occupant_user_id = NULL, occupant_participant_id = NULL, released_at = now(), updated_at = now()
         WHERE session_id = $1 AND occupant_user_id = $2`,
        [activePart.session_id, input.targetUserId],
      );
      const sessUpdRes = await client.query<{ participant_count: number; version: number }>(
        `UPDATE voice_sessions vs
         SET participant_count = (
           SELECT COUNT(*)::INT FROM session_participants sp WHERE sp.session_id = vs.id AND sp.left_at IS NULL
         ),
         version = version + 1,
         updated_at = now()
         WHERE vs.id = $1
         RETURNING vs.participant_count, vs.version`,
        [activePart.session_id],
      );
      const nextCount = sessUpdRes.rows[0]?.participant_count ?? 0;
      const nextVersion = Number(sessUpdRes.rows[0]?.version ?? 1);

      await emitSessionSystemChatMessageTx(client, {
        spaceId: input.spaceId,
        sessionId: activePart.session_id,
        actorUserId: input.actorUserId,
        subjectUserId: input.targetUserId,
        template: 'kicked',
        idempotencyKey: `system:kick:${activePart.session_id}:${activePart.participant_id}`,
        version: nextVersion,
      });

      const sessEvtId = await recordSessionEventTx(client, {
        sessionId: activePart.session_id,
        spaceId: input.spaceId,
        actorId: input.actorUserId,
        targetUserId: input.targetUserId,
        eventType: 'session.participant.removed',
        sessionVersion: nextVersion,
        metadata: { reason: input.reason ?? 'space_kick', blockedInSpace: true },
      });

      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: activePart.session_id,
        spaceId: input.spaceId,
        sessionId: activePart.session_id,
        eventType: 'livekit.remove_participant',
        targetUserId: input.targetUserId,
        targetIdentity: activePart.livekit_identity,
        payload: {
          livekitRoomName: activePart.livekit_room_name,
          identity: activePart.livekit_identity,
        },
      });
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: activePart.session_id,
        spaceId: input.spaceId,
        sessionId: activePart.session_id,
        eventType: 'ws.session.participant.removed',
        targetUserId: input.targetUserId,
        payload: {
          eventId: sessEvtId,
          actorId: input.actorUserId,
          version: nextVersion,
          userId: input.targetUserId,
          participantCount: nextCount,
        },
      });
    }

    return {
      removedUserId: input.targetUserId,
      banType: banRes.banType,
      banExpiresAt: banRes.banExpiresAt,
      removedSessionId,
      removedLiveKitRoomName,
      removedLiveKitIdentity,
    };
  });
}

export async function listSpaceBannedMembers(
  db: SqlExecutor,
  spaceId: string,
  viewerUserId: string,
): Promise<{ bannedMembers: SpaceBannedMemberItem[] }> {
  const actor = await getSpaceMembershipRow(db, spaceId, viewerUserId);
  assertSpacePermission(
    actor.role,
    'space.members.remove',
    undefined,
    'Only the Space owner, admins, or moderators can view blocked users.',
  );

  const res = await db.query<{
    id: string;
    space_id: string;
    user_id: string;
    public_profile_id: string | null;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
    role: SpaceRole;
    ban_is_permanent: boolean;
    ban_expires_at: Date | null;
    ban_reason: string | null;
    banned_at: Date | null;
    banned_by: string | null;
    banned_by_name: string | null;
  }>(
    `SELECT sm.id, sm.space_id, sm.user_id, u.public_profile_id,
            u.username, COALESCE(up.display_name, u.username, 'User') AS display_name, up.avatar_id,
            sm.role, sm.ban_is_permanent, sm.ban_expires_at, sm.ban_reason, sm.banned_at, sm.banned_by,
            COALESCE(ap.display_name, au.username) AS banned_by_name
     FROM space_members sm
     JOIN users u ON u.id = sm.user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     LEFT JOIN users au ON au.id = sm.banned_by
     LEFT JOIN user_profiles ap ON ap.user_id = au.id
     WHERE sm.space_id = $1
       AND sm.status = 'BANNED'
       AND (
         sm.ban_is_permanent = TRUE
         OR sm.ban_expires_at IS NULL
         OR sm.ban_expires_at > now()
       )
     ORDER BY COALESCE(sm.banned_at, sm.updated_at) DESC`,
    [spaceId],
  );

  return {
    bannedMembers: res.rows.map((r) => ({
      id: r.id,
      spaceId: r.space_id,
      userId: r.user_id,
      ...(r.public_profile_id ? { publicProfileId: r.public_profile_id } : {}),
      username: r.username ?? '',
      displayName: r.display_name,
      avatarId: resolveAvatarId(r.avatar_id),
      previousRole: r.role,
      isPermanent: Boolean(r.ban_is_permanent || !r.ban_expires_at),
      banExpiresAt: r.ban_expires_at ? r.ban_expires_at.toISOString() : null,
      banReason: r.ban_reason ?? null,
      bannedAt: r.banned_at ? r.banned_at.toISOString() : null,
      bannedBy: r.banned_by ?? null,
      bannedByName: r.banned_by_name ?? null,
    })),
  };
}

export async function unbanSpaceMember(
  pool: Pool,
  input: { spaceId: string; actorUserId: string; targetUserId: string },
): Promise<{ unbannedUserId: string; spaceVersion: number }> {
  return withTransaction(pool, async (client) => {
    const actor = await getSpaceMembershipRow(client, input.spaceId, input.actorUserId);
    assertSpacePermission(
      actor.role,
      'space.members.remove',
      undefined,
      'Only authorized Space staff can unblock users.',
    );

    const targetRes = await client.query<{ id: string; role: SpaceRole; status: string }>(
      `SELECT id, role, status
       FROM space_members
       WHERE space_id = $1 AND user_id = $2
       ORDER BY (status = 'BANNED') DESC, updated_at DESC
       LIMIT 1`,
      [input.spaceId, input.targetUserId],
    );
    const target = targetRes.rows[0];
    if (!target || target.status !== 'BANNED') {
      throw new AppError(404, 'BAN_NOT_FOUND', 'This user is not currently blocked in the Space.');
    }

    assertCanRemoveSpaceMember({
      actorRole: actor.role,
      actorUserId: input.actorUserId,
      targetUserId: input.targetUserId,
      targetCurrentRole: target.role,
    });

    await client.query(
      `UPDATE space_members
       SET status = 'LEFT',
           ban_is_permanent = FALSE,
           ban_expires_at = NULL,
           ban_reason = NULL,
           banned_by = NULL,
           banned_at = NULL,
           updated_at = now()
       WHERE id = $1`,
      [target.id],
    );

    const version = await bumpSpaceVersionTx(client, input.spaceId);
    await recordModerationActionTx(client, {
      scopeType: 'SPACE',
      spaceId: input.spaceId,
      actorUserId: input.actorUserId,
      targetUserId: input.targetUserId,
      action: 'space_unban',
    });
    const eventId = await recordSpaceEventTx(client, {
      spaceId: input.spaceId,
      actorId: input.actorUserId,
      targetUserId: input.targetUserId,
      eventType: 'space.member.unbanned',
      spaceVersion: version,
      metadata: { userId: input.targetUserId },
    });
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SPACE',
      aggregateId: input.spaceId,
      spaceId: input.spaceId,
      eventType: 'ws.space.member.unbanned',
      targetUserId: input.targetUserId,
      payload: { eventId, actorId: input.actorUserId, version, userId: input.targetUserId },
    });

    return { unbannedUserId: input.targetUserId, spaceVersion: version };
  });
}

export async function transferSpaceOwnership(
  pool: Pool,
  input: { spaceId: string; actorUserId: string; targetUserId: string },
): Promise<SpaceDetail> {
  if (input.actorUserId === input.targetUserId) {
    throw new AppError(400, 'INVALID_ACTION', 'You already own this Space.');
  }

  await withTransaction(pool, async (client) => {
    const spaceRes = await client.query<{ id: string; owner_user_id: string; status: SpaceStatus }>(
      `SELECT id, owner_user_id, status FROM spaces WHERE id = $1 FOR UPDATE`,
      [input.spaceId],
    );
    const space = spaceRes.rows[0];
    if (!space) throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');
    if (space.status !== 'ACTIVE') {
      throw new AppError(409, 'SPACE_NOT_ACTIVE', 'Cannot transfer ownership of an inactive Space.');
    }

    const actor = await getSpaceMembershipRow(client, input.spaceId, input.actorUserId);
    assertSpacePermission(
      actor.role,
      'space.transfer_ownership',
      undefined,
      'Only the Space owner can transfer ownership.',
    );

    const target = await getSpaceMembershipRow(client, input.spaceId, input.targetUserId);
    if (!target.memberId || target.status !== 'ACTIVE') {
      throw new AppError(
        409,
        'TARGET_NOT_SPACE_MEMBER',
        'Target user must be an active member of this Space.',
      );
    }

    // Demote current OWNER -> ADMIN first so partial unique index `uq_space_members_one_owner` holds cleanly
    await client.query(
      `UPDATE space_members
       SET role = 'ADMIN', role_updated_at = now(), role_updated_by = $2, updated_at = now()
       WHERE id = $1`,
      [actor.memberId, input.actorUserId],
    );
    await client.query(
      `UPDATE space_members
       SET role = 'OWNER', role_updated_at = now(), role_updated_by = $2, updated_at = now()
       WHERE id = $1`,
      [target.memberId, input.actorUserId],
    );

    await client.query(
      `UPDATE spaces SET owner_user_id = $2, version = version + 1, updated_at = now() WHERE id = $1`,
      [input.spaceId, input.targetUserId],
    );

    // Sync Family table if Space is a Family
    await client.query(
      `UPDATE family_members fm
       SET role = 'ADMIN', updated_at = now()
       FROM families f
       WHERE f.space_id = $1 AND fm.family_id = f.id AND fm.user_id = $2 AND fm.status = 'ACTIVE'`,
      [input.spaceId, input.actorUserId],
    );
    await client.query(
      `UPDATE family_members fm
       SET role = 'OWNER', updated_at = now()
       FROM families f
       WHERE f.space_id = $1 AND fm.family_id = f.id AND fm.user_id = $2 AND fm.status = 'ACTIVE'`,
      [input.spaceId, input.targetUserId],
    );
    await client.query(
      `UPDATE families SET owner_user_id = $2, updated_at = now() WHERE space_id = $1`,
      [input.spaceId, input.targetUserId],
    );

    await recordSpaceEventTx(client, {
      spaceId: input.spaceId,
      actorId: input.actorUserId,
      targetUserId: input.targetUserId,
      eventType: 'space.updated',
      metadata: { ownershipTransferredTo: input.targetUserId },
    });
  });

  const detail = await getSpaceDetail(pool, input.spaceId, input.actorUserId);
  if (!detail) throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');
  return detail;
}

export async function createSpaceInvitation(
  pool: Pool,
  input: {
    spaceId: string;
    actorUserId: string;
    targetUserId?: string;
    proposedRole?: Exclude<SpaceRole, 'OWNER'>;
    message?: string;
    maxUses?: number;
    expiresInMinutes?: number;
  },
): Promise<{ invitation: SpaceInvitationItem; rawToken?: string }> {
  let createdId = '';
  let rawToken: string | undefined;

  try {
    await withTransaction(pool, async (client) => {
      const spaceRes = await client.query<{ id: string; status: SpaceStatus; name: string }>(
        `SELECT id, status, name FROM spaces WHERE id = $1 FOR UPDATE`,
        [input.spaceId],
      );
      const space = spaceRes.rows[0];
      if (!space) throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');
      if (space.status !== 'ACTIVE') {
        throw new AppError(409, 'SPACE_NOT_ACTIVE', 'Cannot invite to an inactive Space.');
      }

      const actor = await getSpaceMembershipRow(client, input.spaceId, input.actorUserId);
      assertSpacePermission(
        actor.role,
        'space.members.invite',
        undefined,
        'Only Space moderators, admins, or owner can send invitations.',
      );

      const proposedRole = input.proposedRole ?? 'MEMBER';
      if (proposedRole === 'MODERATOR') {
        throw new AppError(
          400,
          'LEGACY_ROLE_REMOVED',
          'The MODERATOR Space role is no longer supported; invite as ADMIN, MEMBER, or GUEST instead.',
        );
      }
      if (proposedRole === 'ADMIN' && actor.role !== 'OWNER') {
        throw new AppError(403, 'FORBIDDEN', 'Only the Space owner can invite users directly as ADMIN.');
      }

      if (input.targetUserId) {
        if (input.targetUserId === input.actorUserId) {
          throw new AppError(400, 'CANNOT_INVITE_SELF', 'Cannot invite yourself.');
        }
        const targetMember = await getSpaceMembershipRow(client, input.spaceId, input.targetUserId);
        if (targetMember.isBanned) {
          throw buildSpaceBanError(targetMember);
        }
        if (targetMember.status === 'ACTIVE') {
          throw new AppError(409, 'ALREADY_SPACE_MEMBER', 'This user is already a Space member.');
        }
        if (await hasBlockedRelationship(client, input.actorUserId, input.targetUserId)) {
          throw new AppError(403, 'USER_BLOCKED', 'Cannot invite a blocked user.');
        }
      }

      let tokenHash: string | null = null;
      if (!input.targetUserId) {
        rawToken = generateRawInviteToken();
        tokenHash = sha256Hex(rawToken);
      }

      const expiresMinutes = Math.min(Math.max(input.expiresInMinutes ?? 60 * 24 * 7, 5), 60 * 24 * 30);
      const res = await client.query<{ id: string }>(
        `INSERT INTO space_invitations (
           space_id, inviter_user_id, invitee_user_id, token_hash, proposed_role, message, max_uses, expires_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(mins => $8))
         RETURNING id`,
        [
          input.spaceId,
          input.actorUserId,
          input.targetUserId ?? null,
          tokenHash,
          proposedRole,
          input.message ?? null,
          input.targetUserId ? 1 : Math.min(Math.max(input.maxUses ?? 10, 1), 1000),
          expiresMinutes,
        ],
      );
      createdId = res.rows[0]!.id;

      if (input.targetUserId) {
        await client.query(
          `INSERT INTO notifications (user_id, type, title, body, target_route)
           VALUES ($1, 'space_invitation', $2, $3, $4)`,
          [
            input.targetUserId,
            'Space Invitation',
            `You were invited to join ${space.name}`,
            `/spaces/${input.spaceId}`,
          ],
        );
      }

      const eventId = await recordSpaceEventTx(client, {
        spaceId: input.spaceId,
        actorId: input.actorUserId,
        targetUserId: input.targetUserId ?? null,
        eventType: 'space.invitation.created',
        metadata: { invitationId: createdId, proposedRole },
      });
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SPACE',
        aggregateId: input.spaceId,
        spaceId: input.spaceId,
        eventType: 'ws.space.invitation.created',
        targetUserId: input.targetUserId ?? null,
        payload: {
          eventId,
          actorId: input.actorUserId,
          invitationId: createdId,
          inviteeUserId: input.targetUserId ?? null,
          proposedRole,
        },
      });
    });
  } catch (error) {
    mapPgError(error, {
      uq_space_invitations_pending_user: {
        code: 'INVITATION_ALREADY_PENDING',
        message: 'A pending invitation already exists for this user.',
      },
    });
  }

  const list = await listSpaceInvitations(pool, input.spaceId, input.actorUserId);
  const found = list.find((item) => item.id === createdId);
  if (!found) throw new AppError(500, 'INTERNAL_ERROR', 'Created invitation could not be loaded.');
  return { invitation: found, ...(rawToken ? { rawToken } : {}) };
}

export async function listSpaceInvitations(
  db: SqlExecutor,
  spaceId: string,
  viewerUserId: string,
): Promise<SpaceInvitationItem[]> {
  const member = await getSpaceMembershipRow(db, spaceId, viewerUserId);
  assertSpacePermission(
    member.role,
    'space.members.invite',
    undefined,
    'Only authorized Space staff can inspect Space invitations.',
  );

  const res = await db.query<{
    id: string;
    space_id: string;
    space_name: string;
    space_type: SpaceType;
    inviter_id: string;
    inviter_username: string | null;
    inviter_display_name: string;
    inviter_avatar_id: string | null;
    invitee_user_id: string | null;
    proposed_role: Exclude<SpaceRole, 'OWNER'>;
    message: string | null;
    status: SpaceInvitationItem['status'];
    max_uses: number;
    used_count: number;
    expires_at: Date;
    created_at: Date;
  }>(
    `SELECT si.id, si.space_id, s.name AS space_name, s.space_type,
            si.inviter_user_id AS inviter_id,
            iu.username AS inviter_username,
            COALESCE(iup.display_name, iu.username, 'User') AS inviter_display_name,
            iup.avatar_id AS inviter_avatar_id,
            si.invitee_user_id, si.proposed_role, si.message, si.status,
            si.max_uses, si.used_count, si.expires_at, si.created_at
     FROM space_invitations si
     JOIN spaces s ON s.id = si.space_id
     JOIN users iu ON iu.id = si.inviter_user_id
     LEFT JOIN user_profiles iup ON iup.user_id = iu.id
     WHERE si.space_id = $1
     ORDER BY si.created_at DESC`,
    [spaceId],
  );

  return res.rows.map((r) => ({
    id: r.id,
    spaceId: r.space_id,
    spaceName: r.space_name,
    spaceType: r.space_type,
    inviter: {
      id: r.inviter_id,
      username: r.inviter_username ?? '',
      displayName: r.inviter_display_name,
      avatarId: resolveAvatarId(r.inviter_avatar_id),
    },
    inviteeUserId: r.invitee_user_id,
    proposedRole: r.proposed_role,
    message: r.message,
    status: r.status,
    maxUses: r.max_uses,
    usedCount: r.used_count,
    expiresAt: r.expires_at.toISOString(),
    createdAt: r.created_at.toISOString(),
  }));
}

export async function listUserSpaceInvitations(
  db: SqlExecutor,
  userId: string,
): Promise<SpaceInvitationItem[]> {
  const res = await db.query<{
    id: string;
    space_id: string;
    space_name: string;
    space_type: SpaceType;
    inviter_id: string;
    inviter_username: string | null;
    inviter_display_name: string;
    inviter_avatar_id: string | null;
    invitee_user_id: string | null;
    proposed_role: Exclude<SpaceRole, 'OWNER'>;
    message: string | null;
    status: SpaceInvitationItem['status'];
    max_uses: number;
    used_count: number;
    expires_at: Date;
    created_at: Date;
  }>(
    `SELECT si.id, si.space_id, s.name AS space_name, s.space_type,
            si.inviter_user_id AS inviter_id,
            iu.username AS inviter_username,
            COALESCE(iup.display_name, iu.username, 'User') AS inviter_display_name,
            iup.avatar_id AS inviter_avatar_id,
            si.invitee_user_id, si.proposed_role, si.message, si.status,
            si.max_uses, si.used_count, si.expires_at, si.created_at
     FROM space_invitations si
     JOIN spaces s ON s.id = si.space_id
     JOIN users iu ON iu.id = si.inviter_user_id
     LEFT JOIN user_profiles iup ON iup.user_id = iu.id
     WHERE si.invitee_user_id = $1
       AND si.status = 'PENDING'
       AND si.expires_at > now()
       AND s.status = 'ACTIVE'
       AND NOT EXISTS (
         SELECT 1 FROM space_members ban_sm
         WHERE ban_sm.space_id = si.space_id
           AND ban_sm.user_id = $1
           AND ban_sm.status = 'BANNED'
           AND (
             ban_sm.ban_is_permanent = TRUE
             OR ban_sm.ban_expires_at IS NULL
             OR ban_sm.ban_expires_at > now()
           )
       )
     ORDER BY si.created_at DESC`,
    [userId],
  );

  return res.rows.map((r) => ({
    id: r.id,
    spaceId: r.space_id,
    spaceName: r.space_name,
    spaceType: r.space_type,
    inviter: {
      id: r.inviter_id,
      username: r.inviter_username ?? '',
      displayName: r.inviter_display_name,
      avatarId: resolveAvatarId(r.inviter_avatar_id),
    },
    inviteeUserId: r.invitee_user_id,
    proposedRole: r.proposed_role,
    message: r.message,
    status: r.status,
    maxUses: r.max_uses,
    usedCount: r.used_count,
    expiresAt: r.expires_at.toISOString(),
    createdAt: r.created_at.toISOString(),
  }));
}

export async function respondToSpaceInvitation(
  pool: Pool,
  input: { invitationId: string; actorUserId: string; accept: boolean },
): Promise<{ spaceId: string; status: 'ACCEPTED' | 'REJECTED'; role: SpaceRole | null }> {
  return withTransaction(pool, async (client) => {
    const invRes = await client.query<{
      id: string;
      space_id: string;
      invitee_user_id: string | null;
      proposed_role: Exclude<SpaceRole, 'OWNER'>;
      status: string;
      expires_at: Date;
    }>(
      `SELECT id, space_id, invitee_user_id, proposed_role, status, expires_at
       FROM space_invitations
       WHERE id = $1
       FOR UPDATE`,
      [input.invitationId],
    );
    const inv = invRes.rows[0];
    if (!inv) {
      throw new AppError(404, 'INVITATION_NOT_FOUND', 'Space invitation not found.');
    }
    if (inv.invitee_user_id !== input.actorUserId) {
      throw new AppError(403, 'FORBIDDEN', 'This invitation is addressed to another user.');
    }
    if (inv.status !== 'PENDING') {
      throw new AppError(409, 'INVITATION_ALREADY_RESOLVED', 'This invitation has already been resolved.');
    }
    if (inv.expires_at.getTime() <= Date.now()) {
      await client.query(
        `UPDATE space_invitations SET status = 'EXPIRED', updated_at = now() WHERE id = $1`,
        [inv.id],
      );
      throw new AppError(410, 'INVITATION_EXPIRED', 'This Space invitation has expired.');
    }

    if (!input.accept) {
      await client.query(
        `UPDATE space_invitations SET status = 'REJECTED', responded_at = now(), updated_at = now() WHERE id = $1`,
        [inv.id],
      );
      return { spaceId: inv.space_id, status: 'REJECTED' as const, role: null };
    }

    const existing = await getSpaceMembershipRow(client, inv.space_id, input.actorUserId);
    assertNotSpaceBanned(existing);
    if (!existing.memberId) {
      await client.query(
        `INSERT INTO space_members (space_id, user_id, role, status) VALUES ($1, $2, $3, 'ACTIVE')`,
        [inv.space_id, input.actorUserId, inv.proposed_role],
      );
    } else if (existing.status !== 'ACTIVE') {
      await client.query(
        `UPDATE space_members
         SET status = 'ACTIVE',
             role = $2,
             joined_at = now(),
             left_at = NULL,
             ban_is_permanent = FALSE,
             ban_expires_at = NULL,
             ban_reason = NULL,
             banned_by = NULL,
             banned_at = NULL,
             updated_at = now()
         WHERE id = $1`,
        [existing.memberId, inv.proposed_role],
      );
    }

    // Sync Family table if Family Space
    const famRole = inv.proposed_role === 'GUEST' ? 'MEMBER' : inv.proposed_role;
    await client.query(
      `INSERT INTO family_members (family_id, user_id, role, status)
       SELECT f.id, $2, $3, 'ACTIVE' FROM families f WHERE f.space_id = $1
       ON CONFLICT (family_id, user_id) WHERE status = 'ACTIVE' DO NOTHING`,
      [inv.space_id, input.actorUserId, famRole],
    );

    await client.query(
      `UPDATE space_invitations
       SET status = 'ACCEPTED', used_count = used_count + 1, responded_at = now(), updated_at = now()
       WHERE id = $1`,
      [inv.id],
    );

    await syncSpaceMemberCountTx(client, inv.space_id);
    const version = await bumpSpaceVersionTx(client, inv.space_id);
    const eventId = await recordSpaceEventTx(client, {
      spaceId: inv.space_id,
      actorId: input.actorUserId,
      targetUserId: input.actorUserId,
      eventType: 'space.invitation.accepted',
      spaceVersion: version,
      metadata: { invitationId: inv.id, role: existing.role ?? inv.proposed_role },
    });
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SPACE',
      aggregateId: inv.space_id,
      spaceId: inv.space_id,
      eventType: 'ws.space.invitation.accepted',
      targetUserId: input.actorUserId,
      payload: {
        eventId,
        actorId: input.actorUserId,
        version,
        invitationId: inv.id,
        userId: input.actorUserId,
        role: existing.role ?? inv.proposed_role,
      },
    });

    return {
      spaceId: inv.space_id,
      status: 'ACCEPTED' as const,
      role: existing.role ?? inv.proposed_role,
    };
  });
}

export async function cancelOrRevokeInvitation(
  pool: Pool,
  invitationId: string,
  actorUserId: string,
): Promise<void> {
  await withTransaction(pool, async (client) => {
    const res = await client.query<{
      id: string;
      space_id: string;
      inviter_user_id: string;
      invitee_user_id: string | null;
      status: string;
    }>(
      `SELECT id, space_id, inviter_user_id, invitee_user_id, status
       FROM space_invitations WHERE id = $1 FOR UPDATE`,
      [invitationId],
    );
    const inv = res.rows[0];
    if (!inv) {
      throw new AppError(404, 'INVITATION_NOT_FOUND', 'Invitation not found.');
    }
    const actor = await getSpaceMembershipRow(client, inv.space_id, actorUserId);
    const canManage =
      inv.inviter_user_id === actorUserId ||
      inv.invitee_user_id === actorUserId ||
      actor.role === 'OWNER' ||
      actor.role === 'ADMIN' ||
      actor.role === 'MODERATOR';
    if (!canManage) {
      throw new AppError(403, 'FORBIDDEN', 'You cannot revoke or delete this invitation.');
    }

    await client.query(
      `UPDATE space_invitations
       SET status = 'REVOKED', revoked_at = now(), updated_at = now()
       WHERE id = $1`,
      [inv.id],
    );
  });
}

export async function createSpaceJoinRequest(
  pool: Pool,
  spaceId: string,
  userId: string,
  message?: string,
): Promise<SpaceJoinRequestItem> {
  let reqId = '';
  try {
    await withTransaction(pool, async (client) => {
      const spaceRes = await client.query<{ id: string; status: SpaceStatus; owner_user_id: string }>(
        `SELECT id, status, owner_user_id FROM spaces WHERE id = $1 FOR UPDATE`,
        [spaceId],
      );
      const space = spaceRes.rows[0];
      if (!space) throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');
      if (space.status !== 'ACTIVE') {
        throw new AppError(409, 'SPACE_NOT_ACTIVE', 'This Space is not accepting join requests.');
      }
      if (await hasBlockedRelationship(client, userId, space.owner_user_id)) {
        throw new AppError(403, 'SPACE_BLOCKED', 'You cannot request to join this Space.');
      }

      const joinReqMember = await getSpaceMembershipRow(client, spaceId, userId);
      assertNotSpaceBanned(joinReqMember);
      if (joinReqMember.status === 'ACTIVE') {
        throw new AppError(409, 'ALREADY_SPACE_MEMBER', 'You are already a member of this Space.');
      }

      const res = await client.query<{ id: string }>(
        `INSERT INTO space_join_requests (space_id, user_id, message, status)
         VALUES ($1, $2, $3, 'PENDING')
         RETURNING id`,
        [spaceId, userId, message ?? null],
      );
      reqId = res.rows[0]!.id;

      const eventId = await recordSpaceEventTx(client, {
        spaceId,
        actorId: userId,
        targetUserId: userId,
        eventType: 'space.join_request.created',
        metadata: { requestId: reqId },
      });
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SPACE',
        aggregateId: spaceId,
        spaceId,
        eventType: 'ws.space.join_request.created',
        targetUserId: userId,
        payload: { eventId, actorId: userId, requestId: reqId, userId },
      });
    });
  } catch (error) {
    mapPgError(error, {
      uq_space_join_requests_pending: {
        code: 'JOIN_REQUEST_ALREADY_PENDING',
        message: 'You already have a pending request to join this Space.',
      },
    });
  }

  const rowRes = await pool.query<{
    id: string;
    space_id: string;
    user_id: string;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
    message: string | null;
    status: SpaceJoinRequestItem['status'];
    reviewed_by: string | null;
    rejection_reason: string | null;
    reviewed_at: Date | null;
    created_at: Date;
  }>(
    `SELECT jr.id, jr.space_id, jr.user_id, u.username,
            COALESCE(up.display_name, u.username, 'User') AS display_name,
            up.avatar_id, jr.message, jr.status, jr.reviewed_by, jr.rejection_reason,
            jr.reviewed_at, jr.created_at
     FROM space_join_requests jr
     JOIN users u ON u.id = jr.user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     WHERE jr.id = $1`,
    [reqId],
  );
  const r = rowRes.rows[0]!;
  return {
    id: r.id,
    spaceId: r.space_id,
    user: {
      id: r.user_id,
      username: r.username ?? '',
      displayName: r.display_name,
      avatarId: resolveAvatarId(r.avatar_id),
    },
    message: r.message,
    status: r.status,
    reviewedBy: r.reviewed_by,
    rejectionReason: r.rejection_reason,
    reviewedAt: r.reviewed_at ? r.reviewed_at.toISOString() : null,
    createdAt: r.created_at.toISOString(),
  };
}

export async function listSpaceJoinRequests(
  db: SqlExecutor,
  spaceId: string,
  reviewerUserId: string,
): Promise<SpaceJoinRequestItem[]> {
  const actor = await getSpaceMembershipRow(db, spaceId, reviewerUserId);
  assertSpacePermission(
    actor.role,
    'space.members.approve_requests',
    undefined,
    'Only Space moderators, admins, or owner can view join requests.',
  );

  const res = await db.query<{
    id: string;
    space_id: string;
    user_id: string;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
    message: string | null;
    status: SpaceJoinRequestItem['status'];
    reviewed_by: string | null;
    rejection_reason: string | null;
    reviewed_at: Date | null;
    created_at: Date;
  }>(
    `SELECT jr.id, jr.space_id, jr.user_id, u.username,
            COALESCE(up.display_name, u.username, 'User') AS display_name,
            up.avatar_id, jr.message, jr.status, jr.reviewed_by, jr.rejection_reason,
            jr.reviewed_at, jr.created_at
     FROM space_join_requests jr
     JOIN users u ON u.id = jr.user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     WHERE jr.space_id = $1 AND jr.status = 'PENDING'
     ORDER BY jr.created_at ASC`,
    [spaceId],
  );

  return res.rows.map((r) => ({
    id: r.id,
    spaceId: r.space_id,
    user: {
      id: r.user_id,
      username: r.username ?? '',
      displayName: r.display_name,
      avatarId: resolveAvatarId(r.avatar_id),
    },
    message: r.message,
    status: r.status,
    reviewedBy: r.reviewed_by,
    rejectionReason: r.rejection_reason,
    reviewedAt: r.reviewed_at ? r.reviewed_at.toISOString() : null,
    createdAt: r.created_at.toISOString(),
  }));
}

export async function reviewSpaceJoinRequest(
  pool: Pool,
  input: { requestId: string; reviewerUserId: string; approve: boolean; reason?: string },
): Promise<{ requestId: string; spaceId: string; userId: string; status: 'APPROVED' | 'REJECTED' }> {
  return withTransaction(pool, async (client) => {
    const reqRes = await client.query<{
      id: string;
      space_id: string;
      user_id: string;
      status: string;
    }>(
      `SELECT id, space_id, user_id, status
       FROM space_join_requests
       WHERE id = $1
       FOR UPDATE`,
      [input.requestId],
    );
    const req = reqRes.rows[0];
    if (!req) throw new AppError(404, 'JOIN_REQUEST_NOT_FOUND', 'Join request not found.');

    const actor = await getSpaceMembershipRow(client, req.space_id, input.reviewerUserId);
    assertSpacePermission(
      actor.role,
      'space.members.approve_requests',
      undefined,
      'Only authorized Space staff can review join requests.',
    );

    if (req.status !== 'PENDING') {
      throw new AppError(409, 'JOIN_REQUEST_ALREADY_RESOLVED', 'Join request has already been processed.');
    }

    if (!input.approve) {
      await client.query(
        `UPDATE space_join_requests
         SET status = 'REJECTED', reviewed_by = $2, rejection_reason = $3, reviewed_at = now(), updated_at = now()
         WHERE id = $1`,
        [req.id, input.reviewerUserId, input.reason ?? null],
      );
      const eventId = await recordSpaceEventTx(client, {
        spaceId: req.space_id,
        actorId: input.reviewerUserId,
        targetUserId: req.user_id,
        eventType: 'space.join_request.rejected',
        metadata: { requestId: req.id },
      });
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SPACE',
        aggregateId: req.space_id,
        spaceId: req.space_id,
        eventType: 'ws.space.join_request.rejected',
        targetUserId: req.user_id,
        payload: { eventId, actorId: input.reviewerUserId, requestId: req.id, userId: req.user_id },
      });
      return { requestId: req.id, spaceId: req.space_id, userId: req.user_id, status: 'REJECTED' as const };
    }

    const existing = await getSpaceMembershipRow(client, req.space_id, req.user_id);
    if (existing.isBanned) {
      throw buildSpaceBanError(existing);
    }
    if (!existing.memberId) {
      await client.query(
        `INSERT INTO space_members (space_id, user_id, role, status, invited_by)
         VALUES ($1, $2, 'MEMBER', 'ACTIVE', $3)`,
        [req.space_id, req.user_id, input.reviewerUserId],
      );
    } else if (existing.status !== 'ACTIVE') {
      await client.query(
        `UPDATE space_members
         SET status = 'ACTIVE',
             role = 'MEMBER',
             joined_at = now(),
             left_at = NULL,
             ban_is_permanent = FALSE,
             ban_expires_at = NULL,
             ban_reason = NULL,
             banned_by = NULL,
             banned_at = NULL,
             updated_at = now()
         WHERE id = $1`,
        [existing.memberId],
      );
    }

    // Keep Family Table synced if Space is a Family
    await client.query(
      `INSERT INTO family_members (family_id, user_id, role, status)
       SELECT f.id, $2, 'MEMBER', 'ACTIVE' FROM families f WHERE f.space_id = $1
       ON CONFLICT (family_id, user_id) WHERE status = 'ACTIVE' DO NOTHING`,
      [req.space_id, req.user_id],
    );

    await client.query(
      `UPDATE space_join_requests
       SET status = 'APPROVED', reviewed_by = $2, reviewed_at = now(), updated_at = now()
       WHERE id = $1`,
      [req.id, input.reviewerUserId],
    );

    await syncSpaceMemberCountTx(client, req.space_id);
    const version = await bumpSpaceVersionTx(client, req.space_id);
    const eventId = await recordSpaceEventTx(client, {
      spaceId: req.space_id,
      actorId: input.reviewerUserId,
      targetUserId: req.user_id,
      eventType: 'space.join_request.approved',
      spaceVersion: version,
      metadata: { requestId: req.id, userId: req.user_id },
    });
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SPACE',
      aggregateId: req.space_id,
      spaceId: req.space_id,
      eventType: 'ws.space.join_request.approved',
      targetUserId: req.user_id,
      payload: {
        eventId,
        actorId: input.reviewerUserId,
        version,
        requestId: req.id,
        userId: req.user_id,
      },
    });
    return { requestId: req.id, spaceId: req.space_id, userId: req.user_id, status: 'APPROVED' as const };
  });
}

export async function listSpaceActivity(
  db: SqlExecutor,
  spaceId: string,
  viewerUserId: string,
  options: { cursor?: string; limit?: number } = {},
) {
  const detail = await getSpaceDetail(db, spaceId, viewerUserId);
  if (!detail) throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');

  const limit = clampPageLimit(options.limit, 20, 50);
  const cursor = decodeCursor(options.cursor);
  const params: unknown[] = [spaceId, limit + 1];
  let cursorSql = '';
  if (cursor) {
    params.push(new Date(cursor.ts), cursor.id);
    cursorSql = `AND (se.created_at, se.id) < ($3::timestamptz, $4::uuid)`;
  }

  const res = await db.query<{
    id: string;
    space_id: string;
    actor_id: string | null;
    target_user_id: string | null;
    event_type: string;
    space_version: string | number | null;
    metadata: Record<string, unknown>;
    created_at: Date;
    actor_username: string | null;
    actor_display_name: string | null;
    actor_avatar_id: string | null;
  }>(
    `SELECT se.id, se.space_id, se.actor_id, se.target_user_id, se.event_type,
            se.space_version, se.metadata, se.created_at,
            u.username AS actor_username, up.display_name AS actor_display_name, up.avatar_id AS actor_avatar_id
     FROM space_events se
     LEFT JOIN users u ON u.id = se.actor_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     WHERE se.space_id = $1 ${cursorSql}
     ORDER BY se.created_at DESC, se.id DESC
     LIMIT $2`,
    params,
  );

  const hasMore = res.rows.length > limit;
  const rows = hasMore ? res.rows.slice(0, limit) : res.rows;
  const events = rows.map((r) => ({
    id: r.id,
    spaceId: r.space_id,
    eventType: r.event_type,
    spaceVersion: r.space_version ? Number(r.space_version) : null,
    actor: r.actor_id
      ? {
        id: r.actor_id,
        username: r.actor_username ?? '',
        displayName: r.actor_display_name ?? r.actor_username ?? 'User',
        avatarId: resolveAvatarId(r.actor_avatar_id),
      }
      : null,
    targetUserId: r.target_user_id,
    metadata: r.metadata,
    createdAt: r.created_at.toISOString(),
  }));

  const last = rows[rows.length - 1];
  return {
    events,
    nextCursor: hasMore && last ? encodeCursor({ ts: last.created_at.toISOString(), id: last.id }) : null,
  };
}

export async function listSpacesForDiscovery(
  db: SqlExecutor,
  viewerUserId: string,
  options: {
    category?: string;
    spaceType?: SpaceType | 'ALL';
    q?: string;
    hasActiveSession?: boolean;
    sort?: 'active' | 'trending' | 'recommended' | 'recent';
    mineOnly?: boolean;
    cursor?: string;
    limit?: number;
  } = {},
): Promise<{ spaces: SpaceSummary[]; nextCursor: string | null }> {
  const limit = clampPageLimit(options.limit, 15, 30);
  const cursor = decodeCursor(options.cursor);
  const params: unknown[] = [viewerUserId, limit + 1];
  const conditions: string[] = [
    `s.status = 'ACTIVE'`,
    `u.status = 'active'`,
    `NOT EXISTS (
       SELECT 1 FROM user_blocks ub
       WHERE (ub.blocker_user_id = $1 AND ub.blocked_user_id = s.owner_user_id)
          OR (ub.blocker_user_id = s.owner_user_id AND ub.blocked_user_id = $1)
     )`,
    `NOT EXISTS (
       SELECT 1 FROM space_members ban_sm
       WHERE ban_sm.space_id = s.id AND ban_sm.user_id = $1 AND ban_sm.status = 'BANNED'
         AND (ban_sm.ban_expires_at IS NULL OR ban_sm.ban_expires_at > now())
     )`,
  ];

  if (options.mineOnly) {
    conditions.push(`sm.id IS NOT NULL`);
  } else {
    conditions.push(`s.visibility = 'PUBLIC'`);
    conditions.push(`COALESCE((s.settings->>'discoverable')::boolean, TRUE) = TRUE`);
  }

  if (options.category && options.category !== 'all') {
    params.push(options.category.trim().toLowerCase());
    conditions.push(`s.category = $${params.length}`);
  }
  if (options.spaceType && options.spaceType !== 'ALL') {
    params.push(options.spaceType);
    conditions.push(`s.space_type = $${params.length}`);
  }
  if (options.q?.trim()) {
    params.push(`%${escapeLikePattern(options.q.trim())}%`);
    conditions.push(`(s.name ILIKE $${params.length} ESCAPE '\\' OR COALESCE(s.description, '') ILIKE $${params.length} ESCAPE '\\')`);
  }
  if (options.hasActiveSession) {
    conditions.push(`vs.id IS NOT NULL`);
  }
  if (cursor) {
    params.push(new Date(cursor.ts), cursor.id);
    conditions.push(`(s.updated_at, s.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
  }

  const orderBy =
    options.sort === 'trending' || options.sort === 'active'
      ? `COALESCE(vs.participant_count, 0) DESC, (vs.id IS NOT NULL) DESC, s.member_count DESC, s.updated_at DESC, s.id DESC`
      : options.sort === 'recommended'
        ? `(CASE WHEN EXISTS (
             SELECT 1 FROM friendships fr
             JOIN space_members fsm ON fsm.space_id = s.id AND fsm.status = 'ACTIVE'
             WHERE (fr.user_low_id = $1 AND fr.user_high_id = fsm.user_id)
                OR (fr.user_high_id = $1 AND fr.user_low_id = fsm.user_id)
           ) THEN 1 ELSE 0 END) DESC, COALESCE(vs.participant_count, 0) DESC, s.member_count DESC, s.updated_at DESC, s.id DESC`
        : `s.updated_at DESC, s.id DESC`;

  const res = await db.query<SpaceRow>(
    `SELECT
       s.id, s.public_space_id, s.legacy_room_id, s.name, s.description, s.category, s.language,
       s.cover_image_id, s.cover_image_url, s.background_code, s.space_type, s.visibility, s.status,
       s.owner_user_id,
       u.public_profile_id AS owner_public_profile_id,
       u.username AS owner_username,
       COALESCE(up.display_name, u.username, 'User') AS owner_display_name,
       up.avatar_id AS owner_avatar_id,
       s.allow_multiple_active_sessions,
       s.default_max_speakers, s.default_max_participants, s.default_host_leave_policy,
       s.settings, s.member_count,
       (SELECT COUNT(*)::INT FROM space_followers sf WHERE sf.space_id = s.id) AS follower_count,
       EXISTS (SELECT 1 FROM space_followers sf WHERE sf.space_id = s.id AND sf.user_id = $1) AS is_following,
       s.xp_total, s.level, s.version, s.created_at, s.updated_at,
       vs.id AS active_session_id,
       COALESCE(vs.participant_count, 0) AS active_session_participant_count,
       sm.role AS my_role,
       f.id AS family_id
     FROM spaces s
     JOIN users u ON u.id = s.owner_user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     LEFT JOIN space_members sm ON sm.space_id = s.id AND sm.user_id = $1 AND sm.status = 'ACTIVE'
     LEFT JOIN families f ON f.space_id = s.id
     LEFT JOIN LATERAL (
       SELECT vs_inner.id, vs_inner.participant_count
       FROM voice_sessions vs_inner
       WHERE vs_inner.space_id = s.id
         AND vs_inner.status = 'LIVE'
         AND EXISTS (
           SELECT 1 FROM session_participants manager
           LEFT JOIN space_members manager_member ON manager_member.space_id = manager.space_id
             AND manager_member.user_id = manager.user_id AND manager_member.status = 'ACTIVE'
           WHERE manager.session_id = vs_inner.id AND manager.left_at IS NULL
             AND manager.status IN ('JOINED', 'DISCONNECTED')
             AND ((manager.status = 'JOINED' AND manager.last_seen_at > now() - interval '90 seconds')
               OR (manager.status = 'DISCONNECTED' AND manager.reconnect_grace_expires_at > now()))
             AND (manager.user_id = s.owner_user_id OR manager_member.role = 'ADMIN')
         )
       ORDER BY vs_inner.created_at DESC
       LIMIT 1
     ) vs ON TRUE
     WHERE ${conditions.join(' AND ')}
     ORDER BY ${orderBy}
     LIMIT $2`,
    params,
  );

  const hasMore = res.rows.length > limit;
  const rows = hasMore ? res.rows.slice(0, limit) : res.rows;
  const last = rows[rows.length - 1];
  return {
    spaces: rows.map(toSpaceSummary),
    nextCursor:
      hasMore && last ? encodeCursor({ ts: last.updated_at.toISOString(), id: last.id }) : null,
  };
}

/**
 * Independent permanent Space Following (`space_followers`).
 * Does NOT grant Space membership roles, bypass private approval, or join voice sessions.
 */
export async function followSpaceTx(
  pool: Pool,
  spaceId: string,
  userId: string,
): Promise<{ spaceId: string; followerCount: number; isFollowing: boolean; activeSessionId: string | null }> {
  return withTransaction(pool, async (client) => {
    const spRes = await client.query<{
      id: string;
      status: SpaceStatus;
      visibility: SpaceVisibility;
      owner_user_id: string;
    }>(
      `SELECT id, status, visibility, owner_user_id FROM spaces WHERE id = $1 FOR UPDATE`,
      [spaceId],
    );
    const sp = spRes.rows[0];
    if (!sp) throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');
    if (sp.status !== 'ACTIVE') {
      throw new AppError(409, 'SPACE_NOT_ACTIVE', 'This Space is currently inactive.');
    }

    const userRes = await client.query<{ status: string }>(`SELECT status FROM users WHERE id = $1`, [userId]);
    if (!userRes.rows[0] || userRes.rows[0].status !== 'active') {
      throw new AppError(403, 'ACCOUNT_RESTRICTED', 'Your account cannot follow Spaces.');
    }
    if (await hasBlockedRelationship(client, userId, sp.owner_user_id)) {
      throw new AppError(403, 'SPACE_BLOCKED', 'You cannot follow this Space.');
    }

    const member = await getSpaceMembershipRow(client, spaceId, userId);
    assertNotSpaceBanned(member);
    if (sp.visibility !== 'PUBLIC' && !member.role) {
      const inv = await client.query<{ id: string }>(
        `SELECT id FROM space_invitations
         WHERE space_id = $1 AND invitee_user_id = $2 AND status = 'PENDING' AND expires_at > now() LIMIT 1`,
        [spaceId, userId],
      );
      if ((inv.rowCount ?? 0) === 0) {
        throw new AppError(403, 'PRIVATE_SPACE_FORBIDDEN', 'Only members or invitees can follow this private Space.');
      }
    }

    const ins = await client.query(
      `INSERT INTO space_followers (space_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [spaceId, userId],
    );

    const cntRes = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::INT AS cnt FROM space_followers WHERE space_id = $1`,
      [spaceId],
    );
    const followerCount = cntRes.rows[0]?.cnt ?? 0;

    const sessRes = await client.query<{ id: string }>(
      `SELECT id FROM voice_sessions
       WHERE space_id = $1 AND status IN ('CREATED', 'OPEN', 'LIVE', 'EMPTY', 'SUSPENDED')
       ORDER BY created_at DESC LIMIT 1`,
      [spaceId],
    );
    const activeSessionId = sessRes.rows[0]?.id ?? null;

    if ((ins.rowCount ?? 0) > 0) {
      const version = await bumpSpaceVersionTx(client, spaceId);
      const eventId = await recordSpaceEventTx(client, {
        spaceId,
        actorId: userId,
        targetUserId: userId,
        eventType: 'space.follow.updated',
        spaceVersion: version,
        metadata: { followerCount, isFollowing: true },
      });
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SPACE',
        aggregateId: spaceId,
        spaceId,
        sessionId: activeSessionId,
        eventType: 'ws.space.follow.updated',
        targetUserId: userId,
        payload: {
          eventId,
          actorId: userId,
          version,
          spaceId,
          userId,
          followerCount,
          isFollowing: true,
        },
      });
    }

    return { spaceId, followerCount, isFollowing: true, activeSessionId };
  });
}

export async function unfollowSpaceTx(
  pool: Pool,
  spaceId: string,
  userId: string,
): Promise<{ spaceId: string; followerCount: number; isFollowing: boolean; activeSessionId: string | null }> {
  return withTransaction(pool, async (client) => {
    const spRes = await client.query<{ id: string }>(
      `SELECT id FROM spaces WHERE id = $1 FOR UPDATE`,
      [spaceId],
    );
    if (!spRes.rows[0]) throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');

    const del = await client.query(
      `DELETE FROM space_followers WHERE space_id = $1 AND user_id = $2`,
      [spaceId, userId],
    );
    const cntRes = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::INT AS cnt FROM space_followers WHERE space_id = $1`,
      [spaceId],
    );
    const followerCount = cntRes.rows[0]?.cnt ?? 0;

    const sessRes = await client.query<{ id: string }>(
      `SELECT id FROM voice_sessions
       WHERE space_id = $1 AND status IN ('CREATED', 'OPEN', 'LIVE', 'EMPTY', 'SUSPENDED')
       ORDER BY created_at DESC LIMIT 1`,
      [spaceId],
    );
    const activeSessionId = sessRes.rows[0]?.id ?? null;

    if ((del.rowCount ?? 0) > 0) {
      const version = await bumpSpaceVersionTx(client, spaceId);
      const eventId = await recordSpaceEventTx(client, {
        spaceId,
        actorId: userId,
        targetUserId: userId,
        eventType: 'space.follow.updated',
        spaceVersion: version,
        metadata: { followerCount, isFollowing: false },
      });
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SPACE',
        aggregateId: spaceId,
        spaceId,
        sessionId: activeSessionId,
        eventType: 'ws.space.follow.updated',
        targetUserId: userId,
        payload: {
          eventId,
          actorId: userId,
          version,
          spaceId,
          userId,
          followerCount,
          isFollowing: false,
        },
      });
    }

    return { spaceId, followerCount, isFollowing: false, activeSessionId };
  });
}

export async function listSpaceFollowers(
  db: SqlExecutor,
  spaceId: string,
  viewerUserId: string,
  options: { cursor?: string; limit?: number } = {},
): Promise<{
  followers: Array<{
    id: string;
    userId: string;
    publicProfileId?: string;
    username: string;
    displayName: string;
    avatarId: string;
    level: number;
    followedAt: string;
  }>;
  nextCursor: string | null;
}> {
  const detail = await getSpaceDetail(db, spaceId, viewerUserId);
  if (!detail) throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');

  const limit = clampPageLimit(options.limit, 25, 50);
  const cursor = decodeCursor(options.cursor);
  const params: unknown[] = [detail.id, limit + 1];
  let cursorSql = '';
  if (cursor) {
    params.push(new Date(cursor.ts), cursor.id);
    cursorSql = `AND (sf.created_at, sf.user_id) < ($3::timestamptz, $4::uuid)`;
  }

  const res = await db.query<{
    user_id: string;
    public_profile_id: string | null;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
    xp_level: number;
    created_at: Date;
  }>(
    `SELECT sf.user_id, u.public_profile_id, u.username,
            COALESCE(up.display_name, u.username, 'User') AS display_name,
            up.avatar_id, COALESCE(u.xp_level, 1) AS xp_level, sf.created_at
     FROM space_followers sf
     JOIN users u ON u.id = sf.user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     WHERE sf.space_id = $1 AND u.status = 'active' ${cursorSql}
     ORDER BY sf.created_at DESC, sf.user_id DESC
     LIMIT $2`,
    params,
  );

  const hasMore = res.rows.length > limit;
  const rows = hasMore ? res.rows.slice(0, limit) : res.rows;
  const last = rows[rows.length - 1];

  return {
    followers: rows.map((r) => ({
      id: r.user_id,
      userId: r.user_id,
      ...(r.public_profile_id ? { publicProfileId: r.public_profile_id } : {}),
      username: r.username ?? '',
      displayName: r.display_name,
      avatarId: resolveAvatarId(r.avatar_id),
      level: Number(r.xp_level ?? 1),
      followedAt: r.created_at.toISOString(),
    })),
    nextCursor: hasMore && last ? encodeCursor({ ts: last.created_at.toISOString(), id: last.user_id }) : null,
  };
}
