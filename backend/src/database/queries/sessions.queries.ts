import type { Pool, PoolClient } from 'pg';
import {
  type HostLeavePolicy,
  resolveAvatarId,
} from '../../types/contracts.js';
import { AppError, mapPgError } from '../../utils/errors.js';
import {
  type SqlExecutor,
  clampPageLimit,
  decodeCursor,
  encodeCursor,
  withTransaction,
} from '../connection/pool.js';
import {
  generateOpaqueParticipantIdentity,
} from './room-helpers.js';
import {
  assertNotSpaceBanned,
  blockUserFromSpaceTx,
  buildSpaceBanError,
  ensurePublicSpaceMemberOnSessionJoinTx,
  getSpaceMembershipRow,
} from './spaces.queries.js';
import {
  emitSessionSystemChatMessageTx,
  parseMessageMetadata,
  type SessionMentionItem,
} from './session-system-messages.js';
import {
  bumpSessionVersionTx,
  enqueueRoom2OutboxTx,
  recordModerationActionTx,
  recordSessionEventTx,
} from '../../modules/room2/outbox.service.js';
import {
  assertCanModerateSessionTarget,
  assertSessionPermission,
  assertSpacePermission,
  combineSpaceAndSessionPermissions,
  hasSessionPermission,
  logMicAuthDiag,
  resolveSessionLiveKitGrants,
} from '../../modules/room2/permissions.service.js';
import { syncSpeakerSegmentStateTx, recordVerifiedActivityEventTx } from '../../modules/tasks/tasks.queries.js';
import { recordCloseFriendSignalTx } from '../../modules/social/close-friends.service.js';
import {
  awardMicActivationAndNewTagBonusTx,
  awardVerifiedActiveMicTimeXpTx,
  reconcileListenerMilestonesTx,
} from '../../modules/xp/xp.service.js';
import type {
  CoHostPermissions,
  SessionConnectionState,
  SessionManagementRole,
  SessionParticipantItem,
  SessionParticipantStatus,
  SessionSeatItem,
  SessionSpeakerRequestItem,
  SessionStagePosition,
  SpaceRole,
  SpaceStatus,
  SpaceType,
  SpaceVisibility,
  VoiceSessionDetail,
  VoiceSessionRole,
  VoiceSessionStatus,
  VoiceSessionSummary,
} from '../../modules/room2/room2.types.js';
import {
  MAX_SESSION_HOSTS,
  SESSION_MAX_PARTICIPANTS,
  SESSION_MICROPHONE_SEAT_COUNT,
  unlockedSeatsForLevel,
} from '../../modules/room2/capacity.js';

export function hostDesignationForRole(role: VoiceSessionRole | SessionManagementRole | null | undefined): 'PRIMARY' | 'CO_HOST' | null {
  if (role === 'HOST') return 'PRIMARY';
  if (role === 'CO_HOST') return 'CO_HOST';
  return null;
}

export function toCompatSessionRole(
  managementRole: SessionManagementRole,
  stagePosition: SessionStagePosition,
): VoiceSessionRole {
  if (managementRole === 'HOST') return 'HOST';
  if (managementRole === 'CO_HOST') return 'CO_HOST';
  if (managementRole === 'MODERATOR') return 'MODERATOR';
  return stagePosition === 'SPEAKER' ? 'SPEAKER' : 'LISTENER';
}

async function fetchSeatOccupantProfileTx(
  client: PoolClient,
  input: {
    spaceId?: string;
    userId: string;
    role: VoiceSessionRole;
    managementRole: SessionManagementRole;
    stagePosition: SessionStagePosition;
    spaceRole?: SpaceRole | null;
    isMuted: boolean;
  },
): Promise<NonNullable<SessionSeatItem['occupant']>> {
  const userRes = await client.query<{
    public_profile_id: string | null;
    username: string | null;
    display_name: string | null;
    avatar_id: string | null;
    space_role: SpaceRole | null;
  }>(
    `SELECT u.public_profile_id, u.username, COALESCE(up.display_name, u.username) AS display_name, up.avatar_id,
            sm.role AS space_role
     FROM users u
     LEFT JOIN user_profiles up ON up.user_id = u.id
     LEFT JOIN space_members sm ON sm.space_id = $2 AND sm.user_id = u.id AND sm.status = 'ACTIVE'
     WHERE u.id = $1`,
    [input.userId, input.spaceId ?? null],
  );
  const u = userRes.rows[0];
  return {
    id: input.userId,
    ...(u?.public_profile_id ? { publicProfileId: u.public_profile_id } : {}),
    username: u?.username ?? '',
    displayName: u?.display_name ?? u?.username ?? 'Member',
    avatarId: resolveAvatarId(u?.avatar_id),
    role: input.role,
    managementRole: input.managementRole,
    stagePosition: input.stagePosition,
    spaceRole: input.spaceRole !== undefined ? input.spaceRole : (u?.space_role ?? null),
    hostDesignation: hostDesignationForRole(input.managementRole ?? input.role),
    isMuted: input.isMuted,
  };
}

export function parseCoHostPermissions(raw: unknown): CoHostPermissions {
  if (raw && typeof raw === 'object' && 'canClearChat' in raw) {
    return { canClearChat: Boolean((raw as { canClearChat?: unknown }).canClearChat) };
  }
  return { canClearChat: false };
}

const ACTIVE_SESSION_PREDICATE =
  `left_at IS NULL AND status IN ('PENDING', 'JOINED', 'DISCONNECTED')`;
const ACTIVE_SESSION_SP_PREDICATE =
  `sp.left_at IS NULL AND sp.status IN ('PENDING', 'JOINED', 'DISCONNECTED')`;
const ACTIVE_ROOM_SP_PREDICATE =
  `sp.left_at IS NULL AND (sp.status = 'JOINED' OR (sp.status = 'DISCONNECTED' AND sp.reconnect_grace_expires_at > now()))`;

async function hasActiveOwnerOrAdmin(db: SqlExecutor, sessionId: string): Promise<boolean> {
  const result = await db.query<{ present: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM session_participants manager
       JOIN spaces s ON s.id = manager.space_id
       LEFT JOIN space_members sm ON sm.space_id = manager.space_id
         AND sm.user_id = manager.user_id AND sm.status = 'ACTIVE'
       WHERE manager.session_id = $1 AND manager.left_at IS NULL
         AND manager.status IN ('JOINED', 'DISCONNECTED')
         AND ((manager.status = 'JOINED' AND manager.last_seen_at > now() - interval '90 seconds')
           OR (manager.status = 'DISCONNECTED' AND manager.reconnect_grace_expires_at > now()))
         AND (manager.user_id = s.owner_user_id OR sm.role = 'ADMIN')
     ) AS present`,
    [sessionId],
  );
  return Boolean(result.rows[0]?.present);
}

async function enqueueParticipantPermissionSyncTx(
  client: PoolClient,
  input: {
    sessionId: string;
    spaceId: string;
    livekitRoomName: string;
    userId: string;
    identity: string;
    role: VoiceSessionRole;
    managementRole: SessionManagementRole;
    stagePosition: SessionStagePosition;
  },
): Promise<void> {
  const member = await getSpaceMembershipRow(
    client,
    input.spaceId,
    input.userId,
  );

  // Public session guests are allowed.
  // Space-banned users are still rejected.
  if (member.isBanned) {
    throw new AppError(
      403,
      'SPACE_BANNED',
      'You are banned from this Space and cannot participate in its sessions.',
    );
  }

  await enqueueRoom2OutboxTx(client, {
    aggregateType: 'SESSION',
    aggregateId: input.sessionId,
    spaceId: input.spaceId,
    sessionId: input.sessionId,
    eventType: 'livekit.update_participant',
    targetUserId: input.userId,
    targetIdentity: input.identity,
    payload: {
      livekitRoomName: input.livekitRoomName,
      identity: input.identity,
      role: input.role,
      managementRole: input.managementRole,
      spaceRole: member.role ?? null,
      stagePosition: input.stagePosition,
    },
  });
}
const VALID_TRANSITIONS: Record<VoiceSessionStatus, readonly VoiceSessionStatus[]> = {
  CREATED: ['OPEN', 'LIVE', 'EMPTY', 'SUSPENDED', 'CLOSED'],
  OPEN: ['LIVE', 'EMPTY', 'SUSPENDED', 'CLOSED'],
  LIVE: ['OPEN', 'EMPTY', 'SUSPENDED', 'CLOSED'],
  EMPTY: ['OPEN', 'LIVE', 'SUSPENDED', 'CLOSED'],
  SUSPENDED: ['OPEN', 'LIVE', 'EMPTY', 'CLOSED'],
  CLOSED: [],
};

export function assertValidSessionTransition(from: VoiceSessionStatus, to: VoiceSessionStatus): void {
  if (from === to) return;
  if (!VALID_TRANSITIONS[from].includes(to)) {
    throw new AppError(409, 'INVALID_SESSION_TRANSITION', `Cannot transition session from ${from} to ${to}.`);
  }
}

interface SessionRow {
  id: string;
  space_id: string;
  public_space_id?: string | null;
  legacy_room_id: string | null;
  title: string | null;
  status: VoiceSessionStatus;
  livekit_room_name: string;
  host_user_id: string;
  started_by_user_id: string;
  max_speakers: number;
  max_participants: number;
  host_leave_policy: HostLeavePolicy;
  participant_count: number;
  background_code?: string;
  activity_type?: string;
  space_level?: number;
  chat_clear_version?: number;
  chat_cleared_at?: Date | null;
  version: string | number;
  started_at: Date | null;
  live_at: Date | null;
  last_activity_at: Date;
  ended_at: Date | null;
  created_at: Date;
  speaker_count: number;
}

function toSessionSummary(r: SessionRow): VoiceSessionSummary {
  return {
    id: r.id,
    spaceId: r.space_id,
    ...(r.public_space_id ? { publicSpaceId: r.public_space_id } : {}),
    legacyRoomId: r.legacy_room_id,
    title: r.title,
    status: r.status,
    activityType: r.activity_type ?? 'voice',
    ...(r.space_level !== undefined ? { spaceLevel: Number(r.space_level) } : {}),
    livekitRoomName: r.livekit_room_name,
    hostUserId: r.host_user_id,
    startedByUserId: r.started_by_user_id,
    maxSpeakers: r.max_speakers,
    maxParticipants: r.max_participants,
    hostLeavePolicy: r.host_leave_policy,
    participantCount: r.participant_count,
    speakerCount: Number(r.speaker_count ?? 0),
    backgroundCode: r.background_code ?? 'bg_free_01',
    ...(r.chat_clear_version !== undefined ? { chatClearVersion: Number(r.chat_clear_version) } : {}),
    version: Number(r.version ?? 1),
    startedAt: r.started_at ? r.started_at.toISOString() : null,
    liveAt: r.live_at ? r.live_at.toISOString() : null,
    lastActivityAt: r.last_activity_at.toISOString(),
    endedAt: r.ended_at ? r.ended_at.toISOString() : null,
    createdAt: r.created_at.toISOString(),
  };
}

export async function syncSessionParticipantCountTx(
  client: PoolClient,
  sessionId: string,
): Promise<number> {
  const res = await client.query<{ cnt: number }>(
    `UPDATE voice_sessions vs
     SET participant_count = COALESCE((
       SELECT COUNT(*)::INT
       FROM session_participants sp
       WHERE sp.session_id = vs.id AND ${ACTIVE_ROOM_SP_PREDICATE}
     ), 0)
     WHERE vs.id = $1
     RETURNING participant_count AS cnt`,
    [sessionId],
  );
  return res.rows[0]?.cnt ?? 0;
}

export async function getSessionDetail(
  db: SqlExecutor,
  sessionId: string,
  viewerUserId: string,
  onlineUserIds: Set<string> = new Set(),
  options: { moderatorCanPublish?: boolean } = {},
): Promise<VoiceSessionDetail | null> {
  const sRes = await db.query<
    SessionRow & {
      space_name: string;
      space_type: SpaceType;
      space_visibility: SpaceVisibility;
      space_owner_id: string;
      space_settings: Record<string, unknown> | null;
      space_xp_total?: string | number;
      space_follower_count?: number;
      my_is_following_space?: boolean;
      host_public_profile_id?: string | null;
      host_username: string | null;
      host_display_name: string;
      host_avatar_id: string | null;
    }
  >(
    `SELECT vs.id, vs.space_id, sp.public_space_id, vs.legacy_room_id, vs.title, vs.status, vs.livekit_room_name,
            vs.host_user_id, vs.started_by_user_id, vs.max_speakers, vs.max_participants,
            vs.host_leave_policy, vs.participant_count, vs.background_code, vs.activity_type,
            vs.chat_clear_version, vs.chat_cleared_at,
            sp.level AS space_level, sp.xp_total AS space_xp_total,
            (SELECT COUNT(*)::INT FROM space_followers sf WHERE sf.space_id = vs.space_id) AS space_follower_count,
            EXISTS (SELECT 1 FROM space_followers sf WHERE sf.space_id = vs.space_id AND sf.user_id = $2) AS my_is_following_space,
            vs.version, vs.started_at, vs.live_at,
            vs.last_activity_at, vs.ended_at, vs.created_at,
            (SELECT COUNT(*)::INT FROM session_seats ss WHERE ss.session_id = vs.id AND ss.occupant_user_id IS NOT NULL) AS speaker_count,
            sp.name AS space_name, sp.space_type, sp.visibility AS space_visibility,
            sp.owner_user_id AS space_owner_id, sp.settings AS space_settings,
            hu.public_profile_id AS host_public_profile_id,
            hu.username AS host_username,
            COALESCE(hup.display_name, hu.username, 'User') AS host_display_name,
            hup.avatar_id AS host_avatar_id
     FROM voice_sessions vs
     JOIN spaces sp ON sp.id = vs.space_id
     JOIN users hu ON hu.id = vs.host_user_id
     LEFT JOIN user_profiles hup ON hup.user_id = hu.id
     WHERE vs.id = $1`,
    [sessionId, viewerUserId],
  );
  const s = sRes.rows[0];
  if (!s) return null;


  const [spaceMembership, partsRes, seatsRes] = await Promise.all([
    getSpaceMembershipRow(db, s.space_id, viewerUserId),

    db.query<{
      id: string;
      session_id: string;
      space_id: string;
      user_id: string;
      public_profile_id: string | null;
      role: VoiceSessionRole;
      management_role: SessionManagementRole;
      stage_position: SessionStagePosition;
      co_host_permissions: unknown;
      space_role: SpaceRole | null;
      status: SessionParticipantStatus;
      connection_state: SessionConnectionState;
      livekit_identity: string;
      seat_number: number | null;
      is_muted: boolean;
      is_backgrounded: boolean;
      last_seen_at: Date | null;
      disconnected_at: Date | null;
      joined_at: Date;
      left_at: Date | null;
      username: string | null;
      display_name: string;
      avatar_id: string | null;
    }>(
      `SELECT sp.id, sp.session_id, sp.space_id, sp.user_id, u.public_profile_id, sp.role,
              sp.management_role, sp.stage_position, sp.co_host_permissions,
              sm.role AS space_role,
              sp.status, sp.connection_state, sp.livekit_identity,
              ss.seat_number, sp.is_muted, sp.is_backgrounded, sp.last_seen_at, sp.disconnected_at,
              sp.joined_at, sp.left_at,
              u.username, COALESCE(up.display_name, u.username, 'User') AS display_name, up.avatar_id
       FROM session_participants sp
       JOIN users u ON u.id = sp.user_id
       LEFT JOIN user_profiles up ON up.user_id = u.id
       LEFT JOIN space_members sm ON sm.space_id = sp.space_id AND sm.user_id = sp.user_id AND sm.status = 'ACTIVE'
       LEFT JOIN session_seats ss ON ss.session_id = sp.session_id AND ss.occupant_user_id = sp.user_id
       WHERE sp.session_id = $1 AND ${ACTIVE_ROOM_SP_PREDICATE}
       ORDER BY
         CASE sp.management_role WHEN 'HOST' THEN 1 WHEN 'CO_HOST' THEN 2 WHEN 'MODERATOR' THEN 3 ELSE 4 END ASC,
         CASE WHEN sm.role = 'ADMIN' THEN 0 ELSE 1 END ASC,
         CASE sp.stage_position WHEN 'SPEAKER' THEN 1 ELSE 2 END ASC,
         COALESCE(ss.seat_number, 99) ASC,
         sp.joined_at ASC`,
      [sessionId],
    ),

    db.query<{
      id: string;
      session_id: string;
      seat_number: number;
      occupant_user_id: string | null;
      occupant_participant_id: string | null;
      is_locked: boolean;
      assigned_at: Date | null;
      public_profile_id: string | null;
      username: string | null;
      display_name: string | null;
      avatar_id: string | null;
      role: VoiceSessionRole | null;
      management_role: SessionManagementRole | null;
      stage_position: SessionStagePosition | null;
      space_role: SpaceRole | null;
      is_muted: boolean | null;
    }>(
      `SELECT ss.id, ss.session_id, ss.seat_number, ss.occupant_user_id, ss.occupant_participant_id,
              ss.is_locked, ss.assigned_at,
              u.public_profile_id, u.username, COALESCE(up.display_name, u.username) AS display_name, up.avatar_id,
              sp.role, sp.management_role, sp.stage_position, sm.role AS space_role, sp.is_muted
       FROM session_seats ss
       LEFT JOIN users u ON u.id = ss.occupant_user_id
       LEFT JOIN user_profiles up ON up.user_id = u.id
       LEFT JOIN session_participants sp ON sp.id = ss.occupant_participant_id
       LEFT JOIN space_members sm ON sm.space_id = $2 AND sm.user_id = ss.occupant_user_id AND sm.status = 'ACTIVE'
       WHERE ss.session_id = $1
       ORDER BY ss.seat_number ASC`,
      [sessionId, s.space_id],
    ),
  ]);

  assertNotSpaceBanned(spaceMembership);

  const meActive = partsRes.rows.find((p) => p.user_id === viewerUserId) ?? null;

  if (s.space_visibility !== 'PUBLIC' && !spaceMembership.role && !meActive) {
    throw new AppError(
      403,
      'PRIVATE_SPACE_FORBIDDEN',
      'Only authorized Space members can access this voice session.',
    );
  }


  const participants: SessionParticipantItem[] = partsRes.rows.map((p) => {
    const online = onlineUserIds.size > 0 ? onlineUserIds.has(p.user_id) : p.status !== 'DISCONNECTED' && p.disconnected_at === null;
    const mgmt: SessionManagementRole = p.space_role === 'OWNER' || p.space_role === 'ADMIN' ? p.space_role : 'MEMBER';
    const stage = p.stage_position ?? (p.role === 'LISTENER' ? 'LISTENER' : 'SPEAKER');
    return {
      id: p.id,
      sessionId: p.session_id,
      spaceId: p.space_id,
      userId: p.user_id,
      ...(p.public_profile_id ? { publicProfileId: p.public_profile_id } : {}),
      username: p.username ?? '',
      displayName: p.display_name,
      avatarId: resolveAvatarId(p.avatar_id),
      role: p.role,
      managementRole: mgmt,
      stagePosition: stage,
      hostDesignation: null,
      isHost: p.user_id === s.host_user_id,
      spaceRole: p.space_role,
      status: p.status,
      connectionState: p.connection_state,
      livekitIdentity: p.livekit_identity,
      seatNumber: p.seat_number,
      isMuted: p.is_muted,
      isBackgrounded: Boolean(p.is_backgrounded),
      isOnline: online,
      lastSeenAt: p.last_seen_at ? p.last_seen_at.toISOString() : null,
      disconnectedAt: p.disconnected_at ? p.disconnected_at.toISOString() : null,
      joinedAt: p.joined_at.toISOString(),
      leftAt: p.left_at ? p.left_at.toISOString() : null,
    };
  });

  const seats: SessionSeatItem[] = seatsRes.rows.map((st) => ({
    id: st.id,
    sessionId: st.session_id,
    seatNumber: st.seat_number,
    occupantUserId: st.occupant_user_id,
    occupantParticipantId: st.occupant_participant_id,
    isLocked: st.is_locked,
    assignedAt: st.assigned_at ? st.assigned_at.toISOString() : null,
    ...(st.occupant_user_id && st.role
      ? {
        occupant: {
          id: st.occupant_user_id,
          ...(st.public_profile_id ? { publicProfileId: st.public_profile_id } : {}),
          username: st.username ?? '',
          displayName: st.display_name ?? st.username ?? 'Speaker',
          avatarId: resolveAvatarId(st.avatar_id),
          role: st.role,
          managementRole: st.space_role === 'OWNER' || st.space_role === 'ADMIN' ? st.space_role : 'MEMBER',
          ...(st.stage_position ? { stagePosition: st.stage_position } : {}),
          spaceRole: st.space_role ?? null,
          hostDesignation: null,
          isMuted: Boolean(st.is_muted),
        },
      }
      : {}),
  }));

  const allowGuestSessionJoin =
    typeof s.space_settings?.allowGuestSessionJoin === 'boolean'
      ? s.space_settings.allowGuestSessionJoin
      : s.space_type === 'PUBLIC_PARTY';

  const myManagementRole: SessionManagementRole | null = meActive
    ? (spaceMembership.role === 'OWNER' || spaceMembership.role === 'ADMIN' ? spaceMembership.role : 'MEMBER')
    : null;
  const myStagePosition: SessionStagePosition | null = meActive
    ? (meActive.stage_position ?? (meActive.role === 'LISTENER' ? 'LISTENER' : 'SPEAKER'))
    : null;
  const myCoHostPerms = null;

  return {
    ...toSessionSummary(s),
    spaceName: s.space_name,
    spaceType: s.space_type,
    spaceVisibility: s.space_visibility,
    spaceLevel: Number(s.space_level ?? 1),
    spaceXpTotal: Number(s.space_xp_total ?? 0),
    spaceFollowerCount: Number(s.space_follower_count ?? 0),
    myIsFollowingSpace: Boolean(s.my_is_following_space),
    host: {
      id: s.host_user_id,
      ...(s.host_public_profile_id ? { publicProfileId: s.host_public_profile_id } : {}),
      username: s.host_username ?? '',
      displayName: s.host_display_name,
      avatarId: resolveAvatarId(s.host_avatar_id),
    },
    myRole: meActive?.role ?? null,
    myManagementRole,
    myStagePosition,
    ...(myCoHostPerms ? { myCoHostPermissions: myCoHostPerms } : {}),
    myHostDesignation: hostDesignationForRole(myManagementRole),
    mySpaceRole: spaceMembership.role,
    mySeatNumber: meActive?.seat_number ?? null,
    myMuted: meActive?.is_muted ?? true,
    myCanPublishAudio: meActive
      ? resolveSessionLiveKitGrants(meActive.role, {
        moderatorCanPublish: options.moderatorCanPublish,
        managementRole: myManagementRole,
        spaceRole: spaceMembership.role,
        stagePosition: myStagePosition,
      }).canPublish
      : false,
    myStatus: meActive?.status ?? null,
    chatClearedAt: s.chat_cleared_at ? s.chat_cleared_at.toISOString() : null,
    permissions: combineSpaceAndSessionPermissions(
      spaceMembership.role,
      myManagementRole ?? meActive?.role ?? null,
      {
        visibility: s.space_visibility,
        isFamily: s.space_type === 'FAMILY',
        allowGuestSessionJoin,
        moderatorCanPublish: options.moderatorCanPublish,
        stagePosition: myStagePosition,
        coHostPermissions: myCoHostPerms,
      },
    ),
    seats,
    participants,
  };
}

export async function startVoiceSessionTx(
  pool: Pool,
  input: {
    spaceId: string;
    starterUserId: string;
    title?: string;
    hostLeavePolicy?: HostLeavePolicy;
    idempotencyKey?: string;
  },
): Promise<VoiceSessionDetail> {
  let sessionId = '';
  try {
    await withTransaction(pool, async (client) => {
      if (input.idempotencyKey) {
        const idem = await client.query<{ resource_id: string | null }>(
          `SELECT resource_id FROM api_idempotency_keys
           WHERE user_id = $1 AND scope = 'start_session' AND idempotency_key = $2`,
          [input.starterUserId, input.idempotencyKey],
        );
        if (idem.rows[0]?.resource_id) {
          sessionId = idem.rows[0].resource_id;
          return;
        }
      }

      const spaceRes = await client.query<{
        id: string;
        name: string;
        status: SpaceStatus;
        level: number;
        allow_multiple_active_sessions: boolean;
        default_max_speakers: number;
        default_max_participants: number;
        default_host_leave_policy: HostLeavePolicy;
      }>(
        `SELECT id, name, status, level, allow_multiple_active_sessions, default_max_speakers, default_max_participants, default_host_leave_policy
         FROM spaces WHERE id = $1 FOR UPDATE`,
        [input.spaceId],
      );
      const space = spaceRes.rows[0];
      if (!space) throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');
      if (space.status !== 'ACTIVE') {
        throw new AppError(409, 'SPACE_NOT_ACTIVE', 'Cannot start a voice session inside an inactive Space.');
      }

      const member = await getSpaceMembershipRow(client, input.spaceId, input.starterUserId);
      if (member.isBanned) {
        throw new AppError(403, 'SPACE_BANNED', 'You are banned from this Space.');
      }
      if (member.role !== 'OWNER' && member.role !== 'ADMIN') {
        throw new AppError(403, 'SESSION_ACTIVATION_FORBIDDEN', 'Only the permanent Owner or an Admin can activate this room.');
      }

      if (!space.allow_multiple_active_sessions) {
        const existingActive = await client.query<{ id: string; livekit_room_name: string }>(
          `SELECT id, livekit_room_name FROM voice_sessions
           WHERE space_id = $1 AND status IN ('CREATED', 'OPEN', 'LIVE', 'EMPTY', 'SUSPENDED')
           ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
          [input.spaceId],
        );
        const existing = existingActive.rows[0];
        if (existing && await hasActiveOwnerOrAdmin(client, existing.id)) {
          throw new AppError(
            409,
            'SESSION_ALREADY_ACTIVE',
            'This Space already has an active voice session.',
          );
        }
        if (existing) {
          await client.query(
            `UPDATE session_participants SET status = 'ENDED', connection_state = 'DISCONNECTED',
               left_at = COALESCE(left_at, now()), role = 'LISTENER', stage_position = 'LISTENER',
               is_muted = TRUE, updated_at = now()
             WHERE session_id = $1 AND left_at IS NULL AND status IN ('PENDING', 'JOINED', 'DISCONNECTED')`,
            [existing.id],
          );
          await client.query(
            `UPDATE session_seats SET occupant_user_id = NULL, occupant_participant_id = NULL,
               released_at = now(), updated_at = now()
             WHERE session_id = $1 AND occupant_user_id IS NOT NULL`,
            [existing.id],
          );
          await client.query(
            `UPDATE voice_sessions SET status = 'CLOSED', ended_at = now(), ended_by_user_id = $2,
               participant_count = 0, empty_since_at = NULL, updated_at = now() WHERE id = $1`,
            [existing.id, input.starterUserId],
          );
          const endedVersion = await bumpSessionVersionTx(client, existing.id);
          const endedEventId = await recordSessionEventTx(client, {
            sessionId: existing.id, spaceId: input.spaceId, actorId: input.starterUserId,
            eventType: 'session.ended', sessionVersion: endedVersion,
            metadata: { reason: 'manager_presence_expired' },
          });
          await enqueueRoom2OutboxTx(client, {
            aggregateType: 'SESSION', aggregateId: existing.id, spaceId: input.spaceId,
            sessionId: existing.id, eventType: 'ws.session.ended',
            payload: { eventId: endedEventId, actorId: input.starterUserId, version: endedVersion, sessionId: existing.id },
          });
          await enqueueRoom2OutboxTx(client, {
            aggregateType: 'SESSION', aggregateId: existing.id, spaceId: input.spaceId,
            sessionId: existing.id, eventType: 'livekit.delete_room',
            payload: { livekitRoomName: existing.livekit_room_name },
          });
        }
      }

      const maxSpeakers = unlockedSeatsForLevel(space.level ?? 1);
      const maxParticipants = SESSION_MAX_PARTICIPANTS;
      const hostLeavePolicy = input.hostLeavePolicy ?? space.default_host_leave_policy;

      const insSess = await client.query<{ id: string; livekit_room_name: string }>(
        `INSERT INTO voice_sessions (
           space_id, host_user_id, started_by_user_id, title, status,
           max_speakers, max_participants, host_leave_policy, single_active_enforce,
           participant_count, started_at, live_at
         )
         VALUES ($1, $2, $2, $3, 'LIVE', $4, $5, $6, $7, 1, now(), now())
         RETURNING id, livekit_room_name`,
        [
          input.spaceId,
          input.starterUserId,
          input.title?.trim() ?? space.name,
          maxSpeakers,
          maxParticipants,
          hostLeavePolicy,
          !space.allow_multiple_active_sessions,
        ],
      );
      sessionId = insSess.rows[0]!.id;
      const livekitRoomName = insSess.rows[0]!.livekit_room_name;

      // Materialize all 10 stage slots (0..9), locking slots >= unlockedSeatsForLevel(space.level)
      await client.query(
        `INSERT INTO session_seats (session_id, seat_number, is_locked)
         SELECT $1, gs.n::SMALLINT, (gs.n >= $3)::BOOLEAN
         FROM generate_series(0, $2::int - 1) AS gs(n)`,
        [sessionId, SESSION_MICROPHONE_SEAT_COUNT, maxSpeakers],
      );

      const lkIdentity = generateOpaqueParticipantIdentity();
      const partRes = await client.query<{ id: string }>(
        `INSERT INTO session_participants (
           session_id, space_id, user_id, role, management_role, stage_position, status, connection_state,
           livekit_identity, is_muted, last_seen_at
         )
         VALUES ($1, $2, $3, 'SPEAKER', $5, 'SPEAKER', 'JOINED', 'CONNECTED', $4, FALSE, now())
         RETURNING id`,
        [sessionId, input.spaceId, input.starterUserId, lkIdentity, member.role],
      );
      const hostPartId = partRes.rows[0]!.id;

      await syncSpeakerSegmentStateTx(client, {
        sessionId,
        userId: input.starterUserId,
        role: 'SPEAKER',
        shouldCountActiveSpeaker: true,
      });
      await recordVerifiedActivityEventTx(client, {
        userId: input.starterUserId,
        eventType: 'FIRST_DAY_COMPLETED',
        idempotencyKey: `first_day:${input.starterUserId}`,
        payload: { source: 'session_started', sessionId },
      });

      // Claim the first available unlocked seat without reserving any permanent Host slot
      await client.query(
        `UPDATE session_seats
         SET occupant_user_id = $2, occupant_participant_id = $3, assigned_at = now(), updated_at = now()
         WHERE id = (
           SELECT id FROM session_seats
           WHERE session_id = $1 AND occupant_user_id IS NULL AND is_locked = FALSE
           ORDER BY seat_number ASC
           LIMIT 1
           FOR UPDATE SKIP LOCKED
         )`,
        [sessionId, input.starterUserId, hostPartId],
      );

      const createdEvtId = await recordSessionEventTx(client, {
        sessionId,
        spaceId: input.spaceId,
        actorId: input.starterUserId,
        eventType: 'session.created',
        sessionVersion: 1,
        metadata: { maxSpeakers, maxParticipants, livekitRoomName },
      });
      const startedEvtId = await recordSessionEventTx(client, {
        sessionId,
        spaceId: input.spaceId,
        actorId: input.starterUserId,
        eventType: 'session.started',
        sessionVersion: 1,
        metadata: { hostUserId: input.starterUserId },
      });
      await emitSessionSystemChatMessageTx(client, {
        spaceId: input.spaceId,
        sessionId,
        actorUserId: input.starterUserId,
        subjectUserId: input.starterUserId,
        template: 'joined',
        idempotencyKey: `system:join:${sessionId}:${hostPartId}`,
        version: 1,
      });

      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: sessionId,
        spaceId: input.spaceId,
        sessionId,
        eventType: 'livekit.ensure_room',
        targetUserId: input.starterUserId,
        targetIdentity: lkIdentity,
        payload: { livekitRoomName, maxParticipants },
      });
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: sessionId,
        spaceId: input.spaceId,
        sessionId,
        eventType: 'ws.session.created',
        payload: { eventId: createdEvtId, actorId: input.starterUserId, version: 1, sessionId },
      });
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: sessionId,
        spaceId: input.spaceId,
        sessionId,
        eventType: 'ws.session.started',
        payload: {
          eventId: startedEvtId,
          actorId: input.starterUserId,
          version: 1,
          sessionId,
          hostUserId: input.starterUserId,
        },
      });

      if (input.idempotencyKey) {
        await client.query(
          `INSERT INTO api_idempotency_keys (user_id, scope, idempotency_key, resource_id, response_payload)
           VALUES ($1, 'start_session', $2, $3, $4::jsonb)
           ON CONFLICT (user_id, scope, idempotency_key) DO NOTHING`,
          [input.starterUserId, input.idempotencyKey, sessionId, JSON.stringify({ sessionId })],
        );
      }
    });
  } catch (error) {
    mapPgError(error, {
      uq_voice_sessions_one_active_per_space: {
        code: 'SESSION_ALREADY_ACTIVE',
        message: 'This Space already has an active voice session.',
      },
    });
  }

  const detail = await getSessionDetail(pool, sessionId, input.starterUserId);
  if (!detail) throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
  return detail;
}

