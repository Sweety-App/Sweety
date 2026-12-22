import type { FastifyInstance } from 'fastify';
import type { DbHealthResult } from '../../database/connection/pool.js';
import type { RedisHealthResult } from '../../providers/redis.provider.js';

export interface HealthRoutesOptions {
  checkRedis?: () => Promise<RedisHealthResult>;
  getLiveKitHealth?: () => {
    syncEnabled: boolean;
    urlConfigured: boolean;
    credentialsConfigured: boolean;
  };
  getWorkersStatus?: () => {
    roomSweepActive: boolean;
    presenceCleanupActive: boolean;
  };
}

export function registerHealthRoutes(
  app: FastifyInstance,
  checkReadiness: () => Promise<DbHealthResult | boolean>,
  options: HealthRoutesOptions = {},
): void {
  const runDbCheck = async (): Promise<DbHealthResult> => {
    try {
      const raw = await checkReadiness();
      return typeof raw === 'boolean' ? { ok: raw, latencyMs: 0 } : raw;
    } catch {
      return { ok: false, latencyMs: 0 };
    }
  };

  const runRedisCheck = async (): Promise<RedisHealthResult> => {
    if (!options.checkRedis) {
      return {
        configured: false,
        connected: false,
        required: false,
        status: 'disabled',
        latencyMs: 0,
      };
    }
    try {
      return await options.checkRedis();
    } catch (error) {
      return {
        configured: true,
        connected: false,
        required: false,
        status: 'degraded',
        latencyMs: 0,
        error: error instanceof Error ? error.message : 'Redis check failed',
      };
    }
  };

  app.get('/health/live', async () => {
    return {
      status: 'ok',
      service: 'api',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  });

  app.get('/health/ready', async (_request, reply) => {
    const [result, redisResult] = await Promise.all([runDbCheck(), runRedisCheck()]);
    const redisBlocksReady = redisResult.required && !redisResult.connected;
    const isReady = result.ok && !redisBlocksReady;
    const livekit = options.getLiveKitHealth?.();
    const workers = options.getWorkersStatus?.();

    if (!isReady) {
      return reply.code(503).send({
        status: 'not_ready',
        service: 'api',
        checks: {
          database: result.ok ? 'ok' : 'error',
          latencyMs: result.latencyMs,
          redis: redisResult.status,
          redisLatencyMs: redisResult.latencyMs,
          ...(livekit ? { livekit } : {}),
          ...(workers ? { workers } : {}),
        },
        timestamp: new Date().toISOString(),
      });
    }

    return {
      status: 'ready',
      service: 'api',
      checks: {
        database: 'ok',
        latencyMs: result.latencyMs,
        redis: redisResult.status,
        redisLatencyMs: redisResult.latencyMs,
        ...(livekit ? { livekit } : {}),
        ...(workers ? { workers } : {}),
      },
      timestamp: new Date().toISOString(),
    };
  });

  app.get('/api/v1/health', async (_request, reply) => {
    const [result, redisResult] = await Promise.all([runDbCheck(), runRedisCheck()]);
    const timestamp = new Date().toISOString();
    const livekit = options.getLiveKitHealth?.();
    const workers = options.getWorkersStatus?.();
    const isHealthy = result.ok && !(redisResult.required && !redisResult.connected);

    if (!isHealthy) {
      return reply.code(503).send({
        success: false,
        service: 'tweo-backend',
        status: 'unhealthy',
        timestamp,
        database: {
          status: result.ok ? 'connected' : 'disconnected',
        },
        redis: redisResult,
        ...(livekit ? { livekit } : {}),
        ...(workers ? { workers } : {}),
      });
    }

    return {
      success: true,
      service: 'tweo-backend',
      status: 'healthy',
      timestamp,
      database: {
        status: 'connected',
      },
      redis: redisResult,
      ...(livekit ? { livekit } : {}),
      ...(workers ? { workers } : {}),
    };
  });
}
