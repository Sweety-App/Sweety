import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  AVATAR_IDS,
  DEFAULT_AVATAR_ID,
  PRESET_AVATARS,
  getPresetAvatar,
  resolveAvatarId,
} from '../src/constants/avatars';
import { type AdminApiError, adminRequest } from '../src/services/api';
import { adminLoginSchema, adminWalletAdjustSchema } from '../src/types/admin';

const ADMIN_APP_DIR = path.resolve(import.meta.dirname, '../src/app');

const REQUIRED_ADMIN_PAGES = [
  'login/page.tsx',
  'page.tsx',
  'users/page.tsx',
  'users/[id]/page.tsx',
  'rooms/page.tsx',
  'rooms/[id]/page.tsx',
  'gifts/page.tsx',
  'transactions/page.tsx',
  'reports/page.tsx',
  'audit-logs/page.tsx',
  'settings/page.tsx',
] as const;

describe('admin route inventory', () => {
  it('contains all 11 required Next.js App Router pages', () => {
    expect(fs.existsSync(path.join(ADMIN_APP_DIR, 'layout.tsx'))).toBe(true);

    for (const rel of REQUIRED_ADMIN_PAGES) {
      const fullPath = path.join(ADMIN_APP_DIR, rel);
      expect(fs.existsSync(fullPath), `Missing admin page: ${rel}`).toBe(true);
      const source = fs.readFileSync(fullPath, 'utf8');
      expect(source).toContain('export default function');
    }
  });
});

describe('adminRequest client', () => {
  it('sends credentialed requests and throws typed AdminApiError on failures', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ metrics: { registeredUsers: 12 } }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'FORBIDDEN', message: 'Admin role required' }), {
          status: 403,
        }),
      );

    vi.stubGlobal('fetch', fetchMock);

    const data = await adminRequest<{ metrics: { registeredUsers: number } }>(
      '/api/v1/admin/overview',
    );
    expect(data.metrics.registeredUsers).toBe(12);
    expect(fetchMock.mock.calls[0]?.[1]?.credentials).toBe('include');

    await expect(
      adminRequest('/api/v1/admin/settings', { method: 'PATCH', body: {} }),
    ).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
      message: 'Admin role required',
    } satisfies Partial<AdminApiError>);

    vi.unstubAllGlobals();
  });

  it('validates admin login and wallet adjustment schemas locally', () => {
    expect(
      adminLoginSchema.safeParse({
        email: 'admin@cadencevoice.app',
        password: 'strong-password',
      }).success,
    ).toBe(true);

    expect(
      adminWalletAdjustSchema.safeParse({
        delta: 0,
        reason: 'Valid reason here',
      }).success,
    ).toBe(false);
  });
});

describe('website predefined avatar mapping', () => {
  it('maps all five avatar identifiers to website-local assets and falls back safely', () => {
    expect(AVATAR_IDS).toEqual(['avatar_01', 'avatar_02', 'avatar_03', 'avatar_04', 'avatar_05']);
    expect(PRESET_AVATARS).toHaveLength(5);

    const publicDir = path.resolve(import.meta.dirname, '../public');
    for (const preset of PRESET_AVATARS) {
      expect(getPresetAvatar(preset.id)).toBe(preset);
      expect(resolveAvatarId(preset.id)).toBe(preset.id);
      expect(fs.existsSync(path.join(publicDir, preset.src.replace(/^\//, '')))).toBe(true);
    }

    expect(resolveAvatarId(undefined)).toBe(DEFAULT_AVATAR_ID);
    expect(resolveAvatarId(null)).toBe(DEFAULT_AVATAR_ID);
    expect(resolveAvatarId('unknown')).toBe(DEFAULT_AVATAR_ID);
    expect(getPresetAvatar('invalid').id).toBe('avatar_01');
  });
});