export async function listSpaceSessions(
  db: SqlExecutor,
  spaceId: string,
  viewerUserId: string,
  options: { cursor?: string; limit?: number } = {},
): Promise<{ sessions: VoiceSessionSummary[]; nextCursor: string | null }> {
  const spaceCheck = await db.query<{ visibility: SpaceVisibility }>(
    `SELECT visibility FROM spaces WHERE id = $1`,
    [spaceId],
  );
  const sp = spaceCheck.rows[0];
  if (!sp) throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');
  const member = await getSpaceMembershipRow(db, spaceId, viewerUserId);
  if (member.isBanned) throw new AppError(403, 'SPACE_BANNED', 'You are banned from this Space.');
  if (sp.visibility !== 'PUBLIC' && !member.role) {
    throw new AppError(403, 'PRIVATE_SPACE_FORBIDDEN', 'Only members can inspect sessions in this Space.');
  }

  const limit = clampPageLimit(options.limit, 15, 50);
  const cursor = decodeCursor(options.cursor);
  const params: unknown[] = [spaceId, limit + 1];
  let cursorSql = '';
  if (cursor) {
    params.push(new Date(cursor.ts), cursor.id);
    cursorSql = `AND (vs.created_at, vs.id) < ($3::timestamptz, $4::uuid)`;
  }

  const res = await db.query<SessionRow>(
    `SELECT vs.id, vs.space_id, vs.legacy_room_id, vs.title, vs.status, vs.livekit_room_name,
            vs.host_user_id, vs.started_by_user_id, vs.max_speakers, vs.max_participants,
            vs.host_leave_policy, vs.participant_count, vs.background_code, vs.version, vs.started_at, vs.live_at,
            vs.last_activity_at, vs.ended_at, vs.created_at,
            (SELECT COUNT(*)::INT FROM session_seats ss WHERE ss.session_id = vs.id AND ss.occupant_user_id IS NOT NULL) AS speaker_count
     FROM voice_sessions vs
     WHERE vs.space_id = $1 ${cursorSql}
     ORDER BY vs.created_at DESC, vs.id DESC
     LIMIT $2`,
    params,
  );

  const hasMore = res.rows.length > limit;
  const rows = hasMore ? res.rows.slice(0, limit) : res.rows;
  const last = rows[rows.length - 1];
  return {
    sessions: rows.map(toSessionSummary),
    nextCursor: hasMore && last ? encodeCursor({ ts: last.created_at.toISOString(), id: last.id }) : null,
  };
}

export async function getActiveSessionForSpace(
  db: SqlExecutor,
  spaceId: string,
  viewerUserId: string,
): Promise<VoiceSessionDetail | null> {
  const spaceCheck = await db.query<{ visibility: SpaceVisibility }>(
    `SELECT visibility FROM spaces WHERE id = $1`,
    [spaceId],
  );
  const sp = spaceCheck.rows[0];
  if (!sp) throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');
  const member = await getSpaceMembershipRow(db, spaceId, viewerUserId);
  if (member.isBanned) throw new AppError(403, 'SPACE_BANNED', 'You are banned from this Space.');
  if (sp.visibility !== 'PUBLIC' && !member.role) {
    throw new AppError(403, 'PRIVATE_SPACE_FORBIDDEN', 'Only members can inspect sessions in this Space.');
  }

  const res = await db.query<{ id: string }>(
    `SELECT id FROM voice_sessions
     WHERE space_id = $1 AND status = 'LIVE'
     ORDER BY created_at DESC LIMIT 1`,
    [spaceId],
  );
  if (!res.rows[0]) return null;
  if (!(await hasActiveOwnerOrAdmin(db, res.rows[0].id))) return null;
  return getSessionDetail(db, res.rows[0].id, viewerUserId);
}


