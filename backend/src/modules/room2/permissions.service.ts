import type { RoomRole } from '../../types/contracts.js';
import { AppError } from '../../utils/errors.js';
import type {
  CoHostPermissions,
  FamilyRole,
  Room2Permission,
  SessionManagementRole,
  SessionStagePosition,
  SpaceRole,
  SpaceVisibility,
  VoiceSessionRole,
} from './room2.types.js';

export interface VoiceCapabilityGrants {
  canPublish: boolean;
  canSubscribe: boolean;
  canPublishData: boolean;
}

export interface MicAuthDiagPayload {
  stage:
    | 'DB_AUTH_RESULT'
    | 'BACKEND_AUTH_CLAIM'
    | 'PERMISSION_RESOLVER_INPUT'
    | 'PERMISSION_RESOLVER_OUTPUT'
    | 'LIVEKIT_TOKEN_GRANT';
  userId?: string | null;
  spaceId?: string | null;
  sessionId?: string | null;
  roomId?: string | null;
  spaceRole?: SpaceRole | null;
  sessionRole?: RoomRole | VoiceSessionRole | string | null;
  stagePosition?: SessionStagePosition | null;
  managementRole?: SessionManagementRole | null;
  moderatorCanPublish?: boolean;
  canPublish?: boolean;
  canSubscribe?: boolean;
  canPublishData?: boolean;
  source?: string;
}

export function logMicAuthDiag(payload: MicAuthDiagPayload): void {
  console.info('[MIC_AUTH_DIAG]', {
    stage: payload.stage,
    userId: payload.userId ?? null,
    spaceId: payload.spaceId ?? null,
    sessionId: payload.sessionId ?? null,
    ...(payload.roomId ? { roomId: payload.roomId } : {}),
    spaceRole: payload.spaceRole ?? null,
    sessionRole: payload.sessionRole ?? null,
    stagePosition: payload.stagePosition ?? null,
    managementRole: payload.managementRole ?? null,
    ...(payload.moderatorCanPublish !== undefined
      ? { moderatorCanPublish: payload.moderatorCanPublish }
      : {}),
    ...(payload.canPublish !== undefined ? { canPublish: payload.canPublish } : {}),
    ...(payload.canSubscribe !== undefined ? { canSubscribe: payload.canSubscribe } : {}),
    ...(payload.canPublishData !== undefined ? { canPublishData: payload.canPublishData } : {}),
    ...(payload.source ? { source: payload.source } : {}),
  });
}

const SPACE_ROLE_PERMISSIONS: Record<SpaceRole, readonly Room2Permission[]> = {
  OWNER: [
    'space.view',
    'space.join',
    'space.update',
    'space.delete',
    'space.archive',
    'space.transfer_ownership',
    'space.members.view',
    'space.members.invite',
    'space.members.approve_requests',
    'space.members.remove',
    'space.members.change_role',
    'space.session.start',
    'space.session.end',
    'space.session.join',
    'space.session.manage',
    'family.update',
    'family.members.invite',
    'family.members.approve',
    'family.members.remove',
    'family.members.change_role',
    'family.announcements.manage',
    'session.chat.view',
  ],
  ADMIN: [
    'space.view',
    'space.join',
    'space.update',
    'space.members.view',
    'space.members.invite',
    'space.members.approve_requests',
    'space.members.remove',
    'space.members.change_role',
    'space.session.start',
    'space.session.end',
    'space.session.join',
    'space.session.manage',
    'family.update',
    'family.members.invite',
    'family.members.approve',
    'family.members.remove',
    'family.members.change_role',
    'family.announcements.manage',
    'session.chat.view',
  ],
  MODERATOR: [
    'space.view',
    'space.join',
    'space.members.view',
    'space.members.invite',
    'space.members.approve_requests',
    'space.members.remove',
    'space.session.start',
    'space.session.join',
    'space.session.manage',
    'family.members.invite',
    'family.members.approve',
    'family.members.remove',
    'family.announcements.manage',
    'session.chat.view',
  ],
  MEMBER: ['space.view', 'space.join', 'space.members.view', 'space.session.join', 'session.chat.view'],
  GUEST: ['space.view', 'space.members.view', 'space.session.join', 'session.chat.view'],
};

