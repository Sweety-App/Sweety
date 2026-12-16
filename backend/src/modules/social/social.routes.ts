import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { submitUserReport } from '../../database/queries/admin.queries.js';
import {
  dismissRoomInvitation,
  listPendingRoomInvitations,
} from '../../database/queries/room-invitations.queries.js';
import {
  listFriends,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../../database/queries/social.queries.js';
import { blockUser, listBlockedUsers, unblockUser } from '../../database/queries/users.queries.js';
import { createRequireUserAuth } from '../../middleware/auth.middleware.js';
import { submitReportSchema } from '../../types/contracts.js';
import { AppError } from '../../utils/errors.js';

const notificationIdParamSchema = z.object({
  notificationId: z.string().uuid('Invalid notification ID.'),
});

const invitationIdParamSchema = z.object({
  invitationId: z.string().uuid('Invalid invitation ID.'),
});

const targetUserParamSchema = z.object({
  targetUserId: z.string().uuid('Invalid target user ID.'),
});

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
}

export function registerSocialRoutes(app: FastifyInstance, deps: SocialRoutesDeps): void {
  const { pool, env } = deps;
  const requireUserAuth = createRequireUserAuth(pool, env);

  app.get('/api/v1/friends', { preHandler: requireUserAuth }, async (request) => {
    const query = paginationQuerySchema.parse(request.query);
    return listFriends(pool, request.authUser!.userId, query);
  });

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
    const invitations = await listPendingRoomInvitations(pool, request.authUser!.userId);
    return { invitations };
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
    return reply.code(204).send();
  });

  app.delete('/api/v1/blocks/:targetUserId', { preHandler: requireUserAuth }, async (request, reply) => {
    const { targetUserId } = targetUserParamSchema.parse(request.params);
    await unblockUser(pool, request.authUser!.userId, targetUserId);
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
