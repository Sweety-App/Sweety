import type { FastifyInstance } from 'fastify';
import { getApps } from 'firebase-admin/app';
import { type AppEnv, getAllowedCorsOrigins, getEnvDiagnosticSummary } from '../../config/env.js';
import type { DbHealthResult } from '../../database/connection/pool.js';
import type { RedisHealthResult } from '../../providers/redis.provider.js';
import type { MessagingRealtimeHub } from '../realtime/messaging.ws.js';

export interface RegisteredRouteEntry {
  method: string;
  url: string;
}

export interface DevDiagnosticsRoutesDeps {
  env: AppEnv;
  checkReadiness: () => Promise<DbHealthResult | boolean>;
  checkRedis?: () => Promise<RedisHealthResult>;
  realtimeHub?: MessagingRealtimeHub;
  getRegisteredRoutes: () => readonly RegisteredRouteEntry[];
  hasCustomFirebaseVerifier: boolean;
}

const SUSPICIOUS_PATH_REGEX = /(\/api\/v1\/api\/v1|\/auth\/auth\/|\/users\/users\/|\/\/)/i;

/**
 * Development-only API diagnostic summary endpoint.
 * Never enabled in production and never exposes secret values, credentials, private keys, or tokens.
 */
export function registerDevDiagnosticsRoutes(
  app: FastifyInstance,
  deps: DevDiagnosticsRoutesDeps,
): void {
  if (deps.env.NODE_ENV === 'production') {
    return;
  }

  app.get('/api/v1/dev/diagnostics', async (_request, reply) => {
    if (deps.env.NODE_ENV === 'production') {
      return reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: 'Route GET:/api/v1/dev/diagnostics not found',
      });
    }

    const routes = [...deps.getRegisteredRoutes()].sort((a, b) =>
      a.url === b.url ? a.method.localeCompare(b.method) : a.url.localeCompare(b.url),
    );

    const seenKeys = new Map<string, number>();
    for (const r of routes) {
      const key = `${r.method} ${r.url}`;
      seenKeys.set(key, (seenKeys.get(key) ?? 0) + 1);
    }

    const duplicates = [...seenKeys.entries()]
      .filter(([, count]) => count > 1)
      .map(([route, count]) => ({ route, count }));

    const anomalousPaths = routes.filter((r) => SUSPICIOUS_PATH_REGEX.test(r.url));

    let dbConnected: boolean;
    let dbLatencyMs: number | undefined;
    try {
      const dbResult = await deps.checkReadiness();
      if (typeof dbResult === 'boolean') {
        dbConnected = dbResult;
      } else {
        dbConnected = Boolean(dbResult.ok);
        dbLatencyMs = dbResult.latencyMs;
      }
    } catch {
      dbConnected = false;
    }

    const redisStatus = deps.checkRedis
      ? await deps.checkRedis().catch(() => ({
          configured: true,
          connected: false,
          required: Boolean(deps.env.REDIS_REQUIRED),
          status: 'degraded' as const,
          latencyMs: 0,
        }))
      : null;

    const firebaseApps = getApps();
    const expectedAppName = deps.env.FIREBASE_PROJECT_ID
      ? `tweo-firebase-admin:${deps.env.FIREBASE_PROJECT_ID}`
      : null;

    return {
      service: 'tweo-backend',
      environment: deps.env.NODE_ENV,
      timestamp: new Date().toISOString(),
      cors: {
        allowedOrigins: getAllowedCorsOrigins(deps.env),
        credentialsEnabled: true,
      },
      endpoints: {
        totalCount: routes.length,
        routes,
      },
      checks: {
        duplicateRoutes: {
          hasDuplicates: duplicates.length > 0,
          count: duplicates.length,
          entries: duplicates,
        },
        anomalousPaths: {
          hasAnomalies: anomalousPaths.length > 0,
          count: anomalousPaths.length,
          entries: anomalousPaths,
        },
      },
      envVariables: getEnvDiagnosticSummary(deps.env),
      database: {
        status: dbConnected ? 'connected' : 'disconnected',
        ...(dbLatencyMs !== undefined ? { latencyMs: dbLatencyMs } : {}),
      },
      ...(redisStatus ? { redis: redisStatus } : {}),
      firebaseAdmin: {
        projectIdConfigured: Boolean(deps.env.FIREBASE_PROJECT_ID),
        serviceAccountConfigured: Boolean(
          deps.env.FIREBASE_CLIENT_EMAIL && deps.env.FIREBASE_PRIVATE_KEY,
        ),
        customVerifierInjected: deps.hasCustomFirebaseVerifier,
        appInitialized: expectedAppName
          ? firebaseApps.some((item) => item.name === expectedAppName)
          : firebaseApps.length > 0,
      },
      websocket: {
        enabled: Boolean(deps.realtimeHub),
        paths: ['/ws', '/api/v1/ws'],
        connectedClients: deps.realtimeHub?.getConnectedClientCount() ?? 0,
      },
    };
  });
}
