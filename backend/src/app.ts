import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import type { Pool } from 'pg';
import { DatabaseError } from 'pg';
import { ZodError } from 'zod';
import { type AppEnv, getAllowedCorsOrigins } from './config/env.js';
import { AppError, isPgUnavailableError } from './utils/errors.js';
import type { DbHealthResult } from './database/connection/pool.js';
import {
  expireAbandonedRooms,
  processPendingOutboxEvents,
} from './database/queries/room-lifecycle.queries.js';
import { type LiveKitAdapter, createLiveKitAdapter } from './providers/livekit.provider.js';
import { type RedisProvider, createRedisProvider } from './providers/redis.provider.js';
import { type RoomEventBus, createRoomEventBus } from './modules/rooms/room-events.service.js';
import { RoomPresenceService } from './modules/rooms/room-presence.service.js';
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
import { processRoom2OutboxEvents } from './modules/room2/outbox.service.js';
import { createRoom2RedisLayer, type Room2RedisLayer } from './modules/room2/redis.services.js';
import { isRoom2ApiUrl } from './modules/room2/response.js';
import { registerRoomRoutes } from './modules/rooms/rooms.routes.js';
import { registerSearchRoutes } from './modules/search/search.routes.js';
import { registerSocialRoutes } from './modules/social/social.routes.js';
import { registerUserRoutes } from './modules/users/users.routes.js';
import { registerTaskRoutes } from './modules/tasks/tasks.routes.js';
import { registerBackgroundRoutes } from './modules/backgrounds/backgrounds.routes.js';
import { registerGameRoutes } from './modules/games/games.routes.js';
import { registerXpRoutes } from './modules/xp/xp.routes.js';
import { SpacesService } from './modules/spaces/spaces.service.js';
import { registerSpaceRoutes } from './modules/spaces/spaces.routes.js';
import { SessionsService } from './modules/sessions/sessions.service.js';
import { registerSessionRoutes } from './modules/sessions/sessions.routes.js';
import { FamiliesService } from './modules/families/families.service.js';
import { registerFamilyRoutes } from './modules/families/families.routes.js';
import { registerDiscoveryRoutes } from './modules/discovery/discovery.routes.js';
import {
  finalizeSessionGraceExpired,
  sweepEmptyVoiceSessions,
} from './database/queries/sessions.queries.js';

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
  redisProvider?: RedisProvider;
  inviteResolveMaxPerMinute?: number;
  verifyFirebaseToken?: (idToken: string) => Promise<VerifiedFirebaseIdentity>;
  diagnosticLog?: (message: string, level?: 'info' | 'error') => void;
  onRoomPresenceReady?: (service: RoomPresenceService) => void;
  onRoomEventBusReady?: (bus: RoomEventBus) => void;
  onRoom2Ready?: (deps: {
    spacesService: SpacesService;
    sessionsService: SessionsService;
    familiesService: FamiliesService;
    redisLayer: Room2RedisLayer;
  }) => void;
}