const SESSION_ROLE_PERMISSIONS: Record<VoiceSessionRole, readonly Room2Permission[]> = {
  HOST: [
    'space.session.end',
    'space.session.manage',
    'session.participants.view',
    'session.participants.mute',
    'session.participants.remove',
    'session.participants.change_role',
    'session.host.transfer',
    'session.co_hosts.manage',
    'session.speakers.approve',
    'session.speakers.reject',
    'session.speakers.promote',
    'session.speakers.demote',
    'session.chat.view',
    'session.chat.send',
    'session.chat.moderate',
    'session.chat.clear',
  ],
  CO_HOST: [
    'space.session.end',
    'space.session.manage',
    'session.participants.view',
    'session.participants.mute',
    'session.participants.remove',
    'session.participants.change_role',
    'session.co_hosts.manage',
    'session.speakers.approve',
    'session.speakers.reject',
    'session.speakers.promote',
    'session.speakers.demote',
    'session.chat.view',
    'session.chat.send',
    'session.chat.moderate',
    'session.chat.clear',
  ],
  MODERATOR: [
    'session.participants.view',
    'session.participants.mute',
    'session.participants.remove',
    'session.speakers.approve',
    'session.speakers.reject',
    'session.speakers.promote',
    'session.speakers.demote',
    'session.chat.view',
    'session.chat.send',
    'session.chat.moderate',
  ],
  SPEAKER: ['session.participants.view', 'session.chat.view', 'session.chat.send'],
  LISTENER: [
    'session.participants.view',
    'session.speakers.request',
    'session.chat.view',
    'session.chat.send',
  ],
};

export function resolveSpacePermissions(
  spaceRole: SpaceRole | null,
  options: {
    visibility?: SpaceVisibility;
    isFamily?: boolean;
    allowGuestSessionJoin?: boolean;
  } = {},
): Room2Permission[] {
  const perms = new Set<Room2Permission>();

  if (!spaceRole) {
    if (options.visibility === 'PUBLIC') {
      perms.add('space.view');
      perms.add('space.join');
      perms.add('space.members.view');
      if (options.allowGuestSessionJoin !== false) {
        perms.add('space.session.join');
      }
    }
    return [...perms];
  }

  for (const perm of SPACE_ROLE_PERMISSIONS[spaceRole]) {
    if (!options.isFamily && perm.startsWith('family.')) continue;
    if (
      spaceRole === 'GUEST' &&
      perm === 'space.session.join' &&
      options.allowGuestSessionJoin === false
    ) {
      continue;
    }
    perms.add(perm);
  }
  return [...perms];
}

export function resolveSessionPermissions(
  sessionRole: VoiceSessionRole | SessionManagementRole | null,
  spaceRole: SpaceRole | null = null,
  options: {
    moderatorCanPublish?: boolean;
    stagePosition?: SessionStagePosition | null;
    coHostPermissions?: Partial<CoHostPermissions> | null;
  } = {},
): Room2Permission[] {
  const perms = new Set<Room2Permission>();
  if (sessionRole) {
    const mappedKey: VoiceSessionRole =
      sessionRole === 'MEMBER'
        ? options.stagePosition === 'SPEAKER'
          ? 'SPEAKER'
          : 'LISTENER'
        : sessionRole;
    for (const p of SESSION_ROLE_PERMISSIONS[mappedKey]) {
      perms.add(p);
    }
    if (mappedKey === 'MODERATOR' && options.moderatorCanPublish === false) {
      perms.add('session.speakers.request');
    }
    if (mappedKey === 'CO_HOST' && options.coHostPermissions?.canClearChat !== true) {
      perms.delete('session.chat.clear');
    }
    if (
      options.stagePosition === 'LISTENER' &&
      spaceRole !== 'OWNER' &&
      spaceRole !== 'ADMIN' &&
      !(spaceRole === 'MODERATOR' && (options.moderatorCanPublish ?? true)) &&
      sessionRole !== 'HOST' &&
      sessionRole !== 'CO_HOST'
    ) {
      perms.add('session.speakers.request');
    } else if (
      options.stagePosition === 'SPEAKER' ||
      spaceRole === 'OWNER' ||
      spaceRole === 'ADMIN' ||
      (spaceRole === 'MODERATOR' && (options.moderatorCanPublish ?? true)) ||
      sessionRole === 'HOST' ||
      sessionRole === 'CO_HOST'
    ) {
      perms.delete('session.speakers.request');
    }
  }
  if (spaceRole === 'OWNER' || spaceRole === 'ADMIN') {
    perms.add('space.session.end');
    perms.add('space.session.manage');
    perms.add('session.participants.view');
    perms.delete('session.speakers.request');
  }
  return [...perms];
}

