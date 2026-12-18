import {
  type ApiErrorCategory,
  classifyApiError,
  logApiError,
  logApiRequest,
  logApiResponse,
  validateApiUrlConfig,
} from '@/services/diagnostics';
import {
  type AuthSessionItem,
  type AuthTokens,
  type AvatarId,
  type BlockedUserItem,
  type CoverImageId,
  type CreatedRoomInviteLink,
  DISCOVER_PAGE_LIMIT,
  type DmMessage,
  type DmThreadSummary,
  type FriendDetails,
  type FriendItem,
  type FriendRequestItem,
  type GiftCatalogItem,
  type GiftCategory,
  type GiftCategoryItem,
  type GiftHistoryItem,
  type HostLeavePolicy,
  type NotificationItem,
  type PrivacySettings,
  type PublicProfile,
  type RelationshipStatusResponse,
  type RoomCategory,
  type RoomCategoryStatsItem,
  type RoomChatMessage,
  type RoomDetail,
  type RoomGiftFeedItem,
  type RoomInvitationItem,
  type RoomInviteLinkSummary,
  type RoomListItem,
  type RoomModerationAction,
  type RoomParticipant,
  type SendFriendRequestResponse,
  type RoomRole,
  type RoomVisibility,
  SEARCH_PAGE_LIMIT,
  type SpeakerRequestItem,
  type UserMe,
  type UserSummary,
  type WalletSummary,
  type WalletTransaction,
} from '@/types/api';

const DEFAULT_TIMEOUT_MS = 10_000;

export function getApiBaseUrl(): string {
  const raw = process.env.EXPO_PUBLIC_API_URL;
  return raw ? raw.trim().replace(/\/+$/, '') : '';
}

export const API_BASE_URL = getApiBaseUrl();

export class ApiError extends Error {
  status: number;
  code: string;
  fieldErrors?: Record<string, string>;
  retryAfterSeconds?: number;
  category?: ApiErrorCategory;
  categoryLabel?: string;
  isNetworkError: boolean;
  isTimeout: boolean;

  constructor(
    status: number,
    code: string,
    message: string,
    fieldErrors?: Record<string, string>,
    retryAfterSeconds?: number,
    diagnosticMeta?: {
      category?: ApiErrorCategory;
      categoryLabel?: string;
      isNetworkError?: boolean;
      isTimeout?: boolean;
    },
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
    this.retryAfterSeconds = retryAfterSeconds;
    this.category = diagnosticMeta?.category;
    this.categoryLabel = diagnosticMeta?.categoryLabel;
    this.isNetworkError = diagnosticMeta?.isNetworkError ?? false;
    this.isTimeout = diagnosticMeta?.isTimeout ?? false;
  }
}

interface TokenBridge {
  getAccessToken: () => string | null;
  getFreshAccessToken?: () => Promise<string | null>;
  getRefreshToken: () => string | null;
  refreshAuthToken?: () => Promise<string | null>;
  onTokensRefreshed: (tokens: { accessToken: string; refreshToken: string }) => Promise<void>;
  onAuthInvalidated: () => Promise<void>;
}

let tokenBridge: TokenBridge = {
  getAccessToken: () => null,
  getRefreshToken: () => null,
  onTokensRefreshed: async () => { },
  onAuthInvalidated: async () => { },
};

let refreshPromise: Promise<string | null> | null = null;

export function configureApiAuth(bridge: TokenBridge): void {
  tokenBridge = bridge;
}

export function getCurrentAccessToken(): string | null {
  return tokenBridge.getAccessToken();
}

export async function refreshAuthTokenForRealtime(): Promise<string | null> {
  return refreshAccessToken();
}

function buildErrorFromResponse(status: number, headers: Headers, rawText: string): ApiError {
  const classified = classifyApiError({ status });
  try {
    const payload = (rawText ? JSON.parse(rawText) : {}) as {
      code?: string;
      message?: string;
      fieldErrors?: Record<string, string>;
      retryAfterSeconds?: number;
    };
    const retryHeader = headers.get('Retry-After');
    const retryAfterSeconds =
      payload.retryAfterSeconds ??
      (retryHeader ? Number.parseInt(retryHeader, 10) || undefined : undefined);

    return new ApiError(
      status,
      payload.code ?? 'REQUEST_FAILED',
      payload.message ?? 'Something went wrong. Please try again.',
      payload.fieldErrors,
      retryAfterSeconds,
      {
        category: classified.category,
        categoryLabel: classified.label,
        isNetworkError: false,
        isTimeout: false,
      },
    );
  } catch {
    return new ApiError(
      status,
      'REQUEST_FAILED',
      status >= 500
        ? 'The service is temporarily unavailable. Please try again.'
        : 'Unable to complete your request.',
      undefined,
      undefined,
      {
        category: classified.category,
        categoryLabel: classified.label,
        isNetworkError: false,
        isTimeout: false,
      },
    );
  }
}

async function readResponseTextSafe(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return '';
  }
}