export async function joinVoiceSession(
  pool: Pool,
  sessionId: string,
  userId: string,
  options: { idempotencyKey?: string; moderatorCanPublish?: boolean } = {},
): Promise<{
  session: VoiceSessionDetail;
  participantIdentity: string;
  role: VoiceSessionRole;
  managementRole: SessionManagementRole;
  stagePosition: SessionStagePosition;
}> {
  let participantIdentity = '';
  let assignedRole: VoiceSessionRole = 'LISTENER';
  let assignedManagementRole: SessionManagementRole = 'MEMBER';
  let assignedStagePosition: SessionStagePosition = 'LISTENER';

  try {
    await withTransaction(pool, async (client) => {
      // 1. Lock and fetch the session.
      const sessRes = await client.query<{
        id: string;
        space_id: string;
        status: VoiceSessionStatus;
        host_user_id: string;
        max_participants: number;
        max_speakers: number;
        livekit_room_name: string;
        space_status: SpaceStatus;
        space_type: SpaceType;
        space_visibility: SpaceVisibility;
        space_owner_id: string;
        space_settings: Record<string, unknown> | null;
      }>(
        `SELECT
           vs.id,
           vs.space_id,
           vs.status,
           vs.host_user_id,
           vs.max_participants,
           vs.max_speakers,
           vs.livekit_room_name,
           sp.status AS space_status,
           sp.space_type,
           sp.visibility AS space_visibility,
           sp.owner_user_id AS space_owner_id,
           sp.settings AS space_settings
         FROM voice_sessions vs
         JOIN spaces sp ON sp.id = vs.space_id
         WHERE vs.id = $1
         FOR UPDATE OF vs`,
        [sessionId],
      );

      const sess = sessRes.rows[0];

      if (!sess) {
        throw new AppError(
          404,
          'SESSION_NOT_FOUND',
          'Voice session not found.',
        );
      }

      if (sess.space_status !== 'ACTIVE') {
        throw new AppError(
          409,
          'SPACE_NOT_ACTIVE',
          'This Space is not active.',
        );
      }

      if (sess.status === 'CLOSED') {
        throw new AppError(
          410,
          'SESSION_ENDED',
          'This voice session has ended.',
        );
      }

      if (sess.status !== 'LIVE') {
        throw new AppError(409, 'SESSION_NOT_LIVE', 'This room is not accepting participants. An Owner or Admin must activate it first.');
      }

      if (!(await hasActiveOwnerOrAdmin(client, sessionId))) {
        throw new AppError(409, 'ROOM_MANAGER_ABSENT', 'The room is inactive because no Owner or Admin is currently present.');
      }

      // 2. Fetch account, membership, ban and block information
      // in one PostgreSQL query.
      const accessRes = await client.query<{
        account_status: string;
        member_status: string | null;
        member_role: SpaceRole | null;
        ban_is_permanent: boolean;
        ban_expires_at: Date | null;
        is_banned: boolean;
        is_blocked: boolean;
      }>(
        `SELECT
           u.status AS account_status,
           sm.status AS member_status,
           sm.role AS member_role,
           COALESCE(sm.ban_is_permanent, FALSE) AS ban_is_permanent,
           sm.ban_expires_at,

           COALESCE(
             sm.status = 'BANNED'
             AND (
               sm.ban_is_permanent = TRUE
               OR sm.ban_expires_at IS NULL
               OR sm.ban_expires_at > now()
             ),
             FALSE
           ) AS is_banned,

           CASE
             WHEN $1 = $2 THEN FALSE
             ELSE EXISTS (
               SELECT 1
               FROM user_blocks b
               WHERE
                 (b.blocker_user_id = $1 AND b.blocked_user_id = $2)
                 OR
                 (b.blocker_user_id = $2 AND b.blocked_user_id = $1)
             )
           END AS is_blocked

         FROM users u

         LEFT JOIN LATERAL (
           SELECT
             status,
             role,
             ban_is_permanent,
             ban_expires_at
           FROM space_members
           WHERE space_id = $3
             AND user_id = $1
           ORDER BY
             (status = 'ACTIVE') DESC,
             updated_at DESC
           LIMIT 1
         ) sm ON TRUE

         WHERE u.id = $1`,
        [userId, sess.space_owner_id, sess.space_id],
      );

      const access = accessRes.rows[0];

      if (!access || access.account_status !== 'active') {
        throw new AppError(
          403,
          'ACCOUNT_RESTRICTED',
          'Your account cannot join voice sessions.',
        );
      }

      if (access.is_blocked) {
        throw new AppError(
          403,
          'SPACE_BLOCKED',
          'You cannot join sessions in this Space.',
        );
      }

      if (access.is_banned) {
        throw buildSpaceBanError({
          isPermanentBan: Boolean(access.ban_is_permanent || !access.ban_expires_at),
          banExpiresAt: access.ban_expires_at,
        });
      }

      const allowGuest =
        typeof sess.space_settings?.allowGuestSessionJoin === 'boolean'
          ? sess.space_settings.allowGuestSessionJoin
          : sess.space_type === 'PUBLIC_PARTY';
      const joinPolicy =
        sess.space_settings && typeof sess.space_settings.joinPolicy === 'string'
          ? sess.space_settings.joinPolicy
          : sess.space_visibility === 'PUBLIC'
            ? 'OPEN'
            : 'APPROVAL';

      let effectiveMemberStatus = access.member_status;
      const hasExpiredBan = effectiveMemberStatus === 'BANNED' && !access.is_banned;
      const expiredBanCanAutoRejoinPublicOpen =
        hasExpiredBan &&
        sess.space_visibility === 'PUBLIC' &&
        joinPolicy === 'OPEN' &&
        (allowGuest || access.member_role !== 'GUEST');
      if (hasExpiredBan) {
        effectiveMemberStatus = expiredBanCanAutoRejoinPublicOpen ? 'ACTIVE' : 'LEFT';
      }

      const spaceMember: {
        status: string | null;
        role: SpaceRole | null;
        isBanned: boolean;
      } = {
        status: effectiveMemberStatus,
        role: effectiveMemberStatus === 'ACTIVE' ? (access.member_role ?? null) : null,
        isBanned: access.is_banned,
      };
      const isSpaceOwner = sess.space_owner_id === userId || spaceMember.role === 'OWNER';

      // 3. Guest and membership permissions.

      if (
        sess.space_visibility !== 'PUBLIC' &&
        spaceMember.status !== 'ACTIVE'
      ) {
        throw new AppError(
          403,
          'PRIVATE_SPACE_FORBIDDEN',
          'Join the Space first before entering its voice sessions.',
        );
      }

      if (
        sess.space_visibility === 'PUBLIC' &&
        spaceMember.status !== 'ACTIVE' &&
        !allowGuest
      ) {
        throw new AppError(
          403,
          'SPACE_MEMBERSHIP_REQUIRED',
          'Become a Space member before joining its live voice sessions.',
        );
      }

      const shouldAutoSyncPublicSpaceMember =
        sess.space_visibility === 'PUBLIC' &&
        (joinPolicy === 'OPEN' || isSpaceOwner);

      const syncPublicMembershipOrClearExpiredBanTx = async (): Promise<void> => {
        if (shouldAutoSyncPublicSpaceMember) {
          const syncedMembership = await ensurePublicSpaceMemberOnSessionJoinTx(client, {
            spaceId: sess.space_id,
            ownerUserId: sess.space_owner_id,
            userId,
          });
          spaceMember.status = syncedMembership.status;
          spaceMember.role = syncedMembership.role;
          return;
        }
        if (hasExpiredBan) {
          await client.query(
            `UPDATE space_members
             SET status = 'LEFT',
                 ban_is_permanent = FALSE,
                 ban_expires_at = NULL,
                 ban_reason = NULL,
                 banned_by = NULL,
                 banned_at = NULL,
                 updated_at = now()
             WHERE space_id = $1 AND user_id = $2 AND status = 'BANNED'`,
            [sess.space_id, userId],
          );
          spaceMember.status = 'LEFT';
          spaceMember.role = null;
        }
      };

      // 4. Reconnect or transition existing participant.
      const prevRowRes = await client.query<{ status: SessionParticipantStatus }>(
        `SELECT status
         FROM session_participants
         WHERE session_id = $1
           AND user_id = $2
           AND ${ACTIVE_SESSION_PREDICATE}
         FOR UPDATE`,
        [sessionId, userId],
      );
      const prevStatus = prevRowRes.rows[0]?.status ?? null;

      const existingPart = await client.query<{
        id: string;
        role: VoiceSessionRole;
        management_role: SessionManagementRole;
        stage_position: SessionStagePosition;
        is_muted: boolean;
        livekit_identity: string;
      }>(
        `UPDATE session_participants
         SET
           status = 'JOINED',
           connection_state = 'CONNECTED',
           disconnected_at = NULL,
           reconnect_grace_expires_at = NULL,
           is_backgrounded = FALSE,
           backgrounded_at = NULL,
           last_seen_at = now(),
           updated_at = now()
         WHERE session_id = $1
           AND user_id = $2
           AND ${ACTIVE_SESSION_PREDICATE}
         RETURNING id, role, management_role, stage_position, is_muted, livekit_identity`,
        [sessionId, userId],
      );

      if (existingPart.rows[0]) {
        const prev = existingPart.rows[0];
        await syncPublicMembershipOrClearExpiredBanTx();

        const isSessionOwner = sess.host_user_id === userId;
        const seated = await client.query(
          `SELECT 1 FROM session_seats WHERE session_id = $1 AND occupant_user_id = $2 AND is_locked = FALSE LIMIT 1`,
          [sessionId, userId],
        );

        participantIdentity = prev.livekit_identity;
        assignedManagementRole = isSpaceOwner ? 'OWNER' : spaceMember.role === 'ADMIN' ? 'ADMIN' : 'MEMBER';
        assignedStagePosition = (seated.rowCount ?? 0) > 0 ? 'SPEAKER' : 'LISTENER';
        assignedRole = (seated.rowCount ?? 0) > 0 ? 'SPEAKER' : 'LISTENER';
        let finalMuted = assignedStagePosition === 'LISTENER';

        await client.query(
          `UPDATE session_participants
           SET role = $2, management_role = $3, stage_position = $4,
               is_muted = $5, updated_at = now()
           WHERE id = $1`,
          [prev.id, assignedRole, assignedManagementRole, assignedStagePosition, finalMuted],
        );

        // Auto-seat session owner entering from PENDING/DISCONNECTED if unseated and a seat is open.
        if (
          prevStatus !== 'JOINED' &&
          isSessionOwner
        ) {
          const existingSeat = await client.query<{ id: string }>(
            `SELECT id
             FROM session_seats
             WHERE session_id = $1 AND occupant_user_id = $2`,
            [sessionId, userId],
          );
          if (!existingSeat.rows[0]) {
            const freeSeat = await client.query<{ id: string; seat_number: number }>(
              `SELECT id, seat_number
               FROM session_seats
               WHERE session_id = $1
                 AND seat_number < $2
                 AND occupant_user_id IS NULL
                 AND is_locked = FALSE
               ORDER BY seat_number ASC
               LIMIT 1
               FOR UPDATE SKIP LOCKED`,
              [sessionId, sess.max_speakers],
            );
            if (freeSeat.rows[0]) {
              assignedRole = 'SPEAKER';
              assignedStagePosition = 'SPEAKER';
              finalMuted = false;
              await client.query(
                `UPDATE session_seats
                 SET occupant_user_id = $2, occupant_participant_id = $3, assigned_at = now(), updated_at = now()
                 WHERE id = $1`,
                [freeSeat.rows[0].id, userId, prev.id],
              );
              await client.query(
                `UPDATE session_participants
                 SET role = 'SPEAKER', stage_position = 'SPEAKER', is_muted = FALSE, updated_at = now()
                 WHERE id = $1`,
                [prev.id],
              );
              const ver = await bumpSessionVersionTx(client, sessionId);
              const occupant = await fetchSeatOccupantProfileTx(client, {
                spaceId: sess.space_id,
                userId,
                role: assignedRole,
                managementRole: assignedManagementRole,
                stagePosition: assignedStagePosition,
                isMuted: finalMuted,
              });
              await enqueueRoom2OutboxTx(client, {
                aggregateType: 'SESSION',
                aggregateId: sessionId,
                spaceId: sess.space_id,
                sessionId,
                eventType: 'ws.seat.occupied',
                targetUserId: userId,
                payload: {
                  sessionId,
                  spaceId: sess.space_id,
                  seatId: freeSeat.rows[0].id,
                  seatNumber: freeSeat.rows[0].seat_number,
                  previousSeatId: null,
                  previousSeatNumber: null,
                  userId,
                  occupied: true,
                  occupant,
                  version: ver,
                  timestamp: new Date().toISOString(),
                },
              });
            }
          }
        }

        await syncSpeakerSegmentStateTx(client, {
          sessionId,
          userId,
          role: assignedRole,
          shouldCountActiveSpeaker: assignedStagePosition === 'SPEAKER' && !finalMuted,
        });

        // Only emit a join system message when transitioning out of PENDING on initial entry,
        // never on JOINED retries or DISCONNECTED reconnects.
        if (prevStatus === 'PENDING') {
          const joinVer = await bumpSessionVersionTx(client, sessionId);
          await emitSessionSystemChatMessageTx(client, {
            spaceId: sess.space_id,
            sessionId,
            actorUserId: userId,
            subjectUserId: userId,
            template: 'joined',
            idempotencyKey: `system:join:${sessionId}:${prev.id}`,
            version: joinVer,
          });
        }

        return;
      }

      // 5. Check participant capacity.
      const activeCntRes = await client.query<{ cnt: number }>(
        `SELECT COUNT(*)::INT AS cnt
         FROM session_participants
         WHERE session_id = $1
           AND ${ACTIVE_SESSION_PREDICATE}`,
        [sessionId],
      );

      if ((activeCntRes.rows[0]?.cnt ?? 0) >= sess.max_participants) {
        throw new AppError(
          409,
          'SESSION_FULL',
          'This voice session has reached participant capacity.',
        );
      }

      // 6. Synchronize permanent Space membership for eligible public session joiners after all checks pass.
      await syncPublicMembershipOrClearExpiredBanTx();

      // 7. Management comes from permanent space membership; participation is seat-derived.
      const isSessionOwner = sess.host_user_id === userId;
      const isPrivilegedOwnerJoiner = isSessionOwner;
      assignedManagementRole = isSpaceOwner ? 'OWNER' : spaceMember.role === 'ADMIN' ? 'ADMIN' : 'MEMBER';
      assignedRole = 'LISTENER';
      participantIdentity = generateOpaqueParticipantIdentity();

      let claimedSeat: { id: string; seat_number: number } | null = null;
      if (isPrivilegedOwnerJoiner) {
        const freeSeat = await client.query<{ id: string; seat_number: number }>(
          `SELECT id, seat_number
           FROM session_seats
           WHERE session_id = $1
             AND seat_number < $2
             AND occupant_user_id IS NULL
             AND is_locked = FALSE
           ORDER BY seat_number ASC
           LIMIT 1
           FOR UPDATE SKIP LOCKED`,
          [sessionId, sess.max_speakers],
        );
        claimedSeat = freeSeat.rows[0] ?? null;
      }

      assignedStagePosition = claimedSeat ? 'SPEAKER' : 'LISTENER';
      assignedRole = claimedSeat ? 'SPEAKER' : 'LISTENER';
      const initialMuted = !claimedSeat;

      // 7. Insert new participant.
      const partRes = await client.query<{ id: string }>(
        `INSERT INTO session_participants (
           session_id,
           space_id,
           user_id,
           role,
           management_role,
           stage_position,
           status,
           connection_state,
           livekit_identity,
           is_muted,
           last_seen_at
         )
         VALUES (
           $1,
           $2,
           $3,
           $4,
           $5,
           $6,
           'JOINED',
           'CONNECTED',
           $7,
           $8,
           now()
         )
         RETURNING id`,
        [
          sessionId,
          sess.space_id,
          userId,
          assignedRole,
          assignedManagementRole,
          assignedStagePosition,
          participantIdentity,
          initialMuted,
        ],
      );

      const partId = partRes.rows[0]!.id;

      // 8. Occupy the unified seat if one was available (independent of stage audio permission).
      if (claimedSeat) {
        await client.query(
          `UPDATE session_seats
           SET
             occupant_user_id = $2,
             occupant_participant_id = $3,
             assigned_at = now(),
             updated_at = now()
           WHERE id = $1`,
          [claimedSeat.id, userId, partId],
        );
      }
      await syncSpeakerSegmentStateTx(client, {
        sessionId,
        userId,
        role: assignedRole,
        shouldCountActiveSpeaker: assignedStagePosition === 'SPEAKER' && !initialMuted,
      });

      // Award mutual Close Friend co-presence signal when joining with friends/peers (5-min window dedup)
      const peersRes = await client.query<{ user_id: string }>(
        `SELECT user_id FROM session_participants
         WHERE session_id = $1 AND user_id <> $2 AND ${ACTIVE_SESSION_PREDICATE}
         LIMIT 12`,
        [sessionId, userId],
      );
      const coBucket = Math.floor(Date.now() / 300_000);
      for (const peer of peersRes.rows) {
        await recordCloseFriendSignalTx(client, {
          actorUserId: userId,
          targetUserId: peer.user_id,
          signalType: 'voice_co_presence',
          dedupKey: `vc:${sessionId}:${coBucket}`,
          metadata: { sessionId },
        });
      }

      // 10. Synchronize participant count and session version.
      const count = await syncSessionParticipantCountTx(
        client,
        sessionId,
      );

      const version = await bumpSessionVersionTx(
        client,
        sessionId,
      );

      // 11. Record participant-joined event & persistent chat system message.
      const evtId = await recordSessionEventTx(client, {
        sessionId,
        spaceId: sess.space_id,
        actorId: userId,
        targetUserId: userId,
        eventType: 'session.participant.joined',
        sessionVersion: version,
        metadata: {
          role: assignedRole,
          participantCount: count,
        },
      });
      await emitSessionSystemChatMessageTx(client, {
        spaceId: sess.space_id,
        sessionId,
        actorUserId: userId,
        subjectUserId: userId,
        template: 'joined',
        idempotencyKey: `system:join:${sessionId}:${partId}`,
        version,
      });

      // 12. Queue LiveKit room creation.
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: sessionId,
        spaceId: sess.space_id,
        sessionId,
        eventType: 'livekit.ensure_room',
        targetUserId: userId,
        targetIdentity: participantIdentity,
        payload: {
          livekitRoomName: sess.livekit_room_name,
          maxParticipants: sess.max_participants,
        },
      });

      // 13. Queue participant-joined WebSocket event.
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: sessionId,
        spaceId: sess.space_id,
        sessionId,
        eventType: 'ws.session.participant.joined',
        targetUserId: userId,
        payload: {
          eventId: evtId,
          actorId: userId,
          version,
          participantId: userId,
          role: assignedRole,
          participantCount: count,
        },
      });

      // 14. Queue participant-count WebSocket event and any auto-seat occupation.
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: sessionId,
        spaceId: sess.space_id,
        sessionId,
        eventType: 'ws.session.participants_count_changed',
        payload: {
          version,
          participantCount: count,
        },
      });
      if (claimedSeat) {
        const occupant = await fetchSeatOccupantProfileTx(client, {
          spaceId: sess.space_id,
          userId,
          role: assignedRole,
          managementRole: assignedManagementRole,
          stagePosition: assignedStagePosition,
          isMuted: initialMuted,
        });
        await enqueueRoom2OutboxTx(client, {
          aggregateType: 'SESSION',
          aggregateId: sessionId,
          spaceId: sess.space_id,
          sessionId,
          eventType: 'ws.seat.occupied',
          targetUserId: userId,
          payload: {
            sessionId,
            spaceId: sess.space_id,
            seatId: claimedSeat.id,
            seatNumber: claimedSeat.seat_number,
            previousSeatId: null,
            previousSeatNumber: null,
            userId,
            occupied: true,
            occupant,
            version,
            timestamp: new Date().toISOString(),
          },
        });
      }

      // 15. Store idempotency key when provided.
      if (options.idempotencyKey) {
        await client.query(
          `INSERT INTO api_idempotency_keys (
             user_id,
             scope,
             idempotency_key,
             resource_id,
             response_payload
           )
           VALUES (
             $1,
             'join_session',
             $2,
             $3,
             $4::jsonb
           )
           ON CONFLICT (user_id, scope, idempotency_key)
           DO NOTHING`,
          [
            userId,
            options.idempotencyKey,
            sessionId,
            JSON.stringify({
              sessionId,
              role: assignedRole,
            }),
          ],
        );
      }
    });
  } catch (error) {
    mapPgError(error);
  }

  // 16. Fetch final session details after transaction commits.
  const detail = await getSessionDetail(
    pool,
    sessionId,
    userId,
    new Set(),
    { moderatorCanPublish: options.moderatorCanPublish },
  );

  if (!detail) {
    throw new AppError(
      404,
      'SESSION_NOT_FOUND',
      'Voice session not found.',
    );
  }

  return {
    session: detail,
    participantIdentity,
    role: assignedRole,
    managementRole: assignedManagementRole,
    stagePosition: assignedStagePosition,
  };
}

export async function leaveVoiceSession(
  pool: Pool,
  sessionId: string,
  userId: string,
): Promise<{
  spaceId: string;
  sessionEnded: boolean;
  emptyTransitioned: boolean;
  livekitRoomName: string;
  leavingIdentity: string | null;
  newHostUserId: string | null;
  newHostIdentity: string | null;
  participantCount: number;
  version: number;
}> {
  return withTransaction(pool, async (client) => {
    const sessRes = await client.query<{
      id: string;
      space_id: string;
      status: VoiceSessionStatus;
      livekit_room_name: string;
      version: string | number;
    }>(
      `SELECT id, space_id, status, livekit_room_name, version
       FROM voice_sessions
       WHERE id = $1
       FOR UPDATE`,
      [sessionId],
    );
    const sess = sessRes.rows[0];
    if (!sess) throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
    if (sess.status === 'CLOSED') {
      return {
        spaceId: sess.space_id,
        sessionEnded: true,
        emptyTransitioned: false,
        livekitRoomName: sess.livekit_room_name,
        leavingIdentity: null,
        newHostUserId: null,
        newHostIdentity: null,
        participantCount: 0,
        version: Number(sess.version),
      };
    }

    const partRes = await client.query<{
      id: string;
      role: VoiceSessionRole;
      livekit_identity: string;
    }>(
      `SELECT id, role, livekit_identity
       FROM session_participants
       WHERE session_id = $1 AND user_id = $2 AND ${ACTIVE_SESSION_PREDICATE}
       FOR UPDATE`,
      [sessionId, userId],
    );
    const part = partRes.rows[0];
    if (!part) {
      // Idempotent leave handling
      return {
        spaceId: sess.space_id,
        sessionEnded: false,
        emptyTransitioned: sess.status === 'EMPTY',
        livekitRoomName: sess.livekit_room_name,
        leavingIdentity: null,
        newHostUserId: null,
        newHostIdentity: null,
        participantCount: 0,
        version: Number(sess.version),
      };
    }

    await client.query(
      `UPDATE session_participants
       SET status = 'LEFT', connection_state = 'DISCONNECTED', left_at = now(),
           role = 'LISTENER', stage_position = 'LISTENER', is_muted = TRUE, updated_at = now()
       WHERE id = $1`,
      [part.id],
    );

    await syncSpeakerSegmentStateTx(client, {
      sessionId,
      userId,
      role: part.role,
      shouldCountActiveSpeaker: false,
    });

    const releasedSeatRes = await client.query<{ id: string; seat_number: number }>(
      `UPDATE session_seats
       SET occupant_user_id = NULL, occupant_participant_id = NULL, released_at = now(), updated_at = now()
       WHERE session_id = $1 AND occupant_user_id = $2
       RETURNING id, seat_number`,
      [sessionId, userId],
    );
    const releasedSeat = releasedSeatRes.rows[0] ?? null;

    await client.query(
      `UPDATE session_speaker_requests
       SET status = 'CANCELLED', updated_at = now()
       WHERE session_id = $1 AND user_id = $2 AND status = 'PENDING'`,
      [sessionId, userId],
    );

    // End the session atomically when its final active permanent manager leaves.
    // Ownership remains anchored to spaces.owner_user_id / started_by_user_id.
    let sessionEnded = false;
    let emptyTransitioned = false;
    const newHostUserId: string | null = null;
    const newHostIdentity: string | null = null;

    const remainingCount = await syncSessionParticipantCountTx(client, sessionId);
    if (!(await hasActiveOwnerOrAdmin(client, sessionId))) {
      sessionEnded = true;
      emptyTransitioned = true;
      await client.query(
        `UPDATE voice_sessions
         SET status = 'CLOSED', ended_at = now(), ended_by_user_id = $2,
             empty_since_at = NULL, participant_count = 0, updated_at = now()
         WHERE id = $1`,
        [sessionId, userId],
      );
      await client.query(
        `UPDATE session_participants
         SET status = 'ENDED', connection_state = 'DISCONNECTED', left_at = now(),
             role = 'LISTENER', stage_position = 'LISTENER', is_muted = TRUE, updated_at = now()
         WHERE session_id = $1 AND left_at IS NULL AND status IN ('PENDING', 'JOINED', 'DISCONNECTED')`,
        [sessionId],
      );
      await client.query(
        `UPDATE session_seats SET occupant_user_id = NULL, occupant_participant_id = NULL,
           released_at = now(), updated_at = now()
         WHERE session_id = $1 AND occupant_user_id IS NOT NULL`,
        [sessionId],
      );
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION', aggregateId: sessionId, spaceId: sess.space_id,
        sessionId, eventType: 'livekit.delete_room',
        payload: { livekitRoomName: sess.livekit_room_name },
      });
    } else if (remainingCount === 0) {
      emptyTransitioned = true;
      await client.query(
        `UPDATE voice_sessions
         SET status = 'EMPTY', empty_since_at = now(), updated_at = now()
         WHERE id = $1`,
        [sessionId],
      );
    }

    const version = await bumpSessionVersionTx(client, sessionId);
    const leftEvt = await recordSessionEventTx(client, {
      sessionId,
      spaceId: sess.space_id,
      actorId: userId,
      targetUserId: userId,
      eventType: 'session.participant.left',
      sessionVersion: version,
      metadata: { participantCount: remainingCount },
    });
    await emitSessionSystemChatMessageTx(client, {
      spaceId: sess.space_id,
      sessionId,
      actorUserId: userId,
      subjectUserId: userId,
      template: 'left',
      idempotencyKey: `system:leave:${sessionId}:${part.id}`,
      version,
    });
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SESSION',
      aggregateId: sessionId,
      spaceId: sess.space_id,
      sessionId,
      eventType: 'livekit.remove_participant',
      targetUserId: userId,
      targetIdentity: part.livekit_identity,
      payload: { livekitRoomName: sess.livekit_room_name, identity: part.livekit_identity },
    });
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SESSION',
      aggregateId: sessionId,
      spaceId: sess.space_id,
      sessionId,
      eventType: 'ws.session.participant.left',
      targetUserId: userId,
      payload: {
        eventId: leftEvt,
        actorId: userId,
        version,
        participantId: userId,
        participantCount: remainingCount,
      },
    });

    if (sessionEnded) {
      const endedEvt = await recordSessionEventTx(client, {
        sessionId,
        spaceId: sess.space_id,
        actorId: userId,
        eventType: 'session.ended',
        sessionVersion: version,
        metadata: { reason: 'no_active_owner_or_admin' },
      });
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION', aggregateId: sessionId, spaceId: sess.space_id,
        sessionId, eventType: 'ws.session.ended',
        payload: { eventId: endedEvt, actorId: userId, version, sessionId, reason: 'no_active_owner_or_admin' },
      });
    }

    if (!sessionEnded && releasedSeat) {
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: sessionId,
        spaceId: sess.space_id,
        sessionId,
        eventType: 'ws.seat.released',
        targetUserId: userId,
        payload: {
          sessionId,
          spaceId: sess.space_id,
          seatId: releasedSeat.id,
          seatNumber: releasedSeat.seat_number,
          userId,
          occupied: false,
          occupant: null,
          version,
          timestamp: new Date().toISOString(),
        },
      });
    }

    if (emptyTransitioned) {
      const empEvt = await recordSessionEventTx(client, {
        sessionId,
        spaceId: sess.space_id,
        actorId: userId,
        eventType: 'session.empty',
        sessionVersion: version,
        metadata: {},
      });
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: sessionId,
        spaceId: sess.space_id,
        sessionId,
        eventType: 'ws.session.empty',
        payload: { eventId: empEvt, actorId: userId, version, sessionId },
      });
    }

    return {
      spaceId: sess.space_id,
      sessionEnded,
      emptyTransitioned,
      livekitRoomName: sess.livekit_room_name,
      leavingIdentity: part.livekit_identity,
      newHostUserId,
      newHostIdentity,
      participantCount: sessionEnded ? 0 : remainingCount,
      version,
    };
  });
}


export async function endVoiceSession(
  pool: Pool,
  sessionId: string,
  actorUserId: string,
  reason = 'ended_by_host',
): Promise<{ session: VoiceSessionDetail; livekitRoomName: string }> {
  let livekitRoomName = '';
  await withTransaction(pool, async (client) => {
    const sessRes = await client.query<{
      id: string;
      space_id: string;
      status: VoiceSessionStatus;
      livekit_room_name: string;
    }>(
      `SELECT id, space_id, status, livekit_room_name
       FROM voice_sessions WHERE id = $1 FOR UPDATE`,
      [sessionId],
    );
    const sess = sessRes.rows[0];
    if (!sess) throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
    livekitRoomName = sess.livekit_room_name;

    const spaceMember = await getSpaceMembershipRow(client, sess.space_id, actorUserId);
    const partRes = await client.query<{ role: VoiceSessionRole }>(
      `SELECT role FROM session_participants
       WHERE session_id = $1 AND user_id = $2 AND ${ACTIVE_SESSION_PREDICATE}`,
      [sessionId, actorUserId],
    );
    const sessRole = partRes.rows[0]?.role ?? null;
    assertSessionPermission(
      sessRole,
      spaceMember.role,
      'space.session.end',
      'Only the session host, co-host, or Space owner/admin can end this session.',
    );

    if (sess.status === 'CLOSED') {
      throw new AppError(409, 'SESSION_ALREADY_ENDED', 'This voice session has already ended.');
    }

    const vRes = await client.query<{ version: string | number }>(
      `UPDATE voice_sessions
       SET status = 'CLOSED',
           ended_at = now(),
           ended_by_user_id = $2,
           ended_reason = $3,
           participant_count = 0,
           version = version + 1,
           last_activity_at = now(),
           updated_at = now()
       WHERE id = $1
       RETURNING version`,
      [sessionId, actorUserId, reason],
    );
    const version = Number(vRes.rows[0]?.version ?? 1);

    await client.query(
      `UPDATE session_participants
       SET status = 'ENDED', connection_state = 'DISCONNECTED', left_at = now(), updated_at = now()
       WHERE session_id = $1 AND left_at IS NULL`,
      [sessionId],
    );
    const endingParts = await client.query<{ user_id: string; role: string }>(
      `SELECT user_id, role_at_segment AS role FROM speaker_time_segments WHERE session_id = $1 AND status = 'active'`,
      [sessionId],
    );
    for (const seg of endingParts.rows) {
      await syncSpeakerSegmentStateTx(client, {
        sessionId,
        userId: seg.user_id,
        role: seg.role,
        shouldCountActiveSpeaker: false,
      });
      await awardVerifiedActiveMicTimeXpTx(client, {
        sessionId,
        spaceId: sess.space_id,
        userId: seg.user_id,
      });
    }
    await client.query(
      `UPDATE session_seats
       SET occupant_user_id = NULL, occupant_participant_id = NULL, released_at = now(), updated_at = now()
       WHERE session_id = $1 AND occupant_user_id IS NOT NULL`,
      [sessionId],
    );
    await client.query(
      `UPDATE session_speaker_requests
       SET status = 'CANCELLED', updated_at = now()
       WHERE session_id = $1 AND status = 'PENDING'`,
      [sessionId],
    );

    const evtId = await recordSessionEventTx(client, {
      sessionId,
      spaceId: sess.space_id,
      actorId: actorUserId,
      eventType: 'session.ended',
      sessionVersion: version,
      metadata: { reason, endedByUserId: actorUserId },
    });
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SESSION',
      aggregateId: sessionId,
      spaceId: sess.space_id,
      sessionId,
      eventType: 'livekit.delete_room',
      payload: { livekitRoomName: sess.livekit_room_name },
    });
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SESSION',
      aggregateId: sessionId,
      spaceId: sess.space_id,
      sessionId,
      eventType: 'ws.session.ended',
      payload: {
        eventId: evtId,
        actorId: actorUserId,
        version,
        sessionId,
        spaceId: sess.space_id,
        reason,
      },
    });
  });

  const detail = await getSessionDetail(pool, sessionId, actorUserId);
  if (!detail) throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
  return { session: detail, livekitRoomName };
}

