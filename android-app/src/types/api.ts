import { z } from 'zod';

export const ROOM_CATEGORIES = [
  'general',
  'friendship',
  'music',
  'languages',
  'gaming',
  'chill',
] as const;

export type RoomCategory = (typeof ROOM_CATEGORIES)[number];

export const SPACE_CATEGORIES = [
  'general',
  'friendship',
  'tech',
  'music',
  'languages',
  'gaming',
  'chill',
] as const;
export type SpaceCategory = (typeof SPACE_CATEGORIES)[number];

export const ROOM_VISIBILITIES = ['PUBLIC', 'PRIVATE'] as const;
export type RoomVisibility = (typeof ROOM_VISIBILITIES)[number];

export const HOST_LEAVE_POLICIES = ['transfer', 'end'] as const;
export type HostLeavePolicy = (typeof HOST_LEAVE_POLICIES)[number];

export const PARTICIPANT_STATUSES = ['pending', 'joined', 'left', 'removed'] as const;
export type ParticipantStatus = (typeof PARTICIPANT_STATUSES)[number];

export const COVER_IMAGE_IDS = ['cover_01', 'cover_02', 'cover_03', 'cover_04'] as const;
export type CoverImageId = (typeof COVER_IMAGE_IDS)[number];

export const ROOM_MODERATION_ACTIONS = [
  'mute',
  'unmute',
  'promote_speaker',
  'demote_listener',
  'grant_moderator',
  'revoke_moderator',
  'kick',
  'room_ban',
  'room_unban',
] as const;
export type RoomModerationAction = (typeof ROOM_MODERATION_ACTIONS)[number];

export const PLATFORM_ROLES = ['user', 'moderator', 'admin'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const ROOM_ROLES = ['host', 'moderator', 'speaker', 'listener'] as const;
export type RoomRole = (typeof ROOM_ROLES)[number];

export const ROOM_STATUSES = ['created', 'live', 'ended', 'expired'] as const;
export type RoomStatus = (typeof ROOM_STATUSES)[number];

export const MIN_PARTICIPANTS = 2;
export const DEFAULT_MAX_PARTICIPANTS = 50;
export const MAX_PARTICIPANTS_LIMIT = 250;

export const AVATAR_IDS = ['avatar_01', 'avatar_02', 'avatar_03', 'avatar_04', 'avatar_05'] as const;
export type AvatarId = (typeof AVATAR_IDS)[number];
export const DEFAULT_AVATAR_ID: AvatarId = 'avatar_01';

export function isValidAvatarId(value: unknown): value is AvatarId {
  return typeof value === 'string' && (AVATAR_IDS as readonly string[]).includes(value);
}

export function resolveAvatarId(value: unknown): AvatarId {
  return isValidAvatarId(value) ? value : DEFAULT_AVATAR_ID;
}

export const REPORT_TARGET_TYPES = ['user', 'room', 'room_message', 'dm_message'] as const;
export type ReportTargetType = (typeof REPORT_TARGET_TYPES)[number];

export const REPORT_REASONS = [
  'harassment',
  'hate_speech',
  'spam',
  'inappropriate_audio',
  'impersonation',
  'other',
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const PRIVACY_AUDIENCE = ['everyone', 'friends'] as const;
export type PrivacyAudience = (typeof PRIVACY_AUDIENCE)[number];

export const AUTH_PROVIDERS = ['password', 'google'] as const;
export type AuthProvider = (typeof AUTH_PROVIDERS)[number];

export const DB_AUTH_PROVIDERS = ['password', 'google', 'facebook', 'legacy_phone'] as const;
export type DbAuthProvider = (typeof DB_AUTH_PROVIDERS)[number];

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('Enter a valid email address.')
  .max(254, 'Email address cannot exceed 254 characters.');

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters.')
  .max(128, 'Password cannot exceed 128 characters.')
  .regex(/[A-Z]/, 'Password must include at least one uppercase letter.')
  .regex(/[a-z]/, 'Password must include at least one lowercase letter.')
  .regex(/[0-9]/, 'Password must include at least one number.');

export const firebaseAuthSchema = z.object({
  idToken: z.string().trim().min(20, 'Firebase ID token is required.'),
  deviceLabel: z.string().trim().max(80).optional(),
  deviceId: z.string().trim().min(2).max(128).optional(),
  deviceName: z.string().trim().min(1).max(80).optional(),
  platform: z.enum(['android', 'ios', 'web', 'unknown']).optional(),
  installId: z.string().trim().min(2).max(128).optional(),
});

export const usernameSchema = z
  .string()
  .trim()
  .min(3, 'Username must be at least 3 characters.')
  .max(24, 'Username cannot exceed 24 characters.')
  .regex(/^[a-zA-Z0-9_]+$/, 'Use only letters, numbers, and underscores.');

export const displayNameSchema = z
  .string()
  .trim()
  .min(2, 'Display name must be at least 2 characters.')
  .max(40, 'Display name cannot exceed 40 characters.');

export const bioSchema = z.string().trim().max(240, 'Bio cannot exceed 240 characters.');

export const updateProfileSchema = z.object({
  username: usernameSchema.optional(),
  displayName: displayNameSchema,
  bio: bioSchema,
  avatarId: z.enum(AVATAR_IDS, {
    message: 'Select one of the five avatars.',
  }),
});

export const createRoomSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(3, 'Room title must be at least 3 characters.')
      .max(100, 'Room title cannot exceed 100 characters.'),
    category: z.enum(ROOM_CATEGORIES),
    language: z
      .string()
      .trim()
      .min(2, 'Language must be at least 2 characters.')
      .max(32, 'Language cannot exceed 32 characters.')
      .optional(),
    isPublic: z.boolean().default(true),
    visibility: z.enum(ROOM_VISIBILITIES).optional(),
    topicNote: z
      .string()
      .trim()
      .max(500, 'Description cannot exceed 500 characters.')
      .optional(),
    description: z
      .string()
      .trim()
      .max(500, 'Description cannot exceed 500 characters.')
      .optional(),
    hostLeavePolicy: z.enum(HOST_LEAVE_POLICIES).default('transfer'),
    coverImageId: z.enum(COVER_IMAGE_IDS).nullable().optional(),
    activateImmediately: z.boolean().default(true),
  })
  .strict();

