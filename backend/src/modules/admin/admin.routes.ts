import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import {
  adminForceCloseRoom,
  adminKickRoomParticipant,
  adminUpdateUserRole,
  adminUpdateUserStatus,
  changeAdminOperatorPassword,
  getAdminBySessionToken,
  getAdminOverview,
  getAdminPlatformSettings,
  getAdminRoomDetail,
  getAdminUserDetail,
  listAdminAuditLogs,
  listAdminReports,
  listAdminRooms,
  listAdminUsers,
  resolveAdminReport,
  updateAdminPlatformSettings,
} from '../../database/queries/admin.queries.js';
import type { AppEnv } from '../../config/env.js';
import type { LiveKitAdapter } from '../../providers/livekit.provider.js';
import type { RedisProvider } from '../../providers/redis.provider.js';
import { revokeAccessSessionsInRedis } from '../auth/auth.model.js';
import {
  type AdminSessionUser,
  PLATFORM_ROLES,
  REPORT_STATUSES,
  REPORT_TARGET_TYPES,
  ROOM_CATEGORIES,
  ROOM_STATUSES,
  USER_ACCOUNT_STATUSES,
  adminChangePasswordSchema,
  adminReasonSchema,
  adminResolveReportSchema,
  adminSettingsUpdateSchema,
  adminUpdateUserRoleSchema,
  adminUpdateUserStatusSchema,
} from '../../types/contracts.js';
import { AppError } from '../../utils/errors.js';
import {
  createRequireAdminPermission,
  extractAdminSessionToken,
  hashAdminPassword,
  verifyAdminPassword,
} from '../economy/admin-wallet.routes.js';
import type { MessagingRealtimeHub } from '../realtime/messaging.ws.js';
import type { RoomEventBus } from '../rooms/room-events.service.js';
import type { RoomPresenceService } from '../rooms/room-presence.service.js';

const userIdParamSchema = z.object({
  userId: z.string().uuid('Invalid user ID.'),
});

const roomIdParamSchema = z.object({
  roomId: z.string().uuid('Invalid room ID.'),
});

const kickParticipantParamSchema = z.object({
  roomId: z.string().uuid('Invalid room ID.'),
  userId: z.string().uuid('Invalid user ID.'),
});

const reportIdParamSchema = z.object({
  reportId: z.string().uuid('Invalid report ID.'),
});