export async function authorizeSessionLiveKitMember(
  db: SqlExecutor,
  sessionId: string,
  userId: string,
  options: { moderatorCanPublish?: boolean } = {},
): Promise<{
  sessionId: string;
  spaceId: string;
  livekitRoomName: string;
  participantIdentity: string;
  username: string;
  role: VoiceSessionRole;
  managementRole: SessionManagementRole;
  stagePosition: SessionStagePosition;
  spaceRole: SpaceRole | null;
  canPublishAudio: boolean;
  coHostPermissions: CoHostPermissions;
}> {
  const res = await db.query<{
    session_id: string;
    space_id: string;
    session_status: VoiceSessionStatus;
    space_status: SpaceStatus;
    livekit_room_name: string;
    livekit_identity: string;
    username: string | null;
    user_status: string;
    role: VoiceSessionRole;
    management_role: SessionManagementRole | null;
    stage_position: SessionStagePosition | null;
    co_host_permissions: unknown;
  }>(
    `SELECT vs.id AS session_id, vs.space_id, vs.status AS session_status,
            s.status AS space_status, vs.livekit_room_name,
            sp.livekit_identity, u.username, u.status AS user_status,
            sp.role, sp.management_role, sp.stage_position, sp.co_host_permissions
     FROM voice_sessions vs
     JOIN spaces s ON s.id = vs.space_id
     JOIN users u ON u.id = $2
     LEFT JOIN session_participants sp
       ON sp.session_id = vs.id AND sp.user_id = $2 AND ${ACTIVE_SESSION_SP_PREDICATE}
     WHERE vs.id = $1`,
    [sessionId, userId],
  );
  const row = res.rows[0];
  if (!row) throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
  if (row.user_status !== 'active') {
    throw new AppError(403, 'ACCOUNT_RESTRICTED', 'Your account cannot connect to LiveKit.');
  }
  if (row.space_status !== 'ACTIVE') {
    throw new AppError(409, 'SPACE_NOT_ACTIVE', 'This Space is not active.');
  }
  if (row.session_status === 'CLOSED') {
    throw new AppError(410, 'SESSION_ENDED', 'This voice session has ended.');
  }
  if (row.session_status !== 'LIVE') {
    throw new AppError(409, 'SESSION_NOT_LIVE', 'This room is not accepting LiveKit connections.');
  }
  if (!(await hasActiveOwnerOrAdmin(db, sessionId))) {
    throw new AppError(409, 'ROOM_MANAGER_ABSENT', 'No Owner or Admin is currently present in this room.');
  }

  const spaceMember = await getSpaceMembershipRow(db, row.space_id, userId);
  assertNotSpaceBanned(spaceMember);
  if (!row.livekit_identity || !row.role) {
    throw new AppError(403, 'NOT_SESSION_PARTICIPANT', 'Join the voice session before requesting an audio token.');
  }

  const managementRole: SessionManagementRole =
    row.management_role ??
    (row.role === 'HOST' || row.role === 'CO_HOST' || row.role === 'MODERATOR' ? row.role : 'MEMBER');
  const stagePosition: SessionStagePosition =
    row.stage_position ?? (row.role === 'LISTENER' ? 'LISTENER' : 'SPEAKER');

  logMicAuthDiag({
    stage: 'DB_AUTH_RESULT',
    userId,
    spaceId: row.space_id,
    sessionId: row.session_id,
    spaceRole: spaceMember.role,
    sessionRole: row.role,
    stagePosition,
    managementRole,
    moderatorCanPublish: options.moderatorCanPublish,
    source: 'authorizeSessionLiveKitMember',
  });

  const canPublishAudio = resolveSessionLiveKitGrants(row.role, {
    moderatorCanPublish: options.moderatorCanPublish,
    managementRole,
    spaceRole: spaceMember.role,
    stagePosition,
    diagContext: {
      userId,
      spaceId: row.space_id,
      sessionId: row.session_id,
      source: 'authorizeSessionLiveKitMember',
    },
  }).canPublish;

  return {
    sessionId: row.session_id,
    spaceId: row.space_id,
    livekitRoomName: row.livekit_room_name,
    participantIdentity: row.livekit_identity,
    username: row.username ?? 'user',
    role: row.role,
    managementRole,
    stagePosition,
    spaceRole: spaceMember.role,
    canPublishAudio,
    coHostPermissions: parseCoHostPermissions(row.co_host_permissions),
  };
}

export async function mutateSessionParticipantRoleTx(
  pool: Pool,
  input: {
    sessionId: string;
    actorUserId: string;
    targetUserId: string;
    nextRole: VoiceSessionRole;
    preserveManagementOnStageChange?: boolean;
    stripManagementRole?: boolean;
    coHostPermissions?: Partial<CoHostPermissions>;
    operationKey?: string;
  },
): Promise<{
  participantId: string;
  spaceId: string;
  livekitRoomName: string;
  targetIdentity: string;
  previousRole: VoiceSessionRole;
  previousManagementRole: SessionManagementRole;
  previousStagePosition: SessionStagePosition;
  previousMuted: boolean;
  previousSeatNumber: number | null;
  nextRole: VoiceSessionRole;
  nextManagementRole: SessionManagementRole;
  nextStagePosition: SessionStagePosition;
  targetSpaceRole: SpaceRole | null;
  coHostPermissions: CoHostPermissions;
  seatNumber: number | null;
  version: number;
}> {
  return withTransaction(pool, async (client) => {
    const sessRes = await client.query<{
      id: string;
      space_id: string;
      started_by_user_id: string;
      status: VoiceSessionStatus;
      max_speakers: number;
      livekit_room_name: string;
    }>(
      `SELECT id, space_id, started_by_user_id, status, max_speakers, livekit_room_name
       FROM voice_sessions WHERE id = $1 FOR UPDATE`,
      [input.sessionId],
    );
    const sess = sessRes.rows[0];
    if (!sess) throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
    if (sess.status === 'CLOSED') {
      throw new AppError(410, 'SESSION_ENDED', 'Cannot change roles in an ended session.');
    }

    const actorSpace = await getSpaceMembershipRow(client, sess.space_id, input.actorUserId);
    const actorPart = await client.query<{
      role: VoiceSessionRole;
      management_role: SessionManagementRole;
    }>(
      `SELECT role, management_role FROM session_participants WHERE session_id = $1 AND user_id = $2 AND ${ACTIVE_SESSION_PREDICATE}`,
      [input.sessionId, input.actorUserId],
    );
    const targetPart = await client.query<{
      id: string;
      role: VoiceSessionRole;
      management_role: SessionManagementRole;
      stage_position: SessionStagePosition;
      co_host_permissions: unknown;
      status: SessionParticipantStatus;
      is_muted: boolean;
      livekit_identity: string;
    }>(
      `SELECT id, role, management_role, stage_position, co_host_permissions, status, is_muted, livekit_identity
       FROM session_participants
       WHERE session_id = $1 AND user_id = $2 AND ${ACTIVE_SESSION_PREDICATE}
       FOR UPDATE`,
      [input.sessionId, input.targetUserId],
    );
    const target = targetPart.rows[0];
    if (!target) {
      throw new AppError(404, 'PARTICIPANT_NOT_FOUND', 'Target user is not active in this session.');
    }

    // Ownership is permanent. No participant can be promoted to HOST.
    if (input.nextRole === 'HOST') {
      throw new AppError(
        409,
        'HOST_TRANSFER_DISABLED',
        'Room ownership is permanent and cannot be transferred.',
      );
    }

    const actorMgmt =
      actorPart.rows[0]?.management_role ??
      (actorPart.rows[0]?.role === 'HOST' || actorPart.rows[0]?.role === 'CO_HOST' || actorPart.rows[0]?.role === 'MODERATOR'
        ? actorPart.rows[0].role
        : actorPart.rows[0]?.role ?? null);
    const targetMgmt: SessionManagementRole =
      target.management_role ??
      (target.role === 'HOST' || target.role === 'CO_HOST' || target.role === 'MODERATOR'
        ? target.role
        : 'MEMBER');
    const targetStage: SessionStagePosition =
      target.stage_position ?? (target.role === 'LISTENER' ? 'LISTENER' : 'SPEAKER');
    const existingCoHostPerms = parseCoHostPermissions(target.co_host_permissions);

    // The original session Owner may change stage position, but can never lose
    // permanent Owner management authority, regardless of the mutable role fields.
    if (
      input.targetUserId === sess.started_by_user_id &&
      (
        input.nextRole === 'CO_HOST' ||
        input.nextRole === 'MODERATOR' ||
        input.stripManagementRole === true ||
        (input.nextRole === 'LISTENER' && input.preserveManagementOnStageChange === false)
      )
    ) {
      throw new AppError(
        403,
        'OWNER_ROLE_PROTECTED',
        'The permanent Owner role cannot be removed or downgraded.',
      );
    }

    const requiredPermission =
      input.nextRole === 'SPEAKER'
        ? 'session.speakers.promote'
        : input.nextRole === 'LISTENER'
          ? input.stripManagementRole
            ? 'session.co_hosts.manage'
            : 'session.speakers.demote'
          : input.nextRole === 'CO_HOST'
            ? 'session.co_hosts.manage'
            : 'session.participants.change_role';

    assertCanModerateSessionTarget({
      actorSessionRole: actorMgmt,
      actorSpaceRole: actorSpace.role,
      actorUserId: input.actorUserId,
      targetUserId: input.targetUserId,
      targetSessionRole: targetMgmt,
      requiredPermission,
      nextRole: input.nextRole,
    });

    const prevSeatRes = await client.query<{ seat_number: number }>(
      `SELECT seat_number FROM session_seats WHERE session_id = $1 AND occupant_user_id = $2`,
      [input.sessionId, input.targetUserId],
    );
    const previousSeatNumber = prevSeatRes.rows[0]?.seat_number ?? null;

    let nextManagementRole: SessionManagementRole = targetMgmt;
    let nextStagePosition: SessionStagePosition = targetStage;
    let nextCoHostPerms: CoHostPermissions = existingCoHostPerms;
    let seatNumber: number | null = previousSeatNumber;
    let nextMuted = target.is_muted;

    if (input.nextRole === 'CO_HOST') {
      if (targetMgmt !== 'HOST' && targetMgmt !== 'CO_HOST') {
        const hostCntRes = await client.query<{ cnt: number }>(
          `SELECT COUNT(*)::INT AS cnt
           FROM session_participants
           WHERE session_id = $1
             AND management_role IN ('HOST', 'CO_HOST')
             AND ${ACTIVE_SESSION_PREDICATE}`,
          [input.sessionId],
        );
        if ((hostCntRes.rows[0]?.cnt ?? 0) >= MAX_SESSION_HOSTS) {
          throw new AppError(
            409,
            'MAX_HOSTS_REACHED',
            `Maximum ${MAX_SESSION_HOSTS} concurrent hosts (1 primary host and 3 co-hosts) are allowed.`,
          );
        }
      }
      nextManagementRole = 'CO_HOST';
      nextCoHostPerms =
        input.coHostPermissions !== undefined
          ? { canClearChat: Boolean(input.coHostPermissions.canClearChat) }
          : existingCoHostPerms;
      // Granting CO_HOST preserves both existing seat occupancy and stage position cleanly.
    } else if (input.nextRole === 'MODERATOR') {
      nextManagementRole = 'MODERATOR';
      nextCoHostPerms = { canClearChat: false };
    } else if (input.nextRole === 'SPEAKER') {
      // Role and seating are strictly independent: promoting to SPEAKER grants voice without occupying a seat.
      nextManagementRole = input.stripManagementRole ? 'MEMBER' : targetMgmt;
      seatNumber = previousSeatNumber;
      nextStagePosition = 'SPEAKER';
      nextMuted = false;
    } else if (input.nextRole === 'LISTENER') {
      if (input.stripManagementRole) {
        nextManagementRole = 'MEMBER';
        nextCoHostPerms = { canClearChat: false };
      } else {
        // Stage demotion preserves management authority (HOST / CO_HOST / MODERATOR remain authorized).
        nextManagementRole = input.preserveManagementOnStageChange === false ? 'MEMBER' : targetMgmt;
        if (nextManagementRole === 'MEMBER') {
          nextCoHostPerms = { canClearChat: false };
        }
      }
      // Role and seating are strictly independent: demoting to LISTENER never removes a seat occupant.
      nextStagePosition = 'LISTENER';
      seatNumber = previousSeatNumber;
      nextMuted = true;
    }

    const compatNextRole = toCompatSessionRole(nextManagementRole, nextStagePosition);

    await client.query(
      `UPDATE session_participants
       SET role = $2,
           management_role = $3,
           stage_position = $4,
           co_host_permissions = $5::jsonb,
           is_muted = $6,
           role_updated_at = now(),
           role_updated_by = $7,
           updated_at = now()
       WHERE id = $1`,
      [
        target.id,
        compatNextRole,
        nextManagementRole,
        nextStagePosition,
        JSON.stringify(nextCoHostPerms),
        nextMuted,
        input.actorUserId,
      ],
    );

    await syncSpeakerSegmentStateTx(client, {
      sessionId: input.sessionId,
      userId: input.targetUserId,
      role: compatNextRole,
      shouldCountActiveSpeaker: nextStagePosition === 'SPEAKER' && !nextMuted,
    });
    if (nextStagePosition === 'LISTENER') {
      await awardVerifiedActiveMicTimeXpTx(client, {
        sessionId: input.sessionId,
        spaceId: sess.space_id,
        userId: input.targetUserId,
      });
    }

    const version = await bumpSessionVersionTx(client, input.sessionId);
    const evtName =
      nextManagementRole === 'HOST' && targetMgmt !== 'HOST'
        ? 'session.host.changed'
        : nextManagementRole === 'CO_HOST' && targetMgmt !== 'CO_HOST'
          ? 'session.host.co_host_added'
          : input.stripManagementRole && targetMgmt === 'CO_HOST' && nextManagementRole === 'MEMBER'
            ? 'session.host.co_host_removed'
            : nextStagePosition === 'SPEAKER' && targetStage === 'LISTENER'
              ? 'session.speaker.promoted'
              : nextStagePosition === 'LISTENER' && targetStage === 'SPEAKER'
                ? 'session.speaker.demoted'
                : 'session.participant.role_changed';

    const evtId = await recordSessionEventTx(client, {
      sessionId: input.sessionId,
      spaceId: sess.space_id,
      actorId: input.actorUserId,
      targetUserId: input.targetUserId,
      eventType: evtName,
      sessionVersion: version,
      metadata: {
        previousRole: target.role,
        nextRole: compatNextRole,
        managementRole: nextManagementRole,
        stagePosition: nextStagePosition,
        seatNumber,
      },
    });
    await recordModerationActionTx(client, {
      scopeType: 'SESSION',
      spaceId: sess.space_id,
      sessionId: input.sessionId,
      actorUserId: input.actorUserId,
      targetUserId: input.targetUserId,
      action: `role:${compatNextRole}:${nextStagePosition}`,
      metadata: { previousRole: target.role, managementRole: nextManagementRole, seatNumber },
    });
    const targetSpace = await getSpaceMembershipRow(client, sess.space_id, input.targetUserId);
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SESSION',
      aggregateId: input.sessionId,
      spaceId: sess.space_id,
      sessionId: input.sessionId,
      eventType: 'livekit.update_participant',
      targetUserId: input.targetUserId,
      targetIdentity: target.livekit_identity,
      operationKey: input.operationKey ?? null,
      payload: {
        livekitRoomName: sess.livekit_room_name,
        identity: target.livekit_identity,
        role: compatNextRole,
        managementRole: nextManagementRole,
        spaceRole: targetSpace.role,
        stagePosition: nextStagePosition,
      },
    });
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SESSION',
      aggregateId: input.sessionId,
      spaceId: sess.space_id,
      sessionId: input.sessionId,
      eventType: `ws.${evtName}`,
      targetUserId: input.targetUserId,
      payload: {
        eventId: evtId,
        actorId: input.actorUserId,
        version,
        userId: input.targetUserId,
        previousRole: target.role,
        nextRole: compatNextRole,
        managementRole: nextManagementRole,
        stagePosition: nextStagePosition,
        spaceRole: targetSpace.role,
        hostDesignation: hostDesignationForRole(nextManagementRole),
        seatNumber,
      },
    });

    return {
      participantId: target.id,
      spaceId: sess.space_id,
      livekitRoomName: sess.livekit_room_name,
      targetIdentity: target.livekit_identity,
      previousRole: target.role,
      previousManagementRole: targetMgmt,
      previousStagePosition: targetStage,
      previousMuted: target.is_muted,
      previousSeatNumber,
      nextRole: compatNextRole,
      nextManagementRole,
      nextStagePosition,
      targetSpaceRole: targetSpace.role,
      coHostPermissions: nextCoHostPerms,
      seatNumber,
      version,
    };
  });
}

export async function updateCoHostPermissionsTx(
  pool: Pool,
  input: {
    sessionId: string;
    actorUserId: string;
    targetUserId: string;
    canClearChat: boolean;
  },
): Promise<{
  sessionId: string;
  spaceId: string;
  userId: string;
  coHostPermissions: CoHostPermissions;
  version: number;
}> {
  return withTransaction(pool, async (client) => {
    const sessRes = await client.query<{ id: string; space_id: string; status: VoiceSessionStatus }>(
      `SELECT id, space_id, status FROM voice_sessions WHERE id = $1 FOR UPDATE`,
      [input.sessionId],
    );
    const sess = sessRes.rows[0];
    if (!sess) throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
    if (sess.status === 'CLOSED') throw new AppError(410, 'SESSION_ENDED', 'Session has ended.');

    const actorPart = await client.query<{ role: VoiceSessionRole; management_role: SessionManagementRole }>(
      `SELECT role, management_role FROM session_participants WHERE session_id = $1 AND user_id = $2 AND ${ACTIVE_SESSION_PREDICATE}`,
      [input.sessionId, input.actorUserId],
    );
    const actorMgmt = actorPart.rows[0]?.management_role ?? actorPart.rows[0]?.role ?? null;
    if (actorMgmt !== 'HOST' && actorMgmt !== 'CO_HOST') {
      throw new AppError(403, 'FORBIDDEN', 'Only the session Owner or an Admin can update Admin permissions.');
    }

    const targetPart = await client.query<{ id: string; management_role: SessionManagementRole }>(
      `SELECT id, management_role FROM session_participants
       WHERE session_id = $1 AND user_id = $2 AND ${ACTIVE_SESSION_PREDICATE} FOR UPDATE`,
      [input.sessionId, input.targetUserId],
    );
    const target = targetPart.rows[0];
    if (!target) throw new AppError(404, 'PARTICIPANT_NOT_FOUND', 'Target user is not in this session.');
    if (target.management_role !== 'CO_HOST') {
      throw new AppError(409, 'TARGET_NOT_CO_HOST', 'Permissions can only be customized for Co-hosts.');
    }

    // Every Admin can clear room chat; this legacy preference is retained as enabled.
    const nextPerms: CoHostPermissions = { canClearChat: true };
    await client.query(
      `UPDATE session_participants
       SET co_host_permissions = $2::jsonb, role_updated_at = now(), role_updated_by = $3, updated_at = now()
       WHERE id = $1`,
      [target.id, JSON.stringify(nextPerms), input.actorUserId],
    );

    const version = await bumpSessionVersionTx(client, input.sessionId);
    const evtId = await recordSessionEventTx(client, {
      sessionId: input.sessionId,
      spaceId: sess.space_id,
      actorId: input.actorUserId,
      targetUserId: input.targetUserId,
      eventType: 'session.participant.role_changed',
      sessionVersion: version,
      metadata: { coHostPermissions: nextPerms },
    });
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SESSION',
      aggregateId: input.sessionId,
      spaceId: sess.space_id,
      sessionId: input.sessionId,
      eventType: 'ws.session.participant.role_changed',
      targetUserId: input.targetUserId,
      payload: {
        eventId: evtId,
        actorId: input.actorUserId,
        version,
        userId: input.targetUserId,
        coHostPermissions: nextPerms,
      },
    });

    return {
      sessionId: input.sessionId,
      spaceId: sess.space_id,
      userId: input.targetUserId,
      coHostPermissions: nextPerms,
      version,
    };
  });
}

export async function revertSessionRoleAfterLiveKitFailure(
  pool: Pool,
  input: {
    sessionId: string;
    targetUserId: string;
    actorUserId: string;
    previousRole: VoiceSessionRole;
    previousManagementRole?: SessionManagementRole;
    previousStagePosition?: SessionStagePosition;
    previousMuted: boolean;
    operationKey?: string;
  },
): Promise<void> {
  await withTransaction(pool, async (client) => {
    const partRes = await client.query<{ id: string }>(
      `SELECT id FROM session_participants
       WHERE session_id = $1 AND user_id = $2 AND ${ACTIVE_SESSION_PREDICATE} FOR UPDATE`,
      [input.sessionId, input.targetUserId],
    );
    const part = partRes.rows[0];
    if (!part) return;
    const prevMgmt: SessionManagementRole =
      input.previousManagementRole ??
      (input.previousRole === 'HOST' || input.previousRole === 'CO_HOST' || input.previousRole === 'MODERATOR'
        ? input.previousRole
        : 'MEMBER');
    const prevStage: SessionStagePosition =
      input.previousStagePosition ?? (input.previousRole === 'LISTENER' ? 'LISTENER' : 'SPEAKER');
    await client.query(
      `UPDATE session_participants
       SET role = $2, management_role = $3, stage_position = $4, is_muted = $5,
           role_updated_at = now(), role_updated_by = $6, updated_at = now()
       WHERE id = $1`,
      [part.id, input.previousRole, prevMgmt, prevStage, input.previousMuted, input.actorUserId],
    );
    if (input.operationKey) {
      await client.query(
        `UPDATE outbox_events SET status = 'failed', last_error = 'Synchronous LiveKit permission sync failed', processed_at = now()
         WHERE operation_key = $1`,
        [input.operationKey],
      );
    }
  });
}

export async function setSessionParticipantMute(
  pool: Pool,
  input: {
    sessionId: string;
    actorUserId: string;
    targetUserId: string;
    muted: boolean;
    moderatorCanPublish?: boolean;
  },
): Promise<{ spaceId: string; livekitRoomName: string; targetIdentity: string; isMuted: boolean; version: number }> {
  return withTransaction(pool, async (client) => {
    const sessRes = await client.query<{
      id: string;
      space_id: string;
      status: VoiceSessionStatus;
      livekit_room_name: string;
    }>(`SELECT id, space_id, status, livekit_room_name FROM voice_sessions WHERE id = $1 FOR UPDATE`, [
      input.sessionId,
    ]);
    const sess = sessRes.rows[0];
    if (!sess) throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
    if (sess.status === 'CLOSED') throw new AppError(410, 'SESSION_ENDED', 'Session has ended.');

    const actorSpace = await getSpaceMembershipRow(client, sess.space_id, input.actorUserId);
    const actorPart = await client.query<{ role: VoiceSessionRole; management_role: SessionManagementRole }>(
      `SELECT role, management_role FROM session_participants WHERE session_id = $1 AND user_id = $2 AND ${ACTIVE_SESSION_PREDICATE}`,
      [input.sessionId, input.actorUserId],
    );
    const targetPart = await client.query<{
      id: string;
      role: VoiceSessionRole;
      management_role: SessionManagementRole;
      stage_position: SessionStagePosition;
      status: SessionParticipantStatus;
      is_backgrounded: boolean;
      livekit_identity: string;
    }>(
      `SELECT id, role, management_role, stage_position, status,
              COALESCE(is_backgrounded, FALSE) AS is_backgrounded, livekit_identity
       FROM session_participants
       WHERE session_id = $1 AND user_id = $2 AND ${ACTIVE_SESSION_PREDICATE} FOR UPDATE`,
      [input.sessionId, input.targetUserId],
    );
    const target = targetPart.rows[0];
    if (!target) throw new AppError(404, 'PARTICIPANT_NOT_FOUND', 'Target user is not in this session.');

    assertCanModerateSessionTarget({
      actorSessionRole: actorPart.rows[0]?.management_role ?? actorPart.rows[0]?.role ?? null,
      actorSpaceRole: actorSpace.role,
      actorUserId: input.actorUserId,
      targetUserId: input.targetUserId,
      targetSessionRole: target.management_role ?? target.role,
      requiredPermission: 'session.participants.mute',
    });

    const seatCheckRes = await client.query<{ seat_number: number }>(
      `SELECT seat_number
       FROM session_seats
       WHERE session_id = $1 AND occupant_user_id = $2 AND is_locked = FALSE
       LIMIT 1
       FOR UPDATE`,
      [input.sessionId, input.targetUserId],
    );
    const hasSeat = (seatCheckRes.rowCount ?? 0) > 0;

    const targetSpace = await getSpaceMembershipRow(client, sess.space_id, input.targetUserId);
    const targetGrants = resolveSessionLiveKitGrants(hasSeat ? 'SPEAKER' : 'LISTENER', {
      moderatorCanPublish: input.moderatorCanPublish,
      managementRole: target.management_role,
      spaceRole: targetSpace.role,
      stagePosition: hasSeat ? 'SPEAKER' : 'LISTENER',
    });
    if (!input.muted && (!hasSeat || !targetGrants.canPublish)) {
      throw new AppError(409, 'SPEAKER_SEAT_REQUIRED', 'Join an open speaker seat before unmuting your microphone.');
    }

    const effectiveMuted = !hasSeat ? true : input.muted;
    await client.query(`UPDATE session_participants SET is_muted = $2, updated_at = now() WHERE id = $1`, [
      target.id,
      effectiveMuted,
    ]);

    await syncSpeakerSegmentStateTx(client, {
      sessionId: input.sessionId,
      userId: input.targetUserId,
      role: hasSeat ? 'SPEAKER' : 'LISTENER',
      shouldCountActiveSpeaker:
        hasSeat && target.status === 'JOINED' && !target.is_backgrounded && targetGrants.canPublish && !effectiveMuted,
    });
    const version = await bumpSessionVersionTx(client, input.sessionId);
    const evtName = input.muted ? 'session.participant.muted' : 'session.participant.unmuted';
    const evtId = await recordSessionEventTx(client, {
      sessionId: input.sessionId,
      spaceId: sess.space_id,
      actorId: input.actorUserId,
      targetUserId: input.targetUserId,
      eventType: evtName,
      sessionVersion: version,
      metadata: { isMuted: input.muted },
    });
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SESSION',
      aggregateId: input.sessionId,
      spaceId: sess.space_id,
      sessionId: input.sessionId,
      eventType: 'livekit.mute_participant',
      targetUserId: input.targetUserId,
      targetIdentity: target.livekit_identity,
      payload: {
        livekitRoomName: sess.livekit_room_name,
        identity: target.livekit_identity,
        muted: input.muted,
      },
    });
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SESSION',
      aggregateId: input.sessionId,
      spaceId: sess.space_id,
      sessionId: input.sessionId,
      eventType: `ws.${evtName}`,
      targetUserId: input.targetUserId,
      payload: {
        eventId: evtId,
        actorId: input.actorUserId,
        version,
        userId: input.targetUserId,
        isMuted: input.muted,
      },
    });
    return {
      spaceId: sess.space_id,
      livekitRoomName: sess.livekit_room_name,
      targetIdentity: target.livekit_identity,
      isMuted: input.muted,
      version,
    };
  });
}

