import { z } from 'zod';
export {
  AUTH_PROVIDERS,
  DB_AUTH_PROVIDERS,
  type AuthProvider,
  type AuthSessionItem,
  type AuthTokens,
  type DbAuthProvider,
  type VerifiedFirebaseIdentity,
  emailSchema,
  firebaseAuthSchema,
  logoutSchema,
  refreshSessionSchema,
} from '../modules/auth/auth.model.js';
import type { DbAuthProvider } from '../modules/auth/auth.model.js';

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

export const AVATAR_IDS = [
  'avatar_01',
  'avatar_02',
  'avatar_03',
  'avatar_04',
  'avatar_05',
] as const;
export type AvatarId = (typeof AVATAR_IDS)[number];
export const DEFAULT_AVATAR_ID: AvatarId = 'avatar_01';

export function isValidAvatarId(value: unknown): value is AvatarId {
  return typeof value === 'string' && (AVATAR_IDS as readonly string[]).includes(value);
}

export function resolveAvatarId(value: unknown): AvatarId {
  return isValidAvatarId(value) ? value : DEFAULT_AVATAR_ID;
}

export const REPORT_TARGET_TYPES = ['user', 'room', 'room_message', 'dm_message', 'moment', 'moment_comment'] as const;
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

export const avatarIdSchema = z.enum(AVATAR_IDS, {
  message: 'Select a valid predefined avatar (avatar_01 to avatar_05).',
});

export const updateProfileSchema = z
  .object({
    username: usernameSchema.optional(),
    displayName: displayNameSchema,
    bio: bioSchema,
    avatarId: avatarIdSchema.default(DEFAULT_AVATAR_ID),
  })
  .strict();

export const patchProfileSchema = z
  .object({
    username: usernameSchema.optional(),
    displayName: displayNameSchema.optional(),
    bio: bioSchema.optional(),
    avatarId: avatarIdSchema.optional(),
  })
  .strict()
  .refine(
    (val) =>
      val.username !== undefined ||
      val.displayName !== undefined ||
      val.bio !== undefined ||
      val.avatarId !== undefined,
    'Provide at least one profile field to update.',
  );

const normalizedCategorySchema = z.preprocess(
  (val) => (typeof val === 'string' ? val.trim().toLowerCase() : val),
  z.enum(ROOM_CATEGORIES, {
    message: 'Select a valid room category.',
  }),
);

const normalizedHostLeavePolicySchema = z.preprocess(
  (val) => (typeof val === 'string' ? val.trim().toLowerCase() : val),
  z.enum(HOST_LEAVE_POLICIES, {
    message: 'Host leave policy must be transfer or end.',
  }),
);

const normalizedVisibilitySchema = z.preprocess(
  (val) => (typeof val === 'string' ? val.trim().toUpperCase() : val),
  z.enum(ROOM_VISIBILITIES, {
    message: 'Visibility must be PUBLIC or PRIVATE.',
  }),
);

export const createRoomSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(3, 'Room title must be at least 3 characters.')
      .max(100, 'Room title cannot exceed 100 characters.'),
    category: normalizedCategorySchema,
    language: z
      .string()
      .trim()
      .min(2, 'Language must be at least 2 characters.')
      .max(32, 'Language cannot exceed 32 characters.')
      .optional(),
    isPublic: z.boolean().optional(),
    visibility: normalizedVisibilitySchema.optional(),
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
    hostLeavePolicy: normalizedHostLeavePolicySchema.optional().default('transfer'),
    coverImageId: z.enum(COVER_IMAGE_IDS).nullable().optional(),
    activateImmediately: z.boolean().optional().default(true),
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.isPublic !== undefined && val.visibility !== undefined) {
      const expected = val.visibility === 'PUBLIC';
      if (val.isPublic !== expected) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['visibility'],
          message: 'visibility and isPublic cannot contradict each other.',
        });
      }
    }
  });

export const emptyLifecycleActionSchema = z.object({}).strict().default({});

export const joinRoomSchema = z
  .object({
    invitationToken: z
      .string()
      .trim()
      .min(16, 'Invalid invitation token.')
      .max(256, 'Invalid invitation token.')
      .optional(),
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
  })
  .strict()
  .default({});

