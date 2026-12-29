import type { AvatarId, CoverImageId, HostLeavePolicy, RoomCategory } from '../../types/contracts.js';

export const SPACE_TYPES = ['PUBLIC_PARTY', 'PRIVATE_PARTY', 'FAMILY'] as const;
export type SpaceType = (typeof SPACE_TYPES)[number];

export const SPACE_VISIBILITIES = ['PUBLIC', 'PRIVATE', 'HIDDEN'] as const;
export type SpaceVisibility = (typeof SPACE_VISIBILITIES)[number];

export const SPACE_STATUSES = ['ACTIVE', 'SUSPENDED', 'ARCHIVED'] as const;
export type SpaceStatus = (typeof SPACE_STATUSES)[number];

export const SPACE_ROLES = ['OWNER', 'ADMIN', 'MEMBER', 'GUEST'] as const;
export type SpaceRole = (typeof SPACE_ROLES)[number] | 'MODERATOR';

export const SPACE_MEMBER_STATUSES = ['ACTIVE', 'LEFT', 'REMOVED', 'BANNED'] as const;
export type SpaceMemberStatus = (typeof SPACE_MEMBER_STATUSES)[number];

export const SPACE_JOIN_POLICIES = ['OPEN', 'APPROVAL', 'INVITE_ONLY'] as const;
export type SpaceJoinPolicy = (typeof SPACE_JOIN_POLICIES)[number];

export const SESSION_STATUSES = ['CREATED', 'OPEN', 'LIVE', 'EMPTY', 'SUSPENDED', 'CLOSED'] as const;
export type VoiceSessionStatus = (typeof SESSION_STATUSES)[number];

export const ACTIVE_SESSION_STATUSES: readonly VoiceSessionStatus[] = [
  'CREATED',
  'OPEN',
  'LIVE',
  'EMPTY',
  'SUSPENDED',
];

export const SESSION_ROLES = ['SPEAKER', 'LISTENER'] as const;
export type VoiceSessionRole = (typeof SESSION_ROLES)[number] | 'HOST' | 'CO_HOST' | 'MODERATOR';

export const SESSION_MANAGEMENT_ROLES = ['OWNER', 'ADMIN', 'MEMBER'] as const;
export type SessionManagementRole = (typeof SESSION_MANAGEMENT_ROLES)[number] | 'HOST' | 'CO_HOST' | 'MODERATOR';

export const SESSION_STAGE_POSITIONS = ['SPEAKER', 'LISTENER'] as const;
export type SessionStagePosition = (typeof SESSION_STAGE_POSITIONS)[number];

export interface CoHostPermissions {
  canClearChat: boolean;
}

export const SESSION_PARTICIPANT_STATUSES = [
  'PENDING',
  'JOINED',
  'DISCONNECTED',
  'LEFT',
  'REMOVED',
  'ENDED',
] as const;
export type SessionParticipantStatus = (typeof SESSION_PARTICIPANT_STATUSES)[number];

export const SESSION_CONNECTION_STATES = [
  'CONNECTING',
  'CONNECTED',
  'RECONNECTING',
  'DISCONNECTED',
] as const;
export type SessionConnectionState = (typeof SESSION_CONNECTION_STATES)[number];

export const FAMILY_ROLES = ['OWNER', 'ADMIN', 'MODERATOR', 'MEMBER'] as const;
export type FamilyRole = (typeof FAMILY_ROLES)[number];

export const ROOM2_PERMISSIONS = [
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
  'session.participants.view',
  'session.participants.mute',
  'session.participants.remove',
  'session.participants.change_role',
  'session.host.transfer',
  'session.co_hosts.manage',
  'session.speakers.request',
  'session.speakers.approve',
  'session.speakers.reject',
  'session.speakers.promote',
  'session.speakers.demote',
  'session.chat.view',
  'session.chat.send',
  'session.chat.moderate',
  'session.chat.clear',
] as const;
export type Room2Permission = (typeof ROOM2_PERMISSIONS)[number];

