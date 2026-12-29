import type {
  SessionManagementRole,
  SessionStagePosition,
  SpaceRole,
  VoiceSessionRole,
} from '@/types/api';

/** Resolve authoritative live-session management role cleanly across modern and legacy fields. */
export function resolveDisplayManagementRole(
  managementRole?: SessionManagementRole | VoiceSessionRole | null,
  legacyRole?: VoiceSessionRole | null,
): 'HOST' | 'CO_HOST' | 'MODERATOR' | null {
  if (managementRole === 'HOST' || legacyRole === 'HOST') return 'HOST';
  if (managementRole === 'CO_HOST' || legacyRole === 'CO_HOST') return 'CO_HOST';
  if (managementRole === 'MODERATOR' || legacyRole === 'MODERATOR') return 'MODERATOR';
  return null;
}

/** Resolve live-room stage placement (speaker seat vs audience listener). */
export function resolveDisplayStagePosition(
  stagePosition?: SessionStagePosition | null,
  legacyRole?: VoiceSessionRole | null,
): SessionStagePosition {
  if (stagePosition === 'SPEAKER' || stagePosition === 'LISTENER') return stagePosition;
  return legacyRole === 'LISTENER' ? 'LISTENER' : 'SPEAKER';
}

/** True only when a user holds the permanent Space ADMIN role (distinct from OWNER / CO-HOST). */
export function isSpaceAdminRole(spaceRole?: SpaceRole | null): boolean {
  return spaceRole === 'ADMIN';
}

/** Enforce client-side Space Kick/Block role hierarchy matching server authorization. */
export function canKickOrBlockSpaceMember(
  actorRole: SpaceRole | null | undefined,
  targetRole: SpaceRole | null | undefined,
  isSelf: boolean,
): boolean {
  if (isSelf || !actorRole || !targetRole) return false;
  if (targetRole === 'OWNER') return false;
  if (actorRole === 'OWNER') return true;
  if (actorRole === 'ADMIN') return targetRole !== 'ADMIN';
  if (actorRole === 'MODERATOR') return targetRole === 'MEMBER' || targetRole === 'GUEST';
  return false;
}