export const createRoomInvitationSchema = z
  .object({
    targetUserId: z.string().uuid('Invalid target user ID.').optional(),
    maxUses: z.coerce
      .number()
      .int()
      .min(1, 'Maximum uses must be at least 1.')
      .max(500, 'Maximum uses cannot exceed 500.')
      .optional(),
    expiresInMinutes: z.coerce
      .number()
      .int()
      .min(5, 'Invitation expiry must be at least 5 minutes.')
      .max(10080, 'Invitation expiry cannot exceed 7 days.')
      .optional(),
  })
  .strict()
  .default({});

export const transferHostSchema = z
  .object({
    targetUserId: z.string().uuid('Invalid target user ID.'),
  })
  .strict();

export const moderateRoomSchema = z
  .object({
    action: z.enum(ROOM_MODERATION_ACTIONS),
    targetUserId: z.string().uuid('Invalid target user ID.'),
    reason: z.string().trim().max(300, 'Reason cannot exceed 300 characters.').optional(),
    banExpiresInMinutes: z.coerce.number().int().min(1).max(43200).optional(),
  })
  .strict();

export const DISCOVER_DEFAULT_LIMIT = 15;
export const DISCOVER_MAX_LIMIT = 30;
export const SEARCH_MIN_QUERY_LENGTH = 2;
export const SEARCH_MAX_QUERY_LENGTH = 64;

export const listRoomsQuerySchema = z.object({
  category: z
    .preprocess(
      (val) => (typeof val === 'string' ? val.trim().toLowerCase() : val),
      z.enum(['all', ...ROOM_CATEGORIES]),
    )
    .optional()
    .default('all'),
  sort: z.enum(['popular', 'recent', 'trending']).optional().default('popular'),
  language: z.string().trim().min(2).max(32).optional(),
  q: z
    .string()
    .trim()
    .min(SEARCH_MIN_QUERY_LENGTH, `Search query must be at least ${SEARCH_MIN_QUERY_LENGTH} characters.`)
    .max(SEARCH_MAX_QUERY_LENGTH, `Search query cannot exceed ${SEARCH_MAX_QUERY_LENGTH} characters.`)
    .optional(),
  availableOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((val) => val === 'true'),
  friendsActive: z
    .enum(['true', 'false'])
    .optional()
    .transform((val) => val === 'true'),
  cursor: z.string().trim().min(1).max(512).optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1, 'Limit must be at least 1.')
    .max(DISCOVER_MAX_LIMIT, `Limit cannot exceed ${DISCOVER_MAX_LIMIT}.`)
    .optional()
    .default(DISCOVER_DEFAULT_LIMIT),
});

export const searchQuerySchema = z.object({
  type: z.enum(['rooms', 'users'], {
    message: 'Search type must be "rooms" or "users".',
  }),
  q: z
    .string({ message: 'Search query is required.' })
    .trim()
    .min(
      SEARCH_MIN_QUERY_LENGTH,
      `Search query must be at least ${SEARCH_MIN_QUERY_LENGTH} characters.`,
    )
    .max(
      SEARCH_MAX_QUERY_LENGTH,
      `Search query cannot exceed ${SEARCH_MAX_QUERY_LENGTH} characters.`,
    ),
  cursor: z.string().trim().min(1).max(512).optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1, 'Limit must be at least 1.')
    .max(DISCOVER_MAX_LIMIT, `Limit cannot exceed ${DISCOVER_MAX_LIMIT}.`)
    .optional()
    .default(DISCOVER_DEFAULT_LIMIT),
});

export const ROOM_CHAT_MAX_LENGTH = 500;
export const DM_MESSAGE_MAX_LENGTH = 1000;

export const sendMessageSchema = z
  .object({
    body: z
      .string()
      .trim()
      .min(1, 'Message cannot be empty.')
      .max(ROOM_CHAT_MAX_LENGTH, `Message cannot exceed ${ROOM_CHAT_MAX_LENGTH} characters.`),
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
  })
  .strict();

export const sendDmSchema = z
  .object({
    body: z
      .string()
      .trim()
      .min(1, 'Message cannot be empty.')
      .max(DM_MESSAGE_MAX_LENGTH, `Message cannot exceed ${DM_MESSAGE_MAX_LENGTH} characters.`),
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
  })
  .strict();

export const openDmThreadSchema = z
  .object({
    recipientId: z.string().uuid('Invalid recipient user ID.'),
  })
  .strict();