export const ROOM2_EVENT_NAMES = [
  'space.created',
  'space.updated',
  'space.archived',
  'space.xp.updated',
  'space.level.up',
  'space.seats.unlocked',
  'profile.xp.updated',
  'space.member.joined',
  'space.member.left',
  'space.member.removed',
  'space.member.unbanned',
  'space.member.role_changed',
  'space.invitation.created',
  'space.invitation.accepted',
  'space.join_request.created',
  'space.join_request.approved',
  'space.join_request.rejected',
  'space.follow.updated',
  'family.announcement.created',
  'session.created',
  'session.started',
  'session.ended',
  'session.empty',
  'session.participant.joined',
  'session.participant.left',
  'session.participant.reconnected',
  'session.participant.role_changed',
  'session.speaker.requested',
  'session.speaker.approved',
  'session.speaker.rejected',
  'session.speaker.promoted',
  'session.speaker.demoted',
  'session.speaker.seat_assigned',
  'session.speaker.seat_released',
  'seat.occupied',
  'seat.released',
  'seat.changed',
  'seat.removed',
  'seats.snapshot',
  'session.host.changed',
  'session.host.co_host_added',
  'session.host.co_host_removed',
  'session.listener_milestone.awarded',
  'session.participant.backgrounded',
  'session.participant.muted',
  'session.participant.unmuted',
  'session.participant.removed',
  'session.chat.message_created',
  'session.chat.message_deleted',
  'session.chat.cleared',
  'session.gift.delivered',
  'session.background_changed',
  'session.participants_count_changed',
] as const;
export type Room2RealtimeEventName = (typeof ROOM2_EVENT_NAMES)[number];

export interface Room2EventEnvelope<TPayload extends Record<string, unknown> = Record<string, unknown>> {
  eventId: string;
  event: Room2RealtimeEventName;
  timestamp: string;
  spaceId: string;
  sessionId: string | null;
  actorId?: string | null;
  version?: number;
  payload: TPayload;
}

export interface SpaceSettings {
  joinPolicy: SpaceJoinPolicy;
  discoverable: boolean;
  allowGuestSessionJoin: boolean;
  emptySessionGraceSeconds: number;
}

export interface UserMiniProfile {
  id: string;
  publicProfileId?: string;
  username: string;
  displayName: string;
  avatarId: AvatarId;
}

