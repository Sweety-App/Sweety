import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import type { Pool } from 'pg';
import { DatabaseError } from 'pg';
import { ZodError } from 'zod';
import { type AppEnv, getAllowedCorsOrigins } from './config/env.js';
import { AppError } from './utils/errors.js';
import type { DbHealthResult } from './database/connection/pool.js';
import { expireAbandonedRooms } from './database/queries/rooms.queries.js';
import { type LiveKitAdapter, createLiveKitAdapter } from './providers/livekit.provider.js';
import { type VerifiedFirebaseIdentity } from './modules/auth/auth.model.js';
import { registerAdminRoutes } from './modules/admin/admin.routes.js';
import { registerAuthRoutes } from './modules/auth/auth.routes.js';
import {
  type RegisteredRouteEntry,
  registerDevDiagnosticsRoutes,
} from './modules/dev/diagnostics.routes.js';
import { registerAdminEconomyRoutes } from './modules/economy/admin-wallet.routes.js';
import { registerEconomyRoutes } from './modules/economy/economy.routes.js';
import { processPendingGiftOutboxEvents } from './database/queries/economy.queries.js';
import { registerHealthRoutes } from './modules/health/health.routes.js';
import { registerDmRoutes } from './modules/messaging/dm.routes.js';
import { createMessagingRealtimeHub } from './modules/realtime/messaging.ws.js';
import { registerRoomRoutes } from './modules/rooms/rooms.routes.js';
import { registerSearchRoutes } from './modules/search/search.routes.js';
import { registerSocialRoutes } from './modules/social/social.routes.js';
import { registerUserRoutes } from './modules/users/users.routes.js';