export function combineSpaceAndSessionPermissions(
  spaceRole: SpaceRole | null,
  sessionRole: VoiceSessionRole | SessionManagementRole | null,
  options: {
    visibility?: SpaceVisibility;
    isFamily?: boolean;
    allowGuestSessionJoin?: boolean;
    moderatorCanPublish?: boolean;
    stagePosition?: SessionStagePosition | null;
    coHostPermissions?: Partial<CoHostPermissions> | null;
  } = {},
): Room2Permission[] {
  const combined = new Set<Room2Permission>([
    ...resolveSpacePermissions(spaceRole, options),
    ...resolveSessionPermissions(sessionRole, spaceRole, options),
  ]);
  return [...combined];
}

export function normalizeToSessionRole(role: RoomRole | VoiceSessionRole): VoiceSessionRole {
  switch (role) {
    case 'host':
    case 'HOST':
      return 'HOST';
    case 'CO_HOST':
      return 'CO_HOST';
    case 'moderator':
    case 'MODERATOR':
      return 'MODERATOR';
    case 'speaker':
    case 'SPEAKER':
      return 'SPEAKER';
    case 'listener':
    case 'LISTENER':
      return 'LISTENER';
  }
}

export function resolveSessionLiveKitGrants(
  role: RoomRole | VoiceSessionRole,
  options: {
    moderatorCanPublish?: boolean;
    stagePosition?: SessionStagePosition | null;
    spaceRole?: SpaceRole | null;
    managementRole?: SessionManagementRole | null;
    diagContext?: {
      userId?: string | null;
      spaceId?: string | null;
      sessionId?: string | null;
      roomId?: string | null;
      source?: string;
    };
  } = {},
): VoiceCapabilityGrants {
  const sessionRole = normalizeToSessionRole(role);
  if (options.diagContext) {
    logMicAuthDiag({
      stage: 'PERMISSION_RESOLVER_INPUT',
      userId: options.diagContext.userId,
      spaceId: options.diagContext.spaceId,
      sessionId: options.diagContext.sessionId,
      roomId: options.diagContext.roomId,
      spaceRole: options.spaceRole ?? null,
      sessionRole,
      stagePosition: options.stagePosition ?? null,
      managementRole: options.managementRole ?? null,
      moderatorCanPublish: options.moderatorCanPublish,
      source: options.diagContext.source,
    });
  }

  let grants: VoiceCapabilityGrants;
  // 1. Space OWNER and ADMIN in this Space always have direct mic publishing access regardless of stagePosition.
  if (options.spaceRole === 'OWNER' || options.spaceRole === 'ADMIN') {
    grants = { canPublish: true, canSubscribe: true, canPublishData: true };
  } else if (options.managementRole === 'HOST' || options.managementRole === 'CO_HOST') {
    // 2. Session HOST and CO_HOST retain microphone publishing access regardless of stagePosition.
    grants = { canPublish: true, canSubscribe: true, canPublishData: true };
  } else if (sessionRole === 'HOST' || sessionRole === 'CO_HOST' || sessionRole === 'SPEAKER') {
    // 3. Explicit HOST, CO_HOST, and SPEAKER session roles are allowed to publish.
    grants = { canPublish: true, canSubscribe: true, canPublishData: true };
  } else if (options.spaceRole === 'MODERATOR') {
    // 4a. Permanent Space MODERATOR follows configured moderator publishing policy.
    const canPublish = options.stagePosition === 'SPEAKER' || (options.moderatorCanPublish ?? true);
    grants = { canPublish, canSubscribe: true, canPublishData: canPublish };
  } else if (sessionRole === 'MODERATOR') {
    // 4b. Session MODERATOR follows configured policy unless explicitly placed into LISTENER audience.
    const canPublish =
      options.stagePosition === 'LISTENER' ? false : (options.moderatorCanPublish ?? true);
    grants = { canPublish, canSubscribe: true, canPublishData: canPublish };
  } else if (options.stagePosition === 'SPEAKER') {
    // 5. Explicit stage speaker promotion grants mic publishing even for MEMBER/GUEST.
    grants = { canPublish: true, canSubscribe: true, canPublishData: true };
  } else {
    // 6. Regular MEMBER or GUEST with LISTENER role/stagePosition stays receive-only.
    grants = { canPublish: false, canSubscribe: true, canPublishData: false };
  }

  if (options.diagContext) {
    logMicAuthDiag({
      stage: 'PERMISSION_RESOLVER_OUTPUT',
      userId: options.diagContext.userId,
      spaceId: options.diagContext.spaceId,
      sessionId: options.diagContext.sessionId,
      roomId: options.diagContext.roomId,
      spaceRole: options.spaceRole ?? null,
      sessionRole,
      stagePosition: options.stagePosition ?? null,
      managementRole: options.managementRole ?? null,
      moderatorCanPublish: options.moderatorCanPublish,
      canPublish: grants.canPublish,
      canSubscribe: grants.canSubscribe,
      canPublishData: grants.canPublishData,
      source: options.diagContext.source,
    });
  }

  return grants;
}

