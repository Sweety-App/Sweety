export type StorageDevicePlatform = 'android' | 'ios' | 'web' | 'unknown';

export interface SecureDeviceMetadata {
  deviceId: string;
  installId: string;
  deviceName: string;
  deviceLabel: string;
  platform: StorageDevicePlatform;
}

export interface SecureStoreAdapter {
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
  deleteItemAsync: (key: string) => Promise<void>;
}

const KEYS = {
  refreshToken: 'tweo_refresh_token',
  deviceId: 'tweo_device_id',
  installId: 'tweo_install_id',
  legacyAccessToken: 'tweo_access_token',
} as const;

interface MemorySessionState {
  accessToken: string | null;
  sessionId: string | null;
  expiresAtMs: number | null;
  refreshToken: string | null;
  deviceId: string | null;
  installId: string | null;
}

const memoryState: MemorySessionState = {
  accessToken: null,
  sessionId: null,
  expiresAtMs: null,
  refreshToken: null,
  deviceId: null,
  installId: null,
};

let testSecureStoreAdapter: SecureStoreAdapter | null = null;
let testPlatformInfo: { os: StorageDevicePlatform; deviceName: string } | null = null;

export function setTokenStorageAdaptersForTests(
  adapters: {
    secureStore?: SecureStoreAdapter | null;
    platform?: { os: StorageDevicePlatform; deviceName: string } | null;
  } | null,
): void {
  testSecureStoreAdapter = adapters?.secureStore ?? null;
  testPlatformInfo = adapters?.platform ?? null;
  if (!adapters) {
    memoryState.accessToken = null;
    memoryState.sessionId = null;
    memoryState.expiresAtMs = null;
    memoryState.refreshToken = null;
    memoryState.deviceId = null;
    memoryState.installId = null;
  }
}

function resolvePlatformInfo(): { os: StorageDevicePlatform; deviceName: string } {
  if (testPlatformInfo) return testPlatformInfo;

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as {
      Platform?: {
        OS?: string;
        constants?: {
          Brand?: string;
          Manufacturer?: string;
          Model?: string;
        };
      };
    };
    const osRaw = rn?.Platform?.OS;
    const platform: StorageDevicePlatform =
      osRaw === 'android' || osRaw === 'ios' || osRaw === 'web' ? osRaw : 'unknown';
    const constants = rn?.Platform?.constants;
    const rawName = [constants?.Manufacturer ?? constants?.Brand, constants?.Model]
      .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
      .join(' ')
      .trim();
    if (rawName.length > 0) {
      return { os: platform, deviceName: rawName.slice(0, 80) };
    }
    if (platform === 'android') return { os: 'android', deviceName: 'Android Device' };
    if (platform === 'ios') return { os: 'ios', deviceName: 'iOS Device' };
    if (platform === 'web') return { os: 'web', deviceName: 'Web Browser' };
  } catch {
    // Running inside headless Node test environment
  }
  return { os: 'unknown', deviceName: 'Tweo Client' };
}

function getWebStorage(): Storage | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      return (globalThis as { localStorage?: Storage }).localStorage ?? null;
    }
  } catch {
    return null;
  }
  return null;
}

async function readSecureItem(key: string): Promise<string | null> {
  if (testSecureStoreAdapter) {
    return testSecureStoreAdapter.getItemAsync(key);
  }
  const { os } = resolvePlatformInfo();
  if (os === 'web') {
    return getWebStorage()?.getItem(key) ?? null;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const secureStore = require('expo-secure-store') as SecureStoreAdapter;
    return await secureStore.getItemAsync(key);
  } catch {
    return null;
  }
}