export async function removeSessionParticipant(
  pool: Pool,
  input: {
    sessionId: string;
    actorUserId: string;
    targetUserId: string;
    reason?: string;
    blockFromSpace?: boolean;
    permanentBlock?: boolean;
  },
): Promise<{
  spaceId: string;
  livekitRoomName: string;
  targetIdentity: string;
  participantCount: number;
  version: number;
  blockedInSpace: boolean;
  banType: 'PERMANENT' | 'TEMPORARY_24H' | null;
  banExpiresAt: string | null;
}> {
  return withTransaction(pool, async (client) => {
    const sessRes = await client.query<{
      id: string;
      space_id: string;
      status: VoiceSessionStatus;
      started_by_user_id: string;
      livekit_room_name: string;
    }>(`SELECT id, space_id, status, started_by_user_id, livekit_room_name FROM voice_sessions WHERE id = $1 FOR UPDATE`, [
      input.sessionId,
    ]);
    const sess = sessRes.rows[0];
    if (!sess) throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
    if (sess.status === 'CLOSED') throw new AppError(410, 'SESSION_ENDED', 'Session has ended.');

    const actorSpace = await getSpaceMembershipRow(client, sess.space_id, input.actorUserId);
    const actorPart = await client.query<{ role: VoiceSessionRole; management_role: SessionManagementRole }>(
      `SELECT role, management_role FROM session_participants WHERE session_id = $1 AND user_id = $2 AND ${ACTIVE_SESSION_PREDICATE}`,
      [input.sessionId, input.actorUserId],
    );
    const targetPart = await client.query<{
      id: string;
      role: VoiceSessionRole;
      management_role: SessionManagementRole;
      livekit_identity: string;
    }>(
      `SELECT id, role, management_role, livekit_identity FROM session_participants
       WHERE session_id = $1 AND user_id = $2 AND ${ACTIVE_SESSION_PREDICATE} FOR UPDATE`,
      [input.sessionId, input.targetUserId],
    );
    const target = targetPart.rows[0];
    if (!target) throw new AppError(404, 'PARTICIPANT_NOT_FOUND', 'Target user is not in this session.');

    // The original session/space Owner is permanent and cannot be kicked or blocked.
    if (input.targetUserId === sess.started_by_user_id) {
      throw new AppError(
        403,
        'OWNER_PROTECTED',
        'The permanent Owner cannot be removed from the voice session.',
      );
    }

    const targetSpace = await getSpaceMembershipRow(client, sess.space_id, input.targetUserId);
    assertCanModerateSessionTarget({
      actorSessionRole: actorPart.rows[0]?.management_role ?? actorPart.rows[0]?.role ?? null,
      actorSpaceRole: actorSpace.role,
      actorUserId: input.actorUserId,
      targetUserId: input.targetUserId,
      targetSessionRole: target.management_role ?? target.role,
      targetSpaceRole: targetSpace.role,
      requiredPermission: 'session.participants.remove',
    });

    const shouldBlockFromSpace = input.blockFromSpace !== false;
    const isPermanentBlock = input.permanentBlock !== false;
    let banType: 'PERMANENT' | 'TEMPORARY_24H' | null = null;
    let banExpiresAt: string | null = null;

    if (shouldBlockFromSpace) {
      const banRes = await blockUserFromSpaceTx(client, {
        spaceId: sess.space_id,
        actorUserId: input.actorUserId,
        targetUserId: input.targetUserId,
        permanentBlock: isPermanentBlock,
        reason: input.reason,
        removedSessionId: input.sessionId,
        requireExistingMembership: false,
      });
      banType = banRes.banType;
      banExpiresAt = banRes.banExpiresAt;
    }

    await client.query(
      `UPDATE session_participants
       SET status = 'REMOVED', connection_state = 'DISCONNECTED', left_at = now(),
           role = 'LISTENER', stage_position = 'LISTENER', is_muted = TRUE, updated_at = now()
       WHERE id = $1`,
      [target.id],
    );
    await syncSpeakerSegmentStateTx(client, {
      sessionId: input.sessionId,
      userId: input.targetUserId,
      role: 'LISTENER',
      shouldCountActiveSpeaker: false,
    });
    await awardVerifiedActiveMicTimeXpTx(client, {
      sessionId: input.sessionId,
      spaceId: sess.space_id,
      userId: input.targetUserId,
    });
    const releasedSeatRes = await client.query<{ id: string; seat_number: number }>(
      `UPDATE session_seats
       SET occupant_user_id = NULL, occupant_participant_id = NULL, released_at = now(), updated_at = now()
       WHERE session_id = $1 AND occupant_user_id = $2
       RETURNING id, seat_number`,
      [input.sessionId, input.targetUserId],
    );
    const releasedSeat = releasedSeatRes.rows[0] ?? null;
    const count = await syncSessionParticipantCountTx(client, input.sessionId);
    const version = await bumpSessionVersionTx(client, input.sessionId);
    if (releasedSeat) {
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: input.sessionId,
        spaceId: sess.space_id,
        sessionId: input.sessionId,
        eventType: 'ws.seat.released',
        targetUserId: input.targetUserId,
        payload: {
          sessionId: input.sessionId,
          spaceId: sess.space_id,
          seatId: releasedSeat.id,
          seatNumber: releasedSeat.seat_number,
          userId: input.targetUserId,
          occupied: false,
          occupant: null,
          version,
          timestamp: new Date().toISOString(),
        },
      });
    }

    await emitSessionSystemChatMessageTx(client, {
      spaceId: sess.space_id,
      sessionId: input.sessionId,
      actorUserId: input.actorUserId,
      subjectUserId: input.targetUserId,
      template: 'kicked',
      idempotencyKey: `system:kick:${input.sessionId}:${target.id}`,
      version,
    });

    const evtId = await recordSessionEventTx(client, {
      sessionId: input.sessionId,
      spaceId: sess.space_id,
      actorId: input.actorUserId,
      targetUserId: input.targetUserId,
      eventType: 'session.participant.removed',
      sessionVersion: version,
      metadata: { reason: input.reason ?? null, blockedInSpace: shouldBlockFromSpace, banType },
    });
    await recordModerationActionTx(client, {
      scopeType: 'SESSION',
      spaceId: sess.space_id,
      sessionId: input.sessionId,
      actorUserId: input.actorUserId,
      targetUserId: input.targetUserId,
      action: 'session_remove',
      reason: input.reason ?? null,
    });
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SESSION',
      aggregateId: input.sessionId,
      spaceId: sess.space_id,
      sessionId: input.sessionId,
      eventType: 'livekit.remove_participant',
      targetUserId: input.targetUserId,
      targetIdentity: target.livekit_identity,
      payload: { livekitRoomName: sess.livekit_room_name, identity: target.livekit_identity },
    });
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SESSION',
      aggregateId: input.sessionId,
      spaceId: sess.space_id,
      sessionId: input.sessionId,
      eventType: 'ws.session.participant.removed',
      targetUserId: input.targetUserId,
      payload: {
        eventId: evtId,
        actorId: input.actorUserId,
        version,
        userId: input.targetUserId,
        participantCount: count,
      },
    });
    return {
      spaceId: sess.space_id,
      livekitRoomName: sess.livekit_room_name,
      targetIdentity: target.livekit_identity,
      participantCount: count,
      version,
      blockedInSpace: shouldBlockFromSpace,
      banType,
      banExpiresAt,
    };
  });
}

export async function createSessionSpeakerRequest(
  pool: Pool,
  sessionId: string,
  userId: string,
): Promise<SessionSpeakerRequestItem> {
  let reqId = '';
  try {
    await withTransaction(pool, async (client) => {
      const partRes = await client.query<{
        id: string;
        space_id: string;
        role: VoiceSessionRole;
        stage_position: SessionStagePosition | null;
        session_status: VoiceSessionStatus;
      }>(
        `SELECT sp.id, sp.space_id, sp.role, sp.stage_position, vs.status AS session_status
         FROM session_participants sp
         JOIN voice_sessions vs ON vs.id = sp.session_id
         WHERE sp.session_id = $1 AND sp.user_id = $2 AND ${ACTIVE_SESSION_SP_PREDICATE}
         FOR UPDATE OF sp`,
        [sessionId, userId],
      );
      const part = partRes.rows[0];
      if (!part) {
        throw new AppError(403, 'NOT_SESSION_PARTICIPANT', 'Join the voice session before requesting to speak.');
      }
      if (part.session_status === 'CLOSED') {
        throw new AppError(410, 'SESSION_ENDED', 'This voice session has ended.');
      }
      const partStage = part.stage_position ?? (part.role === 'LISTENER' ? 'LISTENER' : 'SPEAKER');
      if (partStage !== 'LISTENER') {
        throw new AppError(409, 'ALREADY_SPEAKER', 'You already hold speaker or stage permissions.');
      }

      const ins = await client.query<{ id: string }>(
        `INSERT INTO session_speaker_requests (session_id, space_id, user_id, participant_id, status)
         VALUES ($1, $2, $3, $4, 'PENDING')
         RETURNING id`,
        [sessionId, part.space_id, userId, part.id],
      );
      reqId = ins.rows[0]!.id;

      const evtId = await recordSessionEventTx(client, {
        sessionId,
        spaceId: part.space_id,
        actorId: userId,
        targetUserId: userId,
        eventType: 'session.speaker.requested',
        metadata: { requestId: reqId },
      });
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: sessionId,
        spaceId: part.space_id,
        sessionId,
        eventType: 'ws.session.speaker.requested',
        targetUserId: userId,
        payload: { eventId: evtId, actorId: userId, requestId: reqId, userId },
      });
    });
  } catch (error) {
    mapPgError(error, {
      uq_session_speaker_requests_pending: {
        code: 'SPEAKER_REQUEST_ALREADY_PENDING',
        message: 'You already have a pending speaker request.',
      },
    });
  }

  const list = await pool.query<{
    id: string;
    session_id: string;
    space_id: string;
    user_id: string;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
    status: SessionSpeakerRequestItem['status'];
    reviewed_by: string | null;
    reviewed_at: Date | null;
    created_at: Date;
  }>(
    `SELECT sr.id, sr.session_id, sr.space_id, sr.user_id, u.username,
            COALESCE(up.display_name, u.username, 'User') AS display_name,
            up.avatar_id, sr.status, sr.reviewed_by, sr.reviewed_at, sr.created_at
     FROM session_speaker_requests sr
     JOIN users u ON u.id = sr.user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     WHERE sr.id = $1`,
    [reqId],
  );
  const r = list.rows[0]!;
  return {
    id: r.id,
    sessionId: r.session_id,
    spaceId: r.space_id,
    userId: r.user_id,
    username: r.username ?? '',
    displayName: r.display_name,
    avatarId: resolveAvatarId(r.avatar_id),
    status: r.status,
    reviewedBy: r.reviewed_by,
    reviewedAt: r.reviewed_at ? r.reviewed_at.toISOString() : null,
    createdAt: r.created_at.toISOString(),
  };
}

export async function listSessionSpeakerRequests(
  db: SqlExecutor,
  sessionId: string,
  viewerUserId: string,
): Promise<SessionSpeakerRequestItem[]> {
  const partRes = await db.query<{ space_id: string; role: VoiceSessionRole | null }>(
    `SELECT vs.space_id, sp.role
     FROM voice_sessions vs
     LEFT JOIN session_participants sp ON sp.session_id = vs.id AND sp.user_id = $2 AND ${ACTIVE_SESSION_SP_PREDICATE}
     WHERE vs.id = $1`,
    [sessionId, viewerUserId],
  );
  const row = partRes.rows[0];
  if (!row) throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
  const spaceMember = await getSpaceMembershipRow(db, row.space_id, viewerUserId);
  assertSessionPermission(
    row.role,
    spaceMember.role,
    'session.speakers.approve',
    'Only authorized moderators, co-hosts, or host can inspect speaker requests.',
  );

  const res = await db.query<{
    id: string;
    session_id: string;
    space_id: string;
    user_id: string;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
    status: SessionSpeakerRequestItem['status'];
    reviewed_by: string | null;
    reviewed_at: Date | null;
    created_at: Date;
  }>(
    `SELECT sr.id, sr.session_id, sr.space_id, sr.user_id, u.username,
            COALESCE(up.display_name, u.username, 'User') AS display_name,
            up.avatar_id, sr.status, sr.reviewed_by, sr.reviewed_at, sr.created_at
     FROM session_speaker_requests sr
     JOIN users u ON u.id = sr.user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     WHERE sr.session_id = $1 AND sr.status = 'PENDING'
     ORDER BY sr.created_at ASC`,
    [sessionId],
  );

  return res.rows.map((r) => ({
    id: r.id,
    sessionId: r.session_id,
    spaceId: r.space_id,
    userId: r.user_id,
    username: r.username ?? '',
    displayName: r.display_name,
    avatarId: resolveAvatarId(r.avatar_id),
    status: r.status,
    reviewedBy: r.reviewed_by,
    reviewedAt: r.reviewed_at ? r.reviewed_at.toISOString() : null,
    createdAt: r.created_at.toISOString(),
  }));
}

export async function reviewSessionSpeakerRequest(
  pool: Pool,
  input: { sessionId: string; requestId: string; reviewerUserId: string; approve: boolean },
): Promise<{
  spaceId: string;
  targetUserId: string;
  targetIdentity: string | null;
  livekitRoomName: string;
  approved: boolean;
  seatNumber: number | null;
  managementRole?: SessionManagementRole;
  spaceRole?: SpaceRole | null;
  previousRole?: VoiceSessionRole;
  version: number;
}> {
  return withTransaction(pool, async (client) => {
    const sessRes = await client.query<{
      id: string;
      space_id: string;
      status: VoiceSessionStatus;
      max_speakers: number;
      livekit_room_name: string;
    }>(`SELECT id, space_id, status, max_speakers, livekit_room_name FROM voice_sessions WHERE id = $1 FOR UPDATE`, [
      input.sessionId,
    ]);
    const sess = sessRes.rows[0];
    if (!sess) throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
    if (sess.status === 'CLOSED') throw new AppError(410, 'SESSION_ENDED', 'Session has ended.');

    const actorSpace = await getSpaceMembershipRow(client, sess.space_id, input.reviewerUserId);
    const actorPart = await client.query<{ role: VoiceSessionRole; management_role: SessionManagementRole }>(
      `SELECT role, management_role FROM session_participants WHERE session_id = $1 AND user_id = $2 AND ${ACTIVE_SESSION_PREDICATE}`,
      [input.sessionId, input.reviewerUserId],
    );
    assertSessionPermission(
      actorPart.rows[0]?.management_role ?? actorPart.rows[0]?.role ?? null,
      actorSpace.role,
      input.approve ? 'session.speakers.approve' : 'session.speakers.reject',
    );

    const reqRes = await client.query<{
      id: string;
      user_id: string;
      status: string;
    }>(
      `SELECT id, user_id, status
       FROM session_speaker_requests
       WHERE id = $1 AND session_id = $2
       FOR UPDATE`,
      [input.requestId, input.sessionId],
    );
    const req = reqRes.rows[0];
    if (!req) throw new AppError(404, 'SPEAKER_REQUEST_NOT_FOUND', 'Speaker request not found.');
    if (req.status !== 'PENDING') {
      throw new AppError(409, 'SPEAKER_REQUEST_ALREADY_RESOLVED', 'Speaker request has already been resolved.');
    }

    if (!input.approve) {
      await client.query(
        `UPDATE session_speaker_requests
         SET status = 'REJECTED', reviewed_by = $2, reviewed_at = now(), updated_at = now()
         WHERE id = $1`,
        [req.id, input.reviewerUserId],
      );
      const version = await bumpSessionVersionTx(client, input.sessionId);
      const evtId = await recordSessionEventTx(client, {
        sessionId: input.sessionId,
        spaceId: sess.space_id,
        actorId: input.reviewerUserId,
        targetUserId: req.user_id,
        eventType: 'session.speaker.rejected',
        sessionVersion: version,
        metadata: { requestId: req.id },
      });
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: input.sessionId,
        spaceId: sess.space_id,
        sessionId: input.sessionId,
        eventType: 'ws.session.speaker.rejected',
        targetUserId: req.user_id,
        payload: { eventId: evtId, actorId: input.reviewerUserId, version, userId: req.user_id, requestId: req.id },
      });
      return {
        spaceId: sess.space_id,
        targetUserId: req.user_id,
        targetIdentity: null,
        livekitRoomName: sess.livekit_room_name,
        approved: false,
        seatNumber: null,
        version,
      };
    }

    const targetPart = await client.query<{
      id: string;
      management_role: SessionManagementRole;
      livekit_identity: string;
    }>(
      `SELECT id, management_role, livekit_identity FROM session_participants
       WHERE session_id = $1 AND user_id = $2 AND ${ACTIVE_SESSION_PREDICATE} FOR UPDATE`,
      [input.sessionId, req.user_id],
    );
    const part = targetPart.rows[0];
    if (!part) {
      throw new AppError(409, 'PARTICIPANT_LEFT', 'Requester is no longer in the session.');
    }

    const existingSeatRes = await client.query<{ seat_number: number }>(
      `SELECT seat_number
       FROM session_seats
       WHERE session_id = $1 AND occupant_user_id = $2`,
      [input.sessionId, req.user_id],
    );
    const seatNumber = existingSeatRes.rows[0]?.seat_number ?? null;
    const targetSpace = await getSpaceMembershipRow(client, sess.space_id, req.user_id);

    const promotedCompatRole = toCompatSessionRole(part.management_role ?? 'MEMBER', 'SPEAKER');
    await client.query(
      `UPDATE session_participants
       SET role = $2, stage_position = 'SPEAKER', is_muted = FALSE, role_updated_at = now(), role_updated_by = $3, updated_at = now()
       WHERE id = $1`,
      [part.id, promotedCompatRole, input.reviewerUserId],
    );
    await syncSpeakerSegmentStateTx(client, {
      sessionId: input.sessionId,
      userId: req.user_id,
      role: seatNumber !== null ? 'SPEAKER' : 'LISTENER',
      shouldCountActiveSpeaker: seatNumber !== null,
    });
    await client.query(
      `UPDATE session_speaker_requests
       SET status = 'APPROVED', reviewed_by = $2, reviewed_at = now(), updated_at = now()
       WHERE id = $1`,
      [req.id, input.reviewerUserId],
    );

    const version = await bumpSessionVersionTx(client, input.sessionId);
    const opKey = `session_req:${req.id}:approve`;
    const evtId = await recordSessionEventTx(client, {
      sessionId: input.sessionId,
      spaceId: sess.space_id,
      actorId: input.reviewerUserId,
      targetUserId: req.user_id,
      eventType: 'session.speaker.approved',
      sessionVersion: version,
      metadata: {
        requestId: req.id,
        seatNumber,
        managementRole: part.management_role,
        spaceRole: targetSpace.role,
      },
    });
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SESSION',
      aggregateId: input.sessionId,
      spaceId: sess.space_id,
      sessionId: input.sessionId,
      eventType: 'livekit.update_participant',
      targetUserId: req.user_id,
      targetIdentity: part.livekit_identity,
      operationKey: opKey,
      payload: {
        livekitRoomName: sess.livekit_room_name,
        identity: part.livekit_identity,
        role: promotedCompatRole,
        managementRole: part.management_role ?? 'MEMBER',
        spaceRole: targetSpace.role,
        stagePosition: 'SPEAKER',
      },
    });
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SESSION',
      aggregateId: input.sessionId,
      spaceId: sess.space_id,
      sessionId: input.sessionId,
      eventType: 'ws.session.speaker.approved',
      targetUserId: req.user_id,
      payload: {
        eventId: evtId,
        actorId: input.reviewerUserId,
        version,
        userId: req.user_id,
        requestId: req.id,
        seatNumber,
        managementRole: part.management_role,
        spaceRole: targetSpace.role,
        stagePosition: 'SPEAKER',
      },
    });

    return {
      spaceId: sess.space_id,
      targetUserId: req.user_id,
      targetIdentity: part.livekit_identity,
      livekitRoomName: sess.livekit_room_name,
      approved: true,
      seatNumber,
      managementRole: part.management_role ?? 'MEMBER',
      spaceRole: targetSpace.role,
      previousRole: toCompatSessionRole(part.management_role ?? 'MEMBER', 'LISTENER'),
      version,
    };
  });
}

