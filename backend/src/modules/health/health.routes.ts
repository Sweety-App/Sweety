import type { FastifyInstance } from 'fastify';
import type { DbHealthResult } from '../../database/connection/pool.js';

export function registerHealthRoutes(
  app: FastifyInstance,
  checkReadiness: () => Promise<DbHealthResult | boolean>,
): void {
  const runDbCheck = async (): Promise<DbHealthResult> => {
    try {
      const raw = await checkReadiness();
      return typeof raw === 'boolean' ? { ok: raw, latencyMs: 0 } : raw;
    } catch {
      return { ok: false, latencyMs: 0 };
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
    const result = await runDbCheck();

    if (!result.ok) {
      return reply.code(503).send({
        status: 'not_ready',
        service: 'api',
        checks: { database: 'error', latencyMs: result.latencyMs },
        timestamp: new Date().toISOString(),
      });
    }

    return {
      status: 'ready',
      service: 'api',
      checks: { database: 'ok', latencyMs: result.latencyMs },
      timestamp: new Date().toISOString(),
    };
  });

  app.get('/api/v1/health', async (_request, reply) => {
    const result = await runDbCheck();
    const timestamp = new Date().toISOString();

    if (!result.ok) {
      return reply.code(503).send({
        success: false,
        service: 'sweety-backend',
        status: 'unhealthy',
        timestamp,
        database: {
          status: 'disconnected',
        },
      });
    }

    return {
      success: true,
      service: 'sweety-backend',
      status: 'healthy',
      timestamp,
      database: {
        status: 'connected',
      },
    };
  });
}
