import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { createRequireUserAuth } from '../../middleware/auth.middleware.js';
import { COVER_IMAGE_IDS, HOST_LEAVE_POLICIES } from '../../types/contracts.js';
import { AppError } from '../../utils/errors.js';
import type { FirebaseTokenVerifier } from '../auth/auth.model.js';
import { okResponse, sendCreated } from '../room2/response.js';
import { FAMILY_ROLES, SPACE_VISIBILITIES } from '../room2/room2.types.js';
import type { FamiliesService } from './families.service.js';
import type { RedisProvider } from '../../providers/redis.provider.js';

interface UserRoutesDeps {
  pool: Pool;
  env: AppEnv;
  redis: RedisProvider;
  verifyFirebaseToken?: FirebaseTokenVerifier;
}

const familyIdParamSchema = z.object({ familyId: z.string().uuid('Invalid Family ID.') });
const familyMemberParamSchema = z.object({
  familyId: z.string().uuid('Invalid Family ID.'),
  userId: z.string().uuid('Invalid user ID.'),
});

const createFamilySchema = z
  .object({
    name: z.string().trim().min(3).max(100),
    description: z.string().trim().max(500).nullable().optional(),
    tag: z.string().trim().min(2).max(12).nullable().optional(),
    coverImageId: z.enum(COVER_IMAGE_IDS).nullable().optional(),
    visibility: z.enum(SPACE_VISIBILITIES).optional().default('PUBLIC'),
    maxMembers: z.coerce.number().int().min(2).max(1000).optional().default(200),
  })
  .strict();

const updateFamilySchema = z
  .object({
    name: z.string().trim().min(3).max(100).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    tag: z.string().trim().min(2).max(12).nullable().optional(),
    coverImageId: z.enum(COVER_IMAGE_IDS).nullable().optional(),
    visibility: z.enum(SPACE_VISIBILITIES).optional(),
  })
  .strict();

const inviteMemberSchema = z
  .object({
    targetUserId: z.string().uuid('Target user ID must be a valid UUID.'),
    proposedRole: z.enum(['ADMIN', 'MODERATOR', 'MEMBER']).optional().default('MEMBER'),
  })
  .strict();

const changeRoleSchema = z
  .object({
    role: z.enum(FAMILY_ROLES),
  })
  .strict();

const transferSchema = z
  .object({
    targetUserId: z.string().uuid('Target user ID must be a valid UUID.'),
  })
  .strict();

const announcementSchema = z
  .object({
    title: z.string().trim().min(2).max(120),
    body: z.string().trim().min(1).max(1000),
    isPinned: z.boolean().optional().default(false),
  })
  .strict();

const startSessionSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    hostLeavePolicy: z.enum(HOST_LEAVE_POLICIES).optional(),
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
  })
  .strict()
  .default({});

const listFamiliesQuerySchema = z.object({
  mine: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  cursor: z.string().trim().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(30).optional().default(15),
});

function readIdempotencyHeader(request: FastifyRequest, bodyKey?: string): string | undefined {
  if (bodyKey) return bodyKey;
  const val = request.headers['idempotency-key'];
  if (typeof val !== 'string' || !val.trim()) return undefined;
  return val.trim().slice(0, 128);
}