export const DISCOVER_PAGE_LIMIT = 15;
export const SEARCH_PAGE_LIMIT = 15;
export const SEARCH_MIN_QUERY_LENGTH = 2;
export const SEARCH_MAX_QUERY_LENGTH = 64;
export const SEARCH_DEBOUNCE_MS = 350;

export const searchQuerySchema = z
  .string()
  .trim()
  .min(SEARCH_MIN_QUERY_LENGTH, `Type at least ${SEARCH_MIN_QUERY_LENGTH} characters to search.`)
  .max(SEARCH_MAX_QUERY_LENGTH, `Search query cannot exceed ${SEARCH_MAX_QUERY_LENGTH} characters.`);

export type SearchQueryValidation =
  | { ok: true; query: string }
  | { ok: false; reason: 'empty' | 'too_short' | 'too_long'; message: string };

export function validateSearchQuery(raw: string): SearchQueryValidation {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return {
      ok: false,
      reason: 'empty',
      message: 'Type at least 2 characters to search live rooms or people.',
    };
  }
  if (trimmed.length < SEARCH_MIN_QUERY_LENGTH) {
    return {
      ok: false,
      reason: 'too_short',
      message: `Type at least ${SEARCH_MIN_QUERY_LENGTH} characters to search.`,
    };
  }
  if (trimmed.length > SEARCH_MAX_QUERY_LENGTH) {
    return {
      ok: false,
      reason: 'too_long',
      message: `Search query cannot exceed ${SEARCH_MAX_QUERY_LENGTH} characters.`,
    };
  }
  return { ok: true, query: trimmed };
}

export function getRoomAvailability(
  room: Pick<RoomListItem, 'maxSpeakers' | 'speakerCount'> & {
    availableSpeakerSeats?: number;
    participantCount?: number;
    maxParticipants?: number;
  },
): { openSeats: number; hasOpenSeats: boolean; isRoomFull: boolean; label: string } {
  const openSeats =
    typeof room.availableSpeakerSeats === 'number'
      ? Math.max(0, room.availableSpeakerSeats)
      : Math.max(0, room.maxSpeakers - room.speakerCount);
  const participantCount = room.participantCount ?? 0;
  const isRoomFull =
    typeof room.maxParticipants === 'number' && participantCount >= room.maxParticipants;

  if (isRoomFull) {
    return {
      openSeats,
      hasOpenSeats: false,
      isRoomFull: true,
      label: `Room full (${participantCount}/${room.maxParticipants})`,
    };
  }

  return {
    openSeats,
    hasOpenSeats: openSeats > 0,
    isRoomFull: false,
    label:
      openSeats > 0
        ? `${openSeats} speaker ${openSeats === 1 ? 'seat' : 'seats'} open`
        : 'Stage full · Listeners open',
  };
}

export const ROOM_CHAT_MAX_LENGTH = 500;
export const DM_MESSAGE_MAX_LENGTH = 1000;

export const sendMessageSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, 'Message cannot be empty.')
    .max(ROOM_CHAT_MAX_LENGTH, `Message cannot exceed ${ROOM_CHAT_MAX_LENGTH} characters.`),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

export const sendDmSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, 'Message cannot be empty.')
    .max(DM_MESSAGE_MAX_LENGTH, `Message cannot exceed ${DM_MESSAGE_MAX_LENGTH} characters.`),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

export const sendGiftSchema = z
  .object({
    recipientUserId: z.string().min(1),
    giftId: z.string().min(1),
    quantity: z.number().int().min(1).max(99),
    idempotencyKey: z.string().min(8),
    paymentSource: z.enum(['diamonds', 'inventory']).optional(),
  })
  .strict();

export const privacySettingsSchema = z.object({
  dmPolicy: z.enum(PRIVACY_AUDIENCE),
  roomInvitePolicy: z.enum(PRIVACY_AUDIENCE),
  showActiveStatus: z.boolean(),
});

export const submitReportSchema = z.object({
  targetType: z.enum(REPORT_TARGET_TYPES),
  targetId: z.string().trim().min(1, 'Target identifier is required.'),
  reason: z.enum(REPORT_REASONS),
  details: z.string().trim().max(500, 'Details cannot exceed 500 characters.').optional(),
  alsoBlockUser: z.boolean().optional(),
});

export interface UserSummary {
  id: string;
  publicProfileId?: string;
  username: string;
  displayName: string;
  avatarId: AvatarId;
  bio?: string;
  isOnline?: boolean;
  relationship?: 'self' | 'none' | 'friends' | 'outgoing_pending' | 'incoming_pending' | 'blocked';
  friendRequestId?: string | null;
}

