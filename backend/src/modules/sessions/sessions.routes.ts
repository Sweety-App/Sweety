import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { createRequireUserAuth } from '../../middleware/auth.middleware.js';
import { HOST_LEAVE_POLICIES, ROOM_CHAT_MAX_LENGTH } from '../../types/contracts.js';
import { AppError } from '../../utils/errors.js';
import type { FirebaseTokenVerifier } from '../auth/auth.model.js';
import { okResponse, sendCreated } from '../room2/response.js';
import { SESSION_ROLES, SESSION_STAGE_POSITIONS } from '../room2/room2.types.js';
import type { SessionsService } from './sessions.service.js';
import { recordSessionSpeakerHeartbeat } from '../tasks/tasks.queries.js';
import { recordCloseFriendSignal } from '../social/close-friends.service.js';
import { RedisProvider } from '../../providers/redis.provider.js';

const spaceIdParamSchema = z.object({ spaceId: z.string().uuid('Invalid Space ID.') });
const sessionIdParamSchema = z.object({ sessionId: z.string().uuid('Invalid session ID.') });
const sessionUserParamSchema = z.object({
  sessionId: z.string().uuid('Invalid session ID.'),
  userId: z.string().uuid('Invalid user ID.'),
});
const sessionSeatParamSchema = z.object({
  sessionId: z.string().uuid('Invalid session ID.'),
  seatId: z.string().uuid('Invalid seat ID.'),
});
const sessionRequestParamSchema = z.object({
  sessionId: z.string().uuid('Invalid session ID.'),
  requestId: z.string().uuid('Invalid request ID.'),
});
const sessionMessageParamSchema = z.object({
  sessionId: z.string().uuid('Invalid session ID.'),
  messageId: z.string().uuid('Invalid message ID.'),
});

const startSessionBodySchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    hostLeavePolicy: z.enum(HOST_LEAVE_POLICIES).optional(),
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
  })
  .strict()
  .default({});

const joinSessionBodySchema = z
  .object({
    connectionId: z.string().trim().min(4).max(128).optional(),
    deviceLabel: z.string().trim().max(80).optional(),
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
  })
  .strict()
  .default({});

const leaveSessionBodySchema = z
  .object({
    connectionId: z.string().trim().min(4).max(128).optional(),
  })
  .strict()
  .default({});

const changeSessionRoleBodySchema = z
  .object({
    role: z.enum(SESSION_ROLES),
  })
  .strict();

const transferHostBodySchema = z
  .object({
    targetUserId: z.string().uuid('Target user ID must be a valid UUID.'),
  })
  .strict();

