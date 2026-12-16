import { z } from 'zod';
import {
  AVATAR_IDS,
  type AvatarId,
  DEFAULT_AVATAR_ID,
  getPresetAvatar,
  isValidAvatarId,
  resolveAvatarId,
} from '@/constants/avatars';

export { AVATAR_IDS, DEFAULT_AVATAR_ID, getPresetAvatar, isValidAvatarId, resolveAvatarId };
export type { AvatarId };

export const ROOM_CATEGORIES = [
  'general',
  'friendship',
  'tech',
  'music',
  'languages',
  'gaming',
  'chill',
] as const;

export type RoomCategory = (typeof ROOM_CATEGORIES)[number];

export const PLATFORM_ROLES = ['user', 'moderator', 'admin'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const ROOM_ROLES = ['host', 'moderator', 'speaker', 'listener'] as const;
export type RoomRole = (typeof ROOM_ROLES)[number];

export const ROOM_STATUSES = ['created', 'live', 'ended', 'expired'] as const;
export type RoomStatus = (typeof ROOM_STATUSES)[number];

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

export const adminWalletAdjustSchema = z.object({
  delta: z
    .number()
    .int()
    .refine((n) => n !== 0 && Math.abs(n) <= 100000, {
      message: 'Adjustment must be a non-zero integer within ±100,000 demo coins.',
    }),
  reason: adminReasonSchema,
});

export const adminGiftUpsertSchema = z.object({
  name: z.string().trim().min(2, 'Gift name must be at least 2 characters.').max(40),
  description: z.string().trim().min(3, 'Description is required.').max(120),
  iconKey: z.string().trim().min(1).max(32),
  coinCost: z.number().int().min(1).max(100000),
  tier: z.enum(['standard', 'featured']),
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
  defaultMaxSpeakers: z.number().int().min(2).max(8),
  roomChatMessagesPer10s: z.number().int().min(1).max(30),
  reason: adminReasonSchema,
});

export const adminChangePasswordSchema = z.object({
  currentPassword: z.string().min(8),
  newPassword: z.string().min(10, 'New password must be at least 10 characters.'),
});

export interface UserSummary {
  id: string;
  username: string;
  displayName: string;
  avatarId: AvatarId;
  bio?: string;
}

export interface RoomParticipant {
  userId: string;
  username: string;
  displayName: string;
  avatarId: AvatarId;
  role: RoomRole;
  seatIndex: number | null;
  isMuted: boolean;
  isSpeaking: boolean;
  joinedAt: string;
}

export interface RoomChatMessage {
  id: string;
  roomId: string;
  kind: 'text' | 'gift' | 'system';
  sender: UserSummary;
  body: string;
  createdAt: string;
}

export interface GiftCatalogItem {
  id: string;
  name: string;
  description: string;
  iconKey: string;
  coinCost: number;
  tier: 'standard' | 'featured';
  active: boolean;
}

export interface WalletTransaction {
  id: string;
  entryType: 'welcome_grant' | 'demo_topup' | 'gift_sent' | 'admin_adjustment';
  delta: number;
  balanceAfter: number;
  description: string;
  createdAt: string;
}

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
  phoneMasked: string;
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
  defaultMaxSpeakers: number;
  roomChatMessagesPer10s: number;
  updatedAt: string;
}