export interface SpaceSummary {
  id: string;
  publicSpaceId?: string;
  legacyRoomId: string | null;
  name: string;
  description: string | null;
  category: RoomCategory | 'tech';
  language: string | null;
  coverImageId: CoverImageId | null;
  coverImageUrl: string | null;
  backgroundCode?: string;
  spaceType: SpaceType;
  visibility: SpaceVisibility;
  status: SpaceStatus;
  owner: UserMiniProfile;
  memberCount: number;
  followerCount?: number;
  isFollowing?: boolean;
  hasActiveSession: boolean;
  activeSessionId: string | null;
  activeSessionParticipantCount: number;
  myRole: SpaceRole | null;
  defaultMaxSpeakers?: number;
  xpTotal?: number;
  level?: number;
  unlockedSeats?: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface SpaceDetail extends SpaceSummary {
  allowMultipleActiveSessions: boolean;
  defaultMaxSpeakers: number;
  defaultMaxParticipants: number;
  defaultHostLeavePolicy: HostLeavePolicy;
  settings: SpaceSettings;
  permissions: Room2Permission[];
  familyId: string | null;
  activeSession: VoiceSessionSummary | null;
}

export interface SpaceMemberItem {
  id: string;
  spaceId: string;
  userId: string;
  publicProfileId?: string;
  username: string;
  displayName: string;
  avatarId: AvatarId;
  role: SpaceRole;
  status: SpaceMemberStatus;
  isOnline: boolean;
  joinedAt: string;
  roleUpdatedAt: string | null;
}

export interface SpaceBannedMemberItem {
  id: string;
  spaceId: string;
  userId: string;
  publicProfileId?: string;
  username: string;
  displayName: string;
  avatarId: AvatarId;
  previousRole: SpaceRole;
  isPermanent: boolean;
  banExpiresAt: string | null;
  banReason: string | null;
  bannedAt: string | null;
  bannedBy: string | null;
  bannedByName: string | null;
}

export interface SpaceInvitationItem {
  id: string;
  spaceId: string;
  spaceName: string;
  spaceType: SpaceType;
  inviter: UserMiniProfile;
  inviteeUserId: string | null;
  proposedRole: Exclude<SpaceRole, 'OWNER'>;
  message: string | null;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'REVOKED' | 'EXPIRED';
  maxUses: number;
  usedCount: number;
  expiresAt: string;
  createdAt: string;
}

export interface SpaceJoinRequestItem {
  id: string;
  spaceId: string;
  user: UserMiniProfile;
  message: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  reviewedBy: string | null;
  rejectionReason: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface VoiceSessionSummary {
  id: string;
  spaceId: string;
  publicSpaceId?: string;
  legacyRoomId: string | null;
  title: string | null;
  status: VoiceSessionStatus;
  activityType?: string;
  spaceLevel?: number;
  livekitRoomName: string;
  hostUserId: string;
  startedByUserId: string;
  maxSpeakers: number;
  maxParticipants: number;
  hostLeavePolicy: HostLeavePolicy;
  participantCount: number;
  speakerCount: number;
  backgroundCode?: string;
  version: number;
  startedAt: string | null;
  liveAt: string | null;
  lastActivityAt: string;
  endedAt: string | null;
  createdAt: string;
}

export interface SessionSeatItem {
  id: string;
  sessionId: string;
  seatNumber: number;
  occupantUserId: string | null;
  occupantParticipantId: string | null;
  isLocked: boolean;
  assignedAt: string | null;
  occupant?: UserMiniProfile & {
    role: VoiceSessionRole;
    managementRole?: SessionManagementRole;
    stagePosition?: SessionStagePosition;
    spaceRole?: SpaceRole | null;
    hostDesignation?: 'PRIMARY' | 'CO_HOST' | null;
    isMuted: boolean;
  };
}

export interface SessionParticipantItem {
  id: string;
  sessionId: string;
  spaceId: string;
  userId: string;
  publicProfileId?: string;
  username: string;
  displayName: string;
  avatarId: AvatarId;
  role: VoiceSessionRole;
  managementRole?: SessionManagementRole;
  stagePosition?: SessionStagePosition;
  coHostPermissions?: CoHostPermissions;
  hostDesignation?: 'PRIMARY' | 'CO_HOST' | null;
  isHost?: boolean;
  spaceRole: SpaceRole | null;
  status: SessionParticipantStatus;
  connectionState: SessionConnectionState;
  livekitIdentity: string;
  seatNumber: number | null;
  isMuted: boolean;
  isBackgrounded?: boolean;
  isOnline: boolean;
  lastSeenAt: string | null;
  disconnectedAt: string | null;
  joinedAt: string;
  leftAt: string | null;
}

export interface VoiceSessionDetail extends VoiceSessionSummary {
  spaceName: string;
  spaceType: SpaceType;
  spaceVisibility: SpaceVisibility;
  spaceLevel?: number;
  spaceXpTotal?: number;
  spaceFollowerCount?: number;
  myIsFollowingSpace?: boolean;
  host: UserMiniProfile;
  myRole: VoiceSessionRole | null;
  myManagementRole?: SessionManagementRole | null;
  myStagePosition?: SessionStagePosition | null;
  myCoHostPermissions?: CoHostPermissions | null;
  myHostDesignation?: 'PRIMARY' | 'CO_HOST' | null;
  mySpaceRole: SpaceRole | null;
  myCanPublishAudio?: boolean;
  mySeatNumber: number | null;
  myMuted: boolean;
  myStatus: SessionParticipantStatus | null;
  chatClearVersion?: number;
  chatClearedAt?: string | null;
  permissions: Room2Permission[];
  seats: SessionSeatItem[];
  participants: SessionParticipantItem[];
}

export interface SessionSpeakerRequestItem {
  id: string;
  sessionId: string;
  spaceId: string;
  userId: string;
  username: string;
  displayName: string;
  avatarId: AvatarId;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'EXPIRED';
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface FamilySummary {
  id: string;
  spaceId: string;
  name: string;
  description: string | null;
  tag: string | null;
  coverImageId: CoverImageId | null;
  owner: UserMiniProfile;
  maxMembers: number;
  memberCount: number;
  status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  myRole: FamilyRole | null;
  hasActiveSession: boolean;
  activeSessionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FamilyAnnouncementItem {
  id: string;
  familyId: string;
  author: UserMiniProfile;
  title: string;
  body: string;
  isPinned: boolean;
  createdAt: string;
  updatedAt: string;
}