async function performInstrumentedFetch(params: {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: BodyInit | undefined;
  hasAuthToken: boolean;
  timeoutMs: number;
}): Promise<{
  status: number;
  ok: boolean;
  headers: Headers;
  rawText: string;
  responseTimeMs: number;
}> {
  const controller = new AbortController();
  let didTimeout = false;
  const startedAt = Date.now();
  const timeoutHandle = setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, params.timeoutMs);

  logApiRequest({
    method: params.method,
    url: params.url,
    headers: params.headers,
    hasAuthToken: params.hasAuthToken,
  });

  let response: Response;
  try {
    response = await fetch(params.url, {
      method: params.method,
      headers: params.headers,
      body: params.body,
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timeoutHandle);
    const classified = classifyApiError({ error: err, isTimeout: didTimeout });
    const errName = err instanceof Error ? err.name : 'NetworkError';
    const errMsg = didTimeout
      ? `Request timed out after ${params.timeoutMs}ms`
      : err instanceof Error && err.message
        ? err.message
        : 'Unable to connect to the server.';

    logApiError({
      method: params.method,
      url: params.url,
      errorName: errName,
      errorMessage: errMsg,
      httpStatus: null,
      isNetworkError: classified.isNetworkError,
      isTimeout: classified.isTimeout,
      categoryLabel: classified.label,
    });

    const userMessage = didTimeout
      ? `Connection timed out after ${Math.round(params.timeoutMs / 1000)} seconds (${params.url}).`
      : `Unable to connect to the server (${classified.label}: ${errMsg}).`;

    throw new ApiError(
      0,
      didTimeout ? 'REQUEST_TIMEOUT' : classified.category,
      userMessage,
      undefined,
      undefined,
      {
        category: classified.category,
        categoryLabel: classified.label,
        isNetworkError: classified.isNetworkError,
        isTimeout: classified.isTimeout,
      },
    );
  }

  clearTimeout(timeoutHandle);
  const responseTimeMs = Math.max(0, Date.now() - startedAt);
  const rawText = await readResponseTextSafe(response);

  logApiResponse({
    method: params.method,
    url: params.url,
    status: response.status,
    responseTimeMs,
    responseBody: rawText,
  });

  if (!response.ok) {
    const classified = classifyApiError({ status: response.status });
    logApiError({
      method: params.method,
      url: params.url,
      errorName: 'HttpError',
      errorMessage: `Server responded with HTTP ${response.status}`,
      httpStatus: response.status,
      responseBody: rawText,
      isNetworkError: false,
      isTimeout: false,
      categoryLabel: classified.label,
    });
  }

  return {
    status: response.status,
    ok: response.ok,
    headers: response.headers,
    rawText,
    responseTimeMs,
  };
}

function getValidatedBaseUrlForRequest(method: string, path: string): string {
  const validation = validateApiUrlConfig(process.env.EXPO_PUBLIC_API_URL, {
    wsUrl: process.env.EXPO_PUBLIC_WS_URL,
  });
  if (!validation.valid || !validation.normalizedUrl) {
    const message =
      validation.issues[0]?.message ?? 'Invalid or missing EXPO_PUBLIC_API_URL configuration.';
    logApiError({
      method,
      url: `${validation.configuredUrl}${path}`,
      errorName: 'ConfigurationError',
      errorMessage: message,
      httpStatus: null,
      isNetworkError: false,
      isTimeout: false,
      categoryLabel: 'Invalid configuration',
    });
    throw new ApiError(0, 'INVALID_API_URL', message, undefined, undefined, {
      category: 'INVALID_CONFIG',
      categoryLabel: 'Invalid configuration',
      isNetworkError: false,
      isTimeout: false,
    });
  }
  return validation.normalizedUrl;
}