export interface UserMe extends UserSummary {
  firebaseUid: string | null;
  email: string | null;
  emailVerified: boolean;
  authProvider: DbAuthProvider;
  profilePhotoUrl: string | null;
  lastLoginAt: string | null;
  role: PlatformRole;
  status: 'active' | 'suspended' | 'banned';
  coinBalance: number;
  xpTotal?: number;
  xpLevel?: number;
  newTagMicBonusClaimed?: boolean;
  followersCount?: number;
  followingCount?: number;
  profileCompleted: boolean;
  createdAt: string;
}

export interface PublicProfile extends UserSummary {
  createdAt: string;
  friendCount: number;
  followersCount?: number;
  followingCount?: number;
  isFollowing?: boolean;
  closeFriend?: {
    score: number;
    level: number;
    levelName: string;
    badgeColor: string;
  };
  relationship: 'self' | 'none' | 'friends' | 'outgoing_pending' | 'incoming_pending' | 'blocked';
  friendRequestId?: string | null;
  blockedByViewer?: boolean;
  isOnline: boolean;
  activeRoomId: string | null;
  canMessage: boolean;
  canInviteToRoom: boolean;
}

export interface PrivacySettings {
  dmPolicy: PrivacyAudience;
  roomInvitePolicy: PrivacyAudience;
  showActiveStatus: boolean;
}

export interface RoomListItem {
  id: string;
  title: string;
  category: RoomCategory;
  language?: string;
  coverImageId?: CoverImageId;
  friendCountInRoom?: number;
  maxSpeakers: number;
  speakerCount: number;
  availableSpeakerSeats: number;
  maxParticipants: number;
  participantCount: number;
  host: UserSummary;
  startedAt: string;
}

export interface RoomPermissionSet {
  canJoin: boolean;
  canPublishAudio: boolean;
  canPublishData: boolean;
  canSubscribe: boolean;
  canModerate: boolean;
  canManageRoom: boolean;
  canTransferHost: boolean;
  canEndRoom: boolean;
  canReviewSpeakerRequests: boolean;
  canRequestToSpeak: boolean;
  canStepDownToListener: boolean;
}

export interface RoomParticipant {
  userId: string;
  username: string;
  displayName: string;
  avatarId: AvatarId;
  role: RoomRole;
  status?: ParticipantStatus;
  seatIndex: number | null;
  isMuted: boolean;
  isSpeaking: boolean;
  isOnline?: boolean;
  isDisconnected?: boolean;
  activeConnectionsCount?: number;
  joinedAt: string;
  lastSeenAt?: string | null;
  roleUpdatedAt?: string | null;
  livekitIdentity?: string;
  hasPendingSpeakerRequest?: boolean;
  pendingSpeakerRequestId?: string | null;
}

export interface RoomDetail extends RoomListItem {
  spaceId?: string | null;
  spaceName?: string | null;
  topicNote: string | null;
  description?: string | null;
  status: RoomStatus;
  version?: number;
  isPublic: boolean;
  visibility?: RoomVisibility;
  hostLeavePolicy?: HostLeavePolicy;
  livekitRoomName?: string;
  coverImageId?: CoverImageId;
  host: UserSummary & { isOnline?: boolean };
  activatedAt?: string | null;
  lastActivityAt?: string;
  expiresAt?: string | null;
  hostDisconnectedAt?: string | null;
  endedAt?: string | null;
  myRole: RoomRole | null;
  myMembershipStatus?: ParticipantStatus | null;
  myPermissions?: RoomPermissionSet | null;
  myIsDisconnected?: boolean;
  myReconnectGraceExpiresAt?: string | null;
  mySeatIndex: number | null;
  myMuted: boolean;
  hasPendingSpeakerRequest: boolean;
  pendingSpeakerRequestCount: number;
  lastSpeakerRequestStatus?: 'pending' | 'approved' | 'rejected' | 'cancelled' | null;
  isBannedFromRoom: boolean;
  speakers: RoomParticipant[];
  recentParticipants?: UserSummary[];
  listenersCount: number;
}

export interface RoomSnapshotResponse {
  room: RoomDetail;
  speakers: RoomParticipant[];
  listeners: RoomParticipant[];
  myRole: RoomRole | null;
  myPermissions: RoomPermissionSet | null;
  version: number;
  serverTime: string;
}

export interface RoomHeartbeatResponse {
  ok: true;
  roomId: string;
  connectionId: string;
  userId: string;
  isOnline: boolean;
  activeConnectionsCount: number;
  expiresAt: string;
  serverTime: string;
  version: number;
}

export const ROOM_EVENT_TYPES = [
  'room.created',
  'room.started',
  'room.updated',
  'room.ended',
  'participant.joined',
  'participant.left',
  'participant.reconnected',
  'participant.online',
  'participant.offline',
  'participant.promoted',
  'participant.demoted',
  'participant.role_changed',
  'participant.muted',
  'participant.unmuted',
  'participant.removed',
  'participant.banned',
  'participant.unbanned',
  'speaker_request.created',
  'speaker_request.approved',
  'speaker_request.rejected',
  'room.participants_updated',
  'room.capacity_updated',
] as const;

export type RoomRealtimeEventType = (typeof ROOM_EVENT_TYPES)[number];

export interface RoomEventEnvelope<TData extends Record<string, unknown> = Record<string, unknown>> {
  eventId: string;
  type: RoomRealtimeEventType;
  roomId: string;
  version: number;
  occurredAt: string;
  data: TData;
}

