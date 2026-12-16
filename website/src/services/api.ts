import type {
  AdminAuditLogItem,
  AdminOverviewResponse,
  AdminPagination,
  AdminPlatformSettings,
  AdminReportRow,
  AdminRoomDetail,
  AdminRoomRow,
  AdminSessionUser,
  AdminTransactionRow,
  AdminUserDetail,
  AdminUserRow,
  GiftCatalogItem,
  PlatformRole,
  ReportStatus,
  ReportTargetType,
  RoomCategory,
  RoomStatus,
  UserAccountStatus,
  WalletTransaction,
} from '@/types/admin';

export const ADMIN_API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export class AdminApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'AdminApiError';
    this.status = status;
    this.code = code;
  }
}

export async function adminRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: unknown;
  } = {},
): Promise<T> {
  const { method = 'GET', body } = options;

  let response: Response;
  try {
    response = await fetch(`${ADMIN_API_BASE_URL}${path}`, {
      method,
      credentials: 'include',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new AdminApiError(
      0,
      'NETWORK_ERROR',
      'Unable to reach the backend admin service. Verify the server is running.',
    );
  }

  if (!response.ok) {
    let code = 'REQUEST_FAILED';
    let message = 'Unable to complete administrative request.';
    try {
      const payload = (await response.json()) as { code?: string; message?: string };
      if (payload.code) code = payload.code;
      if (payload.message) message = payload.message;
    } catch {
      // Fallback to default message
    }
    throw new AdminApiError(response.status, code, message);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export const adminApi = {
  // Authentication
  login: (input: { email: string; password: string }) =>
    adminRequest<{ operator: AdminSessionUser }>('/api/v1/admin/auth/login', {
      method: 'POST',
      body: input,
    }),

  me: () => adminRequest<{ operator: AdminSessionUser }>('/api/v1/admin/auth/me'),

  logout: () => adminRequest<void>('/api/v1/admin/auth/logout', { method: 'POST', body: {} }),

  changePassword: (input: { currentPassword: string; newPassword: string }) =>
    adminRequest<void>('/api/v1/admin/auth/change-password', {
      method: 'POST',
      body: input,
    }),

  // Dashboard
  getOverview: () => adminRequest<AdminOverviewResponse>('/api/v1/admin/overview'),

  // Users
  listUsers: (params: {
    q?: string;
    status?: UserAccountStatus | 'all';
    role?: PlatformRole | 'all';
    page: number;
    pageSize?: number;
  }) => {
    const qs = new URLSearchParams({
      page: String(params.page),
      pageSize: String(params.pageSize ?? 20),
    });
    if (params.q?.trim()) qs.set('q', params.q.trim());
    if (params.status && params.status !== 'all') qs.set('status', params.status);
    if (params.role && params.role !== 'all') qs.set('role', params.role);
    return adminRequest<{ users: AdminUserRow[]; pagination: AdminPagination }>(
      `/api/v1/admin/users?${qs.toString()}`,
    );
  },

  getUser: (userId: string) =>
    adminRequest<{ user: AdminUserDetail }>(`/api/v1/admin/users/${encodeURIComponent(userId)}`),

  updateUserStatus: (userId: string, input: { status: UserAccountStatus; reason: string }) =>
    adminRequest<void>(`/api/v1/admin/users/${encodeURIComponent(userId)}/status`, {
      method: 'POST',
      body: input,
    }),

  updateUserRole: (userId: string, input: { role: PlatformRole; reason: string }) =>
    adminRequest<void>(`/api/v1/admin/users/${encodeURIComponent(userId)}/role`, {
      method: 'PATCH',
      body: input,
    }),

  adjustUserWallet: (userId: string, input: { delta: number; reason: string }) =>
    adminRequest<{ newBalance: number }>(
      `/api/v1/admin/users/${encodeURIComponent(userId)}/wallet-adjust`,
      { method: 'POST', body: input },
    ),

  // Rooms
  listRooms: (params: {
    q?: string;
    status?: RoomStatus | 'all';
    category?: RoomCategory | 'all';
    page: number;
    pageSize?: number;
  }) => {
    const qs = new URLSearchParams({
      page: String(params.page),
      pageSize: String(params.pageSize ?? 20),
    });
    if (params.q?.trim()) qs.set('q', params.q.trim());
    if (params.status && params.status !== 'all') qs.set('status', params.status);
    if (params.category && params.category !== 'all') qs.set('category', params.category);
    return adminRequest<{ rooms: AdminRoomRow[]; pagination: AdminPagination }>(
      `/api/v1/admin/rooms?${qs.toString()}`,
    );
  },

  getRoom: (roomId: string) =>
    adminRequest<{ room: AdminRoomDetail }>(`/api/v1/admin/rooms/${encodeURIComponent(roomId)}`),

  forceCloseRoom: (roomId: string, reason: string) =>
    adminRequest<void>(`/api/v1/admin/rooms/${encodeURIComponent(roomId)}/close`, {
      method: 'POST',
      body: { reason },
    }),

  kickRoomParticipant: (roomId: string, userId: string, reason: string) =>
    adminRequest<void>(
      `/api/v1/admin/rooms/${encodeURIComponent(roomId)}/participants/${encodeURIComponent(userId)}/kick`,
      { method: 'POST', body: { reason } },
    ),

  // Gift Catalogue
  listGifts: (params: {
    status?: 'all' | 'active' | 'inactive';
    page: number;
    pageSize?: number;
  }) => {
    const qs = new URLSearchParams({
      page: String(params.page),
      pageSize: String(params.pageSize ?? 20),
    });
    if (params.status && params.status !== 'all') qs.set('status', params.status);
    return adminRequest<{ gifts: GiftCatalogItem[]; pagination: AdminPagination }>(
      `/api/v1/admin/gifts?${qs.toString()}`,
    );
  },

  createGift: (input: {
    name: string;
    description: string;
    iconKey: string;
    coinCost: number;
    tier: 'standard' | 'featured';
    active: boolean;
  }) =>
    adminRequest<{ gift: GiftCatalogItem }>('/api/v1/admin/gifts', {
      method: 'POST',
      body: input,
    }),

  updateGift: (
    giftId: string,
    input: {
      name: string;
      description: string;
      iconKey: string;
      coinCost: number;
      tier: 'standard' | 'featured';
      active: boolean;
    },
  ) =>
    adminRequest<{ gift: GiftCatalogItem }>(`/api/v1/admin/gifts/${encodeURIComponent(giftId)}`, {
      method: 'PATCH',
      body: input,
    }),

  // Demo Transaction History
  listTransactions: (params: {
    q?: string;
    entryType?: WalletTransaction['entryType'] | 'all';
    page: number;
    pageSize?: number;
  }) => {
    const qs = new URLSearchParams({
      page: String(params.page),
      pageSize: String(params.pageSize ?? 25),
    });
    if (params.q?.trim()) qs.set('q', params.q.trim());
    if (params.entryType && params.entryType !== 'all') qs.set('entryType', params.entryType);
    return adminRequest<{ transactions: AdminTransactionRow[]; pagination: AdminPagination }>(
      `/api/v1/admin/transactions?${qs.toString()}`,
    );
  },

  // Reports & Moderation
  listReports: (params: {
    q?: string;
    status?: ReportStatus | 'all';
    targetType?: ReportTargetType | 'all';
    page: number;
    pageSize?: number;
  }) => {
    const qs = new URLSearchParams({
      page: String(params.page),
      pageSize: String(params.pageSize ?? 20),
    });
    if (params.q?.trim()) qs.set('q', params.q.trim());
    if (params.status && params.status !== 'all') qs.set('status', params.status);
    if (params.targetType && params.targetType !== 'all') qs.set('targetType', params.targetType);
    return adminRequest<{ reports: AdminReportRow[]; pagination: AdminPagination }>(
      `/api/v1/admin/reports?${qs.toString()}`,
    );
  },

  resolveReport: (
    reportId: string,
    input: {
      status: 'under_review' | 'resolved' | 'dismissed';
      resolutionNote: string;
      linkedAction: 'none' | 'suspend_user' | 'ban_user' | 'close_room';
    },
  ) =>
    adminRequest<void>(`/api/v1/admin/reports/${encodeURIComponent(reportId)}/resolve`, {
      method: 'POST',
      body: input,
    }),

  // Audit Logs
  listAuditLogs: (params: { q?: string; action?: string; page: number; pageSize?: number }) => {
    const qs = new URLSearchParams({
      page: String(params.page),
      pageSize: String(params.pageSize ?? 25),
    });
    if (params.q?.trim()) qs.set('q', params.q.trim());
    if (params.action && params.action !== 'all') qs.set('action', params.action);
    return adminRequest<{ logs: AdminAuditLogItem[]; pagination: AdminPagination }>(
      `/api/v1/admin/audit-logs?${qs.toString()}`,
    );
  },

  // Admin Settings
  getSettings: () => adminRequest<{ settings: AdminPlatformSettings }>('/api/v1/admin/settings'),

  updateSettings: (input: {
    welcomeDemoCoins: number;
    demoRefillAmount: number;
    demoRefillCooldownHours: number;
    defaultMaxSpeakers: number;
    roomChatMessagesPer10s: number;
    reason: string;
  }) =>
    adminRequest<{ settings: AdminPlatformSettings }>('/api/v1/admin/settings', {
      method: 'PATCH',
      body: input,
    }),
};

export function getAdminErrorMessage(error: unknown): string {
  if (error instanceof AdminApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'An unexpected error occurred.';
}
