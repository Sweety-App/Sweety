import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import type { LiveKitAdapter } from '../../providers/livekit.provider.js';
import {
  activateRoom,
  cancelSpeakerRequest,
  closeRoomByHost,
  createRoom,
  createRoomInviteLink,
  getRoomDetail,
  insertRoomMessageResult,
  inviteUserToRoom,
  joinRoom,
  leaveRoom,
  listLiveRooms,
  listRecentRooms,
  listRoomCategoryStats,
  listRoomInviteLinks,
  listRoomMessages,
  listRoomParticipants,
  listSpeakerRequests,
  listTrendingRooms,
  regenerateRoomInviteLink,
  rejectSpeakerRequest,
  requestToSpeak,
  resolveRoomInviteLink,
  revokeRoomInviteLink,
  transferHostOwnership,
} from '../../database/queries/rooms.queries.js';
import { createRequireUserAuth } from '../../middleware/auth.middleware.js';
import type { FirebaseTokenVerifier } from '../auth/auth.model.js';
import {
  createRoomInvitationSchema,
  createRoomSchema,
  emptyLifecycleActionSchema,
  joinRoomSchema,
  listRoomsQuerySchema,
  messageHistoryQuerySchema,
  sendMessageSchema,
  transferHostSchema,
} from '../../types/contracts.js';
import { AppError } from '../../utils/errors.js';
import type { MessagingRealtimeHub } from '../realtime/messaging.ws.js';
import { approveSpeakerRequestWithLiveKit } from '../voice/livekit/livekit.moderation.service.js';
import { registerVoiceControllerRoutes } from '../voice/voice.controller.js';
import { issueVoiceRoomToken } from '../voice/voice.service.js';

const roomIdParamSchema = z.object({
  roomId: z.string().uuid('Invalid room ID.'),
});

const invitationIdParamSchema = z.object({
  roomId: z.string().uuid('Invalid room ID.'),
  invitationId: z.string().uuid('Invalid invitation ID.'),
});

const invitationTokenParamSchema = z.object({
  token: z
    .string()
    .trim()
    .min(16, 'Invalid invitation token.')
    .max(256, 'Invalid invitation token.'),
});

const requestIdParamSchema = z.object({
  roomId: z.string().uuid('Invalid room ID.'),
  requestId: z.string().uuid('Invalid request ID.'),
});

const roomDetailQuerySchema = z
  .object({
    invitationToken: z.string().trim().min(16).max(256).optional(),
  })
  .strict()
  .default({});

const paginationOnlyQuerySchema = z.object({
  cursor: z.string().trim().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(30).optional().default(15),
});

function readIdempotencyKey(
  request: FastifyRequest,
  bodyKey?: string,
): string | undefined {
  if (bodyKey) return bodyKey;
  const headerVal = request.headers['idempotency-key'];
  if (typeof headerVal !== 'string' || !headerVal.trim()) return undefined;
  const trimmed = headerVal.trim();
  if (trimmed.length < 8 || trimmed.length > 128) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Idempotency-Key header must be between 8 and 128 characters.',
    );
  }
  return trimmed;
}

export interface RoomRoutesDeps {
  pool: Pool;
  env: AppEnv;
  livekitAdapter: LiveKitAdapter;
  inviteResolveMaxPerMinute?: number;
  realtimeHub?: MessagingRealtimeHub;
  verifyFirebaseToken?: FirebaseTokenVerifier;
}