function sanitizeUrlForLogs(rawUrl: string): string {
  return rawUrl
    .replace(/(\/(?:room-invitations|voice-room-invitations)\/)[^/?#]+/gi, '$1[REDACTED]')
    .replace(/([?&](?:invitationToken|token|accessToken|access_token)=)[^&#]+/gi, '$1[REDACTED]');
}

export interface BuildAppOptions {
  env: AppEnv;
  pool?: Pool;
  checkReadiness: () => Promise<DbHealthResult | boolean>;
  livekitAdapter?: LiveKitAdapter;
  inviteResolveMaxPerMinute?: number;
  verifyFirebaseToken?: (idToken: string) => Promise<VerifiedFirebaseIdentity>;
  diagnosticLog?: (message: string, level?: 'info' | 'error') => void;
}

export function buildApp({
  env,
  pool,
  checkReadiness,
  livekitAdapter,
  inviteResolveMaxPerMinute,
  verifyFirebaseToken,
  diagnosticLog,
}: BuildAppOptions): FastifyInstance {
  const app = Fastify({
    logger: {
      level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
      serializers: {
        req(request) {
          return {
            method: request.method,
            url: sanitizeUrlForLogs(request.url),
            remoteAddress: request.ip,
          };
        },
      },
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'req.headers["x-room-invitation"]',
          'body.password',
          'body.currentPassword',
          'body.newPassword',
          'body.code',
          'body.idToken',
          'body.refreshToken',
          'body.accessToken',
          'body.invitationToken',
        ],
        censor: '[REDACTED]',
      },
    },
  });

  const allowedOrigins = getAllowedCorsOrigins(env);

  void app.register(cors, {
    origin:
      allowedOrigins.length === 0
        ? false
        : allowedOrigins.length === 1
          ? allowedOrigins[0]
          : allowedOrigins,
    credentials: allowedOrigins.length > 0,
  });

  const registeredRoutes: RegisteredRouteEntry[] = [];
  app.addHook('onRoute', (routeOptions) => {
    const methods = Array.isArray(routeOptions.method)
      ? routeOptions.method
      : [routeOptions.method];
    for (const m of methods) {
      const methodUpper = String(m).toUpperCase();
      if (methodUpper === 'HEAD') continue;
      registeredRoutes.push({ method: methodUpper, url: routeOptions.url });
    }
  });

  void app.register(rateLimit, {
    global: false,
    errorResponseBuilder: (_request, context) => ({
      statusCode: 429,
      code: 'RATE_LIMITED',
      message: `Too many requests. Try again in ${Math.ceil(context.ttl / 1000)} seconds.`,
      retryAfterSeconds: Math.ceil(context.ttl / 1000),
    }),
  });

  const emitDiagnostic = (message: string, level: 'info' | 'error' = 'info') => {
    if (diagnosticLog) {
      diagnosticLog(message, level);
      return;
    }
    if (env.NODE_ENV === 'test') return;
    if (level === 'error') console.error(message);
    else console.info(message);
  };

  app.addHook('onRequest', async (request) => {
    const originHeader =
      typeof request.headers.origin === 'string' ? request.headers.origin : '(none)';
    const userAgent =
      typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : '(none)';
    emitDiagnostic(
      [
        '[SERVER REQUEST]',
        `Method: ${request.method}`,
        `URL: ${sanitizeUrlForLogs(request.url)}`,
        `Origin: ${originHeader}`,
        `User Agent: ${userAgent}`,
        `Remote Address: ${request.ip}`,
        `Request ID: ${request.id}`,
        `Timestamp: ${new Date().toISOString()}`,
      ].join('\n'),
    );
  });

  app.addHook('onResponse', async (request, reply) => {
    emitDiagnostic(
      [
        '[SERVER RESPONSE]',
        `Request ID: ${request.id}`,
        `Method: ${request.method}`,
        `URL: ${sanitizeUrlForLogs(request.url)}`,
        `Status Code: ${reply.statusCode}`,
        `Response Time: ${Math.round(reply.elapsedTime * 100) / 100}ms`,
      ].join('\n'),
    );
  });

  app.setErrorHandler((error, request, reply) => {
    if (env.NODE_ENV === 'development' && error instanceof Error && error.stack) {
      emitDiagnostic(
        `[SERVER ERROR]\nRequest ID: ${request.id}\nMethod: ${request.method}\nURL: ${sanitizeUrlForLogs(request.url)}\nStack: ${error.stack}`,
        'error',
      );
    }
    if (error instanceof ZodError) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of error.issues) {
        const key = issue.path.join('.') || 'body';
        fieldErrors[key] = issue.message;
      }
      return reply.code(400).send({
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed.',
        fieldErrors,
      });
    }

    if (error instanceof AppError) {
      if (error.retryAfterSeconds !== undefined) {
        void reply.header('Retry-After', String(error.retryAfterSeconds));
      }
      return reply.code(error.statusCode).send({
        code: error.code,
        message: error.message,
        ...(error.fieldErrors ? { fieldErrors: error.fieldErrors } : {}),
        ...(error.retryAfterSeconds !== undefined
          ? { retryAfterSeconds: error.retryAfterSeconds }
          : {}),
      });
    }

    if (error instanceof DatabaseError) {
      request.log.error({ err: error, pgCode: error.code }, 'Unhandled PostgreSQL error');
      return reply.code(500).send({
        code: 'DATABASE_ERROR',
        message: 'A database error occurred while processing your request.',
      });
    }

    const statusCode =
      typeof (error as { statusCode?: number }).statusCode === 'number'
        ? (error as { statusCode: number }).statusCode
        : 500;

    if (statusCode >= 500) {
      request.log.error({ err: error }, 'Unhandled server error');
      return reply.code(500).send({
        code: 'INTERNAL_ERROR',
        message: 'Internal server error.',
      });
    }

    const retryAfterSeconds = (error as { retryAfterSeconds?: number }).retryAfterSeconds;
    return reply.code(statusCode).send({
      code: (error as { code?: string }).code ?? 'REQUEST_ERROR',
      message: error instanceof Error ? error.message : 'Request failed.',
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    });
  });

  app.after(() => {
    registerHealthRoutes(app, checkReadiness);
    let realtimeHub: ReturnType<typeof createMessagingRealtimeHub> | undefined;

    if (pool) {
      const resolvedLiveKitAdapter = livekitAdapter ?? createLiveKitAdapter(env);
      realtimeHub = createMessagingRealtimeHub({ pool, env, verifyFirebaseToken });
      realtimeHub.attachToServer(app.server);
      app.addHook('onClose', async () => {
        await realtimeHub?.close();
      });

      registerAuthRoutes(app, {
        pool,
        env,
        verifyFirebaseToken,
      });
      registerUserRoutes(app, { pool, env, verifyFirebaseToken });
      registerRoomRoutes(app, {
        pool,
        env,
        livekitAdapter: resolvedLiveKitAdapter,
        inviteResolveMaxPerMinute,
        realtimeHub,
        verifyFirebaseToken,
      });
      registerSearchRoutes(app, { pool, env, verifyFirebaseToken });
      registerEconomyRoutes(app, { pool, env, realtimeHub, verifyFirebaseToken });
      registerAdminEconomyRoutes(app, { pool, env });
      registerAdminRoutes(app, {
        pool,
        livekitAdapter: resolvedLiveKitAdapter,
        realtimeHub,
      });
      registerSocialRoutes(app, { pool, env, realtimeHub, verifyFirebaseToken });
      registerDmRoutes(app, { pool, env, realtimeHub, verifyFirebaseToken });

      if (env.NODE_ENV !== 'test' && env.ROOM_SWEEP_INTERVAL_MS > 0) {
        const sweepTimer = setInterval(() => {
          void expireAbandonedRooms(
            pool,
            {
              createdTtlSeconds: env.ROOM_CREATED_TTL_SECONDS,
              idleTtlSeconds: env.ROOM_IDLE_TTL_SECONDS,
              emptyGraceSeconds: env.ROOM_EMPTY_GRACE_SECONDS,
              hostReconnectGraceSeconds: env.ROOM_HOST_RECONNECT_GRACE_SECONDS,
              pendingJoinTtlSeconds: env.ROOM_PENDING_JOIN_TTL_SECONDS,
            },
            resolvedLiveKitAdapter,
          ).catch(() => { });
          void processPendingGiftOutboxEvents(pool, realtimeHub!).catch(() => { });
        }, env.ROOM_SWEEP_INTERVAL_MS);
        sweepTimer.unref();

        app.addHook('onClose', async () => {
          clearInterval(sweepTimer);
        });
      }
    }

    registerDevDiagnosticsRoutes(app, {
      env,
      checkReadiness,
      realtimeHub,
      getRegisteredRoutes: () => registeredRoutes,
      hasCustomFirebaseVerifier: Boolean(verifyFirebaseToken),
    });
  });

  return app;
}