async function writeSecureItem(key: string, value: string): Promise<void> {
  if (testSecureStoreAdapter) {
    await testSecureStoreAdapter.setItemAsync(key, value);
    return;
  }
  const { os } = resolvePlatformInfo();
  if (os === 'web') {
    getWebStorage()?.setItem(key, value);
    return;
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const secureStore = require('expo-secure-store') as SecureStoreAdapter;
  await secureStore.setItemAsync(key, value);
}

async function deleteSecureItem(key: string): Promise<void> {
  if (testSecureStoreAdapter) {
    await testSecureStoreAdapter.deleteItemAsync(key);
    return;
  }
  const { os } = resolvePlatformInfo();
  if (os === 'web') {
    getWebStorage()?.removeItem(key);
    return;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const secureStore = require('expo-secure-store') as SecureStoreAdapter;
    await secureStore.deleteItemAsync(key);
  } catch {
    // Ignore missing item during cleanup
  }
}

function generateOpaqueId(prefix: string): string {
  const randomBytes = new Uint8Array(12);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(randomBytes);
  } else {
    for (let i = 0; i < randomBytes.length; i += 1) {
      randomBytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(randomBytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}-${Date.now().toString(36)}-${hex}`;
}

export function setMemorySessionTokens(tokens: {
  accessToken: string | null;
  sessionId?: string | null;
  expiresInSeconds?: number;
}): void {
  memoryState.accessToken = tokens.accessToken;
  if (tokens.sessionId !== undefined) {
    memoryState.sessionId = tokens.sessionId;
  } else if (!tokens.accessToken) {
    memoryState.sessionId = null;
  }

  if (!tokens.accessToken) {
    memoryState.expiresAtMs = null;
    return;
  }

  const parsedExp = readJwtExpirationMs(tokens.accessToken);
  if (parsedExp !== null) {
    memoryState.expiresAtMs = parsedExp;
  } else if (typeof tokens.expiresInSeconds === 'number' && tokens.expiresInSeconds > 0) {
    memoryState.expiresAtMs = Date.now() + tokens.expiresInSeconds * 1000;
  } else {
    memoryState.expiresAtMs = Date.now() + 15 * 60 * 1000;
  }
}

export function getMemoryAccessToken(): string | null {
  return memoryState.accessToken;
}

export function getMemorySessionId(): string | null {
  return memoryState.sessionId;
}

export function getAccessTokenExpiresAtMs(): number | null {
  return memoryState.expiresAtMs;
}

export function readJwtExpirationMs(token: string): number | null {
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

export function getCachedRefreshToken(): string | null {
  return memoryState.refreshToken;
}

export async function getRefreshToken(): Promise<string | null> {
  if (memoryState.refreshToken) {
    return memoryState.refreshToken;
  }
  const stored = await readSecureItem(KEYS.refreshToken);
  memoryState.refreshToken = stored;
  return stored;
}

export async function saveRefreshToken(refreshToken: string): Promise<void> {
  memoryState.refreshToken = refreshToken;
  await writeSecureItem(KEYS.refreshToken, refreshToken);
  // Ensure legacy tweo_access_token never persists in storage once hybrid auth takes over
  await deleteSecureItem(KEYS.legacyAccessToken).catch(() => {});
}

export async function deleteRefreshToken(): Promise<void> {
  memoryState.refreshToken = null;
  await deleteSecureItem(KEYS.refreshToken);
  await deleteSecureItem(KEYS.legacyAccessToken).catch(() => {});
}

export async function clearCredentials(): Promise<void> {
  memoryState.accessToken = null;
  memoryState.sessionId = null;
  memoryState.expiresAtMs = null;
  memoryState.refreshToken = null;
  await Promise.all([
    deleteSecureItem(KEYS.refreshToken),
    deleteSecureItem(KEYS.legacyAccessToken),
  ]);
}

export async function getOrCreateDeviceId(): Promise<string> {
  if (memoryState.deviceId) return memoryState.deviceId;
  const existing = await readSecureItem(KEYS.deviceId);
  if (existing && existing.trim().length >= 2) {
    memoryState.deviceId = existing.trim();
    return memoryState.deviceId;
  }
  const generated = generateOpaqueId('dev');
  memoryState.deviceId = generated;
  await writeSecureItem(KEYS.deviceId, generated);
  return generated;
}

export async function getOrCreateInstallId(): Promise<string> {
  if (memoryState.installId) return memoryState.installId;
  const existing = await readSecureItem(KEYS.installId);
  if (existing && existing.trim().length >= 2) {
    memoryState.installId = existing.trim();
    return memoryState.installId;
  }
  const generated = generateOpaqueId('inst');
  memoryState.installId = generated;
  await writeSecureItem(KEYS.installId, generated);
  return generated;
}

export async function getDeviceMetadata(): Promise<SecureDeviceMetadata> {
  const [deviceId, installId] = await Promise.all([
    getOrCreateDeviceId(),
    getOrCreateInstallId(),
  ]);
  const info = resolvePlatformInfo();
  return {
    deviceId,
    installId,
    deviceName: info.deviceName,
    deviceLabel: info.deviceName,
    platform: info.os,
  };
}

export async function hydrateAuthStorage(): Promise<{
  refreshToken: string | null;
  deviceMetadata: SecureDeviceMetadata;
}> {
  const [refreshToken, deviceMetadata] = await Promise.all([
    readSecureItem(KEYS.refreshToken),
    getDeviceMetadata(),
  ]);
  memoryState.refreshToken = refreshToken;
  await deleteSecureItem(KEYS.legacyAccessToken).catch(() => {});
  return { refreshToken, deviceMetadata };
}
