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
  type DiamondPackage,
  DISCOVER_PAGE_LIMIT,
  type DiscoveryPeopleTab,
  type DiscoveryPersonItem,
  type DmMessage,
  type DmThreadSummary,
  type FamilyAnnouncementItem,
  type FamilyMemberItem,
  type FamilyRole,
  type FamilySummary,
  type FriendDetails,
  type FriendItem,
  type FriendRequestItem,
  type GiftCatalogItem,
  type GiftCategory,
  type GiftCategoryItem,
  type GiftHistoryItem,
  type HostLeavePolicy,
  type HomeFeedResponse,
  type MomentPostItem,
  type NotificationItem,
  type PrivacySettings,
  type ProfileXpSummary,
  type PublicProfile,
  type RankedRoomItem,
  type RankedUserItem,
  type RankingPeriod,
  type RelationshipStatusResponse,
  type RewardTask,
  type RoomBackgroundCatalogItem,
  type CloseFriendLevelInfo,
  type CloseFriendRelationshipItem,
  type FollowUserSummary,
  type FriendsActiveRoomItem,
  type GameCatalogItem,
  type GameCode,
  type GameInvitationItem,
  type GameSessionView,
  type TaskClaimResponse,
  type TasksOverviewResponse,
  type UnifiedLiveRoomItem,
  type UserGiftInventoryItem,
  type RoomCategory,
  type RoomCategoryStatsItem,
  type RoomChatMessage,
  type RoomDetail,
  type RoomGiftFeedItem,
  type RoomHeartbeatResponse,
  type RoomInvitationItem,
  type RoomInviteLinkSummary,
  type RoomListItem,
  type RoomModerationAction,
  type RoomParticipant,
  type RoomRole,
  type RoomSnapshotResponse,
  type RoomVisibility,
  SEARCH_PAGE_LIMIT,
  type SendFriendRequestResponse,
  type CoHostPermissions,
  type SessionGiftRecipientItem,
  type SessionManagementRole,
  type SessionSeatMutationResponse,
  type SessionSeatsSnapshotResponse,
  type SessionSpeakerRequestItem,
  type SessionStagePosition,
  type SpaceActivityEvent,
  type SpaceBannedMemberItem,
  type SpaceCategory,
  type SpaceDetail,
  type SpaceFollowerItem,
  type SpaceInvitationItem,
  type SpaceJoinPolicy,
  type SpaceJoinRequestItem,
  type SpaceLevelProgression,
  type SpaceMemberItem,
  type SpaceRole,
  type SpaceSummary,
  type SpaceType,
  type SpaceVisibility,
  type SpaceXpEventItem,
  type SpeakerRequestItem,
  type UserHistorySessionItem,
  type UserMe,
  type UserSummary,
  type VoiceSessionDetail,
  type VoiceSessionRole,
  type VoiceSessionSummary,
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
  getDeviceInfo?: () => {
    deviceId?: string;
    deviceName?: string;
    platform?: 'android' | 'ios' | 'web' | 'unknown';
    installId?: string;
  } | null;
  onTokensRefreshed: (tokens: {
    accessToken: string;
    refreshToken: string;
    expiresInSeconds?: number;
    sessionId?: string;
  }) => Promise<void>;
  onAuthInvalidated: () => Promise<void>;
}

let tokenBridge: TokenBridge = {
  getAccessToken: () => null,
  getRefreshToken: () => null,
  onTokensRefreshed: async () => { },
  onAuthInvalidated: async () => { },
};

let refreshPromise: Promise<RefreshAttemptResult> | null = null;

export interface RefreshAttemptResult {
  status: 'ok' | 'no_token' | 'invalidated' | 'transient_error';
  accessToken: string | null;
  refreshToken?: string;
  expiresInSeconds?: number;
  sessionId?: string;
  error?: ApiError;
}

export function configureApiAuth(bridge: TokenBridge): void {
  tokenBridge = bridge;
}

export function getCurrentAccessToken(): string | null {
  return tokenBridge.getAccessToken();
}

function parseJwtExpMsSafe(token: string): number | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1]!.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    let json: string;
    if (typeof globalThis.atob === 'function') {
      json = globalThis.atob(padded);
    } else if (typeof Buffer !== 'undefined') {
      json = Buffer.from(padded, 'base64').toString('utf8');
    } else {
      return null;
    }
    const payload = JSON.parse(json) as { exp?: unknown };
    return typeof payload.exp === 'number' && Number.isFinite(payload.exp)
      ? payload.exp * 1000
      : null;
  } catch {
    return null;
  }
}

export function isAccessTokenExpiringSoon(
  token: string | null,
  thresholdSeconds = 60,
): boolean {
  if (!token) return false;
  const expMs = parseJwtExpMsSafe(token);
  if (expMs === null) return false;
  return expMs <= Date.now() + thresholdSeconds * 1000;
}

function isAuthLifecyclePath(path: string): boolean {
  return (
    path === '/api/v1/auth/refresh' ||
    path === '/api/v1/auth/session' ||
    path === '/api/v1/auth/firebase' ||
    path === '/api/v1/auth/logout'
  );
}

export async function refreshAuthTokenForRealtime(): Promise<string | null> {
  const outcome = await refreshAccessTokenDetailed();
  return outcome.accessToken;
}

export async function restoreSessionWithRefreshToken(): Promise<RefreshAttemptResult> {
  return refreshAccessTokenDetailed();
}

