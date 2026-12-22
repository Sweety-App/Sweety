import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { submitUserReport } from '../../database/queries/admin.queries.js';
import {
  dismissRoomInvitation,
  listPendingRoomInvitations,
} from '../../database/queries/room-invitations.queries.js';
import { listUserSpaceInvitations } from '../../database/queries/spaces.queries.js';
import {
  acceptFriendRequest,
  cancelFriendRequest,
  declineFriendRequest,
  getFriendDetails,
  getRelationshipStatus,
  listFriendRequests,
  listFriends,
  listIncomingFriendRequests,
  listNotifications,
  listOutgoingFriendRequests,
  markAllNotificationsRead,
  markNotificationRead,
  removeFriend,
  sendFriendRequest,
} from '../../database/queries/social.queries.js';
import { blockUser, listBlockedUsers, unblockUser } from '../../database/queries/users.queries.js';
import { createRequireUserAuth } from '../../middleware/auth.middleware.js';
import type { FirebaseTokenVerifier } from '../auth/auth.model.js';
import { submitReportSchema } from '../../types/contracts.js';
import { AppError } from '../../utils/errors.js';
import type { MessagingRealtimeHub } from '../realtime/messaging.ws.js';
import { RedisProvider } from '../../providers/redis.provider.js';

const notificationIdParamSchema = z.object({
  notificationId: z.string().uuid('Invalid notification ID.'),
});

const invitationIdParamSchema = z.object({
  invitationId: z.string().uuid('Invalid invitation ID.'),
});

const userIdParamSchema = z.object({
  userId: z.string().uuid('Invalid user ID.'),
});

const friendIdParamSchema = z.object({
  friendId: z.string().uuid('Invalid friend user ID.'),
});

const targetUserParamSchema = z.object({
  targetUserId: z.string().uuid('Invalid target user ID.'),
});

const requestIdParamSchema = z.object({
  requestId: z.string().uuid('Invalid friend request ID.'),
});

const friendRequestBodySchema = z
  .object({
    targetUserId: z.string().uuid('Invalid target user ID.'),
  })
  .strict();

const blockUserBodySchema = z
  .object({
    targetUserId: z.string().uuid('Invalid target user ID.'),
  })
  .strict();

const paginationQuerySchema = z.object({
  cursor: z.string().trim().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(30),
});

export interface SocialRoutesDeps {
  pool: Pool;
  env: AppEnv;
  redis: RedisProvider;
  realtimeHub?: MessagingRealtimeHub;
  verifyFirebaseToken?: FirebaseTokenVerifier;
}