export async function listSessionMessages(
  db: SqlExecutor,
  sessionId: string,
  viewerUserId: string,
  options: { cursor?: string; after?: string; limit?: number } = {},
) {
  const sessRes = await db.query<{
    space_id: string;
    visibility: SpaceVisibility;
    chat_clear_version: number;
    chat_cleared_at: Date | null;
  }>(
    `SELECT vs.space_id, sp.visibility, vs.chat_clear_version, vs.chat_cleared_at
     FROM voice_sessions vs JOIN spaces sp ON sp.id = vs.space_id WHERE vs.id = $1`,
    [sessionId],
  );
  const sess = sessRes.rows[0];
  if (!sess) throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
  const spaceMember = await getSpaceMembershipRow(db, sess.space_id, viewerUserId);
  assertNotSpaceBanned(spaceMember);
  const partRes = await db.query<{ id: string }>(
    `SELECT id FROM session_participants WHERE session_id = $1 AND user_id = $2 LIMIT 1`,
    [sessionId, viewerUserId],
  );
  if (sess.visibility !== 'PUBLIC' && !spaceMember.role && (partRes.rowCount ?? 0) === 0) {
    throw new AppError(403, 'PRIVATE_SPACE_FORBIDDEN', 'Join the Space to inspect session chat.');
  }

  const limit = clampPageLimit(options.limit, 30, 50);
  const cursor = decodeCursor(options.cursor);
  const params: unknown[] = [sessionId, viewerUserId, limit + 1, sess.chat_cleared_at ?? null];
  let cursorSql = '';
  if (cursor) {
    params.push(new Date(cursor.ts), cursor.id);
    cursorSql = `AND (rm.created_at, rm.id) < ($5::timestamptz, $6::uuid)`;
  }

  const res = await db.query<{
    id: string;
    sender_user_id: string;
    kind: 'text' | 'gift' | 'system';
    body: string;
    metadata: unknown;
    created_at: Date;
    public_profile_id: string | null;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
    management_role: SessionManagementRole | null;
    stage_position: SessionStagePosition | null;
  }>(
    `SELECT rm.id, rm.sender_user_id, rm.kind, rm.body, rm.metadata, rm.created_at,
            u.public_profile_id, u.username, COALESCE(up.display_name, u.username, 'User') AS display_name, up.avatar_id,
            sp.management_role, sp.stage_position
     FROM room_messages rm
     JOIN users u ON u.id = rm.sender_user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     LEFT JOIN LATERAL (
       SELECT management_role, stage_position
       FROM session_participants s_part
       WHERE s_part.session_id = $1 AND s_part.user_id = rm.sender_user_id
       ORDER BY (s_part.left_at IS NULL) DESC, s_part.updated_at DESC
       LIMIT 1
     ) sp ON TRUE
     WHERE rm.session_id = $1
       AND rm.deleted_at IS NULL
       AND ($4::timestamptz IS NULL OR rm.created_at > $4::timestamptz)
       AND (
         rm.kind = 'system'
         OR NOT EXISTS (
           SELECT 1 FROM user_blocks ub
           WHERE (ub.blocker_user_id = $2 AND ub.blocked_user_id = rm.sender_user_id)
              OR (ub.blocker_user_id = rm.sender_user_id AND ub.blocked_user_id = $2)
         )
       )
       ${cursorSql}
     ORDER BY rm.created_at DESC, rm.id DESC
     LIMIT $3`,
    params,
  );

  const hasMore = res.rows.length > limit;
  const rows = hasMore ? res.rows.slice(0, limit) : res.rows;
  const oldest = rows[rows.length - 1];
  const chronological = [...rows].reverse();

  return {
    messages: chronological.map((m) => {
      const parsedMeta = parseMessageMetadata(m.metadata);
      return {
        id: m.id,
        sessionId,
        sender: {
          id: m.sender_user_id,
          ...(m.public_profile_id ? { publicProfileId: m.public_profile_id } : {}),
          username: m.username ?? '',
          displayName: m.display_name,
          avatarId: resolveAvatarId(m.avatar_id),
          ...(m.management_role ? { managementRole: m.management_role } : {}),
          ...(m.stage_position ? { stagePosition: m.stage_position } : {}),
        },
        kind: m.kind,
        body: m.body,
        ...parsedMeta,
        createdAt: m.created_at.toISOString(),
      };
    }),
    nextCursor: hasMore && oldest ? encodeCursor({ ts: oldest.created_at.toISOString(), id: oldest.id }) : null,
    chatClearVersion: Number(sess.chat_clear_version ?? 0),
    chatClearedAt: sess.chat_cleared_at ? sess.chat_cleared_at.toISOString() : null,
  };
}

export async function postSessionMessage(
  pool: Pool,
  input: {
    sessionId: string;
    senderUserId: string;
    body: string;
    idempotencyKey?: string;
    mentionedUserIds?: string[];
    mentions?: Array<{ userId: string; offset?: number; length?: number }>;
  },
) {
  return withTransaction(pool, async (client) => {
    const sessRes = await client.query<{ id: string; space_id: string; status: VoiceSessionStatus }>(
      `SELECT id, space_id, status FROM voice_sessions WHERE id = $1`,
      [input.sessionId],
    );
    const sess = sessRes.rows[0];
    if (!sess) throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
    if (sess.status === 'CLOSED') {
      throw new AppError(410, 'SESSION_ENDED', 'Cannot send chat messages after session ends.');
    }

    const partRes = await client.query<{
      id: string;
      management_role: SessionManagementRole;
      stage_position: SessionStagePosition;
    }>(
      `SELECT id, management_role, stage_position FROM session_participants
       WHERE session_id = $1 AND user_id = $2 AND ${ACTIVE_SESSION_PREDICATE}`,
      [input.sessionId, input.senderUserId],
    );
    const senderPart = partRes.rows[0];
    if (!senderPart) {
      throw new AppError(403, 'NOT_SESSION_PARTICIPANT', 'Join the voice session before sending messages.');
    }

    const trimmedBody = input.body.trim();

    if (input.idempotencyKey) {
      const existing = await client.query<{ resource_id: string | null }>(
        `SELECT resource_id FROM api_idempotency_keys
         WHERE user_id = $1 AND scope = 'session_message' AND idempotency_key = $2`,
        [input.senderUserId, `${input.sessionId}:${input.idempotencyKey}`.slice(0, 128)],
      );
      if (existing.rows[0]?.resource_id) {
        const prev = await client.query<{
          id: string;
          body: string;
          metadata: unknown;
          created_at: Date;
          public_profile_id: string | null;
          username: string | null;
          display_name: string;
          avatar_id: string | null;
        }>(
          `SELECT rm.id, rm.body, rm.metadata, rm.created_at, u.public_profile_id, u.username,
                  COALESCE(up.display_name, u.username, 'User') AS display_name, up.avatar_id
           FROM room_messages rm
           JOIN users u ON u.id = rm.sender_user_id
           LEFT JOIN user_profiles up ON up.user_id = u.id
           WHERE rm.id = $1 AND rm.deleted_at IS NULL`,
          [existing.rows[0].resource_id],
        );
        if (prev.rows[0]) {
          const m = prev.rows[0];
          const parsedMeta = parseMessageMetadata(m.metadata);
          return {
            created: false,
            spaceId: sess.space_id,
            message: {
              id: m.id,
              sessionId: input.sessionId,
              sender: {
                id: input.senderUserId,
                ...(m.public_profile_id ? { publicProfileId: m.public_profile_id } : {}),
                username: m.username ?? '',
                displayName: m.display_name,
                avatarId: resolveAvatarId(m.avatar_id),
                managementRole: senderPart.management_role,
                stagePosition: senderPart.stage_position,
              },
              kind: 'text' as const,
              body: m.body,
              ...parsedMeta,
              createdAt: m.created_at.toISOString(),
            },
          };
        }
      }
    }

    // Resolve and strictly authorize @mentions against active non-blocked room/space users.
    const orderedMentionRequests: Array<{ userId: string; offset?: number; length?: number }> = [];
    if (Array.isArray(input.mentions)) {
      for (const m of input.mentions) {
        orderedMentionRequests.push(m);
      }
    }
    if (Array.isArray(input.mentionedUserIds)) {
      const coveredIds = new Set(orderedMentionRequests.map((m) => m.userId));
      for (const uid of input.mentionedUserIds) {
        if (!coveredIds.has(uid)) {
          orderedMentionRequests.push({ userId: uid });
        }
      }
    }

    const resolvedMentions: SessionMentionItem[] = [];
    if (orderedMentionRequests.length > 0) {
      const uniqueIds = [...new Set(orderedMentionRequests.map((m) => m.userId))];
      const usersCheck = await client.query<{
        id: string;
        public_profile_id: string | null;
        username: string | null;
        display_name: string;
        is_blocked: boolean;
        is_space_banned: boolean;
        in_room_context: boolean;
      }>(
        `SELECT u.id,
                u.public_profile_id,
                u.username,
                COALESCE(NULLIF(btrim(up.display_name), ''), u.username, 'User') AS display_name,
                EXISTS (
                  SELECT 1 FROM user_blocks b
                  WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = u.id)
                     OR (b.blocker_user_id = u.id AND b.blocked_user_id = $1)
                ) AS is_blocked,
                EXISTS (
                  SELECT 1 FROM space_members ban_sm
                  WHERE ban_sm.space_id = $3
                    AND ban_sm.user_id = u.id
                    AND ban_sm.status = 'BANNED'
                    AND (ban_sm.ban_is_permanent = TRUE OR ban_sm.ban_expires_at IS NULL OR ban_sm.ban_expires_at > now())
                ) AS is_space_banned,
                (
                  EXISTS (
                    SELECT 1 FROM session_participants sp
                    WHERE sp.session_id = $2
                      AND sp.user_id = u.id
                      AND sp.status IN ('PENDING', 'JOINED', 'DISCONNECTED', 'LEFT')
                  )
                  OR EXISTS (
                    SELECT 1 FROM space_members sm
                    WHERE sm.space_id = $3 AND sm.user_id = u.id AND sm.status = 'ACTIVE'
                  )
                ) AS in_room_context
         FROM users u
         LEFT JOIN user_profiles up ON up.user_id = u.id
         WHERE u.id = ANY($4::uuid[]) AND u.status = 'active'`,
        [input.senderUserId, input.sessionId, sess.space_id, uniqueIds],
      );

      const userById = new Map(usersCheck.rows.map((r) => [r.id, r]));
      for (const reqItem of orderedMentionRequests) {
        const target = userById.get(reqItem.userId);
        if (!target) {
          throw new AppError(400, 'INVALID_MENTION_TARGET', 'One or more mentioned users do not exist.');
        }
        if (target.is_blocked || target.is_space_banned) {
          throw new AppError(403, 'MENTION_BLOCKED', 'Cannot mention a blocked user.');
        }
        if (!target.in_room_context) {
          throw new AppError(403, 'MENTION_NOT_IN_ROOM', 'Mentioned users must belong to this room or Space.');
        }

        let offset: number | undefined;
        let length: number | undefined;
        if (typeof reqItem.offset === 'number' && typeof reqItem.length === 'number') {
          if (reqItem.offset < 0 || reqItem.offset + reqItem.length > trimmedBody.length) {
            throw new AppError(400, 'INVALID_MENTION_SPAN', 'Mention offset exceeds message length.');
          }
          const spanText = trimmedBody.slice(reqItem.offset, reqItem.offset + reqItem.length);
          if (!spanText.startsWith('@')) {
            throw new AppError(400, 'INVALID_MENTION_SPAN', 'Mention span must start with @.');
          }
          offset = reqItem.offset;
          length = reqItem.length;
        }

        resolvedMentions.push({
          userId: target.id,
          displayName: target.display_name,
          username: target.username ?? '',
          ...(target.public_profile_id ? { publicProfileId: target.public_profile_id } : {}),
          ...(offset !== undefined ? { offset } : {}),
          ...(length !== undefined ? { length } : {}),
        });
      }
    }

    const msgMetadata = resolvedMentions.length > 0 ? { mentions: resolvedMentions } : {};

    const ins = await client.query<{ id: string; created_at: Date }>(
      `INSERT INTO room_messages (space_id, session_id, sender_user_id, kind, body, metadata)
       VALUES ($1, $2, $3, 'text', $4, $5::jsonb)
       RETURNING id, created_at`,
      [sess.space_id, input.sessionId, input.senderUserId, trimmedBody, JSON.stringify(msgMetadata)],
    );
    const msgRow = ins.rows[0]!;

    if (input.idempotencyKey) {
      await client.query(
        `INSERT INTO api_idempotency_keys (user_id, scope, idempotency_key, resource_id, response_payload)
         VALUES ($1, 'session_message', $2, $3, '{}'::jsonb)
         ON CONFLICT (user_id, scope, idempotency_key) DO UPDATE SET resource_id = EXCLUDED.resource_id`,
        [input.senderUserId, `${input.sessionId}:${input.idempotencyKey}`.slice(0, 128), msgRow.id],
      );
    }

    const userRes = await client.query<{
      public_profile_id: string | null;
      username: string | null;
      display_name: string;
      avatar_id: string | null;
    }>(
      `SELECT u.public_profile_id, u.username, COALESCE(up.display_name, u.username, 'User') AS display_name, up.avatar_id
       FROM users u LEFT JOIN user_profiles up ON up.user_id = u.id WHERE u.id = $1`,
      [input.senderUserId],
    );
    const u = userRes.rows[0]!;
    return {
      created: true,
      spaceId: sess.space_id,
      message: {
        id: msgRow.id,
        sessionId: input.sessionId,
        sender: {
          id: input.senderUserId,
          ...(u.public_profile_id ? { publicProfileId: u.public_profile_id } : {}),
          username: u.username ?? '',
          displayName: u.display_name,
          avatarId: resolveAvatarId(u.avatar_id),
          managementRole: senderPart.management_role,
          stagePosition: senderPart.stage_position,
        },
        kind: 'text' as const,
        body: trimmedBody,
        ...(resolvedMentions.length > 0 ? { mentions: resolvedMentions, metadata: msgMetadata } : {}),
        createdAt: msgRow.created_at.toISOString(),
      },
    };
  });
}

export async function clearSessionChatTx(
  pool: Pool,
  input: { sessionId: string; actorUserId: string },
): Promise<{
  sessionId: string;
  spaceId: string;
  clearVersion: number;
  clearedAt: string;
  clearedByUserId: string;
  clearedCount: number;
}> {
  return withTransaction(pool, async (client) => {
    const sessRes = await client.query<{
      id: string;
      space_id: string;
      status: VoiceSessionStatus;
      chat_clear_version: number;
    }>(
      `SELECT id, space_id, status, chat_clear_version
       FROM voice_sessions
       WHERE id = $1
       FOR UPDATE`,
      [input.sessionId],
    );
    const sess = sessRes.rows[0];
    if (!sess) {
      throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
    }
    if (sess.status === 'CLOSED') {
      throw new AppError(410, 'SESSION_ENDED', 'Cannot clear chat after a voice session has ended.');
    }

    const partRes = await client.query<{
      id: string;
      management_role: SessionManagementRole;
      stage_position: SessionStagePosition;
      co_host_permissions: unknown;
    }>(
      `SELECT id, management_role, stage_position, co_host_permissions
       FROM session_participants
       WHERE session_id = $1 AND user_id = $2 AND ${ACTIVE_SESSION_PREDICATE}`,
      [input.sessionId, input.actorUserId],
    );
    const part = partRes.rows[0];
    if (!part) {
      throw new AppError(403, 'NOT_SESSION_PARTICIPANT', 'Join this voice session before clearing chat.');
    }

    const allowed = hasSessionPermission(part.management_role, null, 'session.chat.clear', {
      stagePosition: part.stage_position,
      coHostPermissions: parseCoHostPermissions(part.co_host_permissions),
    });
    if (!allowed) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Only the session Owner or an Admin can clear room chat.',
      );
    }

    const tsRes = await client.query<{ now_ts: Date }>(`SELECT clock_timestamp() AS now_ts`);
    const clearedDate = tsRes.rows[0]!.now_ts;
    const nextVersion = Number(sess.chat_clear_version ?? 0) + 1;

    await client.query(
      `UPDATE voice_sessions
       SET chat_clear_version = $2,
           chat_cleared_at = $3,
           chat_cleared_by = $4,
           updated_at = now()
       WHERE id = $1`,
      [input.sessionId, nextVersion, clearedDate, input.actorUserId],
    );

    const delRes = await client.query(
      `UPDATE room_messages
       SET deleted_at = $2, deleted_by = $3
       WHERE session_id = $1
         AND deleted_at IS NULL
         AND created_at <= $2`,
      [input.sessionId, clearedDate, input.actorUserId],
    );

    const sessionVersion = await bumpSessionVersionTx(client, input.sessionId);
    await recordSessionEventTx(client, {
      sessionId: input.sessionId,
      spaceId: sess.space_id,
      actorId: input.actorUserId,
      eventType: 'session.chat.cleared',
      sessionVersion,
      metadata: {
        clearVersion: nextVersion,
        clearedAt: clearedDate.toISOString(),
        clearedCount: delRes.rowCount ?? 0,
      },
    });
    await recordModerationActionTx(client, {
      scopeType: 'SESSION',
      spaceId: sess.space_id,
      sessionId: input.sessionId,
      actorUserId: input.actorUserId,
      action: 'chat:clear',
      metadata: { clearVersion: nextVersion, clearedCount: delRes.rowCount ?? 0 },
    });

    return {
      sessionId: input.sessionId,
      spaceId: sess.space_id,
      clearVersion: nextVersion,
      clearedAt: clearedDate.toISOString(),
      clearedByUserId: input.actorUserId,
      clearedCount: delRes.rowCount ?? 0,
    };
  });
}

export async function deleteSessionMessage(
  pool: Pool,
  input: { sessionId: string; messageId: string; actorUserId: string },
): Promise<{ spaceId: string; messageId: string }> {
  return withTransaction(pool, async (client) => {
    const msgRes = await client.query<{
      id: string;
      session_id: string;
      space_id: string;
      sender_user_id: string;
      deleted_at: Date | null;
    }>(
      `SELECT id, session_id, space_id, sender_user_id, deleted_at
       FROM room_messages
       WHERE id = $1 AND session_id = $2
       FOR UPDATE`,
      [input.messageId, input.sessionId],
    );
    const msg = msgRes.rows[0];
    if (!msg || msg.deleted_at) {
      throw new AppError(404, 'MESSAGE_NOT_FOUND', 'Message not found.');
    }

    if (msg.sender_user_id !== input.actorUserId) {
      const spaceMember = await getSpaceMembershipRow(client, msg.space_id, input.actorUserId);
      const partRes = await client.query<{ role: VoiceSessionRole }>(
        `SELECT role FROM session_participants WHERE session_id = $1 AND user_id = $2 AND ${ACTIVE_SESSION_PREDICATE}`,
        [input.sessionId, input.actorUserId],
      );
      assertSessionPermission(
        partRes.rows[0]?.role ?? null,
        spaceMember.role,
        'session.chat.moderate',
        'You do not have permission to delete this chat message.',
      );
    }

    await client.query(
      `UPDATE room_messages SET deleted_at = now(), deleted_by = $2 WHERE id = $1`,
      [msg.id, input.actorUserId],
    );
    return { spaceId: msg.space_id, messageId: msg.id };
  });
}

export async function listUserActiveAndHistoricalSessions(
  db: SqlExecutor,
  userId: string,
  options: { activeOnly: boolean; cursor?: string; limit?: number },
) {
  const limit = clampPageLimit(options.limit, 15, 30);
  const cursor = decodeCursor(options.cursor);
  const params: unknown[] = [userId, limit + 1];
  const conditions = [`sp.user_id = $1`];
  if (options.activeOnly) {
    conditions.push(`${ACTIVE_SESSION_SP_PREDICATE}`);
    conditions.push(`vs.status <> 'CLOSED'`);
  }
  if (cursor) {
    params.push(new Date(cursor.ts), cursor.id);
    conditions.push(`(sp.joined_at, sp.id) < ($3::timestamptz, $4::uuid)`);
  }

  const res = await db.query<{
    part_id: string;
    session_id: string;
    space_id: string;
    space_name: string;
    space_type: SpaceType;
    session_title: string | null;
    session_status: VoiceSessionStatus;
    my_role: VoiceSessionRole;
    participant_count: number;
    joined_at: Date;
    left_at: Date | null;
    ended_at: Date | null;
  }>(
    `SELECT sp.id AS part_id, vs.id AS session_id, vs.space_id, s.name AS space_name,
            s.space_type, vs.title AS session_title, vs.status AS session_status,
            sp.role AS my_role, vs.participant_count, sp.joined_at, sp.left_at, vs.ended_at
     FROM session_participants sp
     JOIN voice_sessions vs ON vs.id = sp.session_id
     JOIN spaces s ON s.id = vs.space_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY sp.joined_at DESC, sp.id DESC
     LIMIT $2`,
    params,
  );

  const hasMore = res.rows.length > limit;
  const rows = hasMore ? res.rows.slice(0, limit) : res.rows;
  const last = rows[rows.length - 1];
  return {
    sessions: rows.map((r) => ({
      sessionId: r.session_id,
      spaceId: r.space_id,
      spaceName: r.space_name,
      spaceType: r.space_type,
      title: r.session_title,
      status: r.session_status,
      myRole: r.my_role,
      participantCount: r.participant_count,
      joinedAt: r.joined_at.toISOString(),
      leftAt: r.left_at ? r.left_at.toISOString() : null,
      endedAt: r.ended_at ? r.ended_at.toISOString() : null,
    })),
    nextCursor: hasMore && last ? encodeCursor({ ts: last.joined_at.toISOString(), id: last.part_id }) : null,
  };
}

export async function sweepEmptyVoiceSessions(
  pool: Pool,
  emptyGraceSeconds: number,
): Promise<Array<{ sessionId: string; spaceId: string; livekitRoomName: string }>> {
  return withTransaction(pool, async (client) => {
    const expired = await client.query<{
      id: string;
      space_id: string;
      livekit_room_name: string;
    }>(
      `UPDATE voice_sessions
       SET status = 'CLOSED',
           ended_at = now(),
           ended_reason = 'empty_timeout',
           participant_count = 0,
           version = version + 1,
           updated_at = now()
       WHERE status = 'EMPTY'
         AND empty_since_at IS NOT NULL
         AND empty_since_at < now() - make_interval(secs => $1)
       RETURNING id, space_id, livekit_room_name`,
      [Math.max(10, emptyGraceSeconds)],
    );

    for (const s of expired.rows) {
      await client.query(
        `UPDATE session_seats
         SET occupant_user_id = NULL, occupant_participant_id = NULL, released_at = now(), updated_at = now()
         WHERE session_id = $1 AND occupant_user_id IS NOT NULL`,
        [s.id],
      );
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: s.id,
        spaceId: s.space_id,
        sessionId: s.id,
        eventType: 'livekit.delete_room',
        payload: { livekitRoomName: s.livekit_room_name },
      });
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: s.id,
        spaceId: s.space_id,
        sessionId: s.id,
        eventType: 'ws.session.ended',
        payload: { sessionId: s.id, spaceId: s.space_id, reason: 'empty_timeout' },
      });
    }

    return expired.rows.map((r) => ({
      sessionId: r.id,
      spaceId: r.space_id,
      livekitRoomName: r.livekit_room_name,
    }));
  });
}


export async function finalizeSessionGraceExpired(
  pool: Pool,
  limit = 100,
): Promise<Array<{ sessionId: string; spaceId: string; userId: string }>> {
  const expiredRows = await pool.query<{ id: string; session_id: string; space_id: string; user_id: string }>(
    `SELECT id, session_id, space_id, user_id
     FROM session_participants
     WHERE ${ACTIVE_SESSION_PREDICATE}
       AND reconnect_grace_expires_at IS NOT NULL
       AND reconnect_grace_expires_at < now()
     ORDER BY reconnect_grace_expires_at ASC
     LIMIT $1`,
    [limit],
  );
  const finalized: Array<{ sessionId: string; spaceId: string; userId: string }> = [];
  for (const row of expiredRows.rows) {
    await leaveVoiceSession(pool, row.session_id, row.user_id).catch(() => { });
    finalized.push({ sessionId: row.session_id, spaceId: row.space_id, userId: row.user_id });
  }
  return finalized;
}