export interface RoomInviteLinkSummary {
  id: string;
  roomId: string;
  expiresAt: string;
  maxUses: number;
  usedCount: number;
  remainingUses: number;
  revokedAt: string | null;
  createdAt: string;
}

export interface CreatedRoomInviteLink {
  invitation: RoomInviteLinkSummary;
  token: string;
  inviteUrl: string;
  deepLinkUrl: string;
}

export interface RoomCategoryStatsItem {
  category: RoomCategory;
  label: string;
  activeRoomCount: number;
  activeParticipantCount: number;
}

export interface SpeakerRequestItem {
  id: string;
  status?: 'pending' | 'approved' | 'rejected' | 'cancelled';
  user: UserSummary;
  createdAt: string;
  requestedAt?: string;
}

export const GIFT_CATEGORIES = ['appreciation', 'celebration', 'spotlight', 'vip'] as const;
export type GiftCategory = (typeof GIFT_CATEGORIES)[number];

export type WalletTransactionStatus = 'pending' | 'completed' | 'failed' | 'reversed';
export type GiftDeliveryStatus = 'pending' | 'committed' | 'delivered' | 'failed';

export interface GiftCategoryItem {
  category: GiftCategory;
  label: string;
  giftCount: number;
  displayOrder: number;
}

export interface RoomGiftFeedItem {
  id: string;
  roomId: string;
  giftId: string;
  giftName: string;
  iconKey: string;
  category?: GiftCategory;
  quantity: number;
  unitCoinCost: number;
  totalCoinCost: number;
  deliveryStatus?: GiftDeliveryStatus;
  sender: UserSummary;
  recipient: UserSummary;
  createdAt: string;
}

export interface RoomGiftDeliveredEvent {
  giftTransactionId: string;
  roomId: string;
  giftId: string;
  giftName: string;
  iconKey: string;
  category: GiftCategory;
  quantity: number;
  unitCoinCost: number;
  totalCoinCost: number;
  sender: UserSummary;
  recipient: UserSummary;
  deliveredAt: string;
}

export interface GiftHistoryItem {
  id: string;
  roomId: string;
  roomTitle: string;
  giftId: string;
  giftName: string;
  giftDescription: string;
  iconKey: string;
  category: GiftCategory;
  quantity: number;
  unitCoinCost: number;
  totalCoinCost: number;
  deliveryStatus: GiftDeliveryStatus;
  walletTransactionId?: string;
  sender: UserSummary;
  recipient: UserSummary;
  createdAt: string;
}

export type MessageDeliveryStatus = 'sending' | 'sent' | 'failed';

export interface RoomChatMessage {
  id: string;
  roomId: string;
  kind: 'text' | 'gift' | 'system';
  sender: UserSummary & {
    role?: VoiceSessionRole;
    managementRole?: SessionManagementRole;
    stagePosition?: SessionStagePosition;
  };
  body: string;
  createdAt: string;
  clientStatus?: MessageDeliveryStatus;
  localError?: string;
  idempotencyKey?: string;
}

export interface DmThreadSummary {
  id: string;
  peer: UserSummary;
  lastMessageBody: string | null;
  lastMessageAt: string | null;
  unreadCount: number;
  isBlocked: boolean;
}

export interface DmMessage {
  id: string;
  threadId: string;
  senderId: string;
  body: string;
  createdAt: string;
  clientStatus?: MessageDeliveryStatus;
  localError?: string;
  idempotencyKey?: string;
}

export type RelationshipLifecycleState = 'NONE' | 'PENDING' | 'FRIENDS' | 'BLOCKED';

export interface FriendItem extends UserSummary {
  friendsSince: string;
  isOnline: boolean;
}

export interface FriendDetails extends FriendItem {
  friendCount: number;
  activeRoomId: string | null;
  canMessage: boolean;
  canInviteToRoom: boolean;
}

export interface RelationshipStatusResponse {
  userId: string;
  state: RelationshipLifecycleState;
  relationship: 'self' | 'none' | 'friends' | 'outgoing_pending' | 'incoming_pending' | 'blocked';
  direction: 'incoming' | 'outgoing' | null;
  friendRequestId: string | null;
  friendsSince: string | null;
  isBlocked: boolean;
  blockedByViewer: boolean;
  canSendRequest: boolean;
  canAcceptRequest: boolean;
  canRejectRequest: boolean;
  canCancelRequest: boolean;
  canRemoveFriend: boolean;
  canMessage: boolean;
  canInviteToRoom: boolean;
}

export interface FriendRequestItem {
  id: string;
  direction: 'incoming' | 'outgoing';
  user: UserSummary;
  createdAt: string;
  updatedAt?: string;
}

export interface SendFriendRequestResponse {
  requestId: string;
  status: 'pending' | 'accepted';
  state: RelationshipLifecycleState;
  crossedRequestAccepted: boolean;
}

export interface GiftCatalogItem {
  id: string;
  name: string;
  description: string;
  iconKey: string;
  coinCost: number;
  tier: 'standard' | 'featured';
  category?: GiftCategory;
  displayOrder?: number;
  active: boolean;
}

