export type ApiErrorCategory =
  | 'DNS_ERROR'
  | 'CONNECTION_REFUSED'
  | 'REQUEST_TIMEOUT'
  | 'NETWORK_REQUEST_FAILED'
  | 'INVALID_CONFIG'
  | 'HTTP_400'
  | 'HTTP_401'
  | 'HTTP_403'
  | 'HTTP_404'
  | 'HTTP_500'
  | 'HTTP_OTHER';

export interface ConfigValidationIssue {
  code:
  | 'MISSING_API_URL'
  | 'EMPTY_API_URL'
  | 'INVALID_URL_FORMAT'
  | 'INVALID_PROTOCOL'
  | 'LOCALHOST_ON_ANDROID'
  | 'EMULATOR_LOOPBACK_NOTICE'
  | 'CLEARTEXT_HTTP_NOTICE'
  | 'WS_HOST_MISMATCH'
  | 'WS_INVALID_URL'
  | 'WS_PATH_NOTICE'
  | 'LIVEKIT_INVALID_URL'
  | 'LIVEKIT_LOCALHOST_ON_ANDROID';
  severity: 'error' | 'warning';
  message: string;
}

export interface ConfigValidationResult {
  valid: boolean;
  configuredUrl: string;
  normalizedUrl: string | null;
  issues: ConfigValidationIssue[];
}

export interface DiagnosticLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  text: string;
}

const SENSITIVE_HEADER_KEYS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'proxy-authorization',
]);

const SENSITIVE_BODY_KEYS = new Set([
  'password',
  'currentpassword',
  'newpassword',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'token',
  'invitationtoken',
  'rtctoken',
  'inviteurl',
  'deeplinkurl',
  'code',
  'otp',
  'devcodehint',
  'secret',
  'phonenumber',
  'phone_e164',
  'phonenumber_e164',
]);