export async function processVoiceSessionWebhookEventTx(
  client: PoolClient,
  event: {
    id: string;
    event: string;
    createdAt: Date;
    roomName: string | null;
    participantIdentity: string | null;
    trackSid?: string | null;
    trackType?: string | null;
  },
  graceSeconds = 60,
): Promise<{
  duplicate: boolean;
  applied: boolean;
  reason?: string;
  sessionId?: string;
  spaceId?: string;
  userId?: string;
  sessionVersion?: number;
} | null> {
  if (!event.roomName) return null;

  const sessRes = await client.query<{
    id: string;
    space_id: string;
    status: VoiceSessionStatus;
    host_user_id: string;
    livekit_room_name: string;
  }>(
    `SELECT id, space_id, status, host_user_id, livekit_room_name
     FROM voice_sessions
     WHERE livekit_room_name = $1
     FOR UPDATE`,
    [event.roomName],
  );
  const sess = sessRes.rows[0];
  if (!sess) return null;

  if (event.event === 'room_started') {
    if (sess.status === 'CLOSED') {
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: sess.id,
        spaceId: sess.space_id,
        sessionId: sess.id,
        eventType: 'livekit.delete_room',
        payload: { livekitRoomName: sess.livekit_room_name },
      });
      return { duplicate: false, applied: false, reason: 'session_closed', sessionId: sess.id, spaceId: sess.space_id };
    }
    const up = await client.query<{ version: string | number }>(
      `UPDATE voice_sessions
       SET status = CASE WHEN status IN ('CREATED', 'OPEN', 'EMPTY') THEN 'LIVE' ELSE status END,
           live_at = COALESCE(live_at, $2),
           empty_since_at = NULL,
           last_activity_at = GREATEST(last_activity_at, $2),
           version = version + 1,
           updated_at = now()
       WHERE id = $1
       RETURNING version`,
      [sess.id, event.createdAt],
    );
    const version = Number(up.rows[0]?.version ?? 1);
    const evtId = await recordSessionEventTx(client, {
      sessionId: sess.id,
      spaceId: sess.space_id,
      eventType: 'session.started',
      sessionVersion: version,
      metadata: { webhookEventId: event.id },
    });
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SESSION',
      aggregateId: sess.id,
      spaceId: sess.space_id,
      sessionId: sess.id,
      eventType: 'ws.session.started',
      payload: { eventId: evtId, version, sessionId: sess.id, viaWebhook: true },
    });
    return { duplicate: false, applied: true, sessionId: sess.id, spaceId: sess.space_id, sessionVersion: version };
  }

  if (event.event === 'participant_joined' && event.participantIdentity) {
    if (sess.status === 'CLOSED') {
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: sess.id,
        spaceId: sess.space_id,
        sessionId: sess.id,
        eventType: 'livekit.delete_room',
        payload: { livekitRoomName: sess.livekit_room_name },
      });
      return { duplicate: false, applied: false, reason: 'session_closed' };
    }
    const partRes = await client.query<{
      id: string;
      user_id: string;
      disconnected_at: Date | null;
      left_at: Date | null;
      updated_at: Date;
    }>(
      `SELECT id, user_id, disconnected_at, left_at, updated_at
       FROM session_participants
       WHERE session_id = $1 AND livekit_identity = $2
       ORDER BY created_at DESC LIMIT 1`,
      [sess.id, event.participantIdentity],
    );
    const part = partRes.rows[0];
    if (!part || part.left_at !== null || part.updated_at.getTime() > event.createdAt.getTime()) {
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: sess.id,
        spaceId: sess.space_id,
        sessionId: sess.id,
        eventType: 'livekit.remove_participant',
        targetIdentity: event.participantIdentity,
        payload: { livekitRoomName: sess.livekit_room_name, identity: event.participantIdentity },
      });
      return { duplicate: false, applied: false, reason: 'stale_or_unauthorized_join' };
    }

    const wasDisconnected = Boolean(part.disconnected_at);
    await client.query(
      `UPDATE session_participants
       SET status = 'JOINED',
           connection_state = 'CONNECTED',
           disconnected_at = NULL,
           reconnect_grace_expires_at = NULL,
           last_seen_at = GREATEST(COALESCE(last_seen_at, $2), $2),
           updated_at = GREATEST(updated_at, $2)
       WHERE id = $1`,
      [part.id, event.createdAt],
    );
    await client.query(
      `UPDATE voice_sessions
       SET status = CASE WHEN status IN ('CREATED', 'OPEN', 'EMPTY') THEN 'LIVE' ELSE status END,
           live_at = COALESCE(live_at, $2),
           empty_since_at = NULL,
           last_activity_at = now(),
           updated_at = now()
       WHERE id = $1`,
      [sess.id, event.createdAt],
    );
    const version = await bumpSessionVersionTx(client, sess.id);
    const evtName = wasDisconnected ? 'session.participant.reconnected' : 'session.participant.joined';
    const evtId = await recordSessionEventTx(client, {
      sessionId: sess.id,
      spaceId: sess.space_id,
      actorId: part.user_id,
      targetUserId: part.user_id,
      eventType: evtName,
      sessionVersion: version,
      metadata: { webhookEventId: event.id },
    });
    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SESSION',
      aggregateId: sess.id,
      spaceId: sess.space_id,
      sessionId: sess.id,
      eventType: `ws.${evtName}`,
      targetUserId: part.user_id,
      payload: { eventId: evtId, version, participantId: part.user_id, viaWebhook: true },
    });
    return { duplicate: false, applied: true, sessionId: sess.id, spaceId: sess.space_id, userId: part.user_id, sessionVersion: version };
  }

  if (
    (event.event === 'participant_left' || event.event === 'participant_connection_aborted') &&
    event.participantIdentity
  ) {
    const partRes = await client.query<{
      id: string;
      user_id: string;
      role: VoiceSessionRole;
      updated_at: Date;
      last_seen_at: Date | null;
    }>(
      `SELECT id, user_id, role, updated_at, last_seen_at
       FROM session_participants
       WHERE session_id = $1 AND ${ACTIVE_SESSION_PREDICATE} AND livekit_identity = $2
       ORDER BY created_at DESC LIMIT 1`,
      [sess.id, event.participantIdentity],
    );
    const part = partRes.rows[0];
    if (!part) return { duplicate: false, applied: false, reason: 'stale_or_absent_leave' };

    const newestTouch = Math.max(part.updated_at.getTime(), part.last_seen_at?.getTime() ?? 0);
    if (newestTouch > event.createdAt.getTime()) {
      return { duplicate: false, applied: false, reason: 'stale_leave_before_reconnect' };
    }

    const effectiveGrace = Math.min(Math.max(graceSeconds, 10), 60);
    const graceUntil = new Date(Math.max(event.createdAt.getTime(), Date.now()) + effectiveGrace * 1000);
    await client.query(
      `UPDATE session_participants
       SET status = 'DISCONNECTED',
           connection_state = 'RECONNECTING',
           disconnected_at = COALESCE(disconnected_at, $2),
           reconnect_grace_expires_at = $3,
           updated_at = GREATEST(updated_at, $2)
       WHERE id = $1`,
      [part.id, event.createdAt, graceUntil],
    );
    await syncSpeakerSegmentStateTx(client, {
      sessionId: sess.id,
      userId: part.user_id,
      role: part.role,
      shouldCountActiveSpeaker: false,
    });
    return { duplicate: false, applied: true, sessionId: sess.id, spaceId: sess.space_id, userId: part.user_id };
  }

  if (
    (event.event === 'track_published' || event.event === 'track_unpublished') &&
    event.participantIdentity
  ) {
    const partRes = await client.query<{
      id: string;
      user_id: string;
      role: VoiceSessionRole;
      stage_position: SessionStagePosition;
      is_backgrounded: boolean;
    }>(
      `SELECT id, user_id, role, stage_position, COALESCE(is_backgrounded, FALSE) AS is_backgrounded
       FROM session_participants
       WHERE session_id = $1 AND ${ACTIVE_SESSION_PREDICATE} AND livekit_identity = $2 LIMIT 1`,
      [sess.id, event.participantIdentity],
    );
    const part = partRes.rows[0];
    if (!part) return { duplicate: false, applied: false, reason: 'member_not_active' };
    if (
      event.event === 'track_published' &&
      (part.role === 'LISTENER' || part.stage_position === 'LISTENER' || part.is_backgrounded)
    ) {
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: sess.id,
        spaceId: sess.space_id,
        sessionId: sess.id,
        eventType: part.is_backgrounded ? 'livekit.mute_participant' : 'livekit.update_participant',
        targetUserId: part.user_id,
        targetIdentity: event.participantIdentity,
        payload: part.is_backgrounded
          ? { livekitRoomName: sess.livekit_room_name, identity: event.participantIdentity, muted: true }
          : {
            livekitRoomName: sess.livekit_room_name,
            identity: event.participantIdentity,
            role: part.role,
            stagePosition: 'LISTENER',
          },
      });
      return {
        duplicate: false,
        applied: false,
        reason: part.is_backgrounded ? 'background_publish_rejected' : 'listener_publish_rejected',
      };
    }
    const nextMuted = event.event === 'track_unpublished';
    await client.query(
      `UPDATE session_participants SET is_muted = $2, updated_at = now() WHERE id = $1`,
      [part.id, nextMuted],
    );
    await syncSpeakerSegmentStateTx(client, {
      sessionId: sess.id,
      userId: part.user_id,
      role: part.role,
      shouldCountActiveSpeaker: part.role !== 'LISTENER' && !nextMuted && !part.is_backgrounded,
    });
    const version = await bumpSessionVersionTx(client, sess.id);
    return { duplicate: false, applied: true, sessionId: sess.id, spaceId: sess.space_id, userId: part.user_id, sessionVersion: version };
  }

  if (event.event === 'room_finished') {
    await recordSessionEventTx(client, {
      sessionId: sess.id,
      spaceId: sess.space_id,
      eventType: 'session.empty',
      metadata: { webhookEventId: event.id, source: 'room_finished' },
    });
    return { duplicate: false, applied: true, sessionId: sess.id, spaceId: sess.space_id };
  }

  return { duplicate: false, applied: false, reason: 'ignored_event_type' };
}

/**
 * Awards MIC_ACTIVATION (+5 Space XP) and permanent one-time NEW_USER_MIC_BONUS (+10 Space XP)
 * ONLY after DB role transition, unlocked seat assignment, and LiveKit permission grant are confirmed.
 */
export async function confirmMicActivationXp(
  pool: Pool,
  input: {
    sessionId: string;
    userId: string;
  },
): Promise<{ micActivationXp: number; newUserBonusXp: number }> {
  return withTransaction(pool, async (client) => {
    const res = await client.query<{
      id: string;
      space_id: string;
      role: VoiceSessionRole;
      stage_position: SessionStagePosition | null;
      status: SessionParticipantStatus;
    }>(
      `SELECT sp.id, sp.space_id, sp.role, sp.stage_position, sp.status
       FROM session_participants sp
       JOIN voice_sessions vs ON vs.id = sp.session_id
       WHERE sp.session_id = $1
         AND sp.user_id = $2
         AND sp.left_at IS NULL
         AND sp.status = 'JOINED'
         AND vs.status <> 'CLOSED'
       FOR UPDATE OF sp`,
      [input.sessionId, input.userId],
    );
    const row = res.rows[0];
    const stagePos = row ? (row.stage_position ?? (row.role === 'LISTENER' ? 'LISTENER' : 'SPEAKER')) : null;
    if (!row || stagePos !== 'SPEAKER') {
      return { micActivationXp: 0, newUserBonusXp: 0 };
    }
    return awardMicActivationAndNewTagBonusTx(client, {
      sessionId: input.sessionId,
      spaceId: row.space_id,
      userId: input.userId,
      referenceId: row.id,
    });
  });
}

export async function reconcileSessionListenerMilestones(
  pool: Pool,
  input: {
    sessionId: string;
    spaceId: string;
    onlinePresenceUserIds?: ReadonlySet<string> | null;
  },
) {
  return withTransaction(pool, async (client) => {
    const sessCheck = await client.query<{ status: VoiceSessionStatus }>(
      `SELECT status FROM voice_sessions WHERE id = $1 FOR UPDATE`,
      [input.sessionId],
    );
    const sessStatus = sessCheck.rows[0]?.status;
    if (!sessStatus || sessStatus === 'CLOSED') {
      return { qualifiedListenerCount: 0, awardedXp: 0, newlyAwardedThresholds: [] as number[] };
    }
    return reconcileListenerMilestonesTx(client, input);
  });
}

export async function recordSessionParticipantHeartbeat(
  pool: Pool,
  input: {
    sessionId: string;
    userId: string;
    isBackgrounded?: boolean;
    onlinePresenceUserIds?: ReadonlySet<string> | null;
  },
): Promise<{
  spaceId: string;
  role: VoiceSessionRole;
  isMuted: boolean;
  isBackgrounded: boolean;
  activeMicXpAwarded: number;
  listenerMilestoneXpAwarded: number;
}> {
  return withTransaction(pool, async (client) => {
    const partRes = await client.query<{
      id: string;
      space_id: string;
      role: VoiceSessionRole;
      stage_position: SessionStagePosition | null;
      status: SessionParticipantStatus;
      is_muted: boolean;
      is_backgrounded: boolean;
      session_status: VoiceSessionStatus;
      livekit_room_name: string;
      livekit_identity: string;
    }>(
      `SELECT sp.id, sp.space_id, sp.role, sp.stage_position, sp.status, sp.is_muted,
              COALESCE(sp.is_backgrounded, FALSE) AS is_backgrounded,
              vs.status AS session_status, vs.livekit_room_name, sp.livekit_identity
       FROM session_participants sp
       JOIN voice_sessions vs ON vs.id = sp.session_id
       WHERE sp.session_id = $1 AND sp.user_id = $2 AND sp.left_at IS NULL
       FOR UPDATE OF sp`,
      [input.sessionId, input.userId],
    );
    const part = partRes.rows[0];
    if (!part || part.session_status === 'CLOSED') {
      throw new AppError(404, 'SESSION_NOT_FOUND', 'Active session membership not found.');
    }

    const nextBackgrounded =
      typeof input.isBackgrounded === 'boolean' ? input.isBackgrounded : part.is_backgrounded;
    const seatRes = await client.query<{ seat_number: number }>(
      `SELECT seat_number
       FROM session_seats
       WHERE session_id = $1 AND occupant_user_id = $2 AND is_locked = FALSE
       LIMIT 1`,
      [input.sessionId, input.userId],
    );
    const hasSeat = (seatRes.rowCount ?? 0) > 0;
    const effectiveRole: VoiceSessionRole = hasSeat ? 'SPEAKER' : 'LISTENER';
    const nextMuted = !hasSeat || nextBackgrounded ? true : part.is_muted;

    await client.query(
      `UPDATE session_participants
       SET status = 'JOINED',
           connection_state = 'CONNECTED',
           disconnected_at = NULL,
           reconnect_grace_expires_at = NULL,
           is_backgrounded = $2,
           backgrounded_at = CASE WHEN $2 THEN COALESCE(backgrounded_at, now()) ELSE NULL END,
           role = $4,
           stage_position = $4,
           is_muted = $3,
           last_seen_at = now(),
           updated_at = now()
       WHERE id = $1`,
      [part.id, nextBackgrounded, nextMuted, effectiveRole],
    );

    const isSessionOpen = part.session_status === 'LIVE' || part.session_status === 'OPEN';
    const shouldCountMic = hasSeat && isSessionOpen && !nextMuted && !nextBackgrounded;

    await syncSpeakerSegmentStateTx(client, {
      sessionId: input.sessionId,
      userId: input.userId,
      role: effectiveRole,
      shouldCountActiveSpeaker: shouldCountMic,
    });

    const micXpRes = await awardVerifiedActiveMicTimeXpTx(client, {
      sessionId: input.sessionId,
      spaceId: part.space_id,
      userId: input.userId,
    });

    if (typeof input.isBackgrounded === 'boolean' && input.isBackgrounded !== part.is_backgrounded) {
      const version = await bumpSessionVersionTx(client, input.sessionId);
      if (nextBackgrounded) {
        await enqueueRoom2OutboxTx(client, {
          aggregateType: 'SESSION',
          aggregateId: input.sessionId,
          spaceId: part.space_id,
          sessionId: input.sessionId,
          eventType: 'livekit.mute_participant',
          targetUserId: input.userId,
          targetIdentity: part.livekit_identity,
          payload: {
            livekitRoomName: part.livekit_room_name,
            identity: part.livekit_identity,
            muted: true,
          },
        });
      }
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: input.sessionId,
        spaceId: part.space_id,
        sessionId: input.sessionId,
        eventType: 'ws.session.participant.backgrounded',
        targetUserId: input.userId,
        payload: {
          sessionId: input.sessionId,
          userId: input.userId,
          isBackgrounded: nextBackgrounded,
          isMuted: nextMuted,
          version,
        },
      });
    }

    const listenerRes = await reconcileListenerMilestonesTx(client, {
      sessionId: input.sessionId,
      spaceId: part.space_id,
      onlinePresenceUserIds: input.onlinePresenceUserIds,
    });

    return {
      spaceId: part.space_id,
      role: part.role,
      isMuted: nextMuted,
      isBackgrounded: nextBackgrounded,
      activeMicXpAwarded: micXpRes.xpAwarded,
      listenerMilestoneXpAwarded: listenerRes.awardedXp,
    };
  });
}

export interface SessionSeatMutationResult {
  sessionId: string;
  spaceId: string;
  seatId: string | null;
  seatNumber: number | null;
  previousSeatId: string | null;
  previousSeatNumber: number | null;
  userId: string;
  occupied: boolean;
  occupant: SessionSeatItem['occupant'] | null;
  version: number;
  timestamp: string;
  noop?: boolean;
}

export interface SessionSeatsSnapshotResult {
  sessionId: string;
  spaceId: string;
  version: number;
  maxSpeakers: number;
  speakerCount: number;
  occupiedSeatCount: number;
  seats: SessionSeatItem[];
}

export async function claimSessionSeatTx(
  pool: Pool,
  input: { sessionId: string; userId: string; seatId: string },
): Promise<SessionSeatMutationResult> {
  try {
    return await withTransaction(pool, async (client) => {
      const sessRes = await client.query<{
        id: string;
        space_id: string;
        status: VoiceSessionStatus;
        version: number;
        livekit_room_name: string;
      }>(
        `SELECT id, space_id, status, version, livekit_room_name
         FROM voice_sessions
         WHERE id = $1
         FOR UPDATE`,
        [input.sessionId],
      );
      const sess = sessRes.rows[0];
      if (!sess) {
        throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
      }
      if (sess.status !== 'LIVE' || !(await hasActiveOwnerOrAdmin(client, input.sessionId))) {
        throw new AppError(409, 'ROOM_MANAGER_ABSENT', 'Seats can only change while a Live room has an active Owner or Admin.');
      }

      const partRes = await client.query<{
        id: string;
        role: VoiceSessionRole;
        management_role: SessionManagementRole;
        stage_position: SessionStagePosition;
        is_muted: boolean;
        is_backgrounded: boolean;
        status: SessionParticipantStatus;
        livekit_identity: string;
      }>(
        `SELECT id, role, management_role, stage_position, is_muted,
                COALESCE(is_backgrounded, FALSE) AS is_backgrounded, status, livekit_identity
         FROM session_participants
         WHERE session_id = $1
           AND user_id = $2
           AND left_at IS NULL
           AND status IN ('JOINED', 'DISCONNECTED')
         FOR UPDATE`,
        [input.sessionId, input.userId],
      );
      const part = partRes.rows[0];
      if (!part) {
        throw new AppError(403, 'NOT_SESSION_PARTICIPANT', 'Join the room before taking a seat.');
      }

      const existingSeatRes = await client.query<{ id: string; seat_number: number }>(
        `SELECT id, seat_number
         FROM session_seats
         WHERE session_id = $1 AND occupant_user_id = $2
         FOR UPDATE`,
        [input.sessionId, input.userId],
      );
      const existingSeat = existingSeatRes.rows[0] ?? null;

      const mgmt =
        part.management_role ??
        (part.role === 'HOST' || part.role === 'CO_HOST' || part.role === 'MODERATOR'
          ? part.role
          : 'MEMBER');
      const stage = part.stage_position ?? (part.role === 'LISTENER' ? 'LISTENER' : 'SPEAKER');
      const occupant = await fetchSeatOccupantProfileTx(client, {
        spaceId: sess.space_id,
        userId: input.userId,
        role: 'SPEAKER',
        managementRole: mgmt,
        stagePosition: 'SPEAKER',
        isMuted: false,
      });

      if (existingSeat) {
        if (existingSeat.id === input.seatId) {
          return {
            sessionId: input.sessionId,
            spaceId: sess.space_id,
            seatId: existingSeat.id,
            seatNumber: existingSeat.seat_number,
            previousSeatId: existingSeat.id,
            previousSeatNumber: existingSeat.seat_number,
            userId: input.userId,
            occupied: true,
            occupant,
            version: Number(sess.version ?? 1),
            timestamp: new Date().toISOString(),
            noop: true,
          };
        }
        throw new AppError(
          409,
          'ALREADY_SEATED',
          'You already occupy a seat in this room. Switch seats instead.',
        );
      }

      const targetRes = await client.query<{
        id: string;
        seat_number: number;
        occupant_user_id: string | null;
        is_locked: boolean;
      }>(
        `SELECT id, seat_number, occupant_user_id, is_locked
         FROM session_seats
         WHERE session_id = $1 AND id = $2
         FOR UPDATE`,
        [input.sessionId, input.seatId],
      );
      const targetSeat = targetRes.rows[0];
      if (!targetSeat) {
        throw new AppError(404, 'SEAT_NOT_FOUND', 'Seat not found in this room.');
      }
      if (targetSeat.is_locked) {
        throw new AppError(409, 'SEAT_LOCKED', 'This seat is currently locked.');
      }
      if (targetSeat.occupant_user_id !== null) {
        throw new AppError(409, 'SEAT_TAKEN', 'This seat is no longer available.');
      }

      await client.query(
        `UPDATE session_seats
         SET occupant_user_id = $2,
             occupant_participant_id = $3,
             assigned_at = now(),
             updated_at = now()
         WHERE id = $1`,
        [targetSeat.id, input.userId, part.id],
      );
      await client.query(
        `UPDATE session_participants
         SET role = 'SPEAKER', stage_position = 'SPEAKER', is_muted = FALSE,
             role_updated_at = now(), updated_at = now()
         WHERE id = $1`,
        [part.id],
      );
      await syncSpeakerSegmentStateTx(client, {
        sessionId: input.sessionId,
        userId: input.userId,
        role: 'SPEAKER',
        shouldCountActiveSpeaker: part.status === 'JOINED' && !part.is_backgrounded,
      });
      await enqueueParticipantPermissionSyncTx(client, {
        sessionId: input.sessionId, spaceId: sess.space_id, livekitRoomName: sess.livekit_room_name,
        userId: input.userId, identity: part.livekit_identity, role: 'SPEAKER',
        managementRole: mgmt, stagePosition: 'SPEAKER',
      });

      const version = await bumpSessionVersionTx(client, input.sessionId);
      const timestamp = new Date().toISOString();
      const evtId = await recordSessionEventTx(client, {
        sessionId: input.sessionId,
        spaceId: sess.space_id,
        actorId: input.userId,
        targetUserId: input.userId,
        eventType: 'seat.occupied',
        sessionVersion: version,
        metadata: {
          seatId: targetSeat.id,
          seatNumber: targetSeat.seat_number,
        },
      });

      const payload = {
        eventId: evtId,
        actorId: input.userId,
        sessionId: input.sessionId,
        spaceId: sess.space_id,
        seatId: targetSeat.id,
        seatNumber: targetSeat.seat_number,
        previousSeatId: null,
        previousSeatNumber: null,
        userId: input.userId,
        occupied: true,
        occupant,
        version,
        timestamp,
      };

      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: input.sessionId,
        spaceId: sess.space_id,
        sessionId: input.sessionId,
        eventType: 'ws.seat.occupied',
        targetUserId: input.userId,
        payload,
      });

      return {
        sessionId: input.sessionId,
        spaceId: sess.space_id,
        seatId: targetSeat.id,
        seatNumber: targetSeat.seat_number,
        previousSeatId: null,
        previousSeatNumber: null,
        userId: input.userId,
        occupied: true,
        occupant,
        version,
        timestamp,
      };
    });
  } catch (error) {
    mapPgError(error, {
      uq_session_seats_one_user_per_session: {
        code: 'ALREADY_SEATED',
        message: 'You already occupy a seat in this room. Switch seats instead.',
      },
      uq_session_seats_active_seat_id: {
        code: 'SEAT_TAKEN',
        message: 'This seat is no longer available.',
      },
    });
  }
}