export function registerFamilyRoutes(
  app: FastifyInstance,
  deps: {
    pool: Pool;
    env: AppEnv;
    redis: RedisProvider;
    familiesService: FamiliesService;
    verifyFirebaseToken?: FirebaseTokenVerifier;
  },
): void {
  const { pool, env, familiesService } = deps;
  const requireUserAuth = createRequireUserAuth(pool, env, deps.redis, deps.verifyFirebaseToken);

  app.post('/api/v1/families', { preHandler: requireUserAuth }, async (request, reply) => {
    const body = createFamilySchema.parse(request.body);
    const family = await familiesService.createFamily({
      ownerUserId: request.authUser!.userId,
      ...body,
    });
    return sendCreated(reply, 'Family created successfully.', { family });
  });

  app.get('/api/v1/families', { preHandler: requireUserAuth }, async (request) => {
    const q = listFamiliesQuerySchema.parse(request.query);
    const res = await familiesService.listFamilies(request.authUser!.userId, {
      mineOnly: q.mine,
      cursor: q.cursor,
      limit: q.limit,
    });
    return okResponse('Families fetched successfully.', res);
  });

  app.get('/api/v1/families/:familyId', { preHandler: requireUserAuth }, async (request) => {
    const { familyId } = familyIdParamSchema.parse(request.params);
    const family = await familiesService.getFamily(familyId, request.authUser!.userId);
    if (!family) throw new AppError(404, 'FAMILY_NOT_FOUND', 'Family not found.');
    return okResponse('Family loaded successfully.', { family });
  });

  app.patch('/api/v1/families/:familyId', { preHandler: requireUserAuth }, async (request) => {
    const { familyId } = familyIdParamSchema.parse(request.params);
    const body = updateFamilySchema.parse(request.body);
    const family = await familiesService.updateFamily({
      familyId,
      actorUserId: request.authUser!.userId,
      ...body,
    });
    return okResponse('Family updated successfully.', { family });
  });

  app.get('/api/v1/families/:familyId/members', { preHandler: requireUserAuth }, async (request) => {
    const { familyId } = familyIdParamSchema.parse(request.params);
    const members = await familiesService.listMembers(familyId, request.authUser!.userId);
    return okResponse('Family members loaded.', { members });
  });

  app.post(
    '/api/v1/families/:familyId/invitations',
    { preHandler: requireUserAuth },
    async (request, reply) => {
      const { familyId } = familyIdParamSchema.parse(request.params);
      const body = inviteMemberSchema.parse(request.body);
      const invitation = await familiesService.inviteMember({
        familyId,
        actorUserId: request.authUser!.userId,
        targetUserId: body.targetUserId,
        proposedRole: body.proposedRole,
      });
      return sendCreated(reply, 'Family invitation sent.', invitation);
    },
  );

  app.post('/api/v1/families/:familyId/join', { preHandler: requireUserAuth }, async (request) => {
    const { familyId } = familyIdParamSchema.parse(request.params);
    const family = await familiesService.joinFamily(familyId, request.authUser!.userId);
    return okResponse('Joined Family successfully.', { family });
  });

  app.patch(
    '/api/v1/families/:familyId/members/:userId/role',
    { preHandler: requireUserAuth },
    async (request) => {
      const { familyId, userId } = familyMemberParamSchema.parse(request.params);
      const body = changeRoleSchema.parse(request.body);
      const updated = await familiesService.changeMemberRole({
        familyId,
        actorUserId: request.authUser!.userId,
        targetUserId: userId,
        nextRole: body.role,
      });
      return okResponse('Family member role updated.', updated);
    },
  );

  app.delete(
    '/api/v1/families/:familyId/members/:userId',
    { preHandler: requireUserAuth },
    async (request) => {
      const { familyId, userId } = familyMemberParamSchema.parse(request.params);
      const removed = await familiesService.removeMember({
        familyId,
        actorUserId: request.authUser!.userId,
        targetUserId: userId,
      });
      return okResponse('Family member removed.', removed);
    },
  );

  app.post('/api/v1/families/:familyId/leave', { preHandler: requireUserAuth }, async (request) => {
    const { familyId } = familyIdParamSchema.parse(request.params);
    await familiesService.leaveFamily(familyId, request.authUser!.userId);
    return okResponse('Left Family successfully.', { familyId, left: true });
  });

  app.post(
    '/api/v1/families/:familyId/transfer-ownership',
    { preHandler: requireUserAuth },
    async (request) => {
      const { familyId } = familyIdParamSchema.parse(request.params);
      const body = transferSchema.parse(request.body);
      const family = await familiesService.transferOwnership(
        familyId,
        request.authUser!.userId,
        body.targetUserId,
      );
      return okResponse('Family ownership transferred.', { family });
    },
  );

  app.post(
    '/api/v1/families/:familyId/announcements',
    { preHandler: requireUserAuth },
    async (request, reply) => {
      const { familyId } = familyIdParamSchema.parse(request.params);
      const body = announcementSchema.parse(request.body);
      const announcement = await familiesService.publishAnnouncement({
        familyId,
        authorUserId: request.authUser!.userId,
        ...body,
      });
      return sendCreated(reply, 'Family announcement published.', { announcement });
    },
  );

  app.post(
    '/api/v1/families/:familyId/sessions',
    { preHandler: requireUserAuth },
    async (request, reply) => {
      const { familyId } = familyIdParamSchema.parse(request.params);
      const body = startSessionSchema.parse(request.body ?? {});
      const session = await familiesService.startSession({
        familyId,
        starterUserId: request.authUser!.userId,
        title: body.title,
        hostLeavePolicy: body.hostLeavePolicy,
        idempotencyKey: readIdempotencyHeader(request, body.idempotencyKey),
      });
      return sendCreated(reply, 'Family voice session started.', { session });
    },
  );

  app.get(
    '/api/v1/families/:familyId/sessions/active',
    { preHandler: requireUserAuth },
    async (request) => {
      const { familyId } = familyIdParamSchema.parse(request.params);
      const session = await familiesService.getActiveSession(familyId, request.authUser!.userId);
      return okResponse('Active Family voice session loaded.', { session });
    },
  );
}
