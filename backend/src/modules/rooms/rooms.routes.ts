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
  reconnectRoomMembership,
  regenerateRoomInviteLink,
  rejectSpeakerRequest,
  requestToSpeak,
  requireActiveRoomMembership,
  resolveRoomInviteLink,
  revokeRoomInviteLink,
  transferHostOwnership,
  insertRoomSystemMessage
} from '../../database/queries/rooms.queries.js';
import { createRequireUserAuth } from '../../middleware/auth.middleware.js';
import type { FirebaseTokenVerifier } from '../auth/auth.model.js';
import { resolveRoomPermissions } from './room-permissions.service.js';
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
import type { Room2RedisLayer } from '../room2/redis.services.js';
import { syncLegacyRoomProjection } from '../room2/legacy-sync.js';
import type { RoomEventBus } from './room-events.service.js';
import type { RoomPresenceService } from './room-presence.service.js';
import { approveSpeakerRequestWithLiveKit } from '../voice/livekit/livekit.moderation.service.js';
import { registerVoiceControllerRoutes } from '../voice/voice.controller.js';
import { issueVoiceRoomToken } from '../voice/voice.service.js';
import { RedisProvider } from '../../providers/redis.provider.js';

const heartbeatBodySchema = z
  .object({
    connectionId: z
      .string()
      .trim()
      .min(4, 'Connection ID must be at least 4 characters.')
      .max(128, 'Connection ID cannot exceed 128 characters.'),
    deviceLabel: z.string().trim().max(80).optional(),
    isTyping: z.boolean().optional(),
  })
  .strict();

const disconnectPresenceBodySchema = z
  .object({
    connectionId: z
      .string()
      .trim()
      .min(4, 'Connection ID must be at least 4 characters.')
      .max(128, 'Connection ID cannot exceed 128 characters.'),
  })
  .strict();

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
  redis: RedisProvider;
  livekitAdapter: LiveKitAdapter;
  inviteResolveMaxPerMinute?: number;
  realtimeHub?: MessagingRealtimeHub;
  roomPresence?: RoomPresenceService;
  roomEventBus?: RoomEventBus;
  room2RedisLayer?: Room2RedisLayer;
  verifyFirebaseToken?: FirebaseTokenVerifier;
}

