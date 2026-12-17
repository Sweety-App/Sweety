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

export const AUTH_PROVIDERS = ['password', 'google', 'facebook'] as const;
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
    maxSpeakers: z.number().int().min(2).max(8).default(8),
    maxParticipants: z
      .number()
      .int()
      .min(MIN_PARTICIPANTS, `Capacity must be at least ${MIN_PARTICIPANTS}.`)
      .max(MAX_PARTICIPANTS_LIMIT, `Capacity cannot exceed ${MAX_PARTICIPANTS_LIMIT}.`)
      .default(DEFAULT_MAX_PARTICIPANTS),
    hostLeavePolicy: z.enum(HOST_LEAVE_POLICIES).default('transfer'),
    coverImageId: z.enum(COVER_IMAGE_IDS).nullable().optional(),
    activateImmediately: z.boolean().default(true),
  })
  .strict()
  .refine((val) => val.maxParticipants >= val.maxSpeakers, {
    path: ['maxParticipants'],
    message: 'Maximum participants must be at least equal to speaker seats.',
  });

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
  username: string;
  displayName: string;
  avatarId: AvatarId;
  bio?: string;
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
  profileCompleted: boolean;
  createdAt: string;
}

export interface PublicProfile extends UserSummary {
  createdAt: string;
  friendCount: number;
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
  joinedAt: string;
  livekitIdentity?: string;
  hasPendingSpeakerRequest?: boolean;
  pendingSpeakerRequestId?: string | null;
}

export interface RoomDetail extends RoomListItem {
  topicNote: string | null;
  description?: string | null;
  status: RoomStatus;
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
  sender: UserSummary;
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
  coinBalance: number;
  canClaimDemoRefill: boolean;
  nextRefillAt: string | null;
  refillAmount: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface WalletTransaction {
  id: string;
  walletId?: string;
  entryType: 'welcome_grant' | 'demo_topup' | 'gift_sent' | 'admin_adjustment';
  status?: WalletTransactionStatus;
  delta: number;
  balanceBefore?: number;
  balanceAfter: number;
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
  isNewUser: boolean;
  user: UserMe;
}

export interface AuthSessionItem {
  id: string;
  deviceLabel: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string;
  isCurrent: boolean;
}