export function registerSocialRoutes(app: FastifyInstance, deps: SocialRoutesDeps): void {
  const { pool, env, realtimeHub } = deps;
  const requireUserAuth = createRequireUserAuth(pool, env, deps.redis, deps.verifyFirebaseToken);

  const friendWriteRateLimit =
    env.NODE_ENV === 'test'
      ? undefined
      : {
        rateLimit: {
          max: 30,
          timeWindow: '1 minute',
        },
      };

  app.get('/api/v1/friends', { preHandler: requireUserAuth }, async (request) => {
    const query = paginationQuerySchema.parse(request.query);
    return listFriends(pool, request.authUser!.userId, query);
  });

  app.get('/api/v1/friends/requests', { preHandler: requireUserAuth }, async (request) => {
    return listFriendRequests(pool, request.authUser!.userId);
  });

  app.get('/api/v1/friends/requests/incoming', { preHandler: requireUserAuth }, async (request) => {
    const query = paginationQuerySchema.parse(request.query);
    return listIncomingFriendRequests(pool, request.authUser!.userId, query);
  });

  app.get('/api/v1/friends/requests/outgoing', { preHandler: requireUserAuth }, async (request) => {
    const query = paginationQuerySchema.parse(request.query);
    return listOutgoingFriendRequests(pool, request.authUser!.userId, query);
  });

  app.get('/api/v1/friends/status/:userId', { preHandler: requireUserAuth }, async (request) => {
    const { userId } = userIdParamSchema.parse(request.params);
    const status = await getRelationshipStatus(pool, request.authUser!.userId, userId);
    if (!status) {
      throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
    }
    return status;
  });

  app.get('/api/v1/friends/:friendId', { preHandler: requireUserAuth }, async (request) => {
    const { friendId } = friendIdParamSchema.parse(request.params);
    const friend = await getFriendDetails(pool, request.authUser!.userId, friendId);
    if (!friend) {
      throw new AppError(404, 'FRIENDSHIP_NOT_FOUND', 'Friendship record not found.');
    }
    return { friend };
  });

  app.delete(
    '/api/v1/friends/:friendId',
    { preHandler: requireUserAuth, config: friendWriteRateLimit },
    async (request, reply) => {
      const { friendId } = friendIdParamSchema.parse(request.params);
      await removeFriend(pool, request.authUser!.userId, friendId);
      realtimeHub?.broadcastSocialRelationshipEvent({
        userId: request.authUser!.userId,
        peerUserId: friendId,
        kind: 'friend_removed',
      });
      return reply.code(204).send();
    },
  );

  app.post(
    '/api/v1/friends/requests',
    { preHandler: requireUserAuth, config: friendWriteRateLimit },
    async (request, reply) => {
      const { targetUserId } = friendRequestBodySchema.parse(request.body);
      const result = await sendFriendRequest(pool, request.authUser!.userId, targetUserId);
      realtimeHub?.broadcastSocialRelationshipEvent({
        userId: request.authUser!.userId,
        peerUserId: targetUserId,
        kind: result.crossedRequestAccepted ? 'request_accepted' : 'request_sent',
        requestId: result.requestId,
      });
      return reply.code(result.crossedRequestAccepted ? 200 : 201).send(result);
    },
  );

  app.post(
    '/api/v1/friends/requests/:requestId/accept',
    { preHandler: requireUserAuth, config: friendWriteRateLimit },
    async (request, reply) => {
      const { requestId } = requestIdParamSchema.parse(request.params);
      const res = await acceptFriendRequest(pool, requestId, request.authUser!.userId);
      realtimeHub?.broadcastSocialRelationshipEvent({
        userId: res.receiverUserId,
        peerUserId: res.senderUserId,
        kind: 'request_accepted',
        requestId: res.requestId,
      });
      return reply.code(204).send();
    },
  );

  const handleRejectRequest = async (request: FastifyRequest, reply: FastifyReply) => {
    const { requestId } = requestIdParamSchema.parse(request.params);
    const res = await declineFriendRequest(pool, requestId, request.authUser!.userId);
    realtimeHub?.broadcastSocialRelationshipEvent({
      userId: res.receiverUserId,
      peerUserId: res.senderUserId,
      kind: 'request_rejected',
      requestId: res.requestId,
    });
    return reply.code(204).send();
  };

  app.post(
    '/api/v1/friends/requests/:requestId/reject',
    { preHandler: requireUserAuth, config: friendWriteRateLimit },
    handleRejectRequest,
  );

  app.post(
    '/api/v1/friends/requests/:requestId/decline',
    { preHandler: requireUserAuth, config: friendWriteRateLimit },
    handleRejectRequest,
  );

  app.delete(
    '/api/v1/friends/requests/:requestId',
    { preHandler: requireUserAuth, config: friendWriteRateLimit },
    async (request, reply) => {
      const { requestId } = requestIdParamSchema.parse(request.params);
      const res = await cancelFriendRequest(pool, requestId, request.authUser!.userId);
      realtimeHub?.broadcastSocialRelationshipEvent({
        userId: res.senderUserId,
        peerUserId: res.receiverUserId,
        kind: 'request_cancelled',
        requestId: res.requestId,
      });
      return reply.code(204).send();
    },
  );

  app.get('/api/v1/notifications', { preHandler: requireUserAuth }, async (request) => {
    const query = paginationQuerySchema.parse(request.query);
    return listNotifications(pool, request.authUser!.userId, query);
  });

  app.patch(
    '/api/v1/notifications/:notificationId/read',
    { preHandler: requireUserAuth },
    async (request, reply) => {
      const { notificationId } = notificationIdParamSchema.parse(request.params);
      const updated = await markNotificationRead(pool, notificationId, request.authUser!.userId);
      if (!updated) {
        throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found.');
      }
      return reply.code(204).send();
    },
  );

  app.post('/api/v1/notifications/read-all', { preHandler: requireUserAuth }, async (request) => {
    const updatedCount = await markAllNotificationsRead(pool, request.authUser!.userId);
    return { updatedCount };
  });

  app.get('/api/v1/invitations', { preHandler: requireUserAuth }, async (request) => {
    const [invitations, spaceInvitations] = await Promise.all([
      listPendingRoomInvitations(pool, request.authUser!.userId),
      listUserSpaceInvitations(pool, request.authUser!.userId).catch(() => []),
    ]);
    return { invitations, spaceInvitations };
  });

  app.post(
    '/api/v1/invitations/:invitationId/dismiss',
    { preHandler: requireUserAuth },
    async (request, reply) => {
      const { invitationId } = invitationIdParamSchema.parse(request.params);
      const dismissed = await dismissRoomInvitation(pool, invitationId, request.authUser!.userId);
      if (!dismissed) {
        throw new AppError(404, 'INVITATION_NOT_FOUND', 'Pending invitation not found.');
      }
      return reply.code(204).send();
    },
  );

  app.get('/api/v1/blocks', { preHandler: requireUserAuth }, async (request) => {
    const blockedUsers = await listBlockedUsers(pool, request.authUser!.userId);
    return { blockedUsers };
  });

  app.post('/api/v1/blocks', { preHandler: requireUserAuth }, async (request, reply) => {
    const { targetUserId } = blockUserBodySchema.parse(request.body);
    await blockUser(pool, request.authUser!.userId, targetUserId);
    realtimeHub?.broadcastSocialRelationshipEvent({
      userId: request.authUser!.userId,
      peerUserId: targetUserId,
      kind: 'user_blocked',
    });
    return reply.code(204).send();
  });

  app.delete('/api/v1/blocks/:targetUserId', { preHandler: requireUserAuth }, async (request, reply) => {
    const { targetUserId } = targetUserParamSchema.parse(request.params);
    await unblockUser(pool, request.authUser!.userId, targetUserId);
    realtimeHub?.broadcastSocialRelationshipEvent({
      userId: request.authUser!.userId,
      peerUserId: targetUserId,
      kind: 'user_blocked',
    });
    return reply.code(204).send();
  });

  app.post('/api/v1/reports', { preHandler: requireUserAuth }, async (request, reply) => {
    const body = submitReportSchema.parse(request.body);
    const result = await submitUserReport(pool, {
      reporterUserId: request.authUser!.userId,
      targetType: body.targetType,
      targetId: body.targetId,
      reason: body.reason,
      details: body.details,
      alsoBlockUser: body.alsoBlockUser,
    });
    return reply.code(201).send(result);
  });
}