export async function switchSessionSeatTx(
  pool: Pool,
  input: { sessionId: string; userId: string; seatId: string },
): Promise<SessionSeatMutationResult> {
  try {
    return await withTransaction(pool, async (client) => {
      const sessRes = await client.query<{
        id: string;
        space_id: string;
        status: VoiceSessionStatus;
        version: number;
        livekit_room_name: string;
      }>(
        `SELECT id, space_id, status, version, livekit_room_name
         FROM voice_sessions
         WHERE id = $1
         FOR UPDATE`,
        [input.sessionId],
      );
      const sess = sessRes.rows[0];
      if (!sess) {
        throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
      }
      if (sess.status !== 'LIVE' || !(await hasActiveOwnerOrAdmin(client, input.sessionId))) {
        throw new AppError(409, 'ROOM_MANAGER_ABSENT', 'Seats can only change while a Live room has an active Owner or Admin.');
      }

      const partRes = await client.query<{
        id: string;
        role: VoiceSessionRole;
        management_role: SessionManagementRole;
        stage_position: SessionStagePosition;
        is_muted: boolean;
        is_backgrounded: boolean;
        status: SessionParticipantStatus;
        livekit_identity: string;
      }>(
        `SELECT id, role, management_role, stage_position, is_muted,
                COALESCE(is_backgrounded, FALSE) AS is_backgrounded, status, livekit_identity
         FROM session_participants
         WHERE session_id = $1
           AND user_id = $2
           AND left_at IS NULL
           AND status IN ('JOINED', 'DISCONNECTED')
         FOR UPDATE`,
        [input.sessionId, input.userId],
      );
      const part = partRes.rows[0];
      if (!part) {
        throw new AppError(403, 'NOT_SESSION_PARTICIPANT', 'Join the room before changing seats.');
      }

      const currentSeatRes = await client.query<{ id: string; seat_number: number }>(
        `SELECT id, seat_number
         FROM session_seats
         WHERE session_id = $1 AND occupant_user_id = $2
         FOR UPDATE`,
        [input.sessionId, input.userId],
      );
      const currentSeat = currentSeatRes.rows[0];
      if (!currentSeat) {
        throw new AppError(
          409,
          'NOT_SEATED',
          'You do not currently occupy a seat. Claim an available seat first.',
        );
      }

      const mgmt =
        part.management_role ??
        (part.role === 'HOST' || part.role === 'CO_HOST' || part.role === 'MODERATOR'
          ? part.role
          : 'MEMBER');
      const stage = part.stage_position ?? (part.role === 'LISTENER' ? 'LISTENER' : 'SPEAKER');
      const occupant = await fetchSeatOccupantProfileTx(client, {
        spaceId: sess.space_id,
        userId: input.userId,
        role: part.role,
        managementRole: mgmt,
        stagePosition: stage,
        isMuted: part.is_muted,
      });

      if (currentSeat.id === input.seatId) {
        return {
          sessionId: input.sessionId,
          spaceId: sess.space_id,
          seatId: currentSeat.id,
          seatNumber: currentSeat.seat_number,
          previousSeatId: currentSeat.id,
          previousSeatNumber: currentSeat.seat_number,
          userId: input.userId,
          occupied: true,
          occupant,
          version: Number(sess.version ?? 1),
          timestamp: new Date().toISOString(),
          noop: true,
        };
      }

      const targetRes = await client.query<{
        id: string;
        seat_number: number;
        occupant_user_id: string | null;
        is_locked: boolean;
      }>(
        `SELECT id, seat_number, occupant_user_id, is_locked
         FROM session_seats
         WHERE session_id = $1 AND id = $2
         FOR UPDATE`,
        [input.sessionId, input.seatId],
      );
      const targetSeat = targetRes.rows[0];
      if (!targetSeat) {
        throw new AppError(404, 'SEAT_NOT_FOUND', 'Target seat not found in this room.');
      }
      if (targetSeat.is_locked) {
        throw new AppError(409, 'SEAT_LOCKED', 'This seat is currently locked.');
      }
      if (targetSeat.occupant_user_id !== null) {
        throw new AppError(409, 'SEAT_TAKEN', 'This seat is no longer available.');
      }

      // Release old seat first so partial unique index (session_id, occupant_user_id) is never violated.
      await client.query(
        `UPDATE session_seats
         SET occupant_user_id = NULL,
             occupant_participant_id = NULL,
             released_at = now(),
             updated_at = now()
         WHERE id = $1`,
        [currentSeat.id],
      );
      await client.query(
        `UPDATE session_seats
         SET occupant_user_id = $2,
             occupant_participant_id = $3,
             assigned_at = now(),
             updated_at = now()
         WHERE id = $1`,
        [targetSeat.id, input.userId, part.id],
      );
      await client.query(
        `UPDATE session_participants
         SET role = 'SPEAKER', stage_position = 'SPEAKER', is_muted = FALSE,
             role_updated_at = now(), updated_at = now()
         WHERE id = $1`,
        [part.id],
      );
      await syncSpeakerSegmentStateTx(client, {
        sessionId: input.sessionId,
        userId: input.userId,
        role: 'SPEAKER',
        shouldCountActiveSpeaker: part.status === 'JOINED' && !part.is_backgrounded,
      });
      await enqueueParticipantPermissionSyncTx(client, {
        sessionId: input.sessionId, spaceId: sess.space_id, livekitRoomName: sess.livekit_room_name,
        userId: input.userId, identity: part.livekit_identity, role: 'SPEAKER',
        managementRole: mgmt, stagePosition: 'SPEAKER',
      });

      const version = await bumpSessionVersionTx(client, input.sessionId);
      const timestamp = new Date().toISOString();
      const evtId = await recordSessionEventTx(client, {
        sessionId: input.sessionId,
        spaceId: sess.space_id,
        actorId: input.userId,
        targetUserId: input.userId,
        eventType: 'seat.changed',
        sessionVersion: version,
        metadata: {
          previousSeatId: currentSeat.id,
          previousSeatNumber: currentSeat.seat_number,
          seatId: targetSeat.id,
          seatNumber: targetSeat.seat_number,
        },
      });

      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'SESSION',
        aggregateId: input.sessionId,
        spaceId: sess.space_id,
        sessionId: input.sessionId,
        eventType: 'ws.seat.changed',
        targetUserId: input.userId,
        payload: {
          eventId: evtId,
          actorId: input.userId,
          sessionId: input.sessionId,
          spaceId: sess.space_id,
          seatId: targetSeat.id,
          seatNumber: targetSeat.seat_number,
          previousSeatId: currentSeat.id,
          previousSeatNumber: currentSeat.seat_number,
          userId: input.userId,
          occupied: true,
          occupant,
          version,
          timestamp,
        },
      });

      return {
        sessionId: input.sessionId,
        spaceId: sess.space_id,
        seatId: targetSeat.id,
        seatNumber: targetSeat.seat_number,
        previousSeatId: currentSeat.id,
        previousSeatNumber: currentSeat.seat_number,
        userId: input.userId,
        occupied: true,
        occupant,
        version,
        timestamp,
      };
    });
  } catch (error) {
    mapPgError(error, {
      uq_session_seats_active_seat_id: {
        code: 'SEAT_TAKEN',
        message: 'This seat is no longer available.',
      },
    });
  }
}

export async function leaveMySeatTx(
  pool: Pool,
  input: { sessionId: string; userId: string },
): Promise<SessionSeatMutationResult> {
  return withTransaction(pool, async (client) => {
    const sessRes = await client.query<{
      id: string;
      space_id: string;
      status: VoiceSessionStatus;
      version: number;
      livekit_room_name: string;
    }>(
      `SELECT id, space_id, status, version, livekit_room_name
       FROM voice_sessions
       WHERE id = $1
       FOR UPDATE`,
      [input.sessionId],
    );
    const sess = sessRes.rows[0];
    if (!sess) {
      throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
    }
    if (sess.status !== 'LIVE' || !(await hasActiveOwnerOrAdmin(client, input.sessionId))) {
      throw new AppError(409, 'ROOM_MANAGER_ABSENT', 'Seats can only change while a Live room has an active Owner or Admin.');
    }

    const partRes = await client.query<{ id: string; livekit_identity: string; management_role: SessionManagementRole }>(
      `SELECT id, livekit_identity, management_role
       FROM session_participants
       WHERE session_id = $1
         AND user_id = $2
         AND left_at IS NULL
         AND status IN ('JOINED', 'DISCONNECTED')
       FOR UPDATE`,
      [input.sessionId, input.userId],
    );
    if (!partRes.rows[0]) {
      throw new AppError(403, 'NOT_SESSION_PARTICIPANT', 'You are not an active participant in this room.');
    }

    const currentSeatRes = await client.query<{ id: string; seat_number: number }>(
      `SELECT id, seat_number
       FROM session_seats
       WHERE session_id = $1 AND occupant_user_id = $2
       FOR UPDATE`,
      [input.sessionId, input.userId],
    );
    const currentSeat = currentSeatRes.rows[0] ?? null;
    if (!currentSeat) {
      return {
        sessionId: input.sessionId,
        spaceId: sess.space_id,
        seatId: null,
        seatNumber: null,
        previousSeatId: null,
        previousSeatNumber: null,
        userId: input.userId,
        occupied: false,
        occupant: null,
        version: Number(sess.version ?? 1),
        timestamp: new Date().toISOString(),
        noop: true,
      };
    }

    await client.query(
      `UPDATE session_seats
       SET occupant_user_id = NULL,
           occupant_participant_id = NULL,
           released_at = now(),
           updated_at = now()
       WHERE id = $1`,
      [currentSeat.id],
    );
    await client.query(
      `UPDATE session_participants
       SET role = 'LISTENER', stage_position = 'LISTENER', is_muted = TRUE,
           role_updated_at = now(), updated_at = now()
       WHERE id = $1`,
      [partRes.rows[0].id],
    );
    await syncSpeakerSegmentStateTx(client, {
      sessionId: input.sessionId,
      userId: input.userId,
      role: 'LISTENER',
      shouldCountActiveSpeaker: false,
    });
    await awardVerifiedActiveMicTimeXpTx(client, {
      sessionId: input.sessionId,
      spaceId: sess.space_id,
      userId: input.userId,
    });
    await enqueueParticipantPermissionSyncTx(client, {
      sessionId: input.sessionId, spaceId: sess.space_id, livekitRoomName: sess.livekit_room_name,
      userId: input.userId, identity: partRes.rows[0].livekit_identity, role: 'LISTENER',
      managementRole: partRes.rows[0].management_role, stagePosition: 'LISTENER',
    });

    const version = await bumpSessionVersionTx(client, input.sessionId);
    const timestamp = new Date().toISOString();
    const evtId = await recordSessionEventTx(client, {
      sessionId: input.sessionId,
      spaceId: sess.space_id,
      actorId: input.userId,
      targetUserId: input.userId,
      eventType: 'seat.released',
      sessionVersion: version,
      metadata: {
        seatId: currentSeat.id,
        seatNumber: currentSeat.seat_number,
      },
    });

    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SESSION',
      aggregateId: input.sessionId,
      spaceId: sess.space_id,
      sessionId: input.sessionId,
      eventType: 'ws.seat.released',
      targetUserId: input.userId,
      payload: {
        eventId: evtId,
        actorId: input.userId,
        sessionId: input.sessionId,
        spaceId: sess.space_id,
        seatId: currentSeat.id,
        seatNumber: currentSeat.seat_number,
        previousSeatId: currentSeat.id,
        previousSeatNumber: currentSeat.seat_number,
        userId: input.userId,
        occupied: false,
        occupant: null,
        version,
        timestamp,
      },
    });

    return {
      sessionId: input.sessionId,
      spaceId: sess.space_id,
      seatId: currentSeat.id,
      seatNumber: currentSeat.seat_number,
      previousSeatId: currentSeat.id,
      previousSeatNumber: currentSeat.seat_number,
      userId: input.userId,
      occupied: false,
      occupant: null,
      version,
      timestamp,
    };
  });
}

export async function removeSeatOccupantTx(
  pool: Pool,
  input: { sessionId: string; actorUserId: string; seatId: string },
): Promise<SessionSeatMutationResult> {
  return withTransaction(pool, async (client) => {
    const sessRes = await client.query<{
      id: string;
      space_id: string;
      status: VoiceSessionStatus;
      version: number;
      livekit_room_name: string;
    }>(
      `SELECT id, space_id, status, version, livekit_room_name
       FROM voice_sessions
       WHERE id = $1
       FOR UPDATE`,
      [input.sessionId],
    );
    const sess = sessRes.rows[0];
    if (!sess) {
      throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
    }
    if (sess.status !== 'LIVE' || !(await hasActiveOwnerOrAdmin(client, input.sessionId))) {
      throw new AppError(409, 'ROOM_MANAGER_ABSENT', 'Seats can only change while a Live room has an active Owner or Admin.');
    }

    const actorSpace = await getSpaceMembershipRow(client, sess.space_id, input.actorUserId);
    const actorPart = await client.query<{
      role: VoiceSessionRole;
      management_role: SessionManagementRole;
    }>(
      `SELECT role, management_role
       FROM session_participants
       WHERE session_id = $1 AND user_id = $2 AND ${ACTIVE_SESSION_PREDICATE}`,
      [input.sessionId, input.actorUserId],
    );
    const actorMgmt: SessionManagementRole | null =
      actorPart.rows[0]?.management_role ??
      (actorPart.rows[0]?.role === 'HOST' ||
        actorPart.rows[0]?.role === 'CO_HOST' ||
        actorPart.rows[0]?.role === 'MODERATOR'
        ? actorPart.rows[0].role
        : actorPart.rows[0]
          ? 'MEMBER'
          : null);

    assertSessionPermission(
      actorMgmt,
      actorSpace.role,
      'session.participants.remove',
      'Only Host or authorized Co-hosts can remove occupants from seats.',
    );

    const targetSeatRes = await client.query<{
      id: string;
      seat_number: number;
      occupant_user_id: string | null;
    }>(
      `SELECT id, seat_number, occupant_user_id
       FROM session_seats
       WHERE session_id = $1 AND id = $2
       FOR UPDATE`,
      [input.sessionId, input.seatId],
    );
    const targetSeat = targetSeatRes.rows[0];
    if (!targetSeat) {
      throw new AppError(404, 'SEAT_NOT_FOUND', 'Seat not found in this room.');
    }

    if (!targetSeat.occupant_user_id) {
      return {
        sessionId: input.sessionId,
        spaceId: sess.space_id,
        seatId: targetSeat.id,
        seatNumber: targetSeat.seat_number,
        previousSeatId: targetSeat.id,
        previousSeatNumber: targetSeat.seat_number,
        userId: '',
        occupied: false,
        occupant: null,
        version: Number(sess.version ?? 1),
        timestamp: new Date().toISOString(),
        noop: true,
      };
    }

    const occupantUserId = targetSeat.occupant_user_id;
    const targetPartRes = await client.query<{
      role: VoiceSessionRole;
      management_role: SessionManagementRole;
      livekit_identity: string;
    }>(
      `SELECT role, management_role, livekit_identity
       FROM session_participants
       WHERE session_id = $1 AND user_id = $2 AND ${ACTIVE_SESSION_PREDICATE}
       FOR UPDATE`,
      [input.sessionId, occupantUserId],
    );
    const targetPart = targetPartRes.rows[0];
    const targetMgmt: SessionManagementRole | null = targetPart
      ? (targetPart.management_role ??
        (targetPart.role === 'HOST' ||
          targetPart.role === 'CO_HOST' ||
          targetPart.role === 'MODERATOR'
          ? targetPart.role
          : 'MEMBER'))
      : null;

    if (occupantUserId !== input.actorUserId) {
      assertCanModerateSessionTarget({
        actorSessionRole: actorMgmt,
        actorSpaceRole: actorSpace.role,
        actorUserId: input.actorUserId,
        targetUserId: occupantUserId,
        targetSessionRole: targetMgmt ?? 'MEMBER',
        requiredPermission: 'session.participants.remove',
      });
    }

    await client.query(
      `UPDATE session_seats
       SET occupant_user_id = NULL,
           occupant_participant_id = NULL,
           released_at = now(),
           updated_at = now()
       WHERE id = $1`,
      [targetSeat.id],
    );
    if (targetPart) {
      await client.query(
        `UPDATE session_participants SET role = 'LISTENER', stage_position = 'LISTENER',
           is_muted = TRUE, role_updated_at = now(), role_updated_by = $2, updated_at = now()
         WHERE session_id = $1 AND user_id = $3 AND left_at IS NULL`,
        [input.sessionId, input.actorUserId, occupantUserId],
      );
      await syncSpeakerSegmentStateTx(client, {
        sessionId: input.sessionId,
        userId: occupantUserId,
        role: 'LISTENER',
        shouldCountActiveSpeaker: false,
      });
      await awardVerifiedActiveMicTimeXpTx(client, {
        sessionId: input.sessionId,
        spaceId: sess.space_id,
        userId: occupantUserId,
      });
      await enqueueParticipantPermissionSyncTx(client, {
        sessionId: input.sessionId, spaceId: sess.space_id, livekitRoomName: sess.livekit_room_name,
        userId: occupantUserId, identity: targetPart.livekit_identity, role: 'LISTENER',
        managementRole: targetPart.management_role, stagePosition: 'LISTENER',
      });
    }

    const version = await bumpSessionVersionTx(client, input.sessionId);
    const timestamp = new Date().toISOString();
    const evtId = await recordSessionEventTx(client, {
      sessionId: input.sessionId,
      spaceId: sess.space_id,
      actorId: input.actorUserId,
      targetUserId: occupantUserId,
      eventType: 'seat.removed',
      sessionVersion: version,
      metadata: {
        seatId: targetSeat.id,
        seatNumber: targetSeat.seat_number,
      },
    });
    await recordModerationActionTx(client, {
      scopeType: 'SESSION',
      spaceId: sess.space_id,
      sessionId: input.sessionId,
      actorUserId: input.actorUserId,
      targetUserId: occupantUserId,
      action: 'seat_remove',
      metadata: { seatId: targetSeat.id, seatNumber: targetSeat.seat_number },
    });

    await enqueueRoom2OutboxTx(client, {
      aggregateType: 'SESSION',
      aggregateId: input.sessionId,
      spaceId: sess.space_id,
      sessionId: input.sessionId,
      eventType: 'ws.seat.removed',
      targetUserId: occupantUserId,
      payload: {
        eventId: evtId,
        actorId: input.actorUserId,
        sessionId: input.sessionId,
        spaceId: sess.space_id,
        seatId: targetSeat.id,
        seatNumber: targetSeat.seat_number,
        previousSeatId: targetSeat.id,
        previousSeatNumber: targetSeat.seat_number,
        userId: occupantUserId,
        occupied: false,
        occupant: null,
        version,
        timestamp,
      },
    });

    return {
      sessionId: input.sessionId,
      spaceId: sess.space_id,
      seatId: targetSeat.id,
      seatNumber: targetSeat.seat_number,
      previousSeatId: targetSeat.id,
      previousSeatNumber: targetSeat.seat_number,
      userId: occupantUserId,
      occupied: false,
      occupant: null,
      version,
      timestamp,
    };
  });
}

export async function getSessionSeatsSnapshot(
  db: Pool | PoolClient,
  sessionId: string,
  viewerUserId: string,
): Promise<SessionSeatsSnapshotResult | null> {
  const sessRes = await db.query<{
    id: string;
    space_id: string;
    max_speakers: number;
    version: number;
    space_visibility: SpaceVisibility;
  }>(
    `SELECT vs.id, vs.space_id, vs.max_speakers, vs.version, sp.visibility AS space_visibility
     FROM voice_sessions vs
     JOIN spaces sp ON sp.id = vs.space_id
     WHERE vs.id = $1`,
    [sessionId],
  );
  const s = sessRes.rows[0];
  if (!s) return null;

  const [spaceMembership, meRes, seatsRes, speakerCntRes] = await Promise.all([
    getSpaceMembershipRow(db, s.space_id, viewerUserId),
    db.query<{ id: string }>(
      `SELECT id FROM session_participants
       WHERE session_id = $1 AND user_id = $2 AND ${ACTIVE_SESSION_PREDICATE}
       LIMIT 1`,
      [sessionId, viewerUserId],
    ),
    db.query<{
      id: string;
      session_id: string;
      seat_number: number;
      occupant_user_id: string | null;
      occupant_participant_id: string | null;
      is_locked: boolean;
      assigned_at: Date | null;
      public_profile_id: string | null;
      username: string | null;
      display_name: string | null;
      avatar_id: string | null;
      role: VoiceSessionRole | null;
      management_role: SessionManagementRole | null;
      stage_position: SessionStagePosition | null;
      space_role: SpaceRole | null;
      is_muted: boolean | null;
    }>(
      `SELECT ss.id, ss.session_id, ss.seat_number, ss.occupant_user_id, ss.occupant_participant_id,
              ss.is_locked, ss.assigned_at,
              u.public_profile_id, u.username, COALESCE(up.display_name, u.username) AS display_name, up.avatar_id,
              sp.role, sp.management_role, sp.stage_position, sm.role AS space_role, sp.is_muted
       FROM session_seats ss
       LEFT JOIN users u ON u.id = ss.occupant_user_id
       LEFT JOIN user_profiles up ON up.user_id = u.id
       LEFT JOIN session_participants sp ON sp.id = ss.occupant_participant_id
       LEFT JOIN space_members sm ON sm.space_id = $2 AND sm.user_id = ss.occupant_user_id AND sm.status = 'ACTIVE'
       WHERE ss.session_id = $1
       ORDER BY ss.seat_number ASC`,
      [sessionId, s.space_id],
    ),
    db.query<{ cnt: number }>(
      `SELECT COUNT(*)::INT AS cnt
       FROM session_participants
       WHERE session_id = $1
         AND ${ACTIVE_SESSION_PREDICATE}
         AND (stage_position = 'SPEAKER' OR (stage_position IS NULL AND role <> 'LISTENER'))`,
      [sessionId],
    ),
  ]);

  assertNotSpaceBanned(spaceMembership);
  if (s.space_visibility !== 'PUBLIC' && !spaceMembership.role && !meRes.rows[0]) {
    throw new AppError(
      403,
      'PRIVATE_SPACE_FORBIDDEN',
      'Only authorized Space members can view seats for this session.',
    );
  }

  const seats: SessionSeatItem[] = seatsRes.rows.map((st) => ({
    id: st.id,
    sessionId: st.session_id,
    seatNumber: st.seat_number,
    occupantUserId: st.occupant_user_id,
    occupantParticipantId: st.occupant_participant_id,
    isLocked: st.is_locked,
    assignedAt: st.assigned_at ? st.assigned_at.toISOString() : null,
    ...(st.occupant_user_id && st.role
      ? {
        occupant: {
          id: st.occupant_user_id,
          ...(st.public_profile_id ? { publicProfileId: st.public_profile_id } : {}),
          username: st.username ?? '',
          displayName: st.display_name ?? st.username ?? 'Member',
          avatarId: resolveAvatarId(st.avatar_id),
          role: st.role,
          ...(st.management_role ? { managementRole: st.management_role } : {}),
          ...(st.stage_position ? { stagePosition: st.stage_position } : {}),
          spaceRole: st.space_role ?? null,
          hostDesignation: hostDesignationForRole(st.management_role ?? st.role),
          isMuted: Boolean(st.is_muted),
        },
      }
      : {}),
  }));

  const occupiedSeatCount = seats.filter((st) => st.occupantUserId !== null).length;

  return {
    sessionId: s.id,
    spaceId: s.space_id,
    version: Number(s.version ?? 1),
    maxSpeakers: s.max_speakers,
    speakerCount: speakerCntRes.rows[0]?.cnt ?? 0,
    occupiedSeatCount,
    seats,
  };
}