export function buildApp({
  env,
  pool,
  checkReadiness,
  livekitAdapter,
  redisProvider,
  inviteResolveMaxPerMinute,
  verifyFirebaseToken,
  diagnosticLog,
  onRoomPresenceReady,
  onRoomEventBusReady,
  onRoom2Ready,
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
    const sendError = (
      statusCode: number,
      payload: {
        code: string;
        message: string;
        fieldErrors?: Record<string, string>;
        retryAfterSeconds?: number;
      },
    ) => {
      if (isRoom2ApiUrl(request.url)) {
        return reply.code(statusCode).send({ success: false, error: payload });
      }
      return reply.code(statusCode).send(payload);
    };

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
      return sendError(400, {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed.',
        fieldErrors,
      });
    }

    if (error instanceof AppError) {
      if (error.retryAfterSeconds !== undefined) {
        void reply.header('Retry-After', String(error.retryAfterSeconds));
      }
      return sendError(error.statusCode, {
        code: error.code,
        message: error.message,
        ...(error.fieldErrors ? { fieldErrors: error.fieldErrors } : {}),
        ...(error.retryAfterSeconds !== undefined
          ? { retryAfterSeconds: error.retryAfterSeconds }
          : {}),
      });
    }

    if (isPgUnavailableError(error)) {
      request.log.error({ err: error, requestId: request.id }, 'PostgreSQL service unavailable');
      return sendError(503, {
        code: 'DATABASE_UNAVAILABLE',
        message: 'Database service is temporarily unavailable.',
      });
    }

    if (error instanceof DatabaseError) {
      request.log.error({ err: error, pgCode: error.code }, 'Unhandled PostgreSQL error');
      return sendError(500, {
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
      return sendError(500, {
        code: 'INTERNAL_ERROR',
        message: 'Internal server error.',
      });
    }

    const retryAfterSeconds = (error as { retryAfterSeconds?: number }).retryAfterSeconds;
    return sendError(statusCode, {
      code: (error as { code?: string }).code ?? 'REQUEST_ERROR',
      message: error instanceof Error ? error.message : 'Request failed.',
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    });
  });

  app.after(() => {
    const resolvedRedis = redisProvider ?? createRedisProvider(env);
    const ownsRedis = !redisProvider;
    let roomSweepActive = false;
    let presenceCleanupActive = false;

    if (ownsRedis) {
      app.addHook('onClose', async () => {
        await resolvedRedis.close();
      });
    }

    registerHealthRoutes(app, checkReadiness, {
      checkRedis: () => resolvedRedis.ping(),
      getLiveKitHealth: () => ({
        syncEnabled: Boolean(env.LIVEKIT_SYNC_ENABLED),
        urlConfigured: Boolean(env.LIVEKIT_URL),
        credentialsConfigured:
          env.LIVEKIT_API_KEY !== 'devkey' && env.LIVEKIT_API_SECRET !== 'secret',
      }),
      getWorkersStatus: () => ({
        roomSweepActive,
        presenceCleanupActive,
      }),
    });

    let realtimeHub: ReturnType<typeof createMessagingRealtimeHub> | undefined;
    let roomPresence: RoomPresenceService | undefined;
    let roomEventBus: RoomEventBus | undefined;

    if (pool) {
      const resolvedLiveKitAdapter = livekitAdapter ?? createLiveKitAdapter(env);
      roomEventBus = createRoomEventBus({
        redis: resolvedRedis,
        onRoomEvent: (envelope) => {
          realtimeHub?.deliverRoomEvent(envelope);
        },
      });
      onRoomEventBusReady?.(roomEventBus);

      roomPresence = new RoomPresenceService({
        pool,
        env,
        redis: resolvedRedis,
        livekitAdapter: resolvedLiveKitAdapter,
        callbacks: {
          onParticipantOnline: async (evt) => {
            await roomEventBus?.publish({
              type: 'participant.online',
              roomId: evt.roomId,
              version: evt.roomVersion,
              data: {
                userId: evt.userId,
                connectionId: evt.connectionId,
                activeConnectionsCount: evt.activeConnectionsCount,
              },
            });
            await roomEventBus?.publish({
              type: 'room.participants_updated',
              roomId: evt.roomId,
              version: evt.roomVersion,
              data: { reason: 'participant_online' },
            });
          },
          onParticipantOffline: async (evt) => {
            await roomEventBus?.publish({
              type: 'participant.offline',
              roomId: evt.roomId,
              version: evt.roomVersion,
              data: {
                userId: evt.userId,
                graceExpiresAt: evt.graceExpiresAt,
              },
            });
            await roomEventBus?.publish({
              type: 'room.participants_updated',
              roomId: evt.roomId,
              version: evt.roomVersion,
              data: { reason: 'participant_offline' },
            });
          },
          onParticipantFinalizedLeft: async (dep) => {
            await roomEventBus?.publish({
              type: 'participant.left',
              roomId: dep.roomId,
              version: dep.roomVersion,
              data: {
                userId: dep.userId,
                reason: 'grace_expired',
                remainingParticipants: dep.remainingParticipants,
              },
            });
            await roomEventBus?.publish({
              type: 'room.participants_updated',
              roomId: dep.roomId,
              version: dep.roomVersion,
              data: { reason: 'grace_expired' },
            });
            await roomEventBus?.publish({
              type: 'room.capacity_updated',
              roomId: dep.roomId,
              version: dep.roomVersion,
              data: { participantCount: dep.remainingParticipants },
            });
          },
        },
      });
      onRoomPresenceReady?.(roomPresence);

      realtimeHub = createMessagingRealtimeHub({
        pool,
        env,
        redis: resolvedRedis,
        verifyFirebaseToken,
        onTypingUpdate: async (roomId, userId, isTyping) => {
          if (!roomPresence || !resolvedRedis.enabled || !resolvedRedis.isReady()) return;
          await roomPresence.setTypingState(roomId, userId, isTyping);
        },
      });
      realtimeHub.attachToServer(app.server);

      const room2RedisLayer = createRoom2RedisLayer({
        provider: resolvedRedis,
        env,
        onEvent: (envelope) => {
          realtimeHub?.deliverRoom2Event(envelope);
        },
      });

      const sessionsService = new SessionsService({
        pool,
        env,
        livekitAdapter: resolvedLiveKitAdapter,
        redisLayer: room2RedisLayer,
        onParticipantRemovedFromSession: (sessionId, userId, reason) => {
          realtimeHub?.unsubscribeUserFromSession(userId, sessionId, reason);
        },
      });
      const spacesService = new SpacesService({
        pool,
        env,
        livekitAdapter: resolvedLiveKitAdapter,
        redisLayer: room2RedisLayer,
        onMemberRemovedFromSession: (sessionId, userId, reason) => {
          realtimeHub?.unsubscribeUserFromSession(userId, sessionId, reason);
        },
      });
      const familiesService = new FamiliesService({
        pool,
        env,
        livekitAdapter: resolvedLiveKitAdapter,
        redisLayer: room2RedisLayer,
        sessionsService,
      });

      onRoom2Ready?.({
        spacesService,
        sessionsService,
        familiesService,
        redisLayer: room2RedisLayer,
      });

      if (env.NODE_ENV !== 'test' && resolvedRedis.enabled) {
        void room2RedisLayer.sessionPresence.reconcileFromPostgres(pool).catch(() => { });
      }

      app.addHook('onClose', async () => {
        await room2RedisLayer.events.close();
        await roomEventBus?.close();
        await realtimeHub?.close();
      });

      registerAuthRoutes(app, {
        pool,
        env,
        redis: resolvedRedis,
        verifyFirebaseToken,
        onSessionsRevoked: (userId, sessionIds, reason) => {
          realtimeHub?.disconnectUserSockets(userId, reason, sessionIds);
        },
      });
      registerUserRoutes(app, {
        pool,
        env,
        redis: resolvedRedis,
        verifyFirebaseToken,
        onSessionsRevoked: (userId, sessionIds, reason) => {
          realtimeHub?.disconnectUserSockets(userId, reason, sessionIds);
        },
      });
      registerRoomRoutes(app, {
        pool,
        env,
        redis: resolvedRedis,
        livekitAdapter: resolvedLiveKitAdapter,
        inviteResolveMaxPerMinute,
        realtimeHub,
        roomPresence,
        roomEventBus,
        room2RedisLayer,
        verifyFirebaseToken,
      });
      registerSpaceRoutes(app, {
        pool,
        env,
        redis: resolvedRedis,
        spacesService,
        verifyFirebaseToken,
      });
      registerSessionRoutes(app, {
        pool,
        env,
        redis: resolvedRedis,
        sessionsService,
        verifyFirebaseToken,
      });
      registerFamilyRoutes(app, {
        pool,
        env,
        familiesService,
        redis: resolvedRedis,
        verifyFirebaseToken,
      });
      registerDiscoveryRoutes(app, {
        pool,
        env,
        redis: resolvedRedis,
        spacesService,
        sessionsService,
        verifyFirebaseToken,
      });
      registerSearchRoutes(app, { pool, env, redis: resolvedRedis, verifyFirebaseToken });
      registerEconomyRoutes(app, {
        pool,
        env,
        redis: resolvedRedis,
        realtimeHub,
        room2Events: room2RedisLayer.events,
        verifyFirebaseToken,
      });
      registerAdminEconomyRoutes(app, { pool, env });
      registerAdminRoutes(app, {
        pool,
        env,
        redis: resolvedRedis,
        livekitAdapter: resolvedLiveKitAdapter,
        realtimeHub,
        roomEventBus,
        roomPresence,
      });
      registerSocialRoutes(app, { pool, env, realtimeHub, redis: resolvedRedis, verifyFirebaseToken });
      registerDmRoutes(app, { pool, env, redis: resolvedRedis, realtimeHub, verifyFirebaseToken });
      registerTaskRoutes(app, { pool, env, redis: resolvedRedis, verifyFirebaseToken });
      registerBackgroundRoutes(app, {
        pool,
        env,
        redis: resolvedRedis,
        livekitAdapter: resolvedLiveKitAdapter,
        room2Events: room2RedisLayer.events,
        verifyFirebaseToken,
      });
      registerGameRoutes(app, { pool, env, redis: resolvedRedis, verifyFirebaseToken });
      registerXpRoutes(app, { pool, env, redis: resolvedRedis, verifyFirebaseToken });

      if (env.NODE_ENV !== 'test' && env.ROOM_SWEEP_INTERVAL_MS > 0) {
        roomSweepActive = true;
        const sweepTimer = setInterval(() => {
          void expireAbandonedRooms(
            pool,
            {
              createdTtlSeconds: env.ROOM_CREATED_TTL_SECONDS,
              idleTtlSeconds: env.ROOM_IDLE_TTL_SECONDS,
              emptyGraceSeconds: env.ROOM_EMPTY_GRACE_SECONDS,
              hostReconnectGraceSeconds: env.ROOM_HOST_RECONNECT_GRACE_SECONDS,
              pendingJoinTtlSeconds: env.ROOM_PENDING_JOIN_TTL_SECONDS,
              participantReconnectGraceSeconds: env.ROOM_RECONNECT_GRACE_SECONDS,
            },
            resolvedLiveKitAdapter,
          ).catch(() => { });
          void sweepEmptyVoiceSessions(pool, env.SESSION_EMPTY_GRACE_SECONDS).catch(() => { });
          void finalizeSessionGraceExpired(pool).catch(() => { });
          void processPendingOutboxEvents(pool, resolvedLiveKitAdapter).catch(() => { });
          void processRoom2OutboxEvents(pool, {
            livekitAdapter: resolvedLiveKitAdapter,
            publisher: room2RedisLayer.events,
          }).catch(() => { });
          void processPendingGiftOutboxEvents(pool, realtimeHub!).catch(() => { });
        }, env.ROOM_SWEEP_INTERVAL_MS);
        sweepTimer.unref();

        app.addHook('onClose', async () => {
          clearInterval(sweepTimer);
        });
      }

      if (env.NODE_ENV !== 'test' && env.ROOM_PRESENCE_SWEEP_INTERVAL_MS > 0 && roomPresence) {
        presenceCleanupActive = true;
        const presenceSvc = roomPresence;
        const presenceTimer = setInterval(() => {
          void presenceSvc.runCleanupSweep().catch(() => { });
          void finalizeSessionGraceExpired(pool).catch(() => { });
          void processPendingOutboxEvents(pool, resolvedLiveKitAdapter).catch(() => { });
          void processRoom2OutboxEvents(pool, {
            livekitAdapter: resolvedLiveKitAdapter,
            publisher: room2RedisLayer.events,
          }).catch(() => { });
        }, env.ROOM_PRESENCE_SWEEP_INTERVAL_MS);
        presenceTimer.unref();

        app.addHook('onClose', async () => {
          clearInterval(presenceTimer);
        });
      }
    }

    registerDevDiagnosticsRoutes(app, {
      env,
      checkReadiness,
      checkRedis: () => resolvedRedis.ping(),
      realtimeHub,
      getRegisteredRoutes: () => registeredRoutes,
      hasCustomFirebaseVerifier: Boolean(verifyFirebaseToken),
    });
  });

  return app;
}