async function refreshAccessToken(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;

  if (tokenBridge.refreshAuthToken) {
    refreshPromise = (async () => {
      try {
        const nextToken = await tokenBridge.refreshAuthToken!();
        if (!nextToken) {
          await tokenBridge.onAuthInvalidated();
          return null;
        }
        return nextToken;
      } catch {
        return null;
      } finally {
        refreshPromise = null;
      }
    })();
    return refreshPromise;
  }

  const refreshToken = tokenBridge.getRefreshToken();
  if (!refreshToken) return null;

  refreshPromise = (async () => {
    try {
      const baseUrl = getValidatedBaseUrlForRequest('POST', '/api/v1/auth/refresh');
      const res = await performInstrumentedFetch({
        method: 'POST',
        url: `${baseUrl}/api/v1/auth/refresh`,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
        hasAuthToken: false,
        timeoutMs: DEFAULT_TIMEOUT_MS,
      });

      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          await tokenBridge.onAuthInvalidated();
        }
        return null;
      }

      const data = JSON.parse(res.rawText) as {
        accessToken: string;
        refreshToken: string;
      };
      await tokenBridge.onTokensRefreshed(data);
      return data.accessToken;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: unknown;
    headers?: Record<string, string>;
    auth?: boolean;
    timeoutMs?: number;
  } = {},
): Promise<T> {
  const {
    method = 'GET',
    body,
    headers: customHeaders,
    auth = true,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = options;
  const baseUrl = getValidatedBaseUrlForRequest(method, path);
  const url = `${baseUrl}${path}`;

  const makeHeaders = (token: string | null): Record<string, string> => {
    const headers: Record<string, string> = { ...(customHeaders ?? {}) };
    if (body !== undefined && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    if (auth && token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  };

  const requestBody: BodyInit | undefined =
    body === undefined ? undefined : JSON.stringify(body);

  const initialToken = auth
    ? ((await tokenBridge.getFreshAccessToken?.()) ?? tokenBridge.getAccessToken())
    : null;
  let res = await performInstrumentedFetch({
    method,
    url,
    headers: makeHeaders(initialToken),
    body: requestBody,
    hasAuthToken: Boolean((auth && initialToken) || customHeaders?.Authorization),
    timeoutMs,
  });

  if (res.status === 401 && auth) {
    const nextToken = await refreshAccessToken();
    if (nextToken) {
      res = await performInstrumentedFetch({
        method,
        url,
        headers: makeHeaders(nextToken),
        body: requestBody,
        hasAuthToken: true,
        timeoutMs,
      });
    }
  }

  if (!res.ok) {
    throw buildErrorFromResponse(res.status, res.headers, res.rawText);
  }

  if (res.status === 204 || !res.rawText.trim()) {
    return undefined as T;
  }

  return JSON.parse(res.rawText) as T;
}

export interface BackendConnectivityTestResult {
  status: 'CONNECTED' | 'DATABASE DISCONNECTED' | 'BACKEND ERROR' | 'BACKEND UNREACHABLE';
  url: string;
  httpStatus: number | null;
  responseTimeMs: number | null;
  databaseStatus: string;
  errorCategory?: string;
  errorMessage?: string;
}

export async function testBackendHealth(
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<BackendConnectivityTestResult> {
  const validation = validateApiUrlConfig(process.env.EXPO_PUBLIC_API_URL, {
    wsUrl: process.env.EXPO_PUBLIC_WS_URL,
  });

  if (!validation.valid || !validation.normalizedUrl) {
    const message =
      validation.issues[0]?.message ?? 'Missing or invalid EXPO_PUBLIC_API_URL configuration.';
    logApiError({
      method: 'GET',
      url: `${validation.configuredUrl}/api/v1/health`,
      errorName: 'ConfigurationError',
      errorMessage: message,
      httpStatus: null,
      isNetworkError: false,
      isTimeout: false,
      categoryLabel: 'Invalid configuration',
    });
    return {
      status: 'BACKEND UNREACHABLE',
      url: `${validation.configuredUrl}/api/v1/health`,
      httpStatus: null,
      responseTimeMs: null,
      databaseStatus: 'unknown',
      errorCategory: 'Invalid configuration',
      errorMessage: message,
    };
  }

  const targetUrl = `${validation.normalizedUrl}/api/v1/health`;
  try {
    const res = await performInstrumentedFetch({
      method: 'GET',
      url: targetUrl,
      headers: {},
      body: undefined,
      hasAuthToken: false,
      timeoutMs,
    });

    const parseHealthPayload = (
      raw: string,
    ): {
      success?: boolean;
      service?: string;
      status?: string;
      database?: { status?: string };
      message?: string;
    } | null => {
      try {
        return raw ? (JSON.parse(raw) as ReturnType<typeof parseHealthPayload>) : null;
      } catch {
        return null;
      }
    };

    const parsed = parseHealthPayload(res.rawText);

    const dbStatus = parsed?.database?.status ?? 'unknown';

    if (res.status === 200 && parsed?.success === true && dbStatus === 'connected') {
      return {
        status: 'CONNECTED',
        url: targetUrl,
        httpStatus: res.status,
        responseTimeMs: res.responseTimeMs,
        databaseStatus: 'connected',
      };
    }

    if (
      dbStatus === 'disconnected' ||
      (res.status === 503 && parsed?.service === 'tweo-backend')
    ) {
      return {
        status: 'DATABASE DISCONNECTED',
        url: targetUrl,
        httpStatus: res.status,
        responseTimeMs: res.responseTimeMs,
        databaseStatus: dbStatus === 'unknown' ? 'disconnected' : dbStatus,
        errorCategory: `HTTP ${res.status}`,
        errorMessage: 'Backend reachable, but PostgreSQL database reported disconnected.',
      };
    }

    return {
      status: 'BACKEND ERROR',
      url: targetUrl,
      httpStatus: res.status,
      responseTimeMs: res.responseTimeMs,
      databaseStatus: dbStatus,
      errorCategory: `HTTP ${res.status}`,
      errorMessage: parsed?.message ?? `Unexpected HTTP ${res.status} response from backend.`,
    };
  } catch (err) {
    if (err instanceof ApiError) {
      return {
        status: 'BACKEND UNREACHABLE',
        url: targetUrl,
        httpStatus: null,
        responseTimeMs: null,
        databaseStatus: 'unknown',
        errorCategory: err.categoryLabel ?? err.code,
        errorMessage: err.message,
      };
    }
    return {
      status: 'BACKEND UNREACHABLE',
      url: targetUrl,
      httpStatus: null,
      responseTimeMs: null,
      databaseStatus: 'unknown',
      errorCategory: 'Network request failed',
      errorMessage: err instanceof Error ? err.message : 'Unable to reach backend.',
    };
  }
}

function buildSearchPath(
  type: 'rooms' | 'users',
  params: { q: string; cursor?: string | null; limit?: number },
): string {
  const query = new URLSearchParams({
    type,
    q: params.q.trim(),
    limit: String(Math.min(Math.max(params.limit ?? SEARCH_PAGE_LIMIT, 1), 30)),
  });
  if (params.cursor) query.set('cursor', params.cursor);
  return `/api/v1/search?${query.toString()}`;
}

export const api = {
  // Authentication (Firebase ID token Authorization bearer sync)
  verifyFirebaseToken: (idToken: string, deviceLabel?: string) =>
    apiRequest<AuthTokens>('/api/v1/auth/firebase', {
      method: 'POST',
      headers: { Authorization: `Bearer ${idToken}` },
      body: deviceLabel ? { deviceLabel } : {},
      auth: false,
    }),

  logout: (refreshToken: string | null) =>
    apiRequest<void>('/api/v1/auth/logout', {
      method: 'POST',
      body: refreshToken ? { refreshToken } : {},
    }),

  listAuthSessions: () => apiRequest<{ sessions: AuthSessionItem[] }>('/api/v1/auth/sessions'),

  revokeAuthSession: (sessionId: string) =>
    apiRequest<void>(`/api/v1/auth/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    }),

  revokeAllSessions: () =>
    apiRequest<{ revokedCount: number }>('/api/v1/auth/sessions/revoke-all', {
      method: 'POST',
      body: {},
    }),

  // Profiles & Privacy
  getMe: () => apiRequest<UserMe>('/api/v1/users/me'),

  updateMe: (input: {
    username?: string;
    displayName?: string;
    bio?: string;
    avatarId?: AvatarId;
  }) => apiRequest<UserMe>('/api/v1/users/me', { method: 'PATCH', body: input }),

  deleteAccount: () => apiRequest<void>('/api/v1/users/me', { method: 'DELETE' }),

  getUserProfile: (userId: string) =>
    apiRequest<PublicProfile>(`/api/v1/users/${encodeURIComponent(userId)}`),

  getPrivacySettings: () => apiRequest<PrivacySettings>('/api/v1/users/me/privacy'),

  updatePrivacySettings: (input: PrivacySettings) =>
    apiRequest<PrivacySettings>('/api/v1/users/me/privacy', {
      method: 'PATCH',
      body: input,
    }),

  // Discovery & Search
  listRooms: (params: {
    category?: RoomCategory | 'all';
    sort?: 'popular' | 'recent' | 'trending';
    language?: string;
    q?: string;
    availableOnly?: boolean;
    friendsActive?: boolean;
    cursor?: string | null;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params.category && params.category !== 'all') query.set('category', params.category);
    if (params.sort) query.set('sort', params.sort);
    if (params.language?.trim()) query.set('language', params.language.trim());
    if (params.q?.trim()) query.set('q', params.q.trim());
    if (params.availableOnly) query.set('availableOnly', 'true');
    if (params.friendsActive) query.set('friendsActive', 'true');
    if (params.cursor) query.set('cursor', params.cursor);
    query.set('limit', String(Math.min(Math.max(params.limit ?? DISCOVER_PAGE_LIMIT, 1), 30)));
    return apiRequest<{ rooms: RoomListItem[]; nextCursor: string | null }>(
      `/api/v1/rooms?${query.toString()}`,
    );
  },

  listTrendingRooms: (params: { cursor?: string | null; limit?: number } = {}) => {
    const query = new URLSearchParams();
    if (params.cursor) query.set('cursor', params.cursor);
    if (params.limit) query.set('limit', String(params.limit));
    const suffix = query.toString();
    return apiRequest<{ rooms: RoomListItem[]; nextCursor: string | null }>(
      `/api/v1/rooms/trending${suffix ? `?${suffix}` : ''}`,
    );
  },

  listRecentRooms: (params: { cursor?: string | null; limit?: number } = {}) => {
    const query = new URLSearchParams();
    if (params.cursor) query.set('cursor', params.cursor);
    if (params.limit) query.set('limit', String(params.limit));
    const suffix = query.toString();
    return apiRequest<{ rooms: RoomListItem[]; nextCursor: string | null }>(
      `/api/v1/rooms/recent${suffix ? `?${suffix}` : ''}`,
    );
  },

  listRoomCategories: () =>
    apiRequest<{ categories: RoomCategoryStatsItem[] }>('/api/v1/rooms/categories'),

  searchRooms: (params: { q: string; cursor?: string | null; limit?: number }) =>
    apiRequest<{ rooms: RoomListItem[]; nextCursor: string | null }>(
      buildSearchPath('rooms', params),
    ),

  searchUsers: (params: { q: string; cursor?: string | null; limit?: number }) =>
    apiRequest<{ users: UserSummary[]; nextCursor: string | null }>(
      buildSearchPath('users', params),
    ),

  // Voice Rooms, Lifecycle & Private Invitations
  createRoom: (input: {
    title: string;
    category: RoomCategory;
    language?: string;
    isPublic?: boolean;
    visibility?: RoomVisibility;
    topicNote?: string;
    description?: string;
    maxSpeakers: number;
    maxParticipants?: number;
    hostLeavePolicy?: HostLeavePolicy;
    coverImageId?: CoverImageId | null;
    activateImmediately?: boolean;
    idempotencyKey?: string;
  }) => apiRequest<{ room: RoomDetail }>('/api/v1/rooms', { method: 'POST', body: input }),

  activateRoom: (roomId: string) =>
    apiRequest<{ room: RoomDetail }>(
      `/api/v1/rooms/${encodeURIComponent(roomId)}/activate`,
      { method: 'POST', body: {} },
    ),

  getRoom: (roomId: string, invitationToken?: string) => {
    const suffix = invitationToken
      ? `?invitationToken=${encodeURIComponent(invitationToken)}`
      : '';
    return apiRequest<{ room: RoomDetail }>(`/api/v1/rooms/${encodeURIComponent(roomId)}${suffix}`);
  },

  joinRoom: (
    roomId: string,
    options?: { invitationToken?: string; idempotencyKey?: string },
  ) =>
    apiRequest<{
      room: RoomDetail;
      rtcToken: string;
      rtcUrl: string;
      token?: string;
      livekitUrl?: string;
      participantId?: string;
      livekitRoomName?: string;
      role?: RoomRole;
      expiresInSeconds?: number;
      expiresAt?: string;
    }>(`/api/v1/rooms/${encodeURIComponent(roomId)}/join`, {
      method: 'POST',
      body: options ?? {},
    }),

  refreshRoomToken: (roomId: string) =>
    apiRequest<{
      rtcToken: string;
      rtcUrl: string;
      token?: string;
      livekitUrl?: string;
      participantId?: string;
      livekitRoomName: string;
      role: RoomRole;
      expiresInSeconds?: number;
      expiresAt?: string;
    }>(`/api/v1/rooms/${encodeURIComponent(roomId)}/token`, { method: 'POST', body: {} }),

  leaveRoom: (roomId: string) =>
    apiRequest<void>(`/api/v1/rooms/${encodeURIComponent(roomId)}/leave`, {
      method: 'POST',
      body: {},
    }),

  closeRoom: (roomId: string) =>
    apiRequest<{ room: RoomDetail }>(`/api/v1/rooms/${encodeURIComponent(roomId)}/close`, {
      method: 'POST',
      body: {},
    }),

  transferHost: (roomId: string, targetUserId: string) =>
    apiRequest<{ room: RoomDetail }>(
      `/api/v1/rooms/${encodeURIComponent(roomId)}/transfer-host`,
      { method: 'POST', body: { targetUserId } },
    ),

  moderateRoom: (
    roomId: string,
    input: {
      action: RoomModerationAction;
      targetUserId: string;
      reason?: string;
      banExpiresInMinutes?: number;
    },
  ) =>
    apiRequest<{
      moderation: {
        roomId: string;
        targetUserId: string;
        action: RoomModerationAction;
        nextRole: RoomRole | null;
        seatIndex: number | null;
        isMuted: boolean;
      };
    }>(`/api/v1/rooms/${encodeURIComponent(roomId)}/moderate`, {
      method: 'POST',
      body: input,
    }),

  createRoomInviteLink: (
    roomId: string,
    options?: { maxUses?: number; expiresInMinutes?: number },
  ) =>
    apiRequest<CreatedRoomInviteLink>(
      `/api/v1/rooms/${encodeURIComponent(roomId)}/invitations`,
      { method: 'POST', body: options ?? {} },
    ),

  listRoomInviteLinks: (roomId: string) =>
    apiRequest<{ invitations: RoomInviteLinkSummary[] }>(
      `/api/v1/rooms/${encodeURIComponent(roomId)}/invitations`,
    ),

  regenerateRoomInviteLink: (
    roomId: string,
    invitationId: string,
    options?: { maxUses?: number; expiresInMinutes?: number },
  ) =>
    apiRequest<CreatedRoomInviteLink>(
      `/api/v1/rooms/${encodeURIComponent(roomId)}/invitations/${encodeURIComponent(invitationId)}/regenerate`,
      { method: 'POST', body: options ?? {} },
    ),

  revokeRoomInviteLink: (roomId: string, invitationId: string) =>
    apiRequest<{ invitation: RoomInviteLinkSummary }>(
      `/api/v1/rooms/${encodeURIComponent(roomId)}/invitations/${encodeURIComponent(invitationId)}`,
      { method: 'DELETE' },
    ),

  resolveRoomInvitation: (token: string) =>
    apiRequest<{ room: RoomDetail; invitation: RoomInviteLinkSummary }>(
      `/api/v1/room-invitations/${encodeURIComponent(token)}`,
    ),

  listRoomParticipants: (roomId: string) =>
    apiRequest<{
      speakers: RoomParticipant[];
      listeners: RoomParticipant[];
      myRole: RoomRole | null;
    }>(`/api/v1/rooms/${encodeURIComponent(roomId)}/participants`),

  requestToSpeak: (roomId: string) =>
    apiRequest<{ requestId: string }>(
      `/api/v1/rooms/${encodeURIComponent(roomId)}/speaker-requests`,
      { method: 'POST', body: {} },
    ),

  cancelSpeakerRequest: (roomId: string) =>
    apiRequest<void>(`/api/v1/rooms/${encodeURIComponent(roomId)}/speaker-requests/me`, {
      method: 'DELETE',
    }),

  listSpeakerRequests: (roomId: string) =>
    apiRequest<{ requests: SpeakerRequestItem[]; openSeats: number; maxSpeakers: number }>(
      `/api/v1/rooms/${encodeURIComponent(roomId)}/speaker-requests`,
    ),

  approveSpeakerRequest: (roomId: string, requestId: string) =>
    apiRequest<void>(
      `/api/v1/rooms/${encodeURIComponent(roomId)}/speaker-requests/${encodeURIComponent(requestId)}/approve`,
      { method: 'POST', body: {} },
    ),

  rejectSpeakerRequest: (roomId: string, requestId: string) =>
    apiRequest<void>(
      `/api/v1/rooms/${encodeURIComponent(roomId)}/speaker-requests/${encodeURIComponent(requestId)}/reject`,
      { method: 'POST', body: {} },
    ),

  setParticipantRole: async (
    roomId: string,
    userId: string,
    role: 'moderator' | 'speaker' | 'listener',
  ) => {
    const action: RoomModerationAction =
      role === 'moderator'
        ? 'grant_moderator'
        : role === 'speaker'
          ? 'promote_speaker'
          : 'demote_listener';
    await apiRequest<unknown>(`/api/v1/rooms/${encodeURIComponent(roomId)}/moderate`, {
      method: 'POST',
      body: { action, targetUserId: userId },
    });
  },

  setParticipantMute: async (roomId: string, userId: string, isMuted: boolean) => {
    await apiRequest<unknown>(`/api/v1/rooms/${encodeURIComponent(roomId)}/moderate`, {
      method: 'POST',
      body: { action: isMuted ? 'mute' : 'unmute', targetUserId: userId },
    });
  },

  kickParticipant: async (roomId: string, userId: string) => {
    await apiRequest<unknown>(`/api/v1/rooms/${encodeURIComponent(roomId)}/moderate`, {
      method: 'POST',
      body: { action: 'kick', targetUserId: userId },
    });
  },

  banParticipant: async (roomId: string, userId: string) => {
    await apiRequest<unknown>(`/api/v1/rooms/${encodeURIComponent(roomId)}/moderate`, {
      method: 'POST',
      body: { action: 'room_ban', targetUserId: userId },
    });
  },

  listRoomMessages: (
    roomId: string,
    cursorOrOptions?: string | { cursor?: string; after?: string; limit?: number },
  ) => {
    const opts =
      typeof cursorOrOptions === 'string'
        ? { cursor: cursorOrOptions }
        : (cursorOrOptions ?? {});
    const search = new URLSearchParams();
    if (opts.cursor) search.set('cursor', opts.cursor);
    if (opts.after) search.set('after', opts.after);
    if (typeof opts.limit === 'number') search.set('limit', String(opts.limit));
    const qs = search.toString();
    return apiRequest<{
      messages: RoomChatMessage[];
      nextCursor?: string | null;
      syncCursor?: string | null;
    }>(`/api/v1/rooms/${encodeURIComponent(roomId)}/messages${qs ? `?${qs}` : ''}`);
  },

  sendRoomMessage: (roomId: string, body: string, idempotencyKey?: string) =>
    apiRequest<{ message: RoomChatMessage }>(
      `/api/v1/rooms/${encodeURIComponent(roomId)}/messages`,
      {
        method: 'POST',
        body: idempotencyKey ? { body, idempotencyKey } : { body },
      },
    ),

  listRoomGiftRecipients: (roomId: string) =>
    apiRequest<{ recipients: RoomParticipant[] }>(
      `/api/v1/rooms/${encodeURIComponent(roomId)}/gift-recipients`,
    ),

  listRoomGiftFeed: (roomId: string, cursor?: string) =>
    apiRequest<{ gifts: RoomGiftFeedItem[]; nextCursor: string | null }>(
      `/api/v1/rooms/${encodeURIComponent(roomId)}/gifts${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
    ),

  sendRoomGift: (
    roomId: string,
    input: { recipientUserId: string; giftId: string; quantity: number; idempotencyKey: string },
  ) =>
    apiRequest<{
      giftTransactionId: string;
      walletTransactionId?: string;
      balanceBefore?: number;
      newBalance: number;
      giftName: string;
      iconKey?: string;
      category?: GiftCategory;
      unitCoinCost?: number;
      totalCost: number;
      idempotentReplay?: boolean;
      deliveryStatus?: string;
    }>(`/api/v1/rooms/${encodeURIComponent(roomId)}/gifts`, {
      method: 'POST',
      body: input,
    }),

  inviteToRoom: (roomId: string, targetUserId: string) =>
    apiRequest<void>(`/api/v1/rooms/${encodeURIComponent(roomId)}/invitations`, {
      method: 'POST',
      body: { targetUserId },
    }),

  // Direct Messages & Friends
  listDmThreads: (options?: { cursor?: string; limit?: number }) => {
    const search = new URLSearchParams();
    if (options?.cursor) search.set('cursor', options.cursor);
    if (typeof options?.limit === 'number') search.set('limit', String(options.limit));
    const qs = search.toString();
    return apiRequest<{ threads: DmThreadSummary[]; nextCursor?: string | null }>(
      `/api/v1/dm/threads${qs ? `?${qs}` : ''}`,
    );
  },

  openDmThread: (recipientId: string) =>
    apiRequest<{ thread: DmThreadSummary }>('/api/v1/dm/threads', {
      method: 'POST',
      body: { recipientId },
    }),

  listDmMessages: (
    threadId: string,
    cursorOrOptions?: string | { cursor?: string; after?: string; limit?: number },
  ) => {
    const opts =
      typeof cursorOrOptions === 'string'
        ? { cursor: cursorOrOptions }
        : (cursorOrOptions ?? {});
    const search = new URLSearchParams();
    if (opts.cursor) search.set('cursor', opts.cursor);
    if (opts.after) search.set('after', opts.after);
    if (typeof opts.limit === 'number') search.set('limit', String(opts.limit));
    const qs = search.toString();
    return apiRequest<{
      thread: DmThreadSummary;
      messages: DmMessage[];
      nextCursor?: string | null;
      syncCursor?: string | null;
    }>(`/api/v1/dm/threads/${encodeURIComponent(threadId)}/messages${qs ? `?${qs}` : ''}`);
  },

  sendDmMessage: (threadId: string, body: string, idempotencyKey?: string) =>
    apiRequest<{ message: DmMessage }>(
      `/api/v1/dm/threads/${encodeURIComponent(threadId)}/messages`,
      {
        method: 'POST',
        body: idempotencyKey ? { body, idempotencyKey } : { body },
      },
    ),

  markDmRead: (threadId: string) =>
    apiRequest<{ readAt?: string; unreadCount?: number } | void>(
      `/api/v1/dm/threads/${encodeURIComponent(threadId)}/read`,
      {
        method: 'POST',
        body: {},
      },
    ),

  listFriends: (params?: { cursor?: string | null; limit?: number }) => {
    const query = new URLSearchParams();
    if (params?.cursor) query.set('cursor', params.cursor);
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest<{ friends: FriendItem[]; nextCursor: string | null }>(
      `/api/v1/friends${qs ? `?${qs}` : ''}`,
    );
  },

  getFriendDetails: (friendId: string) =>
    apiRequest<{ friend: FriendDetails }>(`/api/v1/friends/${encodeURIComponent(friendId)}`),

  getRelationshipStatus: (userId: string) =>
    apiRequest<RelationshipStatusResponse>(
      `/api/v1/friends/status/${encodeURIComponent(userId)}`,
    ),

  removeFriend: (friendId: string) =>
    apiRequest<void>(`/api/v1/friends/${encodeURIComponent(friendId)}`, { method: 'DELETE' }),

  listFriendRequests: () =>
    apiRequest<{ incoming: FriendRequestItem[]; outgoing: FriendRequestItem[] }>(
      '/api/v1/friends/requests',
    ),

  listIncomingFriendRequests: (params?: { cursor?: string | null; limit?: number }) => {
    const query = new URLSearchParams();
    if (params?.cursor) query.set('cursor', params.cursor);
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest<{ requests: FriendRequestItem[]; nextCursor: string | null }>(
      `/api/v1/friends/requests/incoming${qs ? `?${qs}` : ''}`,
    );
  },

  listOutgoingFriendRequests: (params?: { cursor?: string | null; limit?: number }) => {
    const query = new URLSearchParams();
    if (params?.cursor) query.set('cursor', params.cursor);
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest<{ requests: FriendRequestItem[]; nextCursor: string | null }>(
      `/api/v1/friends/requests/outgoing${qs ? `?${qs}` : ''}`,
    );
  },

  sendFriendRequest: (targetUserId: string) =>
    apiRequest<SendFriendRequestResponse>('/api/v1/friends/requests', {
      method: 'POST',
      body: { targetUserId },
    }),

  acceptFriendRequest: (requestId: string) =>
    apiRequest<void>(`/api/v1/friends/requests/${encodeURIComponent(requestId)}/accept`, {
      method: 'POST',
      body: {},
    }),

  rejectFriendRequest: (requestId: string) =>
    apiRequest<void>(`/api/v1/friends/requests/${encodeURIComponent(requestId)}/reject`, {
      method: 'POST',
      body: {},
    }),

  declineFriendRequest: (requestId: string) =>
    apiRequest<void>(`/api/v1/friends/requests/${encodeURIComponent(requestId)}/reject`, {
      method: 'POST',
      body: {},
    }),

  cancelFriendRequest: (requestId: string) =>
    apiRequest<void>(`/api/v1/friends/requests/${encodeURIComponent(requestId)}`, {
      method: 'DELETE',
    }),

  // Gifts & Demo Wallet
  listGiftCategories: () =>
    apiRequest<{ categories: GiftCategoryItem[] }>('/api/v1/gifts/categories'),

  listGiftCatalog: (category?: GiftCategory) =>
    apiRequest<{ gifts: GiftCatalogItem[] }>(
      `/api/v1/gifts${category ? `?category=${encodeURIComponent(category)}` : ''}`,
    ),

  getGiftDetails: (giftId: string) =>
    apiRequest<{ gift: GiftCatalogItem }>(`/api/v1/gifts/${encodeURIComponent(giftId)}`),

  listSentGiftHistory: (options?: { cursor?: string | null; limit?: number }) => {
    const qs = new URLSearchParams();
    if (options?.cursor) qs.set('cursor', options.cursor);
    if (typeof options?.limit === 'number') qs.set('limit', String(options.limit));
    const suffix = qs.toString();
    return apiRequest<{ gifts: GiftHistoryItem[]; nextCursor: string | null }>(
      `/api/v1/gifts/history/sent${suffix ? `?${suffix}` : ''}`,
    );
  },

  listReceivedGiftHistory: (options?: { cursor?: string | null; limit?: number }) => {
    const qs = new URLSearchParams();
    if (options?.cursor) qs.set('cursor', options.cursor);
    if (typeof options?.limit === 'number') qs.set('limit', String(options.limit));
    const suffix = qs.toString();
    return apiRequest<{ gifts: GiftHistoryItem[]; nextCursor: string | null }>(
      `/api/v1/gifts/history/received${suffix ? `?${suffix}` : ''}`,
    );
  },

  getGiftTransactionDetails: (giftTransactionId: string) =>
    apiRequest<{ gift: GiftHistoryItem }>(
      `/api/v1/gifts/transactions/${encodeURIComponent(giftTransactionId)}`,
    ),

  getWallet: () => apiRequest<WalletSummary>('/api/v1/wallet'),

  claimDemoRefill: () =>
    apiRequest<WalletSummary>('/api/v1/wallet/demo-topup', { method: 'POST', body: {} }),

  listWalletTransactions: (
    filter?: 'all' | 'credits' | 'gifts' | 'admin',
    options?: { cursor?: string | null; limit?: number },
  ) => {
    const qs = new URLSearchParams();
    if (filter && filter !== 'all') qs.set('filter', filter);
    if (options?.cursor) qs.set('cursor', options.cursor);
    if (typeof options?.limit === 'number') qs.set('limit', String(options.limit));
    const suffix = qs.toString();
    return apiRequest<{
      transactions: WalletTransaction[];
      coinBalance: number;
      nextCursor: string | null;
    }>(`/api/v1/wallet/transactions${suffix ? `?${suffix}` : ''}`);
  },

  getWalletTransactionDetails: (transactionId: string) =>
    apiRequest<{ transaction: WalletTransaction }>(
      `/api/v1/wallet/transactions/${encodeURIComponent(transactionId)}`,
    ),

  // Activity: Notifications & Invitations
  listNotifications: () =>
    apiRequest<{ notifications: NotificationItem[]; unreadCount: number }>('/api/v1/notifications'),

  markNotificationRead: (id: string) =>
    apiRequest<void>(`/api/v1/notifications/${encodeURIComponent(id)}/read`, {
      method: 'PATCH',
      body: {},
    }),

  markAllNotificationsRead: () =>
    apiRequest<void>('/api/v1/notifications/read-all', { method: 'POST', body: {} }),

  listInvitations: () => apiRequest<{ invitations: RoomInvitationItem[] }>('/api/v1/invitations'),

  dismissInvitation: (id: string) =>
    apiRequest<void>(`/api/v1/invitations/${encodeURIComponent(id)}/dismiss`, {
      method: 'POST',
      body: {},
    }),

  // Blocking & Reporting
  listBlocks: () => apiRequest<{ blockedUsers: BlockedUserItem[] }>('/api/v1/blocks'),

  blockUser: (targetUserId: string) =>
    apiRequest<void>('/api/v1/blocks', { method: 'POST', body: { targetUserId } }),

  unblockUser: (targetUserId: string) =>
    apiRequest<void>(`/api/v1/blocks/${encodeURIComponent(targetUserId)}`, {
      method: 'DELETE',
    }),

  submitReport: (input: {
    targetType: 'user' | 'room' | 'room_message' | 'dm_message';
    targetId: string;
    reason: string;
    details?: string;
    alsoBlockUser?: boolean;
  }) => apiRequest<{ reportId: string }>('/api/v1/reports', { method: 'POST', body: input }),
};

export function getErrorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Something went wrong. Please try again.';
}