const addCoHostBodySchema = z
  .object({
    userId: z.string().uuid('User ID must be a valid UUID.'),
    permissions: z
      .object({
        canClearChat: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const updateCoHostPermissionsBodySchema = z
  .object({
    canClearChat: z.boolean(),
  })
  .strict();

const changeStagePositionBodySchema = z
  .object({
    stagePosition: z.enum(SESSION_STAGE_POSITIONS),
  })
  .strict();

const sessionHeartbeatBodySchema = z
  .object({
    connectionId: z.string().trim().min(4).max(128).optional(),
    isBackgrounded: z.boolean().optional(),
  })
  .strict()
  .default({});

const sessionPresenceStateBodySchema = z
  .object({
    connectionId: z.string().trim().min(4).max(128).optional(),
    isBackgrounded: z.boolean(),
  })
  .strict();

const removeParticipantBodySchema = z
  .object({
    reason: z.string().trim().max(300).optional(),
  })
  .strict()
  .default({});

const sendSessionChatBodySchema = z
  .object({
    body: z.string().trim().min(1).max(ROOM_CHAT_MAX_LENGTH),
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
  })
  .strict();

const paginationQuerySchema = z.object({
  cursor: z.string().trim().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional().default(15),
});

function readIdempotencyHeader(request: FastifyRequest, bodyKey?: string): string | undefined {
  if (bodyKey) return bodyKey;
  const val = request.headers['idempotency-key'];
  if (typeof val !== 'string' || !val.trim()) return undefined;
  return val.trim().slice(0, 128);
}

export function registerSessionRoutes(
  app: FastifyInstance,
  deps: {
    pool: Pool;
    env: AppEnv;
    redis: RedisProvider;
    sessionsService: SessionsService;
    verifyFirebaseToken?: FirebaseTokenVerifier;
  },
): void {
  const { pool, env, redis, sessionsService } = deps;

  const requireUserAuth = createRequireUserAuth(
    pool,
    env,
    redis,
    deps.verifyFirebaseToken,
  );

  app.post(
    '/api/v1/spaces/:spaceId/sessions',
    { preHandler: requireUserAuth },
    async (request, reply) => {
      const { spaceId } = spaceIdParamSchema.parse(request.params);
      const body = startSessionBodySchema.parse(request.body ?? {});
      const session = await sessionsService.startSession({
        spaceId,
        starterUserId: request.authUser!.userId,
        title: body.title,
        hostLeavePolicy: body.hostLeavePolicy,
        idempotencyKey: readIdempotencyHeader(request, body.idempotencyKey),
      });
      return sendCreated(reply, 'Voice session started successfully.', { session });
    },
  );

  app.get('/api/v1/spaces/:spaceId/sessions', { preHandler: requireUserAuth }, async (request) => {
    const { spaceId } = spaceIdParamSchema.parse(request.params);
    const q = paginationQuerySchema.parse(request.query);
    const result = await sessionsService.listSessionsForSpace(
      spaceId,
      request.authUser!.userId,
      q,
    );
    return okResponse('Space sessions loaded successfully.', result);
  });

  app.get(
    '/api/v1/spaces/:spaceId/sessions/active',
    { preHandler: requireUserAuth },
    async (request) => {
      const { spaceId } = spaceIdParamSchema.parse(request.params);
      const session = await sessionsService.getActiveSessionForSpace(
        spaceId,
        request.authUser!.userId,
      );
      return okResponse('Active session fetched.', { session });
    },
  );

  app.get('/api/v1/sessions/:sessionId', { preHandler: requireUserAuth }, async (request) => {
    const { sessionId } = sessionIdParamSchema.parse(request.params);
    const session = await sessionsService.getSession(sessionId, request.authUser!.userId);
    if (!session) throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
    return okResponse('Session loaded successfully.', { session });
  });


  app.post(
    '/api/v1/sessions/:sessionId/join',
    { preHandler: requireUserAuth },
    async (request) => {
      const startedAt = performance.now();
      const requestId = request.id;

      let sessionId = 'unknown';
      let userId = 'unknown';

      const logStage = (stage: string, startTime: number, extra = {}) => {
        request.log.info({
          requestId,
          stage,
          durationMs: Math.round(performance.now() - startTime),
          totalDurationMs: Math.round(performance.now() - startedAt),
          sessionId,
          userId,
          ...extra,
        }, '[JOIN PERFORMANCE]');
      };

      request.log.info({
        requestId,
        stage: 'JOIN_REQUEST_RECEIVED',
        method: request.method,
        url: request.url,
        timestamp: new Date().toISOString(),
      }, '[JOIN DEBUG]');

      try {
        // 1. Validate parameters
        let stageStart = performance.now();

        const params = sessionIdParamSchema.parse(request.params);
        sessionId = params.sessionId;

        logStage('PARAMS_VALIDATED', stageStart);

        // 2. Validate body
        stageStart = performance.now();

        const body = joinSessionBodySchema.parse(request.body ?? {});

        logStage('BODY_VALIDATED', stageStart, {
          hasConnectionId: Boolean(body.connectionId),
          hasDeviceLabel: Boolean(body.deviceLabel),
          hasIdempotencyKey: Boolean(
            readIdempotencyHeader(request, body.idempotencyKey)
          ),
        });

        userId = request.authUser!.userId;

        // 3. Execute join service
        stageStart = performance.now();

        request.log.info({
          requestId,
          stage: 'JOIN_SERVICE_STARTED',
          sessionId,
          userId,
        }, '[JOIN DEBUG]');

        const data = await sessionsService.joinSession({
          sessionId,
          userId,
          connectionId: body.connectionId,
          deviceLabel: body.deviceLabel,
          idempotencyKey: readIdempotencyHeader(
            request,
            body.idempotencyKey
          ),
        });

        logStage('JOIN_SERVICE_COMPLETED', stageStart);

        // 4. Return response
        stageStart = performance.now();

        const response = okResponse(
          'Joined voice session successfully.',
          data
        );

        logStage('RESPONSE_PREPARED', stageStart);

        request.log.info({
          requestId,
          stage: 'JOIN_SUCCESS',
          totalDurationMs: Math.round(
            performance.now() - startedAt
          ),
          sessionId,
          userId,
        }, '[JOIN DEBUG]');

        return response;

      } catch (error) {
        request.log.error({
          requestId,
          stage: 'JOIN_FAILED',
          totalDurationMs: Math.round(
            performance.now() - startedAt
          ),
          sessionId,
          userId,
          errorName: error instanceof Error ? error.name : 'Unknown',
          errorMessage: error instanceof Error
            ? error.message
            : String(error),
          errorStack: error instanceof Error
            ? error.stack
            : undefined,
        }, '[JOIN ERROR]');

        throw error;
      }
    }
  );


  app.post('/api/v1/sessions/:sessionId/speaker-heartbeat', { preHandler: requireUserAuth }, async (request) => {
    const { sessionId } = sessionIdParamSchema.parse(request.params);
    const userId = request.authUser!.userId;
    const heartbeat = await recordSessionSpeakerHeartbeat(pool, sessionId, userId);

    // Record mutual co-presence progress for active speakers & room peers in 5-min windows
    const detail = await sessionsService.getSession(sessionId, userId).catch(() => null);
    if (detail) {
      const bucket = Math.floor(Date.now() / 300_000);
      for (const peer of detail.participants.slice(0, 12)) {
        if (peer.userId === userId) continue;
        await recordCloseFriendSignal(pool, {
          actorUserId: userId,
          targetUserId: peer.userId,
          signalType: heartbeat.deltaSeconds > 0 ? 'voice_interaction' : 'voice_co_presence',
          dedupKey: `hb:${sessionId}:${bucket}`,
          metadata: { sessionId },
        }).catch(() => {});
      }
    }

    return okResponse('Speaker heartbeat recorded.', heartbeat);
  });

  app.post('/api/v1/sessions/:sessionId/leave', { preHandler: requireUserAuth }, async (request) => {
    const { sessionId } = sessionIdParamSchema.parse(request.params);
    const body = leaveSessionBodySchema.parse(request.body ?? {});
    const res = await sessionsService.leaveSession({
      sessionId,
      userId: request.authUser!.userId,
      connectionId: body.connectionId,
    });
    return okResponse('Left voice session successfully.', res);
  });

  app.post('/api/v1/sessions/:sessionId/end', { preHandler: requireUserAuth }, async (request) => {
    const { sessionId } = sessionIdParamSchema.parse(request.params);
    const session = await sessionsService.endSession(sessionId, request.authUser!.userId);
    return okResponse('Voice session ended successfully. Space remains active.', { session });
  });

  app.get('/api/v1/sessions/:sessionId/me', { preHandler: requireUserAuth }, async (request) => {
    const { sessionId } = sessionIdParamSchema.parse(request.params);
    const session = await sessionsService.getSession(sessionId, request.authUser!.userId);
    if (!session) throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
    return okResponse('Session state loaded.', {
      sessionId: session.id,
      spaceId: session.spaceId,
      status: session.status,
      myRole: session.myRole,
      myManagementRole: session.myManagementRole,
      myStagePosition: session.myStagePosition,
      mySpaceRole: session.mySpaceRole,
      mySeatNumber: session.mySeatNumber,
      myMuted: session.myMuted,
      myStatus: session.myStatus,
      permissions: session.permissions,
    });
  });

  app.get(
    '/api/v1/sessions/:sessionId/participants',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId } = sessionIdParamSchema.parse(request.params);
      const session = await sessionsService.getSession(sessionId, request.authUser!.userId);
      if (!session) throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
      return okResponse('Session participants loaded.', {
        participants: session.participants,
        participantCount: session.participantCount,
        myRole: session.myRole,
      });
    },
  );

  app.get('/api/v1/sessions/:sessionId/seats', { preHandler: requireUserAuth }, async (request) => {
    const { sessionId } = sessionIdParamSchema.parse(request.params);
    const snapshot = await sessionsService.getSeatsSnapshot(sessionId, request.authUser!.userId);
    if (!snapshot) throw new AppError(404, 'SESSION_NOT_FOUND', 'Voice session not found.');
    return okResponse('Speaker seats loaded.', {
      seats: snapshot.seats,
      maxSpeakers: snapshot.maxSpeakers,
      speakerCount: snapshot.speakerCount,
      occupiedSeatCount: snapshot.occupiedSeatCount,
      version: snapshot.version,
    });
  });

  app.post(
    '/api/v1/sessions/:sessionId/seats/:seatId/claim',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId, seatId } = sessionSeatParamSchema.parse(request.params);
      const res = await sessionsService.claimSeat({
        sessionId,
        userId: request.authUser!.userId,
        seatId,
      });
      return okResponse(
        res.noop ? 'You already occupy this seat.' : 'Seat occupied successfully.',
        res,
      );
    },
  );

  app.post(
    '/api/v1/sessions/:sessionId/seats/:seatId/switch',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId, seatId } = sessionSeatParamSchema.parse(request.params);
      const res = await sessionsService.switchSeat({
        sessionId,
        userId: request.authUser!.userId,
        seatId,
      });
      return okResponse(
        res.noop ? 'You are already sitting in this seat.' : 'Seat changed successfully.',
        res,
      );
    },
  );

  app.delete(
    '/api/v1/sessions/:sessionId/seats/me',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId } = sessionIdParamSchema.parse(request.params);
      const res = await sessionsService.leaveSeat({
        sessionId,
        userId: request.authUser!.userId,
      });
      return okResponse(res.noop ? 'You do not occupy a seat.' : 'Left seat successfully.', res);
    },
  );

  app.post(
    '/api/v1/sessions/:sessionId/seats/:seatId/remove',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId, seatId } = sessionSeatParamSchema.parse(request.params);
      const res = await sessionsService.removeSeatOccupant({
        sessionId,
        actorUserId: request.authUser!.userId,
        seatId,
      });
      return okResponse(
        res.noop ? 'Seat is already empty.' : 'Seat occupant removed successfully.',
        res,
      );
    },
  );

  app.delete(
    '/api/v1/sessions/:sessionId/seats/:seatId',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId, seatId } = sessionSeatParamSchema.parse(request.params);
      const res = await sessionsService.removeSeatOccupant({
        sessionId,
        actorUserId: request.authUser!.userId,
        seatId,
      });
      return okResponse(
        res.noop ? 'Seat is already empty.' : 'Seat occupant removed successfully.',
        res,
      );
    },
  );

  app.post('/api/v1/sessions/:sessionId/token', { preHandler: requireUserAuth }, async (request) => {
    const { sessionId } = sessionIdParamSchema.parse(request.params);
    const token = await sessionsService.issueToken(sessionId, request.authUser!.userId);
    return okResponse('LiveKit token issued successfully.', token);
  });

  // Session roles, host, co-hosts, mute & removal
  app.patch(
    '/api/v1/sessions/:sessionId/participants/:userId/role',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId, userId } = sessionUserParamSchema.parse(request.params);
      const body = changeSessionRoleBodySchema.parse(request.body);
      const updated = await sessionsService.changeParticipantRole({
        sessionId,
        actorUserId: request.authUser!.userId,
        targetUserId: userId,
        nextRole: body.role,
      });
      return okResponse('Participant session role updated.', updated);
    },
  );

  app.post(
    '/api/v1/sessions/:sessionId/participants/:userId/mute',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId, userId } = sessionUserParamSchema.parse(request.params);
      const updated = await sessionsService.setMuted({
        sessionId,
        actorUserId: request.authUser!.userId,
        targetUserId: userId,
        muted: true,
      });
      return okResponse('Participant muted.', updated);
    },
  );

  app.post(
    '/api/v1/sessions/:sessionId/participants/:userId/unmute',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId, userId } = sessionUserParamSchema.parse(request.params);
      const updated = await sessionsService.setMuted({
        sessionId,
        actorUserId: request.authUser!.userId,
        targetUserId: userId,
        muted: false,
      });
      return okResponse('Participant unmuted.', updated);
    },
  );

  app.post(
    '/api/v1/sessions/:sessionId/participants/:userId/remove',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId, userId } = sessionUserParamSchema.parse(request.params);
      const body = removeParticipantBodySchema.parse(request.body ?? {});
      const removed = await sessionsService.removeParticipant({
        sessionId,
        actorUserId: request.authUser!.userId,
        targetUserId: userId,
        reason: body.reason,
      });
      return okResponse('Participant removed from session.', removed);
    },
  );

  app.post(
    '/api/v1/sessions/:sessionId/host/transfer',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId } = sessionIdParamSchema.parse(request.params);
      const body = transferHostBodySchema.parse(request.body);
      const updated = await sessionsService.changeParticipantRole({
        sessionId,
        actorUserId: request.authUser!.userId,
        targetUserId: body.targetUserId,
        nextRole: 'HOST',
      });
      return okResponse('Session host transferred successfully.', updated);
    },
  );

  app.post(
    '/api/v1/sessions/:sessionId/transfer-primary-host',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId } = sessionIdParamSchema.parse(request.params);
      const body = transferHostBodySchema.parse(request.body);
      const updated = await sessionsService.changeParticipantRole({
        sessionId,
        actorUserId: request.authUser!.userId,
        targetUserId: body.targetUserId,
        nextRole: 'HOST',
      });
      return okResponse('Primary host transferred successfully.', updated);
    },
  );

  app.post(
    '/api/v1/sessions/:sessionId/co-hosts',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId } = sessionIdParamSchema.parse(request.params);
      const body = addCoHostBodySchema.parse(request.body);
      const updated = await sessionsService.changeParticipantRole({
        sessionId,
        actorUserId: request.authUser!.userId,
        targetUserId: body.userId,
        nextRole: 'CO_HOST',
        coHostPermissions: body.permissions,
      });
      return okResponse('Co-host assigned successfully.', updated);
    },
  );

  app.post(
    '/api/v1/sessions/:sessionId/hosts',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId } = sessionIdParamSchema.parse(request.params);
      const body = addCoHostBodySchema.parse(request.body);
      const updated = await sessionsService.changeParticipantRole({
        sessionId,
        actorUserId: request.authUser!.userId,
        targetUserId: body.userId,
        nextRole: 'CO_HOST',
        coHostPermissions: body.permissions,
      });
      return okResponse('Host assigned successfully.', updated);
    },
  );

  app.patch(
    '/api/v1/sessions/:sessionId/hosts/:userId/permissions',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId, userId } = sessionUserParamSchema.parse(request.params);
      const body = updateCoHostPermissionsBodySchema.parse(request.body);
      const updated = await sessionsService.updateCoHostPermissions({
        sessionId,
        actorUserId: request.authUser!.userId,
        targetUserId: userId,
        canClearChat: body.canClearChat,
      });
      return okResponse('Co-host permissions updated successfully.', updated);
    },
  );

  app.delete(
    '/api/v1/sessions/:sessionId/co-hosts/:userId',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId, userId } = sessionUserParamSchema.parse(request.params);
      const updated = await sessionsService.changeParticipantRole({
        sessionId,
        actorUserId: request.authUser!.userId,
        targetUserId: userId,
        nextRole: 'LISTENER',
        stripManagementRole: true,
      });
      return okResponse('Co-host removed successfully.', updated);
    },
  );

  app.delete(
    '/api/v1/sessions/:sessionId/hosts/:userId',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId, userId } = sessionUserParamSchema.parse(request.params);
      const updated = await sessionsService.changeParticipantRole({
        sessionId,
        actorUserId: request.authUser!.userId,
        targetUserId: userId,
        nextRole: 'LISTENER',
        stripManagementRole: true,
      });
      return okResponse('Co-host removed successfully.', updated);
    },
  );

  app.post(
    '/api/v1/sessions/:sessionId/heartbeat',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId } = sessionIdParamSchema.parse(request.params);
      const body = sessionHeartbeatBodySchema.parse(request.body ?? {});
      const res = await sessionsService.heartbeat({
        sessionId,
        userId: request.authUser!.userId,
        connectionId: body.connectionId,
        isBackgrounded: body.isBackgrounded,
      });
      return okResponse('Session heartbeat recorded.', res);
    },
  );

  app.post(
    '/api/v1/sessions/:sessionId/presence/state',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId } = sessionIdParamSchema.parse(request.params);
      const body = sessionPresenceStateBodySchema.parse(request.body);
      const res = await sessionsService.heartbeat({
        sessionId,
        userId: request.authUser!.userId,
        connectionId: body.connectionId,
        isBackgrounded: body.isBackgrounded,
      });
      return okResponse('Session background state updated.', res);
    },
  );

  // Speaker requests + direct stage promote/demote
  app.post(
    '/api/v1/sessions/:sessionId/speaker-requests',
    { preHandler: requireUserAuth },
    async (request, reply) => {
      const { sessionId } = sessionIdParamSchema.parse(request.params);
      const req = await sessionsService.requestSpeaker(sessionId, request.authUser!.userId);
      return sendCreated(reply, 'Speaker request submitted.', { request: req });
    },
  );

  app.get(
    '/api/v1/sessions/:sessionId/speaker-requests',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId } = sessionIdParamSchema.parse(request.params);
      const requests = await sessionsService.listSpeakerRequests(
        sessionId,
        request.authUser!.userId,
      );
      return okResponse('Speaker requests loaded.', { requests });
    },
  );

  app.post(
    '/api/v1/sessions/:sessionId/speaker-requests/:requestId/approve',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId, requestId } = sessionRequestParamSchema.parse(request.params);
      const res = await sessionsService.reviewSpeakerRequest({
        sessionId,
        requestId,
        reviewerUserId: request.authUser!.userId,
        approve: true,
      });
      return okResponse('Speaker request approved.', res);
    },
  );

  app.post(
    '/api/v1/sessions/:sessionId/speaker-requests/:requestId/reject',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId, requestId } = sessionRequestParamSchema.parse(request.params);
      const res = await sessionsService.reviewSpeakerRequest({
        sessionId,
        requestId,
        reviewerUserId: request.authUser!.userId,
        approve: false,
      });
      return okResponse('Speaker request rejected.', res);
    },
  );

  app.post(
    '/api/v1/sessions/:sessionId/participants/:userId/promote',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId, userId } = sessionUserParamSchema.parse(request.params);
      const updated = await sessionsService.changeParticipantRole({
        sessionId,
        actorUserId: request.authUser!.userId,
        targetUserId: userId,
        nextRole: 'SPEAKER',
        preserveManagementOnStageChange: true,
      });
      return okResponse('Participant promoted to speaker.', updated);
    },
  );

  app.post(
    '/api/v1/sessions/:sessionId/participants/:userId/demote',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId, userId } = sessionUserParamSchema.parse(request.params);
      const updated = await sessionsService.changeParticipantRole({
        sessionId,
        actorUserId: request.authUser!.userId,
        targetUserId: userId,
        nextRole: 'LISTENER',
        preserveManagementOnStageChange: true,
      });
      return okResponse('Participant demoted to listener.', updated);
    },
  );

  app.patch(
    '/api/v1/sessions/:sessionId/participants/:userId/stage',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId, userId } = sessionUserParamSchema.parse(request.params);
      const body = changeStagePositionBodySchema.parse(request.body);
      const updated = await sessionsService.changeParticipantRole({
        sessionId,
        actorUserId: request.authUser!.userId,
        targetUserId: userId,
        nextRole: body.stagePosition === 'SPEAKER' ? 'SPEAKER' : 'LISTENER',
        preserveManagementOnStageChange: true,
      });
      return okResponse('Participant stage position updated.', updated);
    },
  );

  // Session-scoped Chat APIs
  app.get('/api/v1/sessions/:sessionId/messages', { preHandler: requireUserAuth }, async (request) => {
    const { sessionId } = sessionIdParamSchema.parse(request.params);
    const q = paginationQuerySchema.parse(request.query);
    const chat = await sessionsService.listMessages(sessionId, request.authUser!.userId, q);
    return okResponse('Session messages loaded.', chat);
  });


  app.post(
    '/api/v1/sessions/:sessionId/messages',
    { preHandler: requireUserAuth },
    async (request, reply) => {
      const { sessionId } = sessionIdParamSchema.parse(request.params);
      const body = sendSessionChatBodySchema.parse(request.body);
      const res = await sessionsService.postMessage({
        sessionId,
        senderUserId: request.authUser!.userId,
        body: body.body,
        idempotencyKey: readIdempotencyHeader(request, body.idempotencyKey),
      });
      if (res.created) {
        return sendCreated(reply, 'Message sent.', { message: res.message });
      }
      return okResponse('Message delivered (idempotent replay).', { message: res.message });
    },
  );

  app.post(
    '/api/v1/sessions/:sessionId/messages/clear',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId } = sessionIdParamSchema.parse(request.params);
      const cleared = await sessionsService.clearChat({
        sessionId,
        actorUserId: request.authUser!.userId,
      });
      return okResponse('Room chat cleared successfully.', cleared);
    },
  );

  app.delete(
    '/api/v1/sessions/:sessionId/messages/:messageId',
    { preHandler: requireUserAuth },
    async (request) => {
      const { sessionId, messageId } = sessionMessageParamSchema.parse(request.params);
      const deleted = await sessionsService.deleteMessage({
        sessionId,
        messageId,
        actorUserId: request.authUser!.userId,
      });
      return okResponse('Message deleted.', deleted);
    },
  );
}