const adminUsersQuerySchema = z.object({
  q: z.string().trim().max(128).optional(),
  status: z.enum(['all', ...USER_ACCOUNT_STATUSES]).optional().default('all'),
  role: z.enum(['all', ...PLATFORM_ROLES]).optional().default('all'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const adminRoomsQuerySchema = z.object({
  q: z.string().trim().max(128).optional(),
  status: z.enum(['all', ...ROOM_STATUSES]).optional().default('all'),
  category: z.enum(['all', ...ROOM_CATEGORIES]).optional().default('all'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const adminReportsQuerySchema = z.object({
  q: z.string().trim().max(128).optional(),
  status: z.enum(['all', ...REPORT_STATUSES]).optional().default('all'),
  targetType: z.enum(['all', ...REPORT_TARGET_TYPES]).optional().default('all'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const adminAuditLogsQuerySchema = z.object({
  q: z.string().trim().max(128).optional(),
  action: z.string().trim().max(64).optional().default('all'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

const adminReasonBodySchema = z
  .object({
    reason: adminReasonSchema,
  })
  .strict();

export interface AdminRoutesDeps {
  pool: Pool;
  env?: AppEnv;
  redis?: RedisProvider;
  livekitAdapter?: LiveKitAdapter;
  realtimeHub?: MessagingRealtimeHub;
  roomEventBus?: RoomEventBus;
  roomPresence?: RoomPresenceService;
}

export function registerAdminRoutes(app: FastifyInstance, deps: AdminRoutesDeps): void {
  const { pool, env, redis, livekitAdapter, realtimeHub, roomEventBus, roomPresence } = deps;
  const requireAdminPermission = createRequireAdminPermission(pool);

  async function propagateUserRestrictionRevocation(targetUserId: string): Promise<void> {
    const res = await pool.query<{ id: string }>(
      `SELECT id FROM auth_sessions WHERE user_id = $1 AND revoked_at >= now() - INTERVAL '2 minutes'`,
      [targetUserId],
    );
    const revokedIds = res.rows.map((r) => r.id);
    if (revokedIds.length > 0 && env) {
      await revokeAccessSessionsInRedis(redis, env, revokedIds);
    }
    realtimeHub?.disconnectUserSockets(targetUserId, 'account_restricted');
  }

  app.post('/api/v1/admin/auth/change-password', async (request, reply) => {
    const token = extractAdminSessionToken(request);
    if (!token) {
      throw new AppError(401, 'ADMIN_UNAUTHORIZED', 'Administrator authentication required.');
    }
    const operator = await getAdminBySessionToken(pool, token);
    if (!operator) {
      throw new AppError(401, 'ADMIN_UNAUTHORIZED', 'Invalid or expired administrator session.');
    }

    const body = adminChangePasswordSchema.parse(request.body);
    await changeAdminOperatorPassword(pool, {
      adminId: operator.id,
      actorRole: operator.role,
      currentPassword: body.currentPassword,
      verifyPassword: verifyAdminPassword,
      hashPassword: hashAdminPassword,
      newPassword: body.newPassword,
    });
    return reply.code(204).send();
  });

  app.get(
    '/api/v1/admin/overview',
    { preHandler: requireAdminPermission('reports.read') },
    async () => {
      return getAdminOverview(pool);
    },
  );

  app.get(
    '/api/v1/admin/users',
    { preHandler: requireAdminPermission('users.read') },
    async (request) => {
      const params = adminUsersQuerySchema.parse(request.query);
      return listAdminUsers(pool, params);
    },
  );

  app.get(
    '/api/v1/admin/users/:userId',
    { preHandler: requireAdminPermission('users.read') },
    async (request) => {
      const { userId } = userIdParamSchema.parse(request.params);
      const user = await getAdminUserDetail(pool, userId);
      if (!user) {
        throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
      }
      return { user };
    },
  );

  app.post(
    '/api/v1/admin/users/:userId/status',
    { preHandler: requireAdminPermission('users.status.write') },
    async (request, reply) => {
      const { userId } = userIdParamSchema.parse(request.params);
      const body = adminUpdateUserStatusSchema.parse(request.body);
      const operator = (request as FastifyRequest & { adminOperator: AdminSessionUser }).adminOperator;
      await adminUpdateUserStatus(pool, {
        actorAdminId: operator.id,
        actorRole: operator.role,
        targetUserId: userId,
        status: body.status,
        reason: body.reason,
      });
      if (body.status !== 'active') {
        await propagateUserRestrictionRevocation(userId);
      }
      return reply.code(204).send();
    },
  );

  app.patch(
    '/api/v1/admin/users/:userId/role',
    { preHandler: requireAdminPermission('users.role.write', true) },
    async (request, reply) => {
      const { userId } = userIdParamSchema.parse(request.params);
      const body = adminUpdateUserRoleSchema.parse(request.body);
      const operator = (request as FastifyRequest & { adminOperator: AdminSessionUser }).adminOperator;
      await adminUpdateUserRole(pool, {
        actorAdminId: operator.id,
        actorRole: operator.role,
        targetUserId: userId,
        role: body.role,
        reason: body.reason,
      });
      return reply.code(204).send();
    },
  );

  app.get(
    '/api/v1/admin/rooms',
    { preHandler: requireAdminPermission('rooms.read') },
    async (request) => {
      const params = adminRoomsQuerySchema.parse(request.query);
      return listAdminRooms(pool, params);
    },
  );

  app.get(
    '/api/v1/admin/rooms/:roomId',
    { preHandler: requireAdminPermission('rooms.read') },
    async (request) => {
      const { roomId } = roomIdParamSchema.parse(request.params);
      const room = await getAdminRoomDetail(pool, roomId);
      if (!room) {
        throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
      }
      return { room };
    },
  );

  app.post(
    '/api/v1/admin/rooms/:roomId/close',
    { preHandler: requireAdminPermission('rooms.moderate') },
    async (request, reply) => {
      const { roomId } = roomIdParamSchema.parse(request.params);
      const body = adminReasonBodySchema.parse(request.body);
      const operator = (request as FastifyRequest & { adminOperator: AdminSessionUser }).adminOperator;
      const closed = await adminForceCloseRoom(pool, {
        actorAdminId: operator.id,
        actorRole: operator.role,
        roomId,
        reason: body.reason,
      });
      if (roomEventBus) {
        await roomEventBus.publish({
          type: 'room.ended',
          roomId,
          version: 1,
          data: { endedByAdminId: operator.id, reason: body.reason },
        });
      } else {
        realtimeHub?.broadcastRoomEnded(roomId);
      }
      await livekitAdapter?.deleteRoom({ livekitRoomName: closed.livekitRoomName }).catch(() => {});
      return reply.code(204).send();
    },
  );

  app.post(
    '/api/v1/admin/rooms/:roomId/participants/:userId/kick',
    { preHandler: requireAdminPermission('rooms.moderate') },
    async (request, reply) => {
      const { roomId, userId } = kickParticipantParamSchema.parse(request.params);
      const body = adminReasonBodySchema.parse(request.body);
      const operator = (request as FastifyRequest & { adminOperator: AdminSessionUser }).adminOperator;
      const kicked = await adminKickRoomParticipant(pool, {
        actorAdminId: operator.id,
        actorRole: operator.role,
        roomId,
        targetUserId: userId,
        reason: body.reason,
      });
      await roomPresence?.clearAllUserConnectionsInRoom(roomId, userId).catch(() => {});
      if (roomEventBus) {
        await roomEventBus.publish({
          type: 'participant.removed',
          roomId,
          version: 1,
          data: { userId, actorAdminId: operator.id, reason: body.reason },
        });
      } else {
        realtimeHub?.unsubscribeUserFromRoom(userId, roomId, 'kick');
      }
      if (kicked.participantIdentity) {
        await livekitAdapter
          ?.removeParticipant({
            livekitRoomName: kicked.livekitRoomName,
            identity: kicked.participantIdentity,
          })
          .catch(() => {});
      }
      return reply.code(204).send();
    },
  );

  app.get(
    '/api/v1/admin/reports',
    { preHandler: requireAdminPermission('reports.read') },
    async (request) => {
      const params = adminReportsQuerySchema.parse(request.query);
      return listAdminReports(pool, params);
    },
  );

  app.post(
    '/api/v1/admin/reports/:reportId/resolve',
    { preHandler: requireAdminPermission('reports.resolve') },
    async (request, reply) => {
      const { reportId } = reportIdParamSchema.parse(request.params);
      const body = adminResolveReportSchema.parse(request.body);
      const operator = (request as FastifyRequest & { adminOperator: AdminSessionUser }).adminOperator;
      await resolveAdminReport(pool, {
        reportId,
        actorAdminId: operator.id,
        actorRole: operator.role,
        status: body.status,
        resolutionNote: body.resolutionNote,
        linkedAction: body.linkedAction,
      });
      if (body.linkedAction === 'suspend_user' || body.linkedAction === 'ban_user') {
        const repRes = await pool.query<{ target_user_id: string | null }>(
          `SELECT target_user_id FROM reports WHERE id = $1`,
          [reportId],
        );
        const targetUid = repRes.rows[0]?.target_user_id;
        if (targetUid) {
          await propagateUserRestrictionRevocation(targetUid);
        }
      }
      return reply.code(204).send();
    },
  );

  app.get(
    '/api/v1/admin/audit-logs',
    { preHandler: requireAdminPermission('audit_logs.read') },
    async (request) => {
      const params = adminAuditLogsQuerySchema.parse(request.query);
      return listAdminAuditLogs(pool, params);
    },
  );

  app.get(
    '/api/v1/admin/settings',
    { preHandler: requireAdminPermission('settings.read') },
    async () => {
      const settings = await getAdminPlatformSettings(pool);
      return { settings };
    },
  );

  app.patch(
    '/api/v1/admin/settings',
    { preHandler: requireAdminPermission('settings.write', true) },
    async (request) => {
      const body = adminSettingsUpdateSchema.parse(request.body);
      const operator = (request as FastifyRequest & { adminOperator: AdminSessionUser }).adminOperator;
      const settings = await updateAdminPlatformSettings(pool, {
        actorAdminId: operator.id,
        ...body,
      });
      return { settings };
    },
  );
}