export interface WalletSummary {
  walletId?: string;
  availableDiamonds: number;
  purchasedDiamonds: number;
  earnedDiamonds: number;
  totalPurchasedDiamonds?: number;
  totalEarnedDiamonds?: number;
  totalSpentDiamonds?: number;
  walletDebt: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface UserGiftInventoryItem {
  giftId: string;
  giftName: string;
  description: string;
  iconKey: string;
  coinCost: number;
  tier: 'standard' | 'featured';
  category: string;
  ownedQuantity: number;
  receivedQuantity: number;
  purchasedQuantity: number;
  updatedAt: string;
}

export type TaskProgressState = 'IN_PROGRESS' | 'CLAIMABLE' | 'CLAIMED';

export interface TaskCenterItem {
  id: string;
  code: string;
  kind: 'daily' | 'milestone';
  category: string;
  title: string;
  description: string;
  progress: number;
  targetCount: number;
  state: TaskProgressState;
  rewardDiamonds: number;
  rewardGiftQty: number;
  rewardGiftName: string | null;
  rewardGiftIconKey: string | null;
  goRoute: string;
  iconKey: string;
  periodKey: string | null;
  claimsToday: number;
  dailyLimit: number;
  completed: boolean;
}

export interface TasksOverviewResponse {
  dailyTasks: TaskCenterItem[];
  milestones: TaskCenterItem[];
  summary: {
    claimableCount: number;
    dailyCompletedCount: number;
    milestonesCompletedCount: number;
  };
  resetTimezone: string;
  nextResetAt: string;
}

export interface TaskClaimResponse {
  idempotentReplay: boolean;
  claimId: string;
  rewardDiamonds: number;
  rewardGiftQty: number;
  rewardGiftName: string | null;
  wallet: WalletSummary;
}

export interface CloseFriendLevelInfo {
  level: number;
  levelName: string;
  minScore: number;
  badgeColor: string;
  perksDescription: string;
}

export interface CloseFriendRelationshipItem {
  userId: string;
  username: string;
  displayName: string;
  avatarId: AvatarId;
  score: number;
  level: number;
  levelName: string;
  badgeColor: string;
  nextLevelName: string | null;
  nextLevelMinScore: number | null;
  progressPercent: number;
  breakdown: {
    chatPoints: number;
    voicePoints: number;
    giftPoints: number;
    gamePoints: number;
    otherPoints: number;
  };
  isOnline: boolean;
  lastInteractionAt: string;
}

export interface RoomBackgroundCatalogItem {
  id: string;
  code: string;
  title: string;
  description: string;
  tier: 'free' | 'premium';
  priceDiamonds: number;
  previewConfig: {
    gradient?: string[];
    auraColor?: string;
    accentColor?: string;
    usesTexture?: boolean;
    sparkles?: boolean;
  };
  displayOrder: number;
  owned: boolean;
  purchasedAt: string | null;
}

export type GameCode = 'truth_or_dare' | 'ludo' | 'dominoes' | 'carrom' | 'snakes_and_ladders';

export interface GameCatalogItem {
  code: GameCode;
  name: string;
  description: string;
  category: string;
  minPlayers: number;
  maxPlayers: number;
  defaultRounds: number;
  iconKey: string;
  accentColor: string;
  activeSessionCount: number;
  activePlayerCount: number;
}

export interface GameParticipantView {
  userId: string;
  username: string;
  displayName: string;
  avatarId: AvatarId;
  seatIndex: number;
  status: 'JOINED' | 'LEFT';
  score: number;
  roundsCompleted: number;
  isWinner: boolean;
}

export interface GameSessionView {
  id: string;
  gameCode: GameCode;
  gameName: string;
  creatorUserId: string;
  voiceSessionId: string | null;
  spaceId: string | null;
  title: string | null;
  status: 'WAITING' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
  visibility: 'PUBLIC' | 'FRIENDS' | 'PRIVATE';
  maxPlayers: number;
  currentTurnUserId: string | null;
  roundNumber: number;
  targetRounds: number;
  state: Record<string, unknown>;
  stateVersion: number;
  winnerUserId: string | null;
  participants: GameParticipantView[];
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
}

export interface GameInvitationItem {
  id: string;
  gameSessionId: string;
  gameCode: GameCode;
  gameName: string;
  sessionStatus: string;
  sender: UserMiniProfile;
  createdAt: string;
}

export interface MomentPostItem {
  id: string;
  author: UserMiniProfile;
  body: string;
  category: string;
  spaceId: string | null;
  likesCount: number;
  isLikedByMe: boolean;
  visibility: 'PUBLIC' | 'FRIENDS';
  createdAt: string;
}

export interface FollowUserSummary {
  id: string;
  username: string;
  displayName: string;
  avatarId: AvatarId;
  followedAt: string;
  isMutualFriend: boolean;
}

export type RankingPeriod = 'weekly' | 'monthly' | 'all_time';

export interface RankedUserItem {
  rank: number;
  userId: string;
  username: string;
  displayName: string;
  avatarId: AvatarId;
  score: number;
  giftsDiamonds: number;
  gamesWon: number;
  speakerMinutes: number;
}

export interface RankedRoomItem {
  rank: number;
  spaceId: string;
  name: string;
  category: string;
  backgroundCode: string;
  ownerUsername: string;
  ownerDisplayName: string;
  ownerAvatarId: AvatarId;
  score: number;
  giftDiamonds: number;
  memberCount: number;
  hasActiveSession: boolean;
  activeSessionId: string | null;
  activeParticipantCount: number;
}

export interface FriendsActiveRoomItem {
  spaceId: string;
  sessionId: string;
  name: string;
  category: string;
  language: string | null;
  coverImageId: CoverImageId | null;
  backgroundCode: string;
  spaceType: SpaceType;
  visibility: SpaceVisibility;
  status: string;
  participantCount: number;
  memberCount: number;
  activeFriendName: string;
  owner: UserMiniProfile;
  lastActivityAt: string;
}

export interface UnifiedLiveRoomItem {
  id: string;
  sessionId: string;
  spaceId: string;
  legacyRoomId: string | null;
  title: string;
  spaceName: string;
  category: string;
  activityType: string;
  language: string | null;
  coverImageId: CoverImageId | null;
  backgroundCode: string;
  spaceType: SpaceType | string;
  visibility: SpaceVisibility | string;
  status: VoiceSessionStatus | string;
  participantCount: number;
  maxParticipants: number;
  speakerCount: number;
  maxSpeakers: number;
  spaceLevel: number;
  unlockedSeats: number;
  owner: UserMiniProfile;
  host: UserMiniProfile;
  gameSession: {
    id: string;
    gameCode: string;
    gameName: string;
    status: string;
  } | null;
  startedAt: string | null;
  lastActivityAt: string;
}

export interface SpaceXpEventItem {
  id: string;
  recipientType?: string;
  recipientId?: string;
  spaceId?: string;
  userId: string | null;
  sessionId: string | null;
  eventType: string;
  xpAmount: number;
  levelBefore: number;
  levelAfter: number;
  referenceEntityType?: string | null;
  referenceEntityId?: string | null;
  reversalOfId?: string | null;
  idempotencyKey?: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface SpaceLevelProgression {
  spaceId: string;
  level: number;
  lifetimeXp: number;
  currentLevelXp: number;
  xpToNextLevel: number;
  progressPercent: number;
  unlockedSeats: number;
  recentEvents?: SpaceXpEventItem[];
}

export interface ProfileXpTransactionItem {
  id: string;
  eventType: string;
  xpAmount: number;
  balanceBefore: number;
  balanceAfter: number;
  sourceSpaceId: string | null;
  sourceSessionId: string | null;
  referenceEntityType: string | null;
  referenceEntityId: string | null;
  reversalOfId: string | null;
  idempotencyKey: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ProfileXpSummary {
  userId: string;
  xpTotal: number;
  xpLevel: number;
  currentLevelXp: number;
  xpToNextLevel: number;
  progressPercent: number;
  newTagMicBonusClaimed: boolean;
  transactions: ProfileXpTransactionItem[];
}

export interface HomeFeedResponse {
  games: GameCatalogItem[];
  closeFriends: CloseFriendRelationshipItem[];
  liveRooms?: UnifiedLiveRoomItem[];
  recommended: SpaceSummary[];
  popular: SpaceSummary[];
  trending: SpaceSummary[];
  friendsRooms: FriendsActiveRoomItem[];
  recentRooms: SpaceSummary[];
}

export interface DiamondPackage {
  id: string;
  productId: string;
  name: string;
  diamondAmount: number;
  bonusAmount: number;
  displayOrder: number;
}

export interface RewardTask {
  id: string;
  taskCode: string;
  category: string;
  title: string;
  description: string;
  rewardDiamonds: number;
  minimumEngagementSeconds: number;
  dailyLimit: number;
  claimsToday: number;
  completed: boolean;
}

export interface WalletTransaction {
  id: string;
  walletId?: string;
  entryType:
    | 'welcome_grant'
    | 'demo_topup'
    | 'diamond_purchase'
    | 'recharge_bonus'
    | 'task_reward'
    | 'milestone_reward'
    | 'daily_reward'
    | 'referral_reward'
    | 'gift_purchase'
    | 'gift_sent'
    | 'gift_received'
    | 'background_purchase'
    | 'refund'
    | 'legacy_diamond_credit'
    | 'admin_adjustment';
  status?: WalletTransactionStatus;
  delta: number;
  balanceBefore?: number;
  balanceAfter: number;
  purchasedDelta?: number;
  earnedDelta?: number;
  description: string;
  referenceId?: string | null;
  giftTransactionId?: string | null;
  metadata?: Record<string, unknown>;
  actorUserId?: string | null;
  actorAdminId?: string | null;
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  type:
  | 'friend_request'
  | 'friend_accepted'
  | 'gift_received'
  | 'speaker_approved'
  | 'room_invitation'
  | 'moderation_notice';
  title: string;
  body: string;
  readAt: string | null;
  targetRoute: string | null;
  createdAt: string;
}

export interface RoomInvitationItem {
  id: string;
  roomId: string;
  roomTitle: string;
  roomCategory: RoomCategory;
  roomStatus: RoomStatus;
  participantCount: number;
  inviter: UserSummary;
  createdAt: string;
}

export interface BlockedUserItem extends UserSummary {
  blockedAt: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds?: number;
  sessionId?: string;
  isNewUser: boolean;
  user: UserMe;
}

export interface AuthSessionItem {
  id: string;
  deviceId?: string;
  deviceName?: string | null;
  deviceLabel: string | null;
  platform?: 'android' | 'ios' | 'web' | 'unknown';
  createdAt: string;
  lastUsedAt: string | null;
  lastActivityAt?: string;
  lastRotatedAt?: string | null;
  expiresAt: string;
  isCurrent: boolean;
}

// --- Room 2.0 Types (Permanent Spaces, Families & Temporary Voice Sessions) ---

export const SPACE_TYPES = ['PUBLIC_PARTY', 'PRIVATE_PARTY', 'FAMILY'] as const;
export type SpaceType = (typeof SPACE_TYPES)[number];

export const SPACE_VISIBILITIES = ['PUBLIC', 'PRIVATE', 'HIDDEN'] as const;
export type SpaceVisibility = (typeof SPACE_VISIBILITIES)[number];

export const SPACE_STATUSES = ['ACTIVE', 'SUSPENDED', 'ARCHIVED'] as const;
export type SpaceStatus = (typeof SPACE_STATUSES)[number];

export const SPACE_ROLES = ['OWNER', 'ADMIN', 'MODERATOR', 'MEMBER', 'GUEST'] as const;
export type SpaceRole = (typeof SPACE_ROLES)[number];

export const SPACE_MEMBER_STATUSES = ['ACTIVE', 'LEFT', 'REMOVED', 'BANNED'] as const;
export type SpaceMemberStatus = (typeof SPACE_MEMBER_STATUSES)[number];

export const SPACE_JOIN_POLICIES = ['OPEN', 'APPROVAL', 'INVITE_ONLY'] as const;
export type SpaceJoinPolicy = (typeof SPACE_JOIN_POLICIES)[number];

export const SESSION_STATUSES = ['CREATED', 'OPEN', 'LIVE', 'EMPTY', 'SUSPENDED', 'CLOSED'] as const;
export type VoiceSessionStatus = (typeof SESSION_STATUSES)[number];

export const SESSION_ROLES = ['HOST', 'CO_HOST', 'MODERATOR', 'SPEAKER', 'LISTENER'] as const;
export type VoiceSessionRole = (typeof SESSION_ROLES)[number];

export const SESSION_MANAGEMENT_ROLES = ['HOST', 'CO_HOST', 'MODERATOR', 'MEMBER'] as const;
export type SessionManagementRole = (typeof SESSION_MANAGEMENT_ROLES)[number];

export const SESSION_STAGE_POSITIONS = ['SPEAKER', 'LISTENER'] as const;
export type SessionStagePosition = (typeof SESSION_STAGE_POSITIONS)[number];

export interface CoHostPermissions {
  canClearChat: boolean;
}

export const FAMILY_ROLES = ['OWNER', 'ADMIN', 'MODERATOR', 'MEMBER'] as const;
export type FamilyRole = (typeof FAMILY_ROLES)[number];

export type Room2Permission =
  | 'space.view'
  | 'space.join'
  | 'space.update'
  | 'space.delete'
  | 'space.archive'
  | 'space.transfer_ownership'
  | 'space.members.view'
  | 'space.members.invite'
  | 'space.members.approve_requests'
  | 'space.members.remove'
  | 'space.members.change_role'
  | 'space.session.start'
  | 'space.session.end'
  | 'space.session.join'
  | 'space.session.manage'
  | 'family.update'
  | 'family.members.invite'
  | 'family.members.approve'
  | 'family.members.remove'
  | 'family.members.change_role'
  | 'family.announcements.manage'
  | 'session.participants.view'
  | 'session.participants.mute'
  | 'session.participants.remove'
  | 'session.participants.change_role'
  | 'session.host.transfer'
  | 'session.co_hosts.manage'
  | 'session.speakers.request'
  | 'session.speakers.approve'
  | 'session.speakers.reject'
  | 'session.speakers.promote'
  | 'session.speakers.demote'
  | 'session.chat.view'
  | 'session.chat.send'
  | 'session.chat.moderate'
  | 'session.chat.clear';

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
  category: SpaceCategory;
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
  defaultMaxSpeakers?: number;
  defaultMaxParticipants?: number;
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

export interface SpaceFollowerItem {
  spaceId: string;
  userId: string;
  publicProfileId?: string;
  username: string;
  displayName: string;
  avatarId: AvatarId;
  isOnline: boolean;
  level?: number;
  followedAt: string;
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

export interface SpaceActivityEvent {
  id: string;
  spaceId: string;
  actorId: string | null;
  targetUserId: string | null;
  eventType: string;
  spaceVersion: number | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface VoiceSessionSummary {
  id: string;
  spaceId: string;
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
    coHostPermissions?: CoHostPermissions;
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
  status: 'PENDING' | 'JOINED' | 'DISCONNECTED' | 'LEFT' | 'REMOVED' | 'ENDED';
  connectionState: 'CONNECTING' | 'CONNECTED' | 'RECONNECTING' | 'DISCONNECTED';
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
  publicSpaceId?: string;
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
  mySeatNumber: number | null;
  myMuted: boolean;
  myCanPublishAudio?: boolean;
  myStatus: 'PENDING' | 'JOINED' | 'DISCONNECTED' | 'LEFT' | 'REMOVED' | 'ENDED' | null;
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

export interface FamilyMemberItem {
  id: string;
  familyId: string;
  userId: string;
  username: string;
  displayName: string;
  avatarId: AvatarId;
  role: FamilyRole;
  status: 'ACTIVE' | 'LEFT' | 'REMOVED' | 'BANNED';
  joinedAt: string;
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

export type DiscoveryPeopleTab = 'for_you' | 'online' | 'following' | 'new' | 'suggested';

export interface DiscoveryPersonItem {
  id: string;
  username: string;
  displayName: string;
  bio: string;
  avatarId: AvatarId;
  isOnline: boolean;
  activeSessionId: string | null;
  activeSpaceId: string | null;
  activeSpaceName: string | null;
  relationship: 'none' | 'friends' | 'outgoing_pending' | 'incoming_pending';
  friendRequestId: string | null;
  interests: string[];
  createdAt: string;
}

export interface UserHistorySessionItem {
  sessionId: string;
  spaceId: string;
  spaceName: string;
  spaceType: SpaceType;
  title: string | null;
  status: VoiceSessionStatus;
  myRole: VoiceSessionRole;
  participantCount: number;
  joinedAt: string;
  leftAt: string | null;
  endedAt: string | null;
}

export type Room2RealtimeEventName =
  | 'space.created'
  | 'space.updated'
  | 'space.archived'
  | 'space.follow.updated'
  | 'space.xp.updated'
  | 'space.level.up'
  | 'space.seats.unlocked'
  | 'profile.xp.updated'
  | 'session.started'
  | 'session.ended'
  | 'session.empty'
  | 'session.participant.joined'
  | 'session.participant.left'
  | 'session.participant.reconnected'
  | 'session.participant.role_changed'
  | 'session.speaker.requested'
  | 'session.speaker.approved'
  | 'session.speaker.rejected'
  | 'session.speaker.promoted'
  | 'session.speaker.demoted'
  | 'session.speaker.seat_assigned'
  | 'session.speaker.seat_released'
  | 'seat.occupied'
  | 'seat.released'
  | 'seat.changed'
  | 'seat.removed'
  | 'seats.snapshot'
  | 'session.host.changed'
  | 'session.host.co_host_added'
  | 'session.host.co_host_removed'
  | 'session.listener_milestone.awarded'
  | 'session.participant.backgrounded'
  | 'session.participant.muted'
  | 'session.participant.unmuted'
  | 'session.participant.removed'
  | 'session.chat.message_created'
  | 'session.chat.message_deleted'
  | 'session.chat.cleared'
  | 'session.gift.delivered'
  | 'session.background_changed'
  | 'session.participants_count_changed';

export interface SessionSeatMutationResponse {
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

export interface SessionSeatsSnapshotResponse {
  seats: SessionSeatItem[];
  maxSpeakers: number;
  speakerCount: number;
  occupiedSeatCount?: number;
  version?: number;
}

export interface Room2EventEnvelope<TPayload extends Record<string, unknown> = Record<string, unknown>> {
  eventId: string;
  event: Room2RealtimeEventName | (string & {});
  timestamp: string;
  spaceId: string;
  sessionId: string | null;
  actorId?: string | null;
  version?: number;
  payload: TPayload;
}

export interface SessionGiftRecipientItem {
  userId: string;
  username: string;
  displayName: string;
  avatarId: AvatarId;
  role: VoiceSessionRole;
  seatNumber: number | null;
  isMuted: boolean;
  livekitIdentity: string;
}

export const createSpaceSchema = z.object({
  name: z
    .string()
    .trim()
    .min(3, 'Space name must be 3-100 characters.')
    .max(100, 'Space name cannot exceed 100 characters.'),
  description: z.string().trim().max(500).optional(),
  category: z.enum(SPACE_CATEGORIES).default('general'),
  language: z.string().trim().max(32).optional(),
  spaceType: z.enum(SPACE_TYPES).default('PUBLIC_PARTY'),
  visibility: z.enum(SPACE_VISIBILITIES).default('PUBLIC'),
  coverImageId: z.enum(COVER_IMAGE_IDS).nullable().optional(),
  joinPolicy: z.enum(SPACE_JOIN_POLICIES).optional(),
  discoverable: z.boolean().optional(),
  allowGuestSessionJoin: z.boolean().optional(),
  defaultHostLeavePolicy: z.enum(HOST_LEAVE_POLICIES).default('transfer'),
  hostLeavePolicy: z.enum(HOST_LEAVE_POLICIES).optional(),
}).strict();

export const createFamilySchema = z.object({
  name: z
    .string()
    .trim()
    .min(3, 'Family name must be 3-100 characters.')
    .max(100, 'Family name cannot exceed 100 characters.'),
  description: z.string().trim().max(500).optional(),
  tag: z.string().trim().min(2, 'Tag must be 2-12 characters.').max(12).optional(),
  visibility: z.enum(SPACE_VISIBILITIES).default('PUBLIC'),
  maxMembers: z.number().int().min(2).max(1000).default(200),
});

export function mapSessionRoleToRoomRole(role: VoiceSessionRole | RoomRole): RoomRole {
  switch (role) {
    case 'HOST':
    case 'host':
      return 'host';
    case 'CO_HOST':
    case 'MODERATOR':
    case 'moderator':
      return 'moderator';
    case 'SPEAKER':
    case 'speaker':
      return 'speaker';
    case 'LISTENER':
    case 'listener':
    default:
      return 'listener';
  }
}

export function mapSessionStageToRoomRole(
  role: VoiceSessionRole | RoomRole,
  stagePosition?: SessionStagePosition | null,
  options?: { spaceRole?: SpaceRole | null; canPublishAudio?: boolean },
): RoomRole {
  if (options?.canPublishAudio === false) return 'listener';
  if (options?.spaceRole === 'OWNER') return 'host';
  if (role === 'HOST' || role === 'host') return 'host';
  if (
    role === 'CO_HOST' ||
    role === 'MODERATOR' ||
    role === 'moderator' ||
    (options?.spaceRole === 'MODERATOR' && options?.canPublishAudio === true)
  ) {
    return 'moderator';
  }
  if (options?.spaceRole === 'ADMIN') return 'speaker';
  if (options?.canPublishAudio === true && stagePosition === 'LISTENER') return 'speaker';
  if (stagePosition === 'LISTENER') return 'listener';
  return mapSessionRoleToRoomRole(role);
}