export function hasSpacePermission(
  spaceRole: SpaceRole | null,
  permission: Room2Permission,
  options?: { visibility?: SpaceVisibility; isFamily?: boolean; allowGuestSessionJoin?: boolean },
): boolean {
  return resolveSpacePermissions(spaceRole, options).includes(permission);
}

export function hasSessionPermission(
  sessionRole: VoiceSessionRole | SessionManagementRole | null,
  spaceRole: SpaceRole | null,
  permission: Room2Permission,
  options?: {
    moderatorCanPublish?: boolean;
    stagePosition?: SessionStagePosition | null;
    coHostPermissions?: Partial<CoHostPermissions> | null;
  },
): boolean {
  return resolveSessionPermissions(sessionRole, spaceRole, options).includes(permission);
}

export function assertSpacePermission(
  spaceRole: SpaceRole | null,
  permission: Room2Permission,
  options?: { visibility?: SpaceVisibility; isFamily?: boolean; allowGuestSessionJoin?: boolean },
  forbiddenMessage = 'You do not have permission to perform this Space action.',
): void {
  if (!hasSpacePermission(spaceRole, permission, options)) {
    throw new AppError(403, 'FORBIDDEN', forbiddenMessage);
  }
}

export function assertSessionPermission(
  sessionRole: VoiceSessionRole | SessionManagementRole | null,
  spaceRole: SpaceRole | null,
  permission: Room2Permission,
  forbiddenMessage = 'You do not have permission to perform this Voice Session action.',
  options?: {
    moderatorCanPublish?: boolean;
    stagePosition?: SessionStagePosition | null;
    coHostPermissions?: Partial<CoHostPermissions> | null;
  },
): void {
  if (!hasSessionPermission(sessionRole, spaceRole, permission, options)) {
    throw new AppError(403, 'FORBIDDEN', forbiddenMessage);
  }
}

export function assertCanModifySpaceMemberRole(input: {
  actorRole: SpaceRole | null;
  actorUserId: string;
  targetUserId: string;
  targetCurrentRole: SpaceRole;
  nextRole: SpaceRole;
}): void {
  if (input.nextRole === 'OWNER') {
    throw new AppError(
      400,
      'USE_TRANSFER_OWNERSHIP',
      'Use the ownership transfer endpoint to assign a new Space owner.',
    );
  }
  assertSpacePermission(
    input.actorRole,
    'space.members.change_role',
    undefined,
    'Only the Space owner or admins can change permanent member roles.',
  );
  if (input.actorUserId === input.targetUserId) {
    throw new AppError(403, 'FORBIDDEN', 'You cannot change your own permanent Space role.');
  }
  if (input.targetCurrentRole === 'OWNER') {
    throw new AppError(403, 'FORBIDDEN', 'Cannot change the permanent role of the Space owner.');
  }
  if (
    input.actorRole === 'ADMIN' &&
    (input.targetCurrentRole === 'ADMIN' || input.nextRole === 'ADMIN')
  ) {
    throw new AppError(403, 'FORBIDDEN', 'Only the Space owner can assign or demote admins.');
  }
}