export const messageHistoryQuerySchema = z
  .object({
    cursor: z.string().trim().min(1).max(512).optional(),
    after: z.string().trim().min(1).max(512).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional().default(50),
  })
  .refine((val) => !(val.cursor && val.after), {
    message: 'Specify either cursor or after, not both.',
  });

export const sendGiftSchema = z
  .object({
    recipientUserId: z.string().uuid('Invalid recipient user ID.'),
    giftId: z.string().uuid('Invalid gift ID.'),
    quantity: z.number().int().min(1).max(99),
    idempotencyKey: z.string().trim().min(8).max(128),
    paymentSource: z.enum(['diamonds', 'inventory']).optional().default('diamonds'),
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
  xpTotal?: number;
  xpLevel?: number;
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
  topicNote: string | null;
  description: string | null;
  status: RoomStatus;
  version?: number;
  isPublic: boolean;
  visibility: RoomVisibility;
  hostLeavePolicy: HostLeavePolicy;
  livekitRoomName: string;
  coverImageId?: CoverImageId;
  host: UserSummary & { isOnline?: boolean };
  activatedAt: string | null;
  lastActivityAt: string;
  expiresAt: string | null;
  hostDisconnectedAt: string | null;
  endedAt: string | null;
  myRole: RoomRole | null;
  myMembershipStatus: ParticipantStatus | null;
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
  recentParticipants: UserSummary[];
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
  requestedAt: string;
}

export const GIFT_CATEGORIES = ['appreciation', 'celebration', 'spotlight', 'vip'] as const;
export type GiftCategory = (typeof GIFT_CATEGORIES)[number];

export const WALLET_TX_STATUSES = ['pending', 'completed', 'failed', 'reversed'] as const;
export type WalletTransactionStatus = (typeof WALLET_TX_STATUSES)[number];

export const GIFT_DELIVERY_STATUSES = [
  'pending',
  'committed',
  'delivered',
  'failed',
  'refunded',
  'reversed',
] as const;
export type GiftDeliveryStatus = (typeof GIFT_DELIVERY_STATUSES)[number];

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
  category: GiftCategory;
  quantity: number;
  unitCoinCost: number;
  totalCoinCost: number;
  deliveryStatus: GiftDeliveryStatus;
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

export interface RoomChatMessage {
  id: string;
  roomId: string;
  kind: 'text' | 'gift' | 'system';
  sender: UserSummary;
  body: string;
  createdAt: string;
}

export interface DmThreadSummary {
  id: string;
  peer: UserSummary & { isOnline?: boolean };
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
  category: GiftCategory;
  displayOrder: number;
  active: boolean;
}

export interface WalletSummary {
  walletId: string;
  availableDiamonds: number;
  purchasedDiamonds: number;
  earnedDiamonds: number;
  walletDebt: number;
  createdAt: string;
  updatedAt: string;
}

export interface WalletTransaction {
  id: string;
  walletId: string;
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
  status: WalletTransactionStatus;
  delta: number;
  balanceBefore: number;
  balanceAfter: number;
  purchasedDelta?: number;
  earnedDelta?: number;
  description: string;
  referenceId: string | null;
  giftTransactionId: string | null;
  metadata: Record<string, unknown>;
  actorUserId: string | null;
  actorAdminId: string | null;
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
  | 'space_invitation'
  | 'space_join_approved'
  | 'space_join_rejected'
  | 'family_invitation'
  | 'moderation_notice'
  | 'game_invitation'
  | 'close_friend_level_up'
  | 'task_reward_ready'
  | 'moment_like'
  | 'moment_comment'
  | 'new_follower';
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

// ---------------------------------------------------------------------------
// Admin Dashboard Contracts & Schemas
// ---------------------------------------------------------------------------

export const REPORT_STATUSES = ['open', 'under_review', 'resolved', 'dismissed'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const USER_ACCOUNT_STATUSES = ['active', 'suspended', 'banned'] as const;
export type UserAccountStatus = (typeof USER_ACCOUNT_STATUSES)[number];

export const adminLoginSchema = z.object({
  email: z.string().trim().email('Enter a valid administrator email.'),
  password: z.string().min(8, 'Password must be at least 8 characters.'),
});

export const adminReasonSchema = z
  .string()
  .trim()
  .min(5, 'Provide a clear audit reason (minimum 5 characters).')
  .max(300, 'Reason cannot exceed 300 characters.');

export const adminUpdateUserStatusSchema = z.object({
  status: z.enum(USER_ACCOUNT_STATUSES),
  reason: adminReasonSchema,
});

export const adminUpdateUserRoleSchema = z.object({
  role: z.enum(PLATFORM_ROLES),
  reason: adminReasonSchema,
});

export const adminWalletAdjustSchema = z
  .object({
    delta: z
      .number()
      .int()
      .refine((n) => n !== 0 && Math.abs(n) <= 100000, {
        message: 'Adjustment must be a non-zero integer within ±100,000 diamonds.',
      }),
    reason: adminReasonSchema,
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
  })
  .strict();

export const adminGiftUpsertSchema = z.object({
  name: z.string().trim().min(2, 'Gift name must be at least 2 characters.').max(40),
  description: z.string().trim().min(3, 'Description is required.').max(120),
  iconKey: z.string().trim().min(1).max(32),
  coinCost: z.number().int().min(1).max(100000),
  tier: z.enum(['standard', 'featured']),
  category: z.enum(GIFT_CATEGORIES).optional().default('appreciation'),
  displayOrder: z.number().int().min(0).max(10000).optional().default(100),
  active: z.boolean(),
});

export const adminResolveReportSchema = z.object({
  status: z.enum(['under_review', 'resolved', 'dismissed']),
  resolutionNote: adminReasonSchema,
  linkedAction: z.enum(['none', 'suspend_user', 'ban_user', 'close_room']).default('none'),
});

export const adminSettingsUpdateSchema = z.object({
  welcomeDemoCoins: z.number().int().min(0).max(50000),
  demoRefillAmount: z.number().int().min(50).max(10000),
  demoRefillCooldownHours: z.number().int().min(1).max(168),
  roomChatMessagesPer10s: z.number().int().min(1).max(30),
  reason: adminReasonSchema,
});

export const adminChangePasswordSchema = z.object({
  currentPassword: z.string().min(8),
  newPassword: z.string().min(10, 'New password must be at least 10 characters.'),
});

export interface AdminSessionUser {
  id: string;
  email: string;
  username: string;
  displayName: string;
  role: 'admin' | 'moderator';
}

export interface AdminPagination {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface AdminUserRow {
  id: string;
  username: string;
  displayName: string;
  avatarId: AvatarId;
  email: string | null;
  authProvider: DbAuthProvider;
  role: PlatformRole;
  status: UserAccountStatus;
  coinBalance: number;
  reportsAgainstCount: number;
  createdAt: string;
}

export interface AdminUserDetail extends AdminUserRow {
  bio: string;
  activeRoomId: string | null;
  friendsCount: number;
  roomsHostedCount: number;
  recentActions: AdminAuditLogItem[];
}

export interface AdminRoomRow {
  id: string;
  title: string;
  category: RoomCategory;
  status: RoomStatus;
  maxSpeakers: number;
  speakerCount: number;
  participantCount: number;
  openReportsCount: number;
  host: UserSummary;
  startedAt: string;
  endedAt: string | null;
}

export interface AdminRoomDetail extends AdminRoomRow {
  topicNote: string | null;
  participants: RoomParticipant[];
  recentMessages: RoomChatMessage[];
  reports: AdminReportRow[];
}

export interface AdminTransactionRow {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  entryType: WalletTransaction['entryType'];
  delta: number;
  balanceAfter: number;
  description: string;
  referenceId: string | null;
  createdAt: string;
}

export interface AdminReportRow {
  id: string;
  targetType: ReportTargetType;
  targetId: string;
  targetPreview: string;
  reason: ReportReason;
  details: string | null;
  status: ReportStatus;
  resolutionNote: string | null;
  reporter: UserSummary;
  targetUserId: string | null;
  targetRoomId: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface AdminAuditLogItem {
  id: string;
  actorId: string;
  actorUsername: string;
  actorRole: 'admin' | 'moderator';
  action: string;
  targetType: string;
  targetId: string;
  reason: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AdminOverviewResponse {
  metrics: {
    registeredUsers: number;
    activeUsers: number;
    liveRooms: number;
    openReports: number;
    demoGiftTransactions: number;
  };
  recentOpenReports: AdminReportRow[];
  recentAuditLogs: AdminAuditLogItem[];
}

export interface AdminPlatformSettings {
  welcomeDemoCoins: number;
  demoRefillAmount: number;
  demoRefillCooldownHours: number;
  roomChatMessagesPer10s: number;
  updatedAt: string;
}