export function registerRoomRoutes(app: FastifyInstance, deps: RoomRoutesDeps): void {
  const { pool, env, livekitAdapter, realtimeHub } = deps;
  const requireUserAuth = createRequireUserAuth(pool, env, deps.verifyFirebaseToken);

  const createRoomRateLimit =
    env.NODE_ENV === 'test'
      ? undefined
      : {
          rateLimit: {
            max: 10,
            timeWindow: '1 minute',
          },
        };

  const inviteRateLimit =
    deps.inviteResolveMaxPerMinute !== undefined
      ? {
          rateLimit: {
            max: deps.inviteResolveMaxPerMinute,
            timeWindow: '1 minute',
          },
        }
      : env.NODE_ENV === 'test'
        ? undefined
        : {
            rateLimit: {
              max: 20,
              timeWindow: '1 minute',
            },
          };

  const handleDiscoverRooms = async (request: FastifyRequest) => {
    const query = listRoomsQuerySchema.parse(request.query);
    return listLiveRooms(pool, request.authUser!.userId, query);
  };

  app.get('/api/v1/rooms', { preHandler: requireUserAuth }, handleDiscoverRooms);
  app.get('/api/v1/rooms/discover', { preHandler: requireUserAuth }, handleDiscoverRooms);

  app.get('/api/v1/rooms/trending', { preHandler: requireUserAuth }, async (request) => {
    const query = paginationOnlyQuerySchema.parse(request.query);
    return listTrendingRooms(pool, request.authUser!.userId, query);
  });

  app.get('/api/v1/rooms/recent', { preHandler: requireUserAuth }, async (request) => {
    const query = paginationOnlyQuerySchema.parse(request.query);
    return listRecentRooms(pool, request.authUser!.userId, query);
  });

  app.get('/api/v1/rooms/categories', { preHandler: requireUserAuth }, async (request) => {
    const categories = await listRoomCategoryStats(pool, request.authUser!.userId);
    return { categories };
  });

  app.post(
    '/api/v1/rooms',
    { config: createRoomRateLimit, preHandler: requireUserAuth },
    async (request, reply) => {
      const body = createRoomSchema.parse(request.body);
      const idempotencyKey = readIdempotencyKey(request, body.idempotencyKey);
      const room = await createRoom(
        pool,
        request.authUser!.userId,
        { ...body, idempotencyKey },
        {
          createdTtlSeconds: env.ROOM_CREATED_TTL_SECONDS,
          idleTtlSeconds: env.ROOM_IDLE_TTL_SECONDS,
          emptyGraceSeconds: env.ROOM_EMPTY_GRACE_SECONDS,
          hostReconnectGraceSeconds: env.ROOM_HOST_RECONNECT_GRACE_SECONDS,
          pendingJoinTtlSeconds: env.ROOM_PENDING_JOIN_TTL_SECONDS,
          allowEventHostMultiRoom: env.ALLOW_EVENT_HOST_MULTI_ROOM,
          eventHostMaxActiveRooms: env.EVENT_HOST_MAX_ACTIVE_ROOMS,
        },
        livekitAdapter,
      );
      return reply.code(201).send({ room });
    },
  );

  app.get('/api/v1/rooms/:roomId', { preHandler: requireUserAuth }, async (request) => {
    const { roomId } = roomIdParamSchema.parse(request.params);
    const q = roomDetailQuerySchema.parse(request.query ?? {});
    const headerToken =
      typeof request.headers['x-room-invitation'] === 'string' &&
      request.headers['x-room-invitation'].trim().length >= 16
        ? request.headers['x-room-invitation'].trim()
        : undefined;
    const invitationToken = q.invitationToken ?? headerToken;

    const room = await getRoomDetail(pool, roomId, request.authUser!.userId, {
      invitationToken,
    });
    if (!room) {
      throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
    }
    return { room };
  });

  app.post('/api/v1/rooms/:roomId/activate', { preHandler: requireUserAuth }, async (request) => {
    const { roomId } = roomIdParamSchema.parse(request.params);
    if (request.body !== undefined) {
      emptyLifecycleActionSchema.parse(request.body);
    }
    const room = await activateRoom(pool, roomId, request.authUser!.userId, livekitAdapter);
    return { room };
  });

  app.post('/api/v1/rooms/:roomId/join', { preHandler: requireUserAuth }, async (request) => {
    const { roomId } = roomIdParamSchema.parse(request.params);
    const body = request.body === undefined ? {} : joinRoomSchema.parse(request.body);
    const headerToken =
      typeof request.headers['x-room-invitation'] === 'string' &&
      request.headers['x-room-invitation'].trim().length >= 16
        ? request.headers['x-room-invitation'].trim()
        : undefined;
    const idempotencyKey = readIdempotencyKey(request, body.idempotencyKey);

    const room = await joinRoom(pool, roomId, request.authUser!.userId, {
      invitationToken: body.invitationToken ?? headerToken,
      idempotencyKey,
      pendingJoinTtlSeconds: env.ROOM_PENDING_JOIN_TTL_SECONDS,
      livekitAdapter,
    });

    const tokenPayload = await issueVoiceRoomToken(
      { pool, env, livekitAdapter },
      { roomId: room.id, userId: request.authUser!.userId },
    );

    return {
      room,
      ...tokenPayload,
    };
  });

  app.post(
    '/api/v1/rooms/:roomId/leave',
    { preHandler: requireUserAuth },
    async (request, reply) => {
      const { roomId } = roomIdParamSchema.parse(request.params);
      if (request.body !== undefined) {
        emptyLifecycleActionSchema.parse(request.body);
      }
      await leaveRoom(pool, roomId, request.authUser!.userId);
      realtimeHub?.unsubscribeUserFromRoom(request.authUser!.userId, roomId, 'left');
      return reply.code(204).send();
    },
  );

  const handleCloseOrEndRoom = async (request: FastifyRequest) => {
    const { roomId } = roomIdParamSchema.parse(request.params);
    if (request.body !== undefined) {
      emptyLifecycleActionSchema.parse(request.body);
    }
    const room = await closeRoomByHost(pool, roomId, request.authUser!.userId, livekitAdapter);
    realtimeHub?.broadcastRoomEnded(roomId);
    return { room };
  };

  app.post('/api/v1/rooms/:roomId/close', { preHandler: requireUserAuth }, handleCloseOrEndRoom);
  app.post('/api/v1/rooms/:roomId/end', { preHandler: requireUserAuth }, handleCloseOrEndRoom);

  app.post(
    '/api/v1/rooms/:roomId/transfer-host',
    { preHandler: requireUserAuth },
    async (request) => {
      const { roomId } = roomIdParamSchema.parse(request.params);
      const body = transferHostSchema.parse(request.body);
      const room = await transferHostOwnership(
        pool,
        {
          roomId,
          currentHostUserId: request.authUser!.userId,
          targetUserId: body.targetUserId,
          allowEventHostMultiRoom: env.ALLOW_EVENT_HOST_MULTI_ROOM,
          eventHostMaxActiveRooms: env.EVENT_HOST_MAX_ACTIVE_ROOMS,
        },
        livekitAdapter,
      );
      return { room };
    },
  );

  app.get(
    '/api/v1/rooms/:roomId/participants',
    { preHandler: requireUserAuth },
    async (request) => {
      const { roomId } = roomIdParamSchema.parse(request.params);
      const room = await getRoomDetail(pool, roomId, request.authUser!.userId);
      if (!room) {
        throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
      }
      return listRoomParticipants(pool, roomId, request.authUser!.userId);
    },
  );

  app.get(
    '/api/v1/rooms/:roomId/speaker-requests',
    { preHandler: requireUserAuth },
    async (request) => {
      const { roomId } = roomIdParamSchema.parse(request.params);
      const room = await getRoomDetail(pool, roomId, request.authUser!.userId);
      if (!room) throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
      if (room.myRole !== 'host' && room.myRole !== 'moderator') {
        throw new AppError(403, 'FORBIDDEN', 'Only host or moderators can review speaker requests.');
      }
      return listSpeakerRequests(pool, roomId);
    },
  );

  const handleRaiseHand = async (request: FastifyRequest, reply: FastifyReply) => {
    const { roomId } = roomIdParamSchema.parse(request.params);
    if (request.body !== undefined) {
      emptyLifecycleActionSchema.parse(request.body);
    }
    const result = await requestToSpeak(pool, {
      roomId,
      userId: request.authUser!.userId,
    });
    return reply.code(result.alreadyPending ? 200 : 201).send(result);
  };

  const handleCancelRaiseHand = async (request: FastifyRequest, reply: FastifyReply) => {
    const { roomId } = roomIdParamSchema.parse(request.params);
    await cancelSpeakerRequest(pool, {
      roomId,
      userId: request.authUser!.userId,
    });
    return reply.code(204).send();
  };

  const handleApproveSpeakerRequest = async (request: FastifyRequest) => {
    const { roomId, requestId } = requestIdParamSchema.parse(request.params);
    if (request.body !== undefined) {
      emptyLifecycleActionSchema.parse(request.body);
    }
    return approveSpeakerRequestWithLiveKit({
      pool,
      livekitAdapter,
      roomId,
      requestId,
      reviewerUserId: request.authUser!.userId,
    });
  };

  app.post('/api/v1/rooms/:roomId/speaker-requests', { preHandler: requireUserAuth }, handleRaiseHand);
  app.post('/api/v1/rooms/:roomId/raise-hand', { preHandler: requireUserAuth }, handleRaiseHand);

  app.delete('/api/v1/rooms/:roomId/speaker-requests/me', { preHandler: requireUserAuth }, handleCancelRaiseHand);
  app.delete('/api/v1/rooms/:roomId/raise-hand', { preHandler: requireUserAuth }, handleCancelRaiseHand);

  app.post(
    '/api/v1/rooms/:roomId/speaker-requests/:requestId/approve',
    { preHandler: requireUserAuth },
    handleApproveSpeakerRequest,
  );
  app.post(
    '/api/v1/rooms/:roomId/speaker-requests/:requestId/accept',
    { preHandler: requireUserAuth },
    handleApproveSpeakerRequest,
  );

  app.post(
    '/api/v1/rooms/:roomId/speaker-requests/:requestId/reject',
    { preHandler: requireUserAuth },
    async (request) => {
      const { roomId, requestId } = requestIdParamSchema.parse(request.params);
      if (request.body !== undefined) {
        emptyLifecycleActionSchema.parse(request.body);
      }
      return rejectSpeakerRequest(pool, {
        roomId,
        requestId,
        reviewerUserId: request.authUser!.userId,
      });
    },
  );

  app.get(
    '/api/v1/rooms/:roomId/messages',
    { preHandler: requireUserAuth },
    async (request) => {
      const { roomId } = roomIdParamSchema.parse(request.params);
      const query = messageHistoryQuerySchema.parse(request.query);
      const room = await getRoomDetail(pool, roomId, request.authUser!.userId);
      if (!room) throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
      if (room.isBannedFromRoom) {
        throw new AppError(403, 'ROOM_BANNED', 'You have been removed from this room.');
      }
      if (!room.myRole) {
        throw new AppError(403, 'NOT_ROOM_MEMBER', 'Join the room before viewing chat messages.');
      }
      return listRoomMessages(pool, roomId, request.authUser!.userId, query);
    },
  );

  app.post(
    '/api/v1/rooms/:roomId/messages',
    { preHandler: requireUserAuth },
    async (request, reply) => {
      const { roomId } = roomIdParamSchema.parse(request.params);
      const body = sendMessageSchema.parse(request.body);
      const idempotencyKey = readIdempotencyKey(request, body.idempotencyKey);
      const room = await getRoomDetail(pool, roomId, request.authUser!.userId);
      if (!room || room.status !== 'live') {
        throw new AppError(404, 'ROOM_NOT_FOUND', 'Live room not found.');
      }
      if (room.isBannedFromRoom) {
        throw new AppError(403, 'ROOM_BANNED', 'You have been removed from this room.');
      }
      if (!room.myRole) {
        throw new AppError(403, 'NOT_ROOM_MEMBER', 'Join the room before sending chat messages.');
      }
      const result = await insertRoomMessageResult(pool, {
        roomId,
        senderUserId: request.authUser!.userId,
        body: body.body,
        idempotencyKey,
      });

      if (result.created && realtimeHub) {
        void realtimeHub.broadcastRoomMessage(roomId, result.message, result.cursor).catch(() => {});
      }

      return reply.code(result.created ? 201 : 200).send({ message: result.message });
    },
  );

  app.post(
    '/api/v1/rooms/:roomId/invitations',
    { config: inviteRateLimit, preHandler: requireUserAuth },
    async (request, reply) => {
      const { roomId } = roomIdParamSchema.parse(request.params);
      const body = createRoomInvitationSchema.parse(request.body ?? {});

      if (body.targetUserId) {
        const result = await inviteUserToRoom(pool, {
          roomId,
          inviterUserId: request.authUser!.userId,
          targetUserId: body.targetUserId,
        });
        return reply.code(201).send(result);
      }

      const link = await createRoomInviteLink(pool, {
        roomId,
        creatorUserId: request.authUser!.userId,
        maxUses: body.maxUses ?? env.ROOM_MAX_INVITATION_USES_DEFAULT,
        expiresInMinutes: body.expiresInMinutes ?? 1440,
        publicAppLinkBaseUrl: env.PUBLIC_APP_LINK_BASE_URL,
      });
      return reply.code(201).send(link);
    },
  );

  app.get(
    '/api/v1/rooms/:roomId/invitations',
    { preHandler: requireUserAuth },
    async (request) => {
      const { roomId } = roomIdParamSchema.parse(request.params);
      const invitations = await listRoomInviteLinks(pool, roomId, request.authUser!.userId);
      return { invitations };
    },
  );

  app.post(
    '/api/v1/rooms/:roomId/invitations/:invitationId/regenerate',
    { config: inviteRateLimit, preHandler: requireUserAuth },
    async (request, reply) => {
      const { roomId, invitationId } = invitationIdParamSchema.parse(request.params);
      const body = createRoomInvitationSchema.parse(request.body ?? {});
      const link = await regenerateRoomInviteLink(pool, {
        roomId,
        invitationId,
        actorUserId: request.authUser!.userId,
        maxUses: body.maxUses,
        expiresInMinutes: body.expiresInMinutes,
        publicAppLinkBaseUrl: env.PUBLIC_APP_LINK_BASE_URL,
      });
      return reply.code(201).send(link);
    },
  );

  app.delete(
    '/api/v1/rooms/:roomId/invitations/:invitationId',
    { preHandler: requireUserAuth },
    async (request) => {
      const { roomId, invitationId } = invitationIdParamSchema.parse(request.params);
      const invitation = await revokeRoomInviteLink(pool, {
        roomId,
        invitationId,
        actorUserId: request.authUser!.userId,
      });
      return { invitation };
    },
  );

  app.get(
    '/api/v1/room-invitations/:token',
    { config: inviteRateLimit, preHandler: requireUserAuth },
    async (request) => {
      const { token } = invitationTokenParamSchema.parse(request.params);
      return resolveRoomInviteLink(pool, {
        rawToken: token,
        viewerUserId: request.authUser!.userId,
      });
    },
  );

  registerVoiceControllerRoutes(app, {
    pool,
    env,
    livekitAdapter,
    requireUserAuth,
    onParticipantRemoved: (roomId, userId, reason) => {
      realtimeHub?.unsubscribeUserFromRoom(userId, roomId, reason);
    },
  });
}