function buildErrorFromResponse(status: number, headers: Headers, rawText: string): ApiError {
  const classified = classifyApiError({ status });
  try {
    const rawPayload = (rawText ? JSON.parse(rawText) : {}) as {
      success?: boolean;
      error?: {
        code?: string;
        message?: string;
        fieldErrors?: Record<string, string>;
        retryAfterSeconds?: number;
      };
      code?: string;
      message?: string;
      fieldErrors?: Record<string, string>;
      retryAfterSeconds?: number;
    };
    const payload =
      rawPayload.success === false && rawPayload.error ? rawPayload.error : rawPayload;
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

async function postRefreshRequest(
  baseUrl: string,
  refreshToken: string,
  deviceInfo?: Pick<AuthDeviceMetadataPayload, 'deviceId' | 'deviceName' | 'platform'> | null,
) {
  const extendedPayload = {
    refreshToken,
    ...(deviceInfo?.deviceId ? { deviceId: deviceInfo.deviceId } : {}),
    ...(deviceInfo?.deviceName ? { deviceName: deviceInfo.deviceName } : {}),
    ...(deviceInfo?.platform ? { platform: deviceInfo.platform } : {}),
  };
  const hasExtendedFields =
    Boolean(deviceInfo?.deviceId || deviceInfo?.deviceName || deviceInfo?.platform);

  const res = await performInstrumentedFetch({
    method: 'POST',
    url: `${baseUrl}/api/v1/auth/refresh`,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(extendedPayload),
    hasAuthToken: false,
    timeoutMs: DEFAULT_TIMEOUT_MS,
  });

  // Legacy backend deployments reject unrecognized device fields on .strict() schemas.
  if (res.status === 400 && hasExtendedFields) {
    return performInstrumentedFetch({
      method: 'POST',
      url: `${baseUrl}/api/v1/auth/refresh`,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
      hasAuthToken: false,
      timeoutMs: DEFAULT_TIMEOUT_MS,
    });
  }

  return res;
}

async function refreshAccessTokenDetailed(): Promise<RefreshAttemptResult> {
  if (refreshPromise) return refreshPromise;

  if (tokenBridge.refreshAuthToken) {
    refreshPromise = (async (): Promise<RefreshAttemptResult> => {
      try {
        const nextToken = await tokenBridge.refreshAuthToken!();
        if (!nextToken) {
          await tokenBridge.onAuthInvalidated();
          return { status: 'invalidated', accessToken: null };
        }
        return { status: 'ok', accessToken: nextToken };
      } catch (err) {
        return {
          status: 'transient_error',
          accessToken: null,
          error: err instanceof ApiError ? err : undefined,
        };
      } finally {
        refreshPromise = null;
      }
    })();
    return refreshPromise;
  }

  const refreshToken = tokenBridge.getRefreshToken();
  if (!refreshToken) {
    return { status: 'no_token', accessToken: null };
  }

  refreshPromise = (async (): Promise<RefreshAttemptResult> => {
    try {
      const baseUrl = getValidatedBaseUrlForRequest('POST', '/api/v1/auth/refresh');
      const deviceInfo = tokenBridge.getDeviceInfo?.() ?? null;
      const res = await postRefreshRequest(baseUrl, refreshToken, deviceInfo);

      if (!res.ok) {
        const err = buildErrorFromResponse(res.status, res.headers, res.rawText);
        if (res.status === 401 || res.status === 403) {
          await tokenBridge.onAuthInvalidated();
          return { status: 'invalidated', accessToken: null, error: err };
        }
        // Preserve refreshToken intact on 5xx, 429, and transient backend outages
        return { status: 'transient_error', accessToken: null, error: err };
      }

      const data = JSON.parse(res.rawText) as {
        accessToken: string;
        refreshToken: string;
        expiresInSeconds?: number;
        sessionId?: string;
      };
      await tokenBridge.onTokensRefreshed(data);
      return {
        status: 'ok',
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        expiresInSeconds: data.expiresInSeconds,
        sessionId: data.sessionId,
      };
    } catch (err) {
      // Preserve refreshToken intact on network/timeout errors
      return {
        status: 'transient_error',
        accessToken: null,
        error: err instanceof ApiError ? err : undefined,
      };
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

async function refreshAccessToken(): Promise<string | null> {
  const outcome = await refreshAccessTokenDetailed();
  return outcome.accessToken;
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

  const authLoopSkip = isAuthLifecyclePath(path);
  let initialToken = auth
    ? ((await tokenBridge.getFreshAccessToken?.()) ?? tokenBridge.getAccessToken())
    : null;

  // Proactively refresh Tweo JWT before expiry or when memory access token is cleared
  if (
    auth &&
    !authLoopSkip &&
    !tokenBridge.refreshAuthToken &&
    tokenBridge.getRefreshToken() &&
    (!initialToken || isAccessTokenExpiringSoon(initialToken, 60))
  ) {
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      initialToken = refreshed;
    }
  }

  let res = await performInstrumentedFetch({
    method,
    url,
    headers: makeHeaders(initialToken),
    body: requestBody,
    hasAuthToken: Boolean((auth && initialToken) || customHeaders?.Authorization),
    timeoutMs,
  });

  if (res.status === 401 && auth && !authLoopSkip) {
    const hasRefreshMechanism = Boolean(tokenBridge.refreshAuthToken || tokenBridge.getRefreshToken());
    if (hasRefreshMechanism) {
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
    } else {
      await tokenBridge.onAuthInvalidated();
    }
  }

  if (!res.ok) {
    throw buildErrorFromResponse(res.status, res.headers, res.rawText);
  }

  if (res.status === 204 || !res.rawText.trim()) {
    return undefined as T;
  }

  const parsed = JSON.parse(res.rawText) as { success?: unknown; data?: T } | T;
  if (
    parsed &&
    typeof parsed === 'object' &&
    'success' in parsed &&
    parsed.success === true &&
    'data' in parsed &&
    parsed.data !== undefined
  ) {
    return parsed.data;
  }
  return parsed as T;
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

export interface AuthDeviceMetadataPayload {
  deviceLabel?: string;
  deviceId?: string;
  deviceName?: string;
  platform?: 'android' | 'ios' | 'web' | 'unknown';
  installId?: string;
}

function hasExtendedAuthDeviceFields(deviceInfo?: AuthDeviceMetadataPayload): boolean {
  return Boolean(
    deviceInfo &&
      (deviceInfo.deviceId !== undefined ||
        deviceInfo.deviceName !== undefined ||
        deviceInfo.platform !== undefined ||
        deviceInfo.installId !== undefined),
  );
}

async function sendFirebaseSessionExchange(
  path: '/api/v1/auth/session' | '/api/v1/auth/firebase',
  idToken: string,
  deviceInfo?: AuthDeviceMetadataPayload,
): Promise<AuthTokens> {
  const sendToPath = (targetPath: string, body: AuthDeviceMetadataPayload) =>
    apiRequest<AuthTokens>(targetPath, {
      method: 'POST',
      headers: { Authorization: `Bearer ${idToken}` },
      body,
      auth: false,
    });

  const legacyBody: AuthDeviceMetadataPayload = deviceInfo?.deviceLabel
    ? { deviceLabel: deviceInfo.deviceLabel }
    : {};

  let activePath: '/api/v1/auth/session' | '/api/v1/auth/firebase' = path;
  let activeBody: AuthDeviceMetadataPayload = deviceInfo ?? {};

  while (true) {
    try {
      return await sendToPath(activePath, activeBody);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;

      // Fall back to /api/v1/auth/firebase when backend deployment lacks /api/v1/auth/session.
      if (error.status === 404 && activePath === '/api/v1/auth/session') {
        activePath = '/api/v1/auth/firebase';
        continue;
      }

      // Strip extended device metadata if an older .strict() schema rejects extra keys.
      if (
        error.status === 400 &&
        error.code === 'VALIDATION_ERROR' &&
        hasExtendedAuthDeviceFields(activeBody)
      ) {
        activeBody = legacyBody;
        continue;
      }

      throw error;
    }
  }
}

export const api = {
  // Authentication (Firebase ID token exchanged for Tweo 15m JWT + opaque rotating refresh session)
  createFirebaseSession: (idToken: string, deviceInfo?: AuthDeviceMetadataPayload) =>
    sendFirebaseSessionExchange('/api/v1/auth/session', idToken, deviceInfo),

  verifyFirebaseToken: (idToken: string, deviceInfo?: string | AuthDeviceMetadataPayload) => {
    const normalizedInfo =
      typeof deviceInfo === 'string' ? { deviceLabel: deviceInfo } : deviceInfo;
    return sendFirebaseSessionExchange('/api/v1/auth/firebase', idToken, normalizedInfo);
  },

  refreshSession: async (
    refreshToken: string,
    deviceInfo?: Pick<AuthDeviceMetadataPayload, 'deviceId' | 'deviceName' | 'platform'>,
  ) => {
    try {
      return await apiRequest<{
        accessToken: string;
        refreshToken: string;
        expiresInSeconds?: number;
        sessionId?: string;
      }>('/api/v1/auth/refresh', {
        method: 'POST',
        body: { refreshToken, ...(deviceInfo ?? {}) },
        auth: false,
      });
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status === 400 &&
        error.code === 'VALIDATION_ERROR' &&
        hasExtendedAuthDeviceFields(deviceInfo)
      ) {
        return apiRequest<{
          accessToken: string;
          refreshToken: string;
          expiresInSeconds?: number;
          sessionId?: string;
        }>('/api/v1/auth/refresh', {
          method: 'POST',
          body: { refreshToken },
          auth: false,
        });
      }
      throw error;
    }
  },

  logout: (refreshToken: string | null) =>
    apiRequest<void>('/api/v1/auth/logout', {
      method: 'POST',
      body: refreshToken ? { refreshToken } : {},
    }),

  logoutAll: async () => {
    try {
      return await apiRequest<{ revokedCount: number }>('/api/v1/auth/logout-all', {
        method: 'POST',
        body: {},
      });
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        return apiRequest<{ revokedCount: number }>('/api/v1/auth/sessions/revoke-all', {
          method: 'POST',
          body: {},
        });
      }
      throw error;
    }
  },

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
      spaceRole?: SpaceRole | null;
      canPublishAudio?: boolean;
      expiresInSeconds?: number;
      expiresAt?: string;
    }>(`/api/v1/rooms/${encodeURIComponent(roomId)}/token`, { method: 'POST', body: {} }),

  reconnectRoom: (roomId: string) =>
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
    }>(`/api/v1/rooms/${encodeURIComponent(roomId)}/reconnect`, {
      method: 'POST',
      body: {},
    }),

  getRoomSnapshot: (roomId: string) =>
    apiRequest<RoomSnapshotResponse>(`/api/v1/rooms/${encodeURIComponent(roomId)}/snapshot`),

  sendRoomHeartbeat: (
    roomId: string,
    payload: { connectionId: string; deviceLabel?: string; isTyping?: boolean },
  ) =>
    apiRequest<RoomHeartbeatResponse>(
      `/api/v1/rooms/${encodeURIComponent(roomId)}/heartbeat`,
      { method: 'POST', body: payload },
    ),

  disconnectRoomPresence: (roomId: string, connectionId: string) =>
    apiRequest<{ removed: boolean; remainingConnectionsForUser: number }>(
      `/api/v1/rooms/${encodeURIComponent(roomId)}/presence/disconnect`,
      { method: 'POST', body: { connectionId } },
    ),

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

  // Gifts & Diamond Wallet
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

  listWalletPackages: () =>
    apiRequest<{ packages: DiamondPackage[] }>('/api/v1/wallet/packages'),

  verifyWalletPurchase: (input: { productId: string; purchaseToken: string }) =>
    apiRequest<{ status: string; wallet?: WalletSummary; idempotentReplay?: boolean; reversed?: boolean }>(
      '/api/v1/wallet/purchases/verify', { method: 'POST', body: input },
    ),

  listWalletGiftHistory: (options?: { cursor?: string | null; limit?: number }) => {
    const qs = new URLSearchParams();
    if (options?.cursor) qs.set('cursor', options.cursor);
    if (typeof options?.limit === 'number') qs.set('limit', String(options.limit));
    const suffix = qs.toString();
    return apiRequest<{ sent: GiftHistoryItem[]; received: GiftHistoryItem[]; sentNextCursor: string | null; receivedNextCursor: string | null }>(
      `/api/v1/wallet/gifts/history${suffix ? `?${suffix}` : ''}`,
    );
  },

  listWalletRewardTasks: () => apiRequest<{ tasks: RewardTask[] }>('/api/v1/wallet/rewards/tasks'),

  claimWalletReward: (input: { taskCode: string; idempotencyKey: string }) =>
    apiRequest<{ claimId: string; idempotentReplay: boolean; wallet: WalletSummary }>(
      '/api/v1/wallet/rewards/claim', { method: 'POST', body: input },
    ),

  listWalletRewardHistory: (limit = 30) =>
    apiRequest<{ rewards: Array<{ id: string; taskCode: string; title: string; category: string; rewardDiamonds: number; createdAt: string }> }>(
      `/api/v1/wallet/rewards/history?limit=${limit}`,
    ),

  listWalletTransactions: (
    filter?: 'all' | WalletTransaction['entryType'],
    options?: { cursor?: string | null; limit?: number },
  ) => {
    const qs = new URLSearchParams();
    if (filter && filter !== 'all') qs.set('type', filter);
    if (options?.cursor) qs.set('cursor', options.cursor);
    if (typeof options?.limit === 'number') qs.set('limit', String(options.limit));
    const suffix = qs.toString();
    return apiRequest<{
      transactions: WalletTransaction[];
      wallet: WalletSummary;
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

  listInvitations: () =>
    apiRequest<{
      invitations: RoomInvitationItem[];
      spaceInvitations?: SpaceInvitationItem[];
    }>('/api/v1/invitations'),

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
    targetType: 'user' | 'room' | 'space' | 'session' | 'room_message' | 'dm_message';
    targetId: string;
    reason: string;
    details?: string;
    alsoBlockUser?: boolean;
  }) => apiRequest<{ reportId: string }>('/api/v1/reports', { method: 'POST', body: input }),

  // --- Room 2.0 Discovery, Permanent Spaces, Families & Ephemeral Voice Sessions ---
  listDiscoveryPeople: (params: {
    tab?: DiscoveryPeopleTab;
    cursor?: string | null;
    limit?: number;
  } = {}) => {
    const q = new URLSearchParams();
    if (params.tab) q.set('tab', params.tab);
    if (params.cursor) q.set('cursor', params.cursor);
    if (typeof params.limit === 'number') q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest<{ people: DiscoveryPersonItem[]; nextCursor: string | null }>(
      `/api/v1/discovery/people${qs ? `?${qs}` : ''}`,
    );
  },

  listDiscoverySpaces: (params: {
    feed?: 'spaces' | 'trending' | 'recommended';
    category?: SpaceCategory | 'all';
    spaceType?: SpaceType | 'ALL';
    q?: string;
    hasActiveSession?: boolean;
    cursor?: string | null;
    limit?: number;
  } = {}) => {
    const q = new URLSearchParams();
    if (params.category && params.category !== 'all') q.set('category', params.category);
    if (params.spaceType) q.set('spaceType', params.spaceType);
    if (params.q?.trim()) q.set('q', params.q.trim());
    if (params.hasActiveSession) q.set('hasActiveSession', 'true');
    if (params.cursor) q.set('cursor', params.cursor);
    if (typeof params.limit === 'number') q.set('limit', String(params.limit));
    const endpoint =
      params.feed === 'trending'
        ? '/api/v1/discovery/trending'
        : params.feed === 'recommended'
          ? '/api/v1/discovery/recommended'
          : '/api/v1/discovery/spaces';
    const qs = q.toString();
    return apiRequest<{ spaces: SpaceSummary[]; nextCursor: string | null }>(
      `${endpoint}${qs ? `?${qs}` : ''}`,
    );
  },

  listMySpaces: (params: { cursor?: string | null; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.cursor) q.set('cursor', params.cursor);
    if (typeof params.limit === 'number') q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest<{ spaces: SpaceSummary[]; nextCursor: string | null }>(
      `/api/v1/users/me/spaces${qs ? `?${qs}` : ''}`,
    );
  },

  listMySpaceInvitations: () =>
    apiRequest<{ invitations: SpaceInvitationItem[] }>('/api/v1/users/me/invitations'),

  listMyActiveSessions: (params: { cursor?: string | null; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.cursor) q.set('cursor', params.cursor);
    if (typeof params.limit === 'number') q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest<{ sessions: UserHistorySessionItem[]; nextCursor: string | null }>(
      `/api/v1/users/me/active-sessions${qs ? `?${qs}` : ''}`,
    );
  },

  listMyRoomHistory: (params: { cursor?: string | null; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.cursor) q.set('cursor', params.cursor);
    if (typeof params.limit === 'number') q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest<{ sessions: UserHistorySessionItem[]; nextCursor: string | null }>(
      `/api/v1/users/me/room-history${qs ? `?${qs}` : ''}`,
    );
  },

  createSpace: (input: {
    name: string;
    description?: string | null;
    category?: SpaceCategory;
    language?: string | null;
    coverImageId?: CoverImageId | null;
    spaceType?: SpaceType;
    visibility?: SpaceVisibility;
    defaultHostLeavePolicy?: HostLeavePolicy;
    settings?: {
      joinPolicy?: SpaceJoinPolicy;
      discoverable?: boolean;
      allowGuestSessionJoin?: boolean;
      emptySessionGraceSeconds?: number;
    };
    idempotencyKey?: string;
  }) => apiRequest<{ space: SpaceDetail }>('/api/v1/spaces', { method: 'POST', body: input }),

  getSpace: (spaceId: string) =>
    apiRequest<{ space: SpaceDetail }>(`/api/v1/spaces/${encodeURIComponent(spaceId)}`),

  updateSpace: (
    spaceId: string,
    input: {
      name?: string;
      description?: string | null;
      category?: SpaceCategory;
      language?: string | null;
      coverImageId?: CoverImageId | null;
      visibility?: SpaceVisibility;
      defaultHostLeavePolicy?: HostLeavePolicy;
      settings?: {
        joinPolicy?: SpaceJoinPolicy;
        discoverable?: boolean;
        allowGuestSessionJoin?: boolean;
        emptySessionGraceSeconds?: number;
      };
    },
  ) =>
    apiRequest<{ space: SpaceDetail }>(`/api/v1/spaces/${encodeURIComponent(spaceId)}`, {
      method: 'PATCH',
      body: input,
    }),

  archiveSpace: (spaceId: string) =>
    apiRequest<{ spaceId: string; status: string }>(
      `/api/v1/spaces/${encodeURIComponent(spaceId)}`,
      { method: 'DELETE' },
    ),

  joinSpace: (spaceId: string, invitationToken?: string) =>
    apiRequest<{ space: SpaceDetail }>(`/api/v1/spaces/${encodeURIComponent(spaceId)}/join`, {
      method: 'POST',
      body: invitationToken ? { invitationToken } : {},
    }),

  followSpace: (spaceId: string) =>
    apiRequest<{ spaceId: string; followerCount: number; isFollowing: boolean; activeSessionId: string | null }>(
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/follow`,
      { method: 'POST', body: {} },
    ),

  unfollowSpace: (spaceId: string) =>
    apiRequest<{ spaceId: string; followerCount: number; isFollowing: boolean; activeSessionId: string | null }>(
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/follow`,
      { method: 'DELETE' },
    ),

  listSpaceFollowers: (
    spaceId: string,
    params: { cursor?: string | null; limit?: number } = {},
  ) => {
    const q = new URLSearchParams();
    if (params.cursor) q.set('cursor', params.cursor);
    if (typeof params.limit === 'number') q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest<{ followers: SpaceFollowerItem[]; nextCursor: string | null }>(
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/followers${qs ? `?${qs}` : ''}`,
    );
  },

  leaveSpace: (spaceId: string) =>
    apiRequest<{ spaceId: string; left: boolean }>(
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/leave`,
      { method: 'POST', body: {} },
    ),

  listSpaceMembers: (
    spaceId: string,
    params: { role?: SpaceRole; cursor?: string | null; limit?: number } = {},
  ) => {
    const q = new URLSearchParams();
    if (params.role) q.set('role', params.role);
    if (params.cursor) q.set('cursor', params.cursor);
    if (typeof params.limit === 'number') q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest<{ members: SpaceMemberItem[]; nextCursor: string | null }>(
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/members${qs ? `?${qs}` : ''}`,
    );
  },

  changeSpaceMemberRole: (
    spaceId: string,
    userId: string,
    role: Exclude<SpaceRole, 'OWNER'>,
  ) =>
    apiRequest<{ spaceId: string; userId: string; role: SpaceRole }>(
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/members/${encodeURIComponent(userId)}/role`,
      { method: 'PATCH', body: { role } },
    ),

  removeSpaceMember: (
    spaceId: string,
    userId: string,
    options?: { ban?: boolean; permanentBlock?: boolean; reason?: string },
  ) => {
    const q = new URLSearchParams();
    if (typeof options?.permanentBlock === 'boolean') {
      q.set('permanent', options.permanentBlock ? 'true' : 'false');
    } else if (typeof options?.ban === 'boolean') {
      q.set('ban', options.ban ? 'true' : 'false');
    }
    if (options?.reason) q.set('reason', options.reason);
    const qs = q.toString();
    return apiRequest<{
      spaceId?: string;
      removedUserId: string;
      banType?: 'PERMANENT' | 'TEMPORARY_24H';
      banExpiresAt?: string | null;
    }>(
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/members/${encodeURIComponent(userId)}${qs ? `?${qs}` : ''}`,
      {
        method: 'DELETE',
        body: {
          ...(typeof options?.permanentBlock === 'boolean'
            ? { permanentBlock: options.permanentBlock }
            : {}),
          ...(typeof options?.ban === 'boolean' ? { ban: options.ban } : {}),
          ...(options?.reason ? { reason: options.reason } : {}),
        },
      },
    );
  },

  listSpaceBans: (spaceId: string) =>
    apiRequest<{ bannedMembers: SpaceBannedMemberItem[] }>(
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/bans`,
    ),

  unbanSpaceMember: (spaceId: string, userId: string) =>
    apiRequest<{ unbannedUserId: string; spaceVersion: number }>(
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/bans/${encodeURIComponent(userId)}`,
      { method: 'DELETE' },
    ),

  transferSpaceOwnership: (spaceId: string, targetUserId: string) =>
    apiRequest<{ space: SpaceDetail }>(
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/transfer-ownership`,
      { method: 'POST', body: { targetUserId } },
    ),

  listSpaceActivity: (spaceId: string, params: { cursor?: string | null; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.cursor) q.set('cursor', params.cursor);
    if (typeof params.limit === 'number') q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest<{ events: SpaceActivityEvent[]; nextCursor: string | null }>(
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/activity${qs ? `?${qs}` : ''}`,
    );
  },

  createSpaceInvitation: (
    spaceId: string,
    input: {
      targetUserId?: string;
      proposedRole?: Exclude<SpaceRole, 'OWNER'>;
      message?: string;
      maxUses?: number;
      expiresInMinutes?: number;
    } = {},
  ) =>
    apiRequest<{ invitation: SpaceInvitationItem; invitationToken?: string }>(
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/invitations`,
      { method: 'POST', body: input },
    ),

  listSpaceInvitations: (spaceId: string) =>
    apiRequest<{ invitations: SpaceInvitationItem[] }>(
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/invitations`,
    ),

  acceptSpaceInvitation: (invitationId: string) =>
    apiRequest<{ spaceId: string; invitationId: string; role: SpaceRole }>(
      `/api/v1/invitations/${encodeURIComponent(invitationId)}/accept`,
      { method: 'POST', body: {} },
    ),

  rejectSpaceInvitation: (invitationId: string) =>
    apiRequest<{ invitationId: string; rejected: boolean }>(
      `/api/v1/invitations/${encodeURIComponent(invitationId)}/reject`,
      { method: 'POST', body: {} },
    ),

  deleteSpaceInvitation: (invitationId: string) =>
    apiRequest<{ invitationId: string; revoked: boolean }>(
      `/api/v1/invitations/${encodeURIComponent(invitationId)}`,
      { method: 'DELETE' },
    ),

  createSpaceJoinRequest: (spaceId: string, message?: string) =>
    apiRequest<{ joinRequest: SpaceJoinRequestItem }>(
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/join-requests`,
      { method: 'POST', body: message ? { message } : {} },
    ),

  listSpaceJoinRequests: (spaceId: string) =>
    apiRequest<{ requests: SpaceJoinRequestItem[] }>(
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/join-requests`,
    ),

  approveSpaceJoinRequest: (requestId: string) =>
    apiRequest<{ requestId: string; spaceId: string; userId: string }>(
      `/api/v1/join-requests/${encodeURIComponent(requestId)}/approve`,
      { method: 'POST', body: {} },
    ),

  rejectSpaceJoinRequest: (requestId: string, reason?: string) =>
    apiRequest<{ requestId: string; rejected: boolean }>(
      `/api/v1/join-requests/${encodeURIComponent(requestId)}/reject`,
      { method: 'POST', body: reason ? { reason } : {} },
    ),

  // Voice Sessions inside Spaces
  startSpaceSession: (
    spaceId: string,
    input: {
      title?: string;
      hostLeavePolicy?: HostLeavePolicy;
      idempotencyKey?: string;
    } = {},
  ) =>
    apiRequest<{ session: VoiceSessionDetail }>(
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/sessions`,
      { method: 'POST', body: input },
    ),

  listSpaceSessions: (spaceId: string, params: { cursor?: string | null; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.cursor) q.set('cursor', params.cursor);
    if (typeof params.limit === 'number') q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest<{ sessions: VoiceSessionSummary[]; nextCursor: string | null }>(
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/sessions${qs ? `?${qs}` : ''}`,
    );
  },

  getSpaceActiveSession: (spaceId: string) =>
    apiRequest<{ session: VoiceSessionDetail | null }>(
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/sessions/active`,
    ),

  getSession: (sessionId: string) =>
    apiRequest<{ session: VoiceSessionDetail }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}`,
    ),

  joinSession: (
    sessionId: string,
    input: { connectionId?: string; deviceLabel?: string; idempotencyKey?: string } = {},
  ) =>
    apiRequest<{
      session: VoiceSessionDetail;
      rtcToken: string;
      token: string;
      rtcUrl: string;
      livekitUrl: string;
      participantId: string;
      participantIdentity: string;
      livekitRoomName: string;
      sessionId: string;
      spaceId: string;
      role: VoiceSessionRole;
      managementRole?: SessionManagementRole;
      stagePosition?: SessionStagePosition;
      spaceRole?: SpaceRole | null;
      canPublishAudio?: boolean;
      coHostPermissions?: CoHostPermissions;
      permissions: string[];
      expiresInSeconds: number;
      expiresAt: string;
    }>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/join`, {
      method: 'POST',
      body: input,
    }),

  leaveSession: (sessionId: string, connectionId?: string) =>
    apiRequest<{
      sessionId: string;
      spaceId: string;
      sessionEnded: boolean;
      emptyTransitioned: boolean;
      newHostUserId: string | null;
      participantCount: number;
    }>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/leave`, {
      method: 'POST',
      body: connectionId ? { connectionId } : {},
    }),

  endSession: (sessionId: string) =>
    apiRequest<{ session: VoiceSessionSummary }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/end`,
      { method: 'POST', body: {} },
    ),

  refreshSessionToken: (sessionId: string) =>
    apiRequest<{
      rtcToken: string;
      token: string;
      rtcUrl: string;
      livekitUrl: string;
      participantId: string;
      participantIdentity: string;
      livekitRoomName: string;
      sessionId: string;
      spaceId: string;
      role: VoiceSessionRole;
      managementRole?: SessionManagementRole;
      stagePosition?: SessionStagePosition;
      spaceRole?: SpaceRole | null;
      canPublishAudio?: boolean;
      coHostPermissions?: CoHostPermissions;
      permissions: string[];
      expiresInSeconds: number;
      expiresAt: string;
    }>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/token`, { method: 'POST', body: {} }),

  changeSessionParticipantRole: (
    sessionId: string,
    userId: string,
    role: VoiceSessionRole,
  ) =>
    apiRequest<{
      sessionId: string;
      spaceId: string;
      userId: string;
      previousRole: VoiceSessionRole;
      role: VoiceSessionRole;
      seatNumber: number | null;
      version: number;
    }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/participants/${encodeURIComponent(userId)}/role`,
      { method: 'PATCH', body: { role } },
    ),

  muteSessionParticipant: (sessionId: string, userId: string) =>
    apiRequest<{ sessionId: string; userId: string; isMuted: boolean }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/participants/${encodeURIComponent(userId)}/mute`,
      { method: 'POST', body: {} },
    ),

  unmuteSessionParticipant: (sessionId: string, userId: string) =>
    apiRequest<{ sessionId: string; userId: string; isMuted: boolean }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/participants/${encodeURIComponent(userId)}/unmute`,
      { method: 'POST', body: {} },
    ),

  removeSessionParticipant: (sessionId: string, userId: string, reason?: string) =>
    apiRequest<{ sessionId: string; removedUserId: string; participantCount: number }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/participants/${encodeURIComponent(userId)}/remove`,
      { method: 'POST', body: reason ? { reason } : {} },
    ),

  transferSessionHost: (sessionId: string, targetUserId: string) =>
    apiRequest<{ sessionId: string; userId: string; role: VoiceSessionRole }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/transfer-primary-host`,
      { method: 'POST', body: { targetUserId } },
    ),

  transferPrimaryHost: (sessionId: string, targetUserId: string) =>
    apiRequest<{ sessionId: string; userId: string; role: VoiceSessionRole }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/transfer-primary-host`,
      { method: 'POST', body: { targetUserId } },
    ),

  assignSessionCoHost: (
    sessionId: string,
    userId: string,
    permissions?: Partial<CoHostPermissions>,
  ) =>
    apiRequest<{
      sessionId: string;
      userId: string;
      role: VoiceSessionRole;
      managementRole?: SessionManagementRole;
      stagePosition?: SessionStagePosition;
      coHostPermissions?: CoHostPermissions;
    }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/hosts`,
      {
        method: 'POST',
        body: permissions ? { userId, permissions } : { userId },
      },
    ),

  updateCoHostPermissions: (sessionId: string, userId: string, canClearChat: boolean) =>
    apiRequest<{
      sessionId: string;
      spaceId: string;
      userId: string;
      coHostPermissions: CoHostPermissions;
      version: number;
    }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/hosts/${encodeURIComponent(userId)}/permissions`,
      { method: 'PATCH', body: { canClearChat } },
    ),

  removeSessionCoHost: (sessionId: string, userId: string) =>
    apiRequest<{
      sessionId: string;
      userId: string;
      role: VoiceSessionRole;
      managementRole?: SessionManagementRole;
      stagePosition?: SessionStagePosition;
    }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/hosts/${encodeURIComponent(userId)}`,
      { method: 'DELETE' },
    ),

  sendSessionHeartbeat: (
    sessionId: string,
    input: { connectionId?: string; isBackgrounded?: boolean } = {},
  ) =>
    apiRequest<{
      spaceId: string;
      role: VoiceSessionRole;
      isMuted: boolean;
      isBackgrounded: boolean;
      activeMicXpAwarded: number;
      listenerMilestoneXpAwarded: number;
    }>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/heartbeat`, {
      method: 'POST',
      body: input,
    }),

  setSessionBackgroundState: (
    sessionId: string,
    input: { isBackgrounded: boolean; connectionId?: string },
  ) =>
    apiRequest<{
      spaceId: string;
      role: VoiceSessionRole;
      isMuted: boolean;
      isBackgrounded: boolean;
      activeMicXpAwarded: number;
      listenerMilestoneXpAwarded: number;
    }>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/presence/state`, {
      method: 'POST',
      body: input,
    }),

  promoteSessionParticipant: (sessionId: string, userId: string) =>
    apiRequest<{
      sessionId: string;
      userId: string;
      role: VoiceSessionRole;
      managementRole?: SessionManagementRole;
      stagePosition?: SessionStagePosition;
      seatNumber: number | null;
    }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/participants/${encodeURIComponent(userId)}/promote`,
      { method: 'POST', body: {} },
    ),

  demoteSessionParticipant: (sessionId: string, userId: string) =>
    apiRequest<{
      sessionId: string;
      userId: string;
      role: VoiceSessionRole;
      managementRole?: SessionManagementRole;
      stagePosition?: SessionStagePosition;
    }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/participants/${encodeURIComponent(userId)}/demote`,
      { method: 'POST', body: {} },
    ),

  getSessionSeats: (sessionId: string) =>
    apiRequest<SessionSeatsSnapshotResponse>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/seats`,
    ),

  claimSessionSeat: (sessionId: string, seatId: string) =>
    apiRequest<SessionSeatMutationResponse>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/seats/${encodeURIComponent(seatId)}/claim`,
      { method: 'POST', body: {} },
    ),

  switchSessionSeat: (sessionId: string, seatId: string) =>
    apiRequest<SessionSeatMutationResponse>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/seats/${encodeURIComponent(seatId)}/switch`,
      { method: 'POST', body: {} },
    ),

  leaveSessionSeat: (sessionId: string) =>
    apiRequest<SessionSeatMutationResponse>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/seats/me`,
      { method: 'DELETE' },
    ),

  removeSessionSeatOccupant: (sessionId: string, seatId: string) =>
    apiRequest<SessionSeatMutationResponse>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/seats/${encodeURIComponent(seatId)}/remove`,
      { method: 'POST', body: {} },
    ),

  setSessionStagePosition: (
    sessionId: string,
    userId: string,
    stagePosition: SessionStagePosition,
  ) =>
    apiRequest<{
      sessionId: string;
      userId: string;
      role: VoiceSessionRole;
      managementRole?: SessionManagementRole;
      stagePosition?: SessionStagePosition;
      seatNumber: number | null;
    }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/participants/${encodeURIComponent(userId)}/stage`,
      { method: 'PATCH', body: { stagePosition } },
    ),

  requestSessionSpeaker: (sessionId: string) =>
    apiRequest<{ request: SessionSpeakerRequestItem }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/speaker-requests`,
      { method: 'POST', body: {} },
    ),

  listSessionSpeakerRequests: (sessionId: string) =>
    apiRequest<{ requests: SessionSpeakerRequestItem[] }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/speaker-requests`,
    ),

  approveSessionSpeakerRequest: (sessionId: string, requestId: string) =>
    apiRequest<{ sessionId: string; requestId: string; userId: string; approved: boolean; seatNumber: number | null }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/speaker-requests/${encodeURIComponent(requestId)}/approve`,
      { method: 'POST', body: {} },
    ),

  rejectSessionSpeakerRequest: (sessionId: string, requestId: string) =>
    apiRequest<{ sessionId: string; requestId: string; userId: string; approved: boolean }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/speaker-requests/${encodeURIComponent(requestId)}/reject`,
      { method: 'POST', body: {} },
    ),

  listSessionMessages: (
    sessionId: string,
    params: { cursor?: string | null; limit?: number } = {},
  ) => {
    const q = new URLSearchParams();
    if (params.cursor) q.set('cursor', params.cursor);
    if (typeof params.limit === 'number') q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest<{
      messages: RoomChatMessage[];
      nextCursor: string | null;
      chatClearVersion?: number;
      chatClearedAt?: string | null;
    }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/messages${qs ? `?${qs}` : ''}`,
    );
  },

  clearSessionChat: (sessionId: string) =>
    apiRequest<{
      sessionId: string;
      spaceId: string;
      clearVersion: number;
      clearedAt: string;
      clearedByUserId: string;
      clearedCount: number;
    }>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/messages/clear`, {
      method: 'POST',
      body: {},
    }),

  sendSessionMessage: (sessionId: string, body: string, idempotencyKey?: string) =>
    apiRequest<{ message: RoomChatMessage }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/messages`,
      {
        method: 'POST',
        body: idempotencyKey ? { body, idempotencyKey } : { body },
      },
    ),

  deleteSessionMessage: (sessionId: string, messageId: string) =>
    apiRequest<{ spaceId: string; messageId: string }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}`,
      { method: 'DELETE' },
    ),

  listSessionGiftRecipients: (sessionId: string) =>
    apiRequest<{ recipients: SessionGiftRecipientItem[] }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/gift-recipients`,
    ),

  listSessionGiftFeed: (sessionId: string, cursor?: string) =>
    apiRequest<{ gifts: RoomGiftFeedItem[]; nextCursor: string | null }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/gifts${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
    ),

  sendSessionGift: (
    sessionId: string,
    input: {
      recipientUserId: string;
      giftId: string;
      quantity: number;
      idempotencyKey: string;
      paymentSource?: 'diamonds' | 'inventory';
    },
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
    }>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/gifts`, {
      method: 'POST',
      body: input,
    }),

  // Unified Live Discovery, Home Discovery & Rankings
  listLiveRooms: (
    params: {
      activityType?: 'all' | 'voice' | 'game' | 'music' | 'chill' | 'community';
      category?: string;
      q?: string;
      cursor?: string | null;
      limit?: number;
    } = {},
  ) => {
    const q = new URLSearchParams();
    if (params.activityType && params.activityType !== 'all') q.set('activityType', params.activityType);
    if (params.category && params.category !== 'all') q.set('category', params.category);
    if (params.q?.trim()) q.set('q', params.q.trim());
    if (params.cursor) q.set('cursor', params.cursor);
    if (typeof params.limit === 'number') q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest<{ rooms: UnifiedLiveRoomItem[]; nextCursor: string | null }>(
      `/api/v1/rooms/live${qs ? `?${qs}` : ''}`,
    );
  },

  getSpaceLevel: (spaceId: string) =>
    apiRequest<SpaceLevelProgression>(`/api/v1/spaces/${encodeURIComponent(spaceId)}/level`),

  getSpaceXpHistory: (spaceId: string, limit = 25) =>
    apiRequest<{ events: SpaceXpEventItem[] }>(
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/xp-history?limit=${limit}`,
    ),

  getMyXp: (limit = 25) =>
    apiRequest<ProfileXpSummary>(`/api/v1/users/me/xp?limit=${limit}`),

  getHomeFeed: () => apiRequest<HomeFeedResponse>('/api/v1/home/feed'),

  listPopularDiscovery: (params: { category?: string; q?: string; hasActiveSession?: boolean; cursor?: string | null; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.category && params.category !== 'all') q.set('category', params.category);
    if (params.q) q.set('q', params.q);
    if (params.hasActiveSession) q.set('hasActiveSession', 'true');
    if (params.cursor) q.set('cursor', params.cursor);
    if (typeof params.limit === 'number') q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest<{ spaces: SpaceSummary[]; nextCursor: string | null }>(
      `/api/v1/discovery/popular${qs ? `?${qs}` : ''}`,
    );
  },

  listFriendsActiveRooms: (params: { cursor?: string | null; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.cursor) q.set('cursor', params.cursor);
    if (typeof params.limit === 'number') q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest<{ rooms: FriendsActiveRoomItem[]; nextCursor: string | null }>(
      `/api/v1/discovery/friends-rooms${qs ? `?${qs}` : ''}`,
    );
  },

  listRecentActiveRooms: (params: { cursor?: string | null; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.cursor) q.set('cursor', params.cursor);
    if (typeof params.limit === 'number') q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest<{ spaces: SpaceSummary[]; nextCursor: string | null }>(
      `/api/v1/discovery/recent-rooms${qs ? `?${qs}` : ''}`,
    );
  },

  listUserRankings: (period: RankingPeriod = 'weekly', limit = 25) =>
    apiRequest<{ period: RankingPeriod; rankings: RankedUserItem[] }>(
      `/api/v1/rankings/users?period=${encodeURIComponent(period)}&limit=${limit}`,
    ),

  listRoomRankings: (period: RankingPeriod = 'weekly', limit = 25) =>
    apiRequest<{ period: RankingPeriod; rankings: RankedRoomItem[] }>(
      `/api/v1/rankings/rooms?period=${encodeURIComponent(period)}&limit=${limit}`,
    ),

  // Task Center, Milestones & Speaker Duration Heartbeat
  listTasks: () => apiRequest<TasksOverviewResponse>('/api/v1/tasks'),

  listTasksHistory: (limit = 30) =>
    apiRequest<{ claims: Array<{ id: string; kind: 'daily' | 'milestone'; code: string; title: string; rewardDiamonds: number; rewardGiftQty: number; giftName: string | null; createdAt: string }> }>(
      `/api/v1/tasks/history?limit=${limit}`,
    ),

  claimDailyTask: (code: string, idempotencyKey: string) =>
    apiRequest<TaskClaimResponse>(`/api/v1/tasks/${encodeURIComponent(code)}/claim`, {
      method: 'POST',
      body: { idempotencyKey },
    }),

  claimMilestone: (code: string, idempotencyKey: string) =>
    apiRequest<TaskClaimResponse>(`/api/v1/milestones/${encodeURIComponent(code)}/claim`, {
      method: 'POST',
      body: { idempotencyKey },
    }),

  recordSpeakerHeartbeat: (sessionId: string) =>
    apiRequest<{ countedTotalTodaySeconds: number; deltaSeconds: number; targetSeconds: number }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/speaker-heartbeat`,
      { method: 'POST', body: {} },
    ),

  // Wallet Inventory & Direct/Inventory Gifting
  listWalletGiftInventory: () =>
    apiRequest<{ inventory: UserGiftInventoryItem[] }>('/api/v1/wallet/gifts/inventory'),

  purchaseGiftIntoInventory: (input: { giftId: string; quantity: number; idempotencyKey: string }) =>
    apiRequest<{
      walletTransactionId: string;
      wallet: WalletSummary;
      giftId: string;
      giftName: string;
      quantity: number;
      ownedQuantity: number;
      totalCost: number;
      idempotentReplay: boolean;
    }>('/api/v1/wallet/gifts/purchase', { method: 'POST', body: input }),

  sendWalletGift: (input: {
    recipientUserId: string;
    giftId: string;
    quantity: number;
    idempotencyKey: string;
    contextType?: 'direct' | 'profile';
    paymentSource?: 'diamonds' | 'inventory';
  }) =>
    apiRequest<{
      giftTransactionId: string;
      newBalance: number;
      giftName: string;
      totalCost: number;
      idempotentReplay: boolean;
    }>('/api/v1/wallet/gifts/send', { method: 'POST', body: input }),

  // Close Friends
  listCloseFriends: (params: { cursor?: string | null; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.cursor) q.set('cursor', params.cursor);
    if (typeof params.limit === 'number') q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest<{
      closeFriends: CloseFriendRelationshipItem[];
      levels: CloseFriendLevelInfo[];
      nextCursor: string | null;
    }>(`/api/v1/close-friends${qs ? `?${qs}` : ''}`);
  },

  listCloseFriendLevels: () =>
    apiRequest<{ levels: CloseFriendLevelInfo[] }>('/api/v1/close-friends/levels'),

  getCloseFriendProgress: (userId: string) =>
    apiRequest<CloseFriendRelationshipItem & { levels: CloseFriendLevelInfo[] }>(
      `/api/v1/close-friends/${encodeURIComponent(userId)}`,
    ),

  // One-Way Follows, Moments & Validated Shares
  followUser: (targetUserId: string) =>
    apiRequest<{ following: boolean; alreadyFollowing: boolean }>('/api/v1/follows', {
      method: 'POST',
      body: { targetUserId },
    }),

  unfollowUser: (targetUserId: string) =>
    apiRequest<void>(`/api/v1/follows/${encodeURIComponent(targetUserId)}`, {
      method: 'DELETE',
    }),

  listFollowing: (params: { cursor?: string | null; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.cursor) q.set('cursor', params.cursor);
    if (typeof params.limit === 'number') q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest<{ users: FollowUserSummary[]; nextCursor: string | null }>(
      `/api/v1/follows/following${qs ? `?${qs}` : ''}`,
    );
  },

  listFollowers: (params: { cursor?: string | null; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.cursor) q.set('cursor', params.cursor);
    if (typeof params.limit === 'number') q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest<{ users: FollowUserSummary[]; nextCursor: string | null }>(
      `/api/v1/follows/followers${qs ? `?${qs}` : ''}`,
    );
  },

  listMoments: (params: { feed?: 'all' | 'following' | 'mine'; authorId?: string; cursor?: string | null; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.feed) q.set('feed', params.feed);
    if (params.authorId) q.set('authorId', params.authorId);
    if (params.cursor) q.set('cursor', params.cursor);
    if (typeof params.limit === 'number') q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest<{ moments: MomentPostItem[]; nextCursor: string | null }>(
      `/api/v1/moments${qs ? `?${qs}` : ''}`,
    );
  },

  createMoment: (input: { body: string; category?: string; visibility?: 'PUBLIC' | 'FRIENDS'; spaceId?: string }) =>
    apiRequest<{ moment: MomentPostItem }>('/api/v1/moments', { method: 'POST', body: input }),

  likeMoment: (momentId: string) =>
    apiRequest<{ liked: boolean; likesCount: number }>(`/api/v1/moments/${encodeURIComponent(momentId)}/like`, {
      method: 'POST',
      body: {},
    }),

  unlikeMoment: (momentId: string) =>
    apiRequest<{ liked: boolean; likesCount: number }>(`/api/v1/moments/${encodeURIComponent(momentId)}/like`, {
      method: 'DELETE',
    }),

  recordShareAction: (input: {
    targetType: 'space' | 'session' | 'game' | 'profile' | 'app';
    targetId?: string;
    recipientUserId?: string;
    channel?: string;
    idempotencyKey: string;
  }) =>
    apiRequest<{ shareId: string; idempotentReplay: boolean }>('/api/v1/social/shares', {
      method: 'POST',
      body: input,
    }),

  // Room Backgrounds
  listBackgrounds: () =>
    apiRequest<{ backgrounds: RoomBackgroundCatalogItem[] }>('/api/v1/backgrounds'),

  listMyBackgrounds: () =>
    apiRequest<{ backgrounds: RoomBackgroundCatalogItem[] }>('/api/v1/backgrounds/mine'),

  purchaseBackground: (backgroundCode: string, idempotencyKey: string) =>
    apiRequest<{
      background: RoomBackgroundCatalogItem;
      wallet: WalletSummary;
      idempotentReplay: boolean;
    }>('/api/v1/backgrounds/purchase', {
      method: 'POST',
      body: { backgroundCode, idempotencyKey },
    }),

  selectSessionBackground: (sessionId: string, backgroundCode: string) =>
    apiRequest<{ sessionId: string; spaceId: string; background: RoomBackgroundCatalogItem }>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/background`,
      { method: 'PATCH', body: { backgroundCode } },
    ),

  selectSpaceBackground: (spaceId: string, backgroundCode: string) =>
    apiRequest<{ spaceId: string; background: RoomBackgroundCatalogItem }>(
      `/api/v1/spaces/${encodeURIComponent(spaceId)}/background`,
      { method: 'PATCH', body: { backgroundCode } },
    ),

  // Multiplayer Games
  listGames: () =>
    apiRequest<{
      games: GameCatalogItem[];
      recentResults: Array<{
        id: string;
        gameSessionId: string;
        gameCode: GameCode;
        gameName: string;
        outcome: string;
        rank: number;
        score: number;
        roundsCompleted: number;
        recordedAt: string;
      }>;
      achievements: Array<{
        code: string;
        title: string;
        description: string;
        gameCode: string | null;
        iconKey: string;
        unlocked: boolean;
        unlockedAt: string | null;
      }>;
      stats: { matchesPlayed: number; wins: number };
    }>('/api/v1/games'),

  listGameSessions: (params: { gameCode?: GameCode; voiceSessionId?: string; mine?: boolean; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.gameCode) q.set('gameCode', params.gameCode);
    if (params.voiceSessionId) q.set('voiceSessionId', params.voiceSessionId);
    if (params.mine) q.set('mine', 'true');
    if (typeof params.limit === 'number') q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest<{ sessions: GameSessionView[] }>(`/api/v1/games/sessions${qs ? `?${qs}` : ''}`);
  },

  createGameSession: (input: {
    gameCode: GameCode;
    title?: string;
    visibility?: 'PUBLIC' | 'FRIENDS' | 'PRIVATE';
    maxPlayers?: number;
    targetRounds?: number;
    voiceSessionId?: string;
    spaceId?: string;
    idempotencyKey?: string;
  }) => apiRequest<{ session: GameSessionView }>('/api/v1/games/sessions', { method: 'POST', body: input }),

  getGameSession: (gameSessionId: string) =>
    apiRequest<{ session: GameSessionView }>(`/api/v1/games/sessions/${encodeURIComponent(gameSessionId)}`),

  joinGameSession: (gameSessionId: string) =>
    apiRequest<{ session: GameSessionView }>(`/api/v1/games/sessions/${encodeURIComponent(gameSessionId)}/join`, {
      method: 'POST',
      body: {},
    }),

  leaveGameSession: (gameSessionId: string) =>
    apiRequest<{ session: GameSessionView }>(`/api/v1/games/sessions/${encodeURIComponent(gameSessionId)}/leave`, {
      method: 'POST',
      body: {},
    }),

  startGameSession: (gameSessionId: string) =>
    apiRequest<{ session: GameSessionView }>(`/api/v1/games/sessions/${encodeURIComponent(gameSessionId)}/start`, {
      method: 'POST',
      body: {},
    }),

  submitGameMove: (
    gameSessionId: string,
    move: {
      action: string;
      tokenIndex?: number;
      tileIndex?: number;
      side?: 'left' | 'right';
      choice?: 'truth' | 'dare';
      pocket?: 'tl' | 'tr' | 'bl' | 'br';
      power?: number;
    },
  ) =>
    apiRequest<{ session: GameSessionView; summaryText: string; finished: boolean }>(
      `/api/v1/games/sessions/${encodeURIComponent(gameSessionId)}/move`,
      { method: 'POST', body: move },
    ),

  inviteToGameSession: (gameSessionId: string, recipientUserId: string) =>
    apiRequest<{ invitationId: string }>(`/api/v1/games/sessions/${encodeURIComponent(gameSessionId)}/invite`, {
      method: 'POST',
      body: { recipientUserId },
    }),

  listGameInvitations: () =>
    apiRequest<{ invitations: GameInvitationItem[] }>('/api/v1/games/invitations'),

  acceptGameInvitation: (invitationId: string) =>
    apiRequest<{ session: GameSessionView }>(
      `/api/v1/games/invitations/${encodeURIComponent(invitationId)}/accept`,
      { method: 'POST', body: {} },
    ),

  declineGameInvitation: (invitationId: string) =>
    apiRequest<void>(`/api/v1/games/invitations/${encodeURIComponent(invitationId)}/decline`, {
      method: 'POST',
      body: {},
    }),

  // Families
  createFamily: (input: {
    name: string;
    description?: string | null;
    tag?: string | null;
    coverImageId?: CoverImageId | null;
    visibility?: SpaceVisibility;
    maxMembers?: number;
  }) => apiRequest<{ family: FamilySummary }>('/api/v1/families', { method: 'POST', body: input }),

  listFamilies: (params: { mine?: boolean; cursor?: string | null; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.mine) q.set('mine', 'true');
    if (params.cursor) q.set('cursor', params.cursor);
    if (typeof params.limit === 'number') q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest<{ families: FamilySummary[]; nextCursor: string | null }>(
      `/api/v1/families${qs ? `?${qs}` : ''}`,
    );
  },

  getFamily: (familyId: string) =>
    apiRequest<{ family: FamilySummary }>(`/api/v1/families/${encodeURIComponent(familyId)}`),

  updateFamily: (
    familyId: string,
    input: {
      name?: string;
      description?: string | null;
      tag?: string | null;
      coverImageId?: CoverImageId | null;
      visibility?: SpaceVisibility;
    },
  ) =>
    apiRequest<{ family: FamilySummary }>(`/api/v1/families/${encodeURIComponent(familyId)}`, {
      method: 'PATCH',
      body: input,
    }),

  listFamilyMembers: (familyId: string) =>
    apiRequest<{ members: FamilyMemberItem[] }>(
      `/api/v1/families/${encodeURIComponent(familyId)}/members`,
    ),

  inviteFamilyMember: (
    familyId: string,
    input: { targetUserId: string; proposedRole?: Exclude<FamilyRole, 'OWNER'> },
  ) =>
    apiRequest<{ invitationId: string; familyId: string }>(
      `/api/v1/families/${encodeURIComponent(familyId)}/invitations`,
      { method: 'POST', body: input },
    ),

  joinFamily: (familyId: string) =>
    apiRequest<{ family: FamilySummary }>(
      `/api/v1/families/${encodeURIComponent(familyId)}/join`,
      { method: 'POST', body: {} },
    ),

  changeFamilyMemberRole: (familyId: string, userId: string, role: FamilyRole) =>
    apiRequest<{ familyId: string; userId: string; role: FamilyRole }>(
      `/api/v1/families/${encodeURIComponent(familyId)}/members/${encodeURIComponent(userId)}/role`,
      { method: 'PATCH', body: { role } },
    ),

  removeFamilyMember: (familyId: string, userId: string) =>
    apiRequest<{ familyId: string; removedUserId: string }>(
      `/api/v1/families/${encodeURIComponent(familyId)}/members/${encodeURIComponent(userId)}`,
      { method: 'DELETE' },
    ),

  leaveFamily: (familyId: string) =>
    apiRequest<{ familyId: string; left: boolean }>(
      `/api/v1/families/${encodeURIComponent(familyId)}/leave`,
      { method: 'POST', body: {} },
    ),

  transferFamilyOwnership: (familyId: string, targetUserId: string) =>
    apiRequest<{ family: FamilySummary }>(
      `/api/v1/families/${encodeURIComponent(familyId)}/transfer-ownership`,
      { method: 'POST', body: { targetUserId } },
    ),

  createFamilyAnnouncement: (
    familyId: string,
    input: { title: string; body: string; isPinned?: boolean },
  ) =>
    apiRequest<{ announcement: FamilyAnnouncementItem }>(
      `/api/v1/families/${encodeURIComponent(familyId)}/announcements`,
      { method: 'POST', body: input },
    ),

  startFamilySession: (
    familyId: string,
    input: {
      title?: string;
      hostLeavePolicy?: HostLeavePolicy;
      idempotencyKey?: string;
    } = {},
  ) =>
    apiRequest<{ session: VoiceSessionDetail }>(
      `/api/v1/families/${encodeURIComponent(familyId)}/sessions`,
      { method: 'POST', body: input },
    ),

  getFamilyActiveSession: (familyId: string) =>
    apiRequest<{ session: VoiceSessionDetail | null }>(
      `/api/v1/families/${encodeURIComponent(familyId)}/sessions/active`,
    ),
};

export function getErrorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Something went wrong. Please try again.';
}
