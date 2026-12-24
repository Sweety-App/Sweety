export interface VoiceLogEntry {
  ts: string;
  level: 'debug' | 'info' | 'warn' | 'error';
  event: string;
  connectionId?: string;
  meta?: Record<string, unknown>;
}

const REDACTED_KEYS = new Set([
  'token',
  'rtctoken',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'authorization',
  'cookie',
  'secret',
  'password',
  'invitationtoken',
  'email',
  'phone',
  'phonenumber',
]);

const MAX_LOG_ENTRIES = 120;
const entries: VoiceLogEntry[] = [];
let consoleOverride: boolean | null = null;

function sanitizeValue(key: string, value: unknown, depth = 0): unknown {
  if (REDACTED_KEYS.has(key.toLowerCase())) {
    return '[REDACTED]';
  }
  if (depth > 3 || value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    if (value.startsWith('eyJ') && value.length > 36) {
      return '[REDACTED_JWT]';
    }
    return value.replace(/(token=)[^&\s]+/gi, '$1[REDACTED]');
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeValue(key, item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = sanitizeValue(k, v, depth + 1);
    }
    return out;
  }
  return value;
}

function shouldEmitConsole(): boolean {
  if (consoleOverride !== null) {
    return consoleOverride;
  }
  if (typeof process !== 'undefined' && process.env?.VITEST === 'true') {
    return false;
  }
  if (typeof __DEV__ !== 'undefined') {
    return __DEV__;
  }
  return false;
}

export function setVoiceV2ConsoleLogging(enabled: boolean | null): void {
  consoleOverride = enabled;
}

export function getVoiceV2Logs(): readonly VoiceLogEntry[] {
  return [...entries];
}

export function clearVoiceV2Logs(): void {
  entries.length = 0;
}

export function logVoiceV2(
  level: VoiceLogEntry['level'],
  event: string,
  meta?: Record<string, unknown>,
  connectionId?: string,
): void {
  const sanitizedMeta = meta
    ? (sanitizeValue('', meta) as Record<string, unknown>)
    : undefined;
  const entry: VoiceLogEntry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(connectionId ? { connectionId } : {}),
    ...(sanitizedMeta ? { meta: sanitizedMeta } : {}),
  };

  if (entries.length >= MAX_LOG_ENTRIES) {
    entries.shift();
  }
  entries.push(entry);

  if (!shouldEmitConsole()) {
    return;
  }

  const payload = {
    ...(connectionId ? { connectionId } : {}),
    ...(sanitizedMeta ?? {}),
  };
  const prefix = `[VOICE V2] ${event}`;
  if (level === 'error') {
    console.error(prefix, payload);
  } else if (level === 'warn') {
    console.warn(prefix, payload);
  } else {
    console.log(prefix, payload);
  }
}
