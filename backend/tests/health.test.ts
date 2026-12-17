import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { checkDbHealth } from '../src/database/connection/pool.js';

const VALID_TEST_ENV = parseEnv({
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://cadence:cadence@localhost:5432/cadence',
  JWT_ACCESS_SECRET: 'test-access-secret-123456',
  JWT_REFRESH_SECRET: 'test-refresh-secret-123456',
});

describe('environment validation', () => {
  it('parses valid environment configuration with safe defaults', () => {
    expect(VALID_TEST_ENV.PORT).toBe(4000);
    expect(VALID_TEST_ENV.HOST).toBe('0.0.0.0');
    expect(VALID_TEST_ENV.JWT_ACCESS_TTL_SECONDS).toBe(900);
  });

  it('fails fast with clear errors when required secrets or DB URL are missing', () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'mysql://bad',
        JWT_ACCESS_SECRET: 'short',
      }),
    ).toThrow(/Invalid environment configuration/);
  });
});

describe('health endpoints', () => {
  it('returns 200 on /health/live and /health/ready when database check passes', async () => {
    const app = buildApp({
      env: VALID_TEST_ENV,
      checkReadiness: async () => true,
    });

    const liveRes = await app.inject({ method: 'GET', url: '/health/live' });
    expect(liveRes.statusCode).toBe(200);
    expect(liveRes.json()).toMatchObject({
      status: 'ok',
      service: 'api',
    });

    const readyRes = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(readyRes.statusCode).toBe(200);
    expect(readyRes.json()).toMatchObject({
      status: 'ready',
      service: 'api',
      checks: { database: 'ok' },
    });

    await app.close();
  });

  it('returns 503 on /health/ready when database check fails', async () => {
    const app = buildApp({
      env: VALID_TEST_ENV,
      checkReadiness: async () => false,
    });

    const readyRes = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(readyRes.statusCode).toBe(503);
    expect(readyRes.json()).toMatchObject({
      status: 'not_ready',
      service: 'api',
      checks: { database: 'error' },
    });

    await app.close();
  });

  it('exposes GET /api/v1/health with database connected and 503 unhealthy when DB fails', async () => {
    const logs: string[] = [];
    const healthyApp = buildApp({
      env: VALID_TEST_ENV,
      checkReadiness: async () => ({ ok: true, latencyMs: 2 }),
      diagnosticLog: (msg) => logs.push(msg),
    });

    const okRes = await healthyApp.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: {
        authorization: 'Bearer should-never-appear',
        origin: 'http://192.168.0.199:8081',
        'user-agent': 'ExpoTestAgent/1.0',
      },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json()).toMatchObject({
      success: true,
      service: 'sweety-backend',
      status: 'healthy',
      database: { status: 'connected' },
    });
    expect(okRes.json().timestamp).toEqual(expect.any(String));

    // Verify safe server request/response logging without exposing auth secrets
    expect(logs.some((l) => l.includes('[SERVER REQUEST]') && l.includes('/api/v1/health'))).toBe(
      true,
    );
    expect(
      logs.some((l) => l.includes('[SERVER RESPONSE]') && l.includes('Status Code: 200')),
    ).toBe(true);
    expect(logs.join('\n')).not.toContain('should-never-appear');
    expect(logs.join('\n')).not.toContain('postgresql://');

    await healthyApp.close();

    const degradedApp = buildApp({
      env: VALID_TEST_ENV,
      checkReadiness: async () => {
        throw new Error('ECONNREFUSED postgresql://user:secret@localhost:5432/cadence');
      },
    });

    const badRes = await degradedApp.inject({ method: 'GET', url: '/api/v1/health' });
    expect(badRes.statusCode).toBe(503);
    expect(badRes.json()).toMatchObject({
      success: false,
      service: 'sweety-backend',
      status: 'unhealthy',
      database: { status: 'disconnected' },
    });
    const serialized = JSON.stringify(badRes.json());
    expect(serialized).not.toContain('postgresql://');
    expect(serialized).not.toContain('secret');

    await degradedApp.close();
  });

  it('returns { ok: false } cleanly from checkDbHealth when database connection fails', async () => {
    const fakePool = {
      query: vi.fn().mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:5432')),
    } as never;

    const health = await checkDbHealth(fakePool);
    expect(health.ok).toBe(false);
    expect(health.latencyMs).toBeGreaterThanOrEqual(0);
  });
});