export function sanitizeUrlForLog(rawUrl: string): string {
  return rawUrl
    .replace(/(\/(?:room-invitations|voice-room-invitations)\/)[^/?#]+/gi, '$1[REDACTED]')
    .replace(/([?&](?:invitationToken|token|accessToken|access_token)=)[^&#]+/gi, '$1[REDACTED]');
}

const MAX_LOG_ENTRIES = 50;
const logBuffer: DiagnosticLogEntry[] = [];
const listeners = new Set<() => void>();
let startupLogged = false;
let logSeq = 0;

function isDevRuntime(): boolean {
  if (typeof __DEV__ !== 'undefined') return __DEV__;
  return process.env.NODE_ENV !== 'production';
}

function shouldEmitToConsole(): boolean {
  if (typeof process !== 'undefined' && process.env?.VITEST === 'true') {
    return false;
  }
  return isDevRuntime();
}

function appendLog(level: DiagnosticLogEntry['level'], text: string): void {
  logSeq += 1;
  logBuffer.unshift({
    id: `${Date.now()}-${logSeq}`,
    timestamp: new Date().toISOString(),
    level,
    text,
  });
  if (logBuffer.length > MAX_LOG_ENTRIES) {
    logBuffer.length = MAX_LOG_ENTRIES;
  }
  for (const listener of listeners) {
    listener();
  }

  if (!shouldEmitToConsole()) return;
  if (level === 'error') console.error(text);
  else if (level === 'warn') console.warn(text);
  else console.log(text);
}

export function logVoice(
  level: DiagnosticLogEntry['level'],
  milestone: string,
  details?: Record<string, unknown>,
): void {
  const prefix = milestone.startsWith('[VOICE]') ? milestone : `[VOICE] ${milestone}`;
  let line = prefix;
  if (details && Object.keys(details).length > 0) {
    try {
      line = `${prefix} ${JSON.stringify(redactValue(details))}`;
    } catch {
      line = prefix;
    }
  }
  appendLog(level, line);
}

export function getDiagnosticLogs(): readonly DiagnosticLogEntry[] {
  return [...logBuffer];
}

export function clearDiagnosticLogs(): void {
  logBuffer.length = 0;
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeDiagnosticLogs(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function resetStartupDiagnosticForTests(): void {
  startupLogged = false;
}

export function sanitizeHeaders(headers: Record<string, string>): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    clean[key] = SENSITIVE_HEADER_KEYS.has(key.toLowerCase()) ? '[REDACTED]' : value;
  }
  return clean;
}

function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_BODY_KEYS.has(k.toLowerCase())) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactValue(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export function sanitizeBodyForLog(rawText: string | null | undefined, maxLength = 500): string {
  if (!rawText) return '(empty)';
  const trimmed = rawText.trim();
  if (!trimmed) return '(empty)';

  let formatted = trimmed;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      formatted = JSON.stringify(redactValue(parsed));
    } catch {
      formatted = trimmed;
    }
  }

  if (formatted.length > maxLength) {
    return `${formatted.slice(0, maxLength)}... [truncated]`;
  }
  return formatted;
}

export function validateApiUrlConfig(
  rawApiUrl: string | undefined,
  options: {
    wsUrl?: string | undefined;
    livekitUrl?: string | undefined;
    isDev?: boolean;
    platform?: string;
  } = {},
): ConfigValidationResult {
  const issues: ConfigValidationIssue[] = [];
  const platform = options.platform ?? 'Android';
  const isDev = options.isDev ?? isDevRuntime();

  if (rawApiUrl === undefined) {
    issues.push({
      code: 'MISSING_API_URL',
      severity: 'error',
      message: 'EXPO_PUBLIC_API_URL is missing. Set it in .env without relying on silent fallback.',
    });
    return { valid: false, configuredUrl: '(not set)', normalizedUrl: null, issues };
  }

  const trimmed = rawApiUrl.trim();
  if (!trimmed) {
    issues.push({
      code: 'EMPTY_API_URL',
      severity: 'error',
      message: 'EXPO_PUBLIC_API_URL is empty. Configure http://<host>:4000 or https://<domain>.',
    });
    return { valid: false, configuredUrl: '(empty)', normalizedUrl: null, issues };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    issues.push({
      code: 'INVALID_URL_FORMAT',
      severity: 'error',
      message: `EXPO_PUBLIC_API_URL ("${trimmed}") is not a valid URL. Expected http(s)://<host>:<port>.`,
    });
    return { valid: false, configuredUrl: trimmed, normalizedUrl: null, issues };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    issues.push({
      code: 'INVALID_PROTOCOL',
      severity: 'error',
      message: `Unsupported protocol "${parsed.protocol}" in EXPO_PUBLIC_API_URL. Must use http:// or https://.`,
    });
    return { valid: false, configuredUrl: trimmed, normalizedUrl: null, issues };
  }

  if (!parsed.hostname) {
    issues.push({
      code: 'INVALID_URL_FORMAT',
      severity: 'error',
      message: 'EXPO_PUBLIC_API_URL is missing a hostname.',
    });
    return { valid: false, configuredUrl: trimmed, normalizedUrl: null, issues };
  }

  const hostLower = parsed.hostname.toLowerCase();
  if (
    platform.toLowerCase() !== 'web' &&
    (hostLower === 'localhost' ||
      hostLower === '127.0.0.1' ||
      hostLower === '::1' ||
      hostLower === '0.0.0.0')
  ) {
    issues.push({
      code: 'LOCALHOST_ON_ANDROID',
      severity: 'warning',
      message: `API host "${parsed.hostname}" refers to the Android device itself. Use 10.0.2.2 for Android Emulator or your PC LAN IP (e.g. 192.168.x.x) for a physical device.`,
    });
  } else if (platform.toLowerCase() !== 'web' && hostLower === '10.0.2.2') {
    issues.push({
      code: 'EMULATOR_LOOPBACK_NOTICE',
      severity: 'warning',
      message:
        'API host 10.0.2.2 works ONLY inside Android Emulator. A physical Android device over Wi-Fi cannot reach 10.0.2.2 and needs your PC LAN IP.',
    });
  }

  if (parsed.protocol === 'http:' && !isDev) {
    issues.push({
      code: 'CLEARTEXT_HTTP_NOTICE',
      severity: 'warning',
      message:
        'Using cleartext http:// in a non-dev build. Android 9+ blocks cleartext HTTP unless usesCleartextTraffic is explicitly enabled or https:// is used.',
    });
  }

  if (options.wsUrl?.trim()) {
    try {
      const wsParsed = new URL(options.wsUrl.trim());
      const wsProto = wsParsed.protocol.toLowerCase();
      if (wsProto !== 'ws:' && wsProto !== 'wss:' && wsProto !== 'http:' && wsProto !== 'https:') {
        issues.push({
          code: 'WS_INVALID_URL',
          severity: 'warning',
          message: `Unsupported protocol "${wsParsed.protocol}" in EXPO_PUBLIC_WS_URL. Expected ws:// or wss://.`,
        });
      }
      if (wsParsed.hostname !== parsed.hostname) {
        issues.push({
          code: 'WS_HOST_MISMATCH',
          severity: 'warning',
          message: `EXPO_PUBLIC_WS_URL host (${wsParsed.hostname}) differs from EXPO_PUBLIC_API_URL host (${parsed.hostname}).`,
        });
      }
      const cleanPath = wsParsed.pathname.replace(/\/+$/, '');
      if (cleanPath !== '/ws' && cleanPath !== '/api/v1/ws') {
        issues.push({
          code: 'WS_PATH_NOTICE',
          severity: 'warning',
          message: `EXPO_PUBLIC_WS_URL path "${wsParsed.pathname || '/'}" should end with "/ws" (auto-normalized at runtime).`,
        });
      }
    } catch {
      issues.push({
        code: 'WS_INVALID_URL',
        severity: 'warning',
        message: `EXPO_PUBLIC_WS_URL ("${options.wsUrl.trim()}") is not a valid URL.`,
      });
    }
  }

  if (options.livekitUrl?.trim()) {
    try {
      const lkParsed = new URL(options.livekitUrl.trim());
      const lkProto = lkParsed.protocol.toLowerCase();
      const lkHost = lkParsed.hostname.toLowerCase();
      if (lkProto !== 'ws:' && lkProto !== 'wss:') {
        issues.push({
          code: 'LIVEKIT_INVALID_URL',
          severity: 'warning',
          message: `EXPO_PUBLIC_LIVEKIT_URL must use ws:// or wss:// (received "${lkParsed.protocol}").`,
        });
      } else if (
        platform.toLowerCase() !== 'web' &&
        (lkHost === 'localhost' || lkHost === '127.0.0.1' || lkHost === '::1')
      ) {
        issues.push({
          code: 'LIVEKIT_LOCALHOST_ON_ANDROID',
          severity: 'warning',
          message: `EXPO_PUBLIC_LIVEKIT_URL host "${lkParsed.hostname}" refers to the Android device itself.`,
        });
      }
    } catch {
      issues.push({
        code: 'LIVEKIT_INVALID_URL',
        severity: 'warning',
        message: `EXPO_PUBLIC_LIVEKIT_URL ("${options.livekitUrl.trim()}") is not a valid WebSocket URL.`,
      });
    }
  }

  return {
    valid: !issues.some((item) => item.severity === 'error'),
    configuredUrl: trimmed,
    normalizedUrl: trimmed.replace(/\/+$/, ''),
    issues,
  };
}

export function classifyApiError(params: {
  status?: number;
  error?: unknown;
  isTimeout?: boolean;
}): {
  category: ApiErrorCategory;
  label: string;
  isNetworkError: boolean;
  isTimeout: boolean;
} {
  if (params.status && params.status >= 400) {
    const specific: Record<number, ApiErrorCategory> = {
      400: 'HTTP_400',
      401: 'HTTP_401',
      403: 'HTTP_403',
      404: 'HTTP_404',
      500: 'HTTP_500',
    };
    const category = specific[params.status] ?? 'HTTP_OTHER';
    return {
      category,
      label: `HTTP ${params.status}`,
      isNetworkError: false,
      isTimeout: false,
    };
  }

  const errName = params.error instanceof Error ? params.error.name : '';
  const errMsg = params.error instanceof Error ? params.error.message : String(params.error ?? '');
  const combined = `${errName} ${errMsg}`.toLowerCase();

  if (
    params.isTimeout ||
    errName === 'AbortError' ||
    /timed?\s*out|etimedout|sockettimeoutexception/.test(combined)
  ) {
    return {
      category: 'REQUEST_TIMEOUT',
      label: 'Request timeout',
      isNetworkError: true,
      isTimeout: true,
    };
  }

  if (
    /enotfound|eai_again|getaddrinfo|unable to resolve host|unknownhostexception|dns/.test(combined)
  ) {
    return {
      category: 'DNS_ERROR',
      label: 'DNS error',
      isNetworkError: true,
      isTimeout: false,
    };
  }

  if (/econnrefused|connection refused|failed to connect|connectexception/.test(combined)) {
    return {
      category: 'CONNECTION_REFUSED',
      label: 'Connection refused',
      isNetworkError: true,
      isTimeout: false,
    };
  }

  if (/invalid|missing|empty|protocol/.test(combined) && params.status === 0) {
    return {
      category: 'INVALID_CONFIG',
      label: 'Invalid configuration',
      isNetworkError: false,
      isTimeout: false,
    };
  }

  return {
    category: 'NETWORK_REQUEST_FAILED',
    label: 'Network request failed',
    isNetworkError: true,
    isTimeout: false,
  };
}

export function logAppStartup(options: { platform?: string } = {}): ConfigValidationResult {
  const rawApiUrl = process.env.EXPO_PUBLIC_API_URL;
  const rawWsUrl = process.env.EXPO_PUBLIC_WS_URL;
  const rawLivekitUrl = process.env.EXPO_PUBLIC_LIVEKIT_URL;
  const platformLabel =
    options.platform?.toLowerCase() === 'android'
      ? 'Android'
      : options.platform?.toLowerCase() === 'ios'
        ? 'iOS'
        : options.platform?.toLowerCase() === 'web'
          ? 'Web'
          : (options.platform ?? 'Android');

  const validation = validateApiUrlConfig(rawApiUrl, {
    wsUrl: rawWsUrl,
    livekitUrl: rawLivekitUrl,
    platform: platformLabel,
  });

  if (!startupLogged) {
    startupLogged = true;
    appendLog(
      'info',
      [
        '[APP] Application started',
        `[APP] Platform: ${platformLabel}`,
        `[APP] API Base URL: ${validation.configuredUrl}`,
        `[APP] WebSocket URL: ${rawWsUrl?.trim() || '(not set)'}`,
        `[APP] Environment: ${isDevRuntime() ? 'development' : 'production'}`,
      ].join('\n'),
    );

    for (const issue of validation.issues) {
      appendLog(
        issue.severity === 'error' ? 'error' : 'warn',
        `[CONFIG ${issue.severity.toUpperCase()}] (${issue.code}) ${issue.message}`,
      );
    }
  }

  return validation;
}

export function logApiRequest(params: {
  method: string;
  url: string;
  headers: Record<string, string>;
  hasAuthToken: boolean;
  timestamp?: string;
}): void {
  const cleanHeaders = sanitizeHeaders(params.headers);
  appendLog(
    'info',
    [
      '[API REQUEST]',
      `Method: ${params.method}`,
      `URL: ${sanitizeUrlForLog(params.url)}`,
      `Headers: ${JSON.stringify(cleanHeaders)}`,
      `Authentication token present: ${params.hasAuthToken ? 'true' : 'false'}`,
      `Timestamp: ${params.timestamp ?? new Date().toISOString()}`,
    ].join('\n'),
  );
}

export function logApiResponse(params: {
  method: string;
  url: string;
  status: number;
  responseTimeMs: number;
  responseBody?: string;
}): void {
  appendLog(
    params.status >= 500 ? 'error' : params.status >= 400 ? 'warn' : 'info',
    [
      '[API RESPONSE]',
      `Method: ${params.method}`,
      `URL: ${sanitizeUrlForLog(params.url)}`,
      `Status: ${params.status}`,
      `Response time: ${params.responseTimeMs}ms`,
      `Response body: ${sanitizeBodyForLog(params.responseBody)}`,
    ].join('\n'),
  );
}

export function logApiError(params: {
  method: string;
  url: string;
  errorName: string;
  errorMessage: string;
  httpStatus?: number | null;
  responseBody?: string;
  isNetworkError: boolean;
  isTimeout: boolean;
  categoryLabel: string;
}): void {
  appendLog(
    'error',
    [
      '[API ERROR]',
      `Method: ${params.method}`,
      `URL: ${sanitizeUrlForLog(params.url)}`,
      `Category: ${params.categoryLabel}`,
      `Error name: ${params.errorName}`,
      `Error message: ${params.errorMessage}`,
      `HTTP status: ${params.httpStatus ?? 'none'}`,
      `Response body: ${sanitizeBodyForLog(params.responseBody)}`,
      `Network error: ${params.isNetworkError ? 'true' : 'false'}`,
      `Timeout: ${params.isTimeout ? 'true' : 'false'}`,
    ].join('\n'),
  );
}
