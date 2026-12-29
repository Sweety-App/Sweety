import type { RoomModerationAction, RoomPermissionSet, RoomRole } from '../../types/contracts.js';
import { AppError } from '../../utils/errors.js';
import type {
  SessionManagementRole,
  SessionStagePosition,
  SpaceRole,
} from '../room2/room2.types.js';
import { resolveSessionLiveKitGrants } from '../room2/permissions.service.js';

export * from '../room2/permissions.service.js';

export interface ResolveRoomPermissionsOptions {
  seatIndex?: number | null;
  moderatorCanPublish?: boolean;
  stagePosition?: SessionStagePosition | null;
  spaceRole?: SpaceRole | null;
  managementRole?: SessionManagementRole | null;
}

export interface RoomVoiceGrants {
  canPublish: boolean;
  canSubscribe: boolean;
  canPublishData: boolean;
}

/**
 * Centralized server-side room authorization policy.
 * Never trust role or capability flags sent by mobile clients.
 */
export function resolveRoomPermissions(
  role: RoomRole,
  options: ResolveRoomPermissionsOptions = {},
): RoomPermissionSet {
  switch (role) {
    case 'host':
      return {
        canJoin: true,
        canPublishAudio: true,
        canPublishData: true,
        canSubscribe: true,
        canModerate: true,
        canManageRoom: true,
        canTransferHost: true,
        canEndRoom: true,
        canReviewSpeakerRequests: true,
        canRequestToSpeak: false,
        canStepDownToListener: false,
      };
    case 'moderator': {
      const canPublish =
        options.moderatorCanPublish !== undefined
          ? options.moderatorCanPublish
          : options.seatIndex === undefined || options.seatIndex !== null || true;
      return {
        canJoin: true,
        canPublishAudio: canPublish,
        canPublishData: canPublish,
        canSubscribe: true,
        canModerate: true,
        canManageRoom: false,
        canTransferHost: false,
        canEndRoom: false,
        canReviewSpeakerRequests: true,
        canRequestToSpeak: !canPublish,
        canStepDownToListener: true,
      };
    }
    case 'speaker':
      return {
        canJoin: true,
        canPublishAudio: true,
        canPublishData: true,
        canSubscribe: true,
        canModerate: false,
        canManageRoom: false,
        canTransferHost: false,
        canEndRoom: false,
        canReviewSpeakerRequests: false,
        canRequestToSpeak: false,
        canStepDownToListener: true,
      };
    case 'listener':
      return {
        canJoin: true,
        canPublishAudio: false,
        canPublishData: false,
        canSubscribe: true,
        canModerate: false,
        canManageRoom: false,
        canTransferHost: false,
        canEndRoom: false,
        canReviewSpeakerRequests: false,
        canRequestToSpeak: true,
        canStepDownToListener: false,
      };
  }
}

export function resolveLiveKitRoleGrants(
  role: RoomRole,
  options: ResolveRoomPermissionsOptions = {},
): RoomVoiceGrants {
  if (
    options.moderatorCanPublish !== undefined ||
    options.stagePosition !== undefined ||
    options.spaceRole !== undefined ||
    options.managementRole !== undefined
  ) {
    return resolveSessionLiveKitGrants(role, {
      moderatorCanPublish: options.moderatorCanPublish,
      stagePosition: options.stagePosition,
      spaceRole: options.spaceRole,
      managementRole: options.managementRole,
    });
  }
  const perms = resolveRoomPermissions(role, options);
  return {
    canPublish: perms.canPublishAudio,
    canSubscribe: perms.canSubscribe,
    canPublishData: perms.canPublishData,
  };
}

export function assertCanReviewSpeakerRequests(role: RoomRole | null): void {
  if (!role || !resolveRoomPermissions(role).canReviewSpeakerRequests) {
    throw new AppError(403, 'FORBIDDEN', 'Only host or moderators can review speaker requests.');
  }
}

export function assertCanEndRoom(isHost: boolean): void {
  if (!isHost) {
    throw new AppError(403, 'FORBIDDEN', 'Only the room host can end a room.');
  }
}

export function assertCanTransferHost(isHost: boolean): void {
  if (!isHost) {
    throw new AppError(403, 'FORBIDDEN', 'Only the current host can transfer room ownership.');
  }
}

export function assertCanRequestToSpeak(role: RoomRole | null): void {
  if (!role) {
    throw new AppError(403, 'NOT_ROOM_MEMBER', 'Join the room before requesting to speak.');
  }
  if (!resolveRoomPermissions(role).canRequestToSpeak) {
    throw new AppError(409, 'ALREADY_SPEAKER', 'You already have speaker permissions.');
  }
}

export function assertCanModerateParticipant(input: {
  actorRole: RoomRole | null;
  actorUserId: string;
  targetUserId: string;
  targetRole: RoomRole | null;
  roomHostUserId: string;
  action: RoomModerationAction;
}): void {
  const isSelf = input.actorUserId === input.targetUserId;
  if (isSelf) {
    const selfAllowed =
      input.action === 'mute' || input.action === 'unmute' || input.action === 'demote_listener';
    if (!selfAllowed || !input.actorRole) {
      throw new AppError(403, 'FORBIDDEN', 'You cannot perform that action on yourself.');
    }
    if (input.action === 'demote_listener' && input.actorRole === 'host') {
      throw new AppError(400, 'INVALID_ACTION', 'Transfer host ownership before stepping down.');
    }
    return;
  }

  if (!input.actorRole || !resolveRoomPermissions(input.actorRole).canModerate) {
    throw new AppError(403, 'FORBIDDEN', 'Only host or moderators can manage participants.');
  }

  if (input.targetRole === 'host' || input.targetUserId === input.roomHostUserId) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot moderate the room host.');
  }

  if (
    input.actorRole === 'moderator' &&
    (input.targetRole === 'moderator' ||
      input.action === 'grant_moderator' ||
      input.action === 'revoke_moderator')
  ) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Only the room host can assign or moderate moderators.',
    );
  }
}