export function registerRoomRoutes(app: FastifyInstance, deps: RoomRoutesDeps): void {
  const { pool, env, livekitAdapter, realtimeHub, roomPresence, roomEventBus, room2RedisLayer } = deps;
  const requireUserAuth = createRequireUserAuth(pool, env, deps.redis, deps.verifyFirebaseToken);

  const publishSystemMessage = async (input: {
    roomId: string;
    userId: string;
    body: string;
    idempotencyKey: string;
  }) => {
    const result = await insertRoomSystemMessage(pool, input);

    if (result.created && realtimeHub) {
      await realtimeHub.broadcastRoomMessage(
        input.roomId,
        result.message,
        result.cursor,
      );
    }

    return result;
  };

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
      if (roomEventBus) {
        await roomEventBus.publish({
          type: 'room.created',
          roomId: room.id,
          version: room.version ?? 1,
          data: {
            hostUserId: room.host.id,
            status: room.status,
            visibility: room.visibility,
          },
        });
        if (room.status === 'live') {
          await roomEventBus.publish({
            type: 'room.started',
            roomId: room.id,
            version: room.version ?? 1,
            data: { hostUserId: room.host.id },
          });
        }
      }
      await syncLegacyRoomProjection(pool, room.id).catch(() => { });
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
    if (roomEventBus) {
      await roomEventBus.publish({
        type: 'room.started',
        roomId: room.id,
        version: room.version ?? 1,
        data: { hostUserId: room.host.id },
      });
    }
    await syncLegacyRoomProjection(pool, room.id).catch(() => { });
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
      { pool, env, livekitAdapter, roomPresence, roomEventBus },
      { roomId: room.id, userId: request.authUser!.userId },
    );

    // Create and broadcast the room-joined system message.
    const userResult = await pool.query<{
      username: string | null;
      display_name: string;
    }>(
      `SELECT u.username, up.display_name
   FROM users u
   JOIN user_profiles up ON up.user_id = u.id
   WHERE u.id = $1
   LIMIT 1`,
      [request.authUser!.userId],
    );

    const displayName =
      userResult.rows[0]?.display_name ||
      userResult.rows[0]?.username ||
      'Someone';

    await publishSystemMessage({
      roomId: room.id,
      userId: request.authUser!.userId,
      body: `${displayName} joined your room.`,
      idempotencyKey: `system:join:${room.id}:${request.authUser!.userId}:${idempotencyKey ?? room.version ?? 1}`,
    });

    if (roomEventBus) {
      const ver = room.version ?? 1;
      await roomEventBus.publish({
        type: 'participant.joined',
        roomId: room.id,
        version: ver,
        data: {
          userId: request.authUser!.userId,
          role: tokenPayload.role,
          seatIndex: room.mySeatIndex,
        },
      });
      await roomEventBus.publish({
        type: 'room.participants_updated',
        roomId: room.id,
        version: ver,
        data: { reason: 'participant_joined' },
      });
      await roomEventBus.publish({
        type: 'room.capacity_updated',
        roomId: room.id,
        version: ver,
        data: {
          participantCount: room.participantCount,
          maxParticipants: room.maxParticipants,
          speakerCount: room.speakerCount,
          maxSpeakers: room.maxSpeakers,
        },
      });
    }

    await syncLegacyRoomProjection(pool, room.id).catch(() => { });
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

      const userId = request.authUser!.userId;

      // 1. Fetch the user's active membership before leaving.
      const participantResult = await pool.query<{
        id: string;
        username: string | null;
        display_name: string;
      }>(
        `SELECT
         rp.id,
         u.username,
         up.display_name
       FROM room_participants rp
       JOIN users u
         ON u.id = rp.user_id
       JOIN user_profiles up
         ON up.user_id = u.id
       WHERE rp.room_id = $1
         AND rp.user_id = $2
         AND rp.left_at IS NULL
         AND rp.status IN ('pending', 'joined')
       ORDER BY rp.joined_at DESC
       LIMIT 1`,
        [roomId, userId],
      );

      const participant = participantResult.rows[0];

      const displayName =
        participant?.display_name ||
        participant?.username ||
        'Someone';

      const membershipId = participant?.id;

      // 2. Clear all active connections.
      await roomPresence
        ?.clearAllUserConnectionsInRoom(roomId, userId)
        .catch(() => { });

      // 3. Perform the actual leave operation.
      const leftOutcome = await leaveRoom(pool, roomId, userId);

      // 4. Remove the user from realtime room subscriptions.
      realtimeHub?.unsubscribeUserFromRoom(userId, roomId, 'left');

      // 5. Save and broadcast the system chat message exactly once.
      // This is outside the roomEventBus condition so it also works
      // when roomEventBus is not configured.
      if (leftOutcome.left && membershipId) {
        await publishSystemMessage({
          roomId,
          userId,
          body: `${displayName} left your room.`,
          idempotencyKey: `system:leave:${roomId}:${membershipId}`,
        });
      }

      // 6. Publish room lifecycle events.
      if (leftOutcome.left && roomEventBus) {
        const roomSnap = await getRoomDetail(
          pool,
          roomId,
          userId,
        ).catch(() => null);

        const ver = roomSnap?.version ?? 1;

        await roomEventBus.publish({
          type: 'participant.left',
          roomId,
          version: ver,
          data: {
            userId,
            reason: 'explicit_leave',
            remainingParticipants: leftOutcome.remainingParticipants,
          },
        });

        await roomEventBus.publish({
          type: 'room.participants_updated',
          roomId,
          version: ver,
          data: {
            reason: 'participant_left',
          },
        });

        await roomEventBus.publish({
          type: 'room.capacity_updated',
          roomId,
          version: ver,
          data: {
            participantCount: leftOutcome.remainingParticipants,
          },
        });
      }

      // 7. Synchronize the legacy room projection.
      await syncLegacyRoomProjection(pool, roomId).catch(() => { });

      return reply.code(204).send();
    },
  );

  const handleCloseOrEndRoom = async (request: FastifyRequest) => {
    const { roomId } = roomIdParamSchema.parse(request.params);
    if (request.body !== undefined) {
      emptyLifecycleActionSchema.parse(request.body);
    }
    const room = await closeRoomByHost(pool, roomId, request.authUser!.userId, livekitAdapter);
    if (roomEventBus) {
      await roomEventBus.publish({
        type: 'room.ended',
        roomId,
        version: room.version ?? 1,
        data: { endedByUserId: request.authUser!.userId },
      });
    } else {
      realtimeHub?.broadcastRoomEnded(roomId);
    }
    await syncLegacyRoomProjection(pool, roomId).catch(() => { });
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
      if (roomEventBus) {
        const ver = room.version ?? 1;
        await roomEventBus.publish({
          type: 'participant.promoted',
          roomId,
          version: ver,
          data: {
            userId: body.targetUserId,
            role: 'host',
            reason: 'host_transferred',
          },
        });
        await roomEventBus.publish({
          type: 'participant.role_changed',
          roomId,
          version: ver,
          data: {
            userId: body.targetUserId,
            role: 'host',
          },
        });
        await roomEventBus.publish({
          type: 'room.participants_updated',
          roomId,
          version: ver,
          data: { reason: 'host_transferred' },
        });
      }
      await syncLegacyRoomProjection(pool, roomId).catch(() => { });
      return { room };
    },
  );

  app.post(
    '/api/v1/rooms/:roomId/reconnect',
    { preHandler: requireUserAuth },
    async (request) => {
      const { roomId } = roomIdParamSchema.parse(request.params);
      if (request.body !== undefined) {
        emptyLifecycleActionSchema.parse(request.body);
      }
      const { room, roomVersion, role, seatIndex } = await reconnectRoomMembership(
        pool,
        roomId,
        request.authUser!.userId,
        livekitAdapter,
      );
      const tokenPayload = await issueVoiceRoomToken(
        { pool, env, livekitAdapter, roomPresence, roomEventBus },
        { roomId: room.id, userId: request.authUser!.userId },
      );
      if (roomEventBus) {
        await roomEventBus.publish({
          type: 'participant.reconnected',
          roomId: room.id,
          version: roomVersion,
          data: {
            userId: request.authUser!.userId,
            role,
            seatIndex,
          },
        });
        await roomEventBus.publish({
          type: 'room.participants_updated',
          roomId: room.id,
          version: roomVersion,
          data: { reason: 'participant_reconnected' },
        });
      }
      return {
        room,
        ...tokenPayload,
      };
    },
  );

  app.post(
    '/api/v1/rooms/:roomId/heartbeat',
    { preHandler: requireUserAuth },
    async (request) => {
      const { roomId } = roomIdParamSchema.parse(request.params);
      const body = heartbeatBodySchema.parse(request.body);
      if (!roomPresence) {
        throw new AppError(
          503,
          'PRESENCE_UNAVAILABLE',
          'Real-time presence service is not configured.',
        );
      }
      return roomPresence.heartbeat({
        roomId,
        userId: request.authUser!.userId,
        connectionId: body.connectionId,
        deviceLabel: body.deviceLabel,
        isTyping: body.isTyping,
      });
    },
  );

  app.post(
    '/api/v1/rooms/:roomId/presence/disconnect',
    { preHandler: requireUserAuth },
    async (request) => {
      const { roomId } = roomIdParamSchema.parse(request.params);
      const body = disconnectPresenceBodySchema.parse(request.body);
      await requireActiveRoomMembership(pool, roomId, request.authUser!.userId, {
        allowedRoomStatuses: ['live', 'ended', 'expired'],
        requireMember: true,
      });
      if (!roomPresence) {
        return { removed: false, remainingConnectionsForUser: 0 };
      }
      return roomPresence.disconnectDeviceConnection({
        roomId,
        userId: request.authUser!.userId,
        connectionId: body.connectionId,
      });
    },
  );

  const enrichParticipantsWithPresence = async <T extends { userId: string }>(
    roomId: string,
    items: T[],
  ) => {
    if (!roomPresence) return items;
    const snap = await roomPresence.getRoomPresenceSnapshot(roomId);
    if (!snap.available) return items;
    return items.map((item) => ({
      ...item,
      isOnline: snap.onlineUserIds.has(item.userId),
      activeConnectionsCount: snap.connectionCountsByUser.get(item.userId) ?? 0,
    }));
  };

  app.get(
    '/api/v1/rooms/:roomId/snapshot',
    { preHandler: requireUserAuth },
    async (request) => {
      const { roomId } = roomIdParamSchema.parse(request.params);
      const membership = await requireActiveRoomMembership(pool, roomId, request.authUser!.userId, {
        allowedRoomStatuses: ['created', 'live', 'ended', 'expired'],
        requireMember: true,
        notMemberMessage: 'Join the room before requesting a room snapshot.',
      });
      const [room, participantDir] = await Promise.all([
        getRoomDetail(pool, roomId, request.authUser!.userId),
        listRoomParticipants(pool, roomId, request.authUser!.userId),
      ]);
      if (!room) {
        throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
      }
      const [speakers, listeners] = await Promise.all([
        enrichParticipantsWithPresence(roomId, participantDir.speakers),
        enrichParticipantsWithPresence(roomId, participantDir.listeners),
      ]);
      const myRole = room.myRole ?? participantDir.myRole ?? membership.role;
      const myPermissions = myRole
        ? resolveRoomPermissions(myRole, {
          seatIndex: room.mySeatIndex ?? membership.seatIndex,
          moderatorCanPublish: env.MODERATOR_CAN_PUBLISH_AUDIO,
        })
        : null;
      return {
        room,
        speakers,
        listeners,
        myRole,
        myPermissions,
        version: room.version ?? membership.roomVersion,
        serverTime: new Date().toISOString(),
      };
    },
  );

  app.get(
    '/api/v1/rooms/:roomId/participants',
    { preHandler: requireUserAuth },
    async (request) => {
      const { roomId } = roomIdParamSchema.parse(request.params);
      await requireActiveRoomMembership(pool, roomId, request.authUser!.userId, {
        allowedRoomStatuses: ['created', 'live', 'ended', 'expired'],
        requireMember: true,
        notMemberMessage: 'Join the room before viewing participants.',
      });
      const dir = await listRoomParticipants(pool, roomId, request.authUser!.userId);
      const [speakers, listeners] = await Promise.all([
        enrichParticipantsWithPresence(roomId, dir.speakers),
        enrichParticipantsWithPresence(roomId, dir.listeners),
      ]);
      return {
        speakers,
        listeners,
        myRole: dir.myRole,
      };
    },
  );

  app.get(
    '/api/v1/rooms/:roomId/speaker-requests',
    { preHandler: requireUserAuth },
    async (request) => {
      const { roomId } = roomIdParamSchema.parse(request.params);
      await requireActiveRoomMembership(pool, roomId, request.authUser!.userId, {
        allowedRoomStatuses: ['created', 'live'],
        requireMember: true,
        allowedRoles: ['host', 'moderator'],
        forbiddenMessage: 'Only host or moderators can review speaker requests.',
      });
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
    if (!result.alreadyPending && roomEventBus) {
      const roomSnap = await getRoomDetail(pool, roomId, request.authUser!.userId).catch(() => null);
      await roomEventBus.publish({
        type: 'speaker_request.created',
        roomId,
        version: roomSnap?.version ?? 1,
        data: {
          requestId: result.requestId,
          userId: request.authUser!.userId,
          requestedAt: result.requestedAt,
        },
      });
    }
    return reply.code(result.alreadyPending ? 200 : 201).send(result);
  };

  const handleCancelRaiseHand = async (request: FastifyRequest, reply: FastifyReply) => {
    const { roomId } = roomIdParamSchema.parse(request.params);
    const out = await cancelSpeakerRequest(pool, {
      roomId,
      userId: request.authUser!.userId,
    });
    if (out.cancelled && roomEventBus) {
      const roomSnap = await getRoomDetail(pool, roomId, request.authUser!.userId).catch(() => null);
      await roomEventBus.publish({
        type: 'room.participants_updated',
        roomId,
        version: roomSnap?.version ?? 1,
        data: { reason: 'speaker_request_cancelled', userId: request.authUser!.userId },
      });
    }
    return reply.code(204).send();
  };

  const handleApproveSpeakerRequest = async (request: FastifyRequest) => {
    const { roomId, requestId } = requestIdParamSchema.parse(request.params);
    if (request.body !== undefined) {
      emptyLifecycleActionSchema.parse(request.body);
    }
    const approved = await approveSpeakerRequestWithLiveKit({
      pool,
      livekitAdapter,
      roomId,
      requestId,
      reviewerUserId: request.authUser!.userId,
    });
    if (roomEventBus) {
      const roomSnap = await getRoomDetail(pool, roomId, request.authUser!.userId).catch(() => null);
      const ver = roomSnap?.version ?? 1;
      await roomEventBus.publish({
        type: 'speaker_request.approved',
        roomId,
        version: ver,
        data: {
          requestId,
          userId: approved.promotedUserId,
          seatIndex: approved.seatIndex,
          reviewedByUserId: request.authUser!.userId,
        },
      });
      await roomEventBus.publish({
        type: 'participant.promoted',
        roomId,
        version: ver,
        data: {
          userId: approved.promotedUserId,
          role: 'speaker',
          seatIndex: approved.seatIndex,
        },
      });
      await roomEventBus.publish({
        type: 'participant.role_changed',
        roomId,
        version: ver,
        data: {
          userId: approved.promotedUserId,
          role: 'speaker',
          seatIndex: approved.seatIndex,
        },
      });
      await roomEventBus.publish({
        type: 'room.participants_updated',
        roomId,
        version: ver,
        data: { reason: 'speaker_request_approved' },
      });
    }
    return approved;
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
      const rejected = await rejectSpeakerRequest(pool, {
        roomId,
        requestId,
        reviewerUserId: request.authUser!.userId,
      });
      if (roomEventBus) {
        const roomSnap = await getRoomDetail(pool, roomId, request.authUser!.userId).catch(() => null);
        await roomEventBus.publish({
          type: 'speaker_request.rejected',
          roomId,
          version: roomSnap?.version ?? 1,
          data: {
            requestId,
            userId: rejected.targetUserId,
            reviewedByUserId: request.authUser!.userId,
          },
        });
      }
      return rejected;
    },
  );

  app.get(
    '/api/v1/rooms/:roomId/messages',
    { preHandler: requireUserAuth },
    async (request) => {
      const { roomId } = roomIdParamSchema.parse(request.params);
      const query = messageHistoryQuerySchema.parse(request.query);
      await requireActiveRoomMembership(pool, roomId, request.authUser!.userId, {
        allowedRoomStatuses: ['created', 'live', 'ended', 'expired'],
        requireMember: true,
        notMemberMessage: 'Join the room before viewing chat messages.',
      });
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
      await requireActiveRoomMembership(pool, roomId, request.authUser!.userId, {
        allowedRoomStatuses: ['live'],
        requireMember: true,
        notMemberMessage: 'Join the room before sending chat messages.',
      });
      const result = await insertRoomMessageResult(pool, {
        roomId,
        senderUserId: request.authUser!.userId,
        body: body.body,
        idempotencyKey,
      });

      if (result.created && realtimeHub) {
        void realtimeHub.broadcastRoomMessage(roomId, result.message, result.cursor).catch(() => { });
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
    roomPresence,
    roomEventBus,
    room2RedisLayer,
    requireUserAuth,
    onParticipantRemoved: (roomId, userId, reason) => {
      realtimeHub?.unsubscribeUserFromRoom(userId, roomId, reason);
    },
  });
}