export function assertCanRemoveSpaceMember(input: {
  actorRole: SpaceRole | null;
  actorUserId: string;
  targetUserId: string;
  targetCurrentRole: SpaceRole;
}): void {
  if (input.actorUserId === input.targetUserId) {
    throw new AppError(400, 'INVALID_ACTION', 'Use the leave endpoint to leave the Space.');
  }
  assertSpacePermission(
    input.actorRole,
    'space.members.remove',
    undefined,
    'You do not have permission to remove members from this Space.',
  );
  if (input.targetCurrentRole === 'OWNER') {
    throw new AppError(403, 'FORBIDDEN', 'Cannot remove the Space owner.');
  }
  if (
    input.actorRole === 'MODERATOR' &&
    (input.targetCurrentRole === 'ADMIN' || input.targetCurrentRole === 'MODERATOR')
  ) {
    throw new AppError(403, 'FORBIDDEN', 'Moderators can only remove standard members or guests.');
  }
  if (input.actorRole === 'ADMIN' && input.targetCurrentRole === 'ADMIN') {
    throw new AppError(403, 'FORBIDDEN', 'Only the Space owner can remove admins.');
  }
}

export function mapFamilyRoleToSpaceRole(role: FamilyRole): SpaceRole {
  return role;
}

export function assertCanModerateSessionTarget(input: {
  actorSessionRole: VoiceSessionRole | SessionManagementRole | null;
  actorSpaceRole: SpaceRole | null;
  actorUserId: string;
  targetUserId: string;
  targetSessionRole: VoiceSessionRole | SessionManagementRole;
  targetSpaceRole?: SpaceRole | null;
  requiredPermission: Room2Permission;
  nextRole?: VoiceSessionRole;
}): void {
  const isSelf = input.actorUserId === input.targetUserId;
  if (isSelf) {
    const isSelfMute = input.requiredPermission === 'session.participants.mute';
    const isSelfDemote = input.requiredPermission === 'session.speakers.demote';
    const isSelfSeatClaim =
      input.requiredPermission === 'session.speakers.promote' &&
      (input.actorSessionRole === 'HOST' ||
        input.actorSessionRole === 'CO_HOST' ||
        input.actorSpaceRole === 'OWNER' ||
        input.actorSpaceRole === 'ADMIN');
    if (!isSelfMute && !isSelfDemote && !isSelfSeatClaim) {
      throw new AppError(403, 'FORBIDDEN', 'You cannot perform that moderation action on yourself.');
    }
    return;
  }

  assertSessionPermission(
    input.actorSessionRole,
    input.actorSpaceRole,
    input.requiredPermission,
  );

  if (input.targetSessionRole === 'HOST' || input.targetSpaceRole === 'OWNER') {
    throw new AppError(403, 'FORBIDDEN', 'Cannot moderate the active session host or Space owner.');
  }

  if (
    input.requiredPermission === 'session.participants.remove' &&
    input.targetSpaceRole === 'ADMIN' &&
    input.actorSpaceRole !== 'OWNER'
  ) {
    throw new AppError(403, 'FORBIDDEN', 'Only the Space owner can remove an Admin.');
  }

  if (
    input.nextRole === 'HOST' &&
    input.actorSessionRole !== 'HOST' &&
    input.actorSpaceRole !== 'OWNER'
  ) {
    throw new AppError(403, 'FORBIDDEN', 'Only the session host or Space owner can transfer host.');
  }

  if (
    (input.nextRole === 'CO_HOST' ||
      (input.targetSessionRole === 'CO_HOST' &&
        input.requiredPermission !== 'session.speakers.demote' &&
        input.requiredPermission !== 'session.speakers.promote' &&
        input.requiredPermission !== 'session.participants.mute')) &&
    input.actorSessionRole !== 'HOST' &&
    input.actorSessionRole !== 'CO_HOST' &&
    input.actorSpaceRole !== 'OWNER'
  ) {
    throw new AppError(403, 'FORBIDDEN', 'Only the session Owner or an Admin can manage Admin assignments.');
  }

  if (
    input.actorSessionRole === 'MODERATOR' &&
    (input.targetSessionRole === 'MODERATOR' || input.nextRole === 'MODERATOR')
  ) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Session moderators cannot promote, demote, or moderate other moderators.',
    );
  }
}
