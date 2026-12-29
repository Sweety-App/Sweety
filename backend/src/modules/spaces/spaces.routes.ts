import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { createRequireUserAuth } from '../../middleware/auth.middleware.js';
import { COVER_IMAGE_IDS, HOST_LEAVE_POLICIES } from '../../types/contracts.js';
import { AppError } from '../../utils/errors.js';
import type { FirebaseTokenVerifier } from '../auth/auth.model.js';
import { okResponse, sendCreated } from '../room2/response.js';
import {
  SPACE_JOIN_POLICIES,
  SPACE_ROLES,
  SPACE_TYPES,
  SPACE_VISIBILITIES,
} from '../room2/room2.types.js';
import type { SpacesService } from './spaces.service.js';
import type { RedisProvider } from '../../providers/redis.provider.js';

const spaceIdParamSchema = z.object({
  spaceId: z.string().uuid('Invalid Space ID.'),
});

const spaceLookupParamSchema = z.object({
  spaceId: z
    .string()
    .trim()
    .refine(
      (val) =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(val) ||
        /^28\d{7}$/.test(val),
      'Invalid Space ID or public Space code.',
    ),
});

const memberParamSchema = z.object({
  spaceId: z.string().uuid('Invalid Space ID.'),
  userId: z.string().uuid('Invalid user ID.'),
});

const invitationIdParamSchema = z.object({
  invitationId: z.string().uuid('Invalid invitation ID.'),
});

const joinRequestIdParamSchema = z.object({
  requestId: z.string().uuid('Invalid join request ID.'),
});

const categorySchema = z.preprocess(
  (val) => (typeof val === 'string' ? val.trim().toLowerCase() : val),
  z.enum(['general', 'friendship', 'tech', 'music', 'languages', 'gaming', 'chill']),
);

const createSpaceBodySchema = z
  .object({
    name: z.string().trim().min(3, 'Space name must be 3-100 characters.').max(100),
    description: z.string().trim().max(500).nullable().optional(),
    category: categorySchema.optional().default('general'),
    language: z.string().trim().min(2).max(32).nullable().optional(),
    coverImageId: z.enum(COVER_IMAGE_IDS).nullable().optional(),
    coverImageUrl: z.string().trim().url().max(500).nullable().optional(),
    spaceType: z.enum(SPACE_TYPES).optional().default('PUBLIC_PARTY'),
    visibility: z.enum(SPACE_VISIBILITIES).optional(),
    defaultHostLeavePolicy: z.enum(HOST_LEAVE_POLICIES).optional().default('transfer'),
    settings: z
      .object({
        joinPolicy: z.enum(SPACE_JOIN_POLICIES).optional(),
        discoverable: z.boolean().optional(),
        allowGuestSessionJoin: z.boolean().optional(),
        emptySessionGraceSeconds: z.coerce.number().int().min(10).max(86400).optional(),
      })
      .strict()
      .optional(),
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
  })
  .strict();

const updateSpaceBodySchema = z
  .object({
    name: z.string().trim().min(3).max(100).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    category: categorySchema.optional(),
    language: z.string().trim().min(2).max(32).nullable().optional(),
    coverImageId: z.enum(COVER_IMAGE_IDS).nullable().optional(),
    visibility: z.enum(SPACE_VISIBILITIES).optional(),
    defaultHostLeavePolicy: z.enum(HOST_LEAVE_POLICIES).optional(),
    settings: z
      .object({
        joinPolicy: z.enum(SPACE_JOIN_POLICIES).optional(),
        discoverable: z.boolean().optional(),
        allowGuestSessionJoin: z.boolean().optional(),
        emptySessionGraceSeconds: z.coerce.number().int().min(10).max(86400).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const listSpacesQuerySchema = z.object({
  category: z.string().trim().max(32).optional(),
  spaceType: z.enum([...SPACE_TYPES, 'ALL'] as const).optional(),
  q: z.string().trim().max(64).optional(),
  hasActiveSession: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  mine: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  sort: z.enum(['active', 'trending', 'recommended', 'recent']).optional(),
  cursor: z.string().trim().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(30).optional().default(15),
});

const listMembersQuerySchema = z.object({
  role: z.enum(SPACE_ROLES).optional(),
  cursor: z.string().trim().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
});

const changeMemberRoleBodySchema = z
  .object({
    role: z.enum(['ADMIN', 'MODERATOR', 'MEMBER', 'GUEST']),
  })
  .strict();

const joinSpaceBodySchema = z
  .object({
    invitationToken: z.string().trim().min(16).max(256).optional(),
  })
  .strict()
  .default({});

const removeMemberQuerySchema = z.object({
  ban: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  permanent: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  reason: z.string().trim().max(300).optional(),
});

const removeMemberBodySchema = z
  .object({
    ban: z.boolean().optional(),
    permanentBlock: z.boolean().optional(),
    reason: z.string().trim().max(300).optional(),
  })
  .strict()
  .optional();

const transferOwnershipBodySchema = z
  .object({
    targetUserId: z.string().uuid('Target user ID must be a valid UUID.'),
  })
  .strict();

const createSpaceInviteBodySchema = z
  .object({
    targetUserId: z.string().uuid().optional(),
    proposedRole: z.enum(['ADMIN', 'MODERATOR', 'MEMBER', 'GUEST']).optional().default('MEMBER'),
    message: z.string().trim().max(300).optional(),
    maxUses: z.coerce.number().int().min(1).max(1000).optional(),
    expiresInMinutes: z.coerce.number().int().min(5).max(43200).optional(),
  })
  .strict();

const joinRequestBodySchema = z
  .object({
    message: z.string().trim().max(300).optional(),
  })
  .strict()
  .default({});

const rejectReasonBodySchema = z
  .object({
    reason: z.string().trim().max(300).optional(),
  })
  .strict()
  .default({});

const activityQuerySchema = z.object({
  cursor: z.string().trim().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
});

function readIdempotencyHeader(request: FastifyRequest, bodyKey?: string): string | undefined {
  if (bodyKey) return bodyKey;
  const val = request.headers['idempotency-key'];
  if (typeof val !== 'string' || !val.trim()) return undefined;
  return val.trim().slice(0, 128);
}

export function registerSpaceRoutes(
  app: FastifyInstance,
  deps: {
    pool: Pool;
    env: AppEnv;
    redis: RedisProvider;
    spacesService: SpacesService;
    verifyFirebaseToken?: FirebaseTokenVerifier;
  },
): void {
  const { pool, env, spacesService } = deps;
  const requireUserAuth = createRequireUserAuth(pool, env, deps.redis, deps.verifyFirebaseToken);

  app.post('/api/v1/spaces', { preHandler: requireUserAuth }, async (request, reply) => {
    const body = createSpaceBodySchema.parse(request.body);
    const space = await spacesService.createSpace({
      ownerUserId: request.authUser!.userId,
      name: body.name,
      description: body.description,
      category: body.category,
      language: body.language,
      coverImageId: body.coverImageId,
      coverImageUrl: body.coverImageUrl,
      spaceType: body.spaceType,
      visibility: body.visibility,
      defaultHostLeavePolicy: body.defaultHostLeavePolicy,
      settings: body.settings,
      idempotencyKey: readIdempotencyHeader(request, body.idempotencyKey),
    });
    return sendCreated(reply, 'Space created successfully.', { space });
  });

  app.get('/api/v1/spaces', { preHandler: requireUserAuth }, async (request) => {
    const q = listSpacesQuerySchema.parse(request.query);
    const result = await spacesService.listSpaces(request.authUser!.userId, {
      category: q.category,
      spaceType: q.spaceType,
      q: q.q,
      hasActiveSession: q.hasActiveSession,
      mineOnly: q.mine,
      sort: q.sort,
      cursor: q.cursor,
      limit: q.limit,
    });
    return okResponse('Spaces fetched successfully.', result);
  });

  app.get('/api/v1/spaces/:spaceId', { preHandler: requireUserAuth }, async (request) => {
    const { spaceId } = spaceLookupParamSchema.parse(request.params);
    const space = await spacesService.getSpace(spaceId, request.authUser!.userId);
    if (!space) throw new AppError(404, 'SPACE_NOT_FOUND', 'Space not found.');
    return okResponse('Space loaded successfully.', { space });
  });

  app.patch('/api/v1/spaces/:spaceId', { preHandler: requireUserAuth }, async (request) => {
    const { spaceId } = spaceIdParamSchema.parse(request.params);
    const body = updateSpaceBodySchema.parse(request.body);
    const space = await spacesService.updateSpace({
      spaceId,
      actorUserId: request.authUser!.userId,
      ...body,
    });
    return okResponse('Space updated successfully.', { space });
  });

  app.delete('/api/v1/spaces/:spaceId', { preHandler: requireUserAuth }, async (request) => {
    const { spaceId } = spaceIdParamSchema.parse(request.params);
    const archived = await spacesService.archiveSpace(spaceId, request.authUser!.userId);
    return okResponse('Space archived successfully.', archived);
  });

  app.get('/api/v1/spaces/:spaceId/members', { preHandler: requireUserAuth }, async (request) => {
    const { spaceId } = spaceIdParamSchema.parse(request.params);
    const q = listMembersQuerySchema.parse(request.query);
    const result = await spacesService.listMembers(spaceId, request.authUser!.userId, q);
    return okResponse('Space members loaded successfully.', result);
  });

  app.post('/api/v1/spaces/:spaceId/join', { preHandler: requireUserAuth }, async (request) => {
    const { spaceId } = spaceIdParamSchema.parse(request.params);
    const body = joinSpaceBodySchema.parse(request.body ?? {});
    const space = await spacesService.joinSpace(
      spaceId,
      request.authUser!.userId,
      body.invitationToken,
    );
    return okResponse('Joined Space successfully.', { space });
  });

  app.post('/api/v1/spaces/:spaceId/leave', { preHandler: requireUserAuth }, async (request) => {
    const { spaceId } = spaceIdParamSchema.parse(request.params);
    await spacesService.leaveSpace(spaceId, request.authUser!.userId);
    return okResponse('Left Space successfully.', { spaceId, left: true });
  });

  app.post('/api/v1/spaces/:spaceId/follow', { preHandler: requireUserAuth }, async (request) => {
    const { spaceId } = spaceIdParamSchema.parse(request.params);
    const res = await spacesService.followSpace(spaceId, request.authUser!.userId);
    return okResponse('Following Space.', res);
  });

  app.delete('/api/v1/spaces/:spaceId/follow', { preHandler: requireUserAuth }, async (request) => {
    const { spaceId } = spaceIdParamSchema.parse(request.params);
    const res = await spacesService.unfollowSpace(spaceId, request.authUser!.userId);
    return okResponse('Unfollowed Space.', res);
  });

  app.get('/api/v1/spaces/:spaceId/followers', { preHandler: requireUserAuth }, async (request) => {
    const { spaceId } = spaceIdParamSchema.parse(request.params);
    const q = activityQuerySchema.parse(request.query);
    const result = await spacesService.listFollowers(spaceId, request.authUser!.userId, q);
    return okResponse('Space followers loaded successfully.', result);
  });

  app.patch(
    '/api/v1/spaces/:spaceId/members/:userId/role',
    { preHandler: requireUserAuth },
    async (request) => {
      const { spaceId, userId } = memberParamSchema.parse(request.params);
      const body = changeMemberRoleBodySchema.parse(request.body);
      const updated = await spacesService.changeMemberRole({
        spaceId,
        actorUserId: request.authUser!.userId,
        targetUserId: userId,
        nextRole: body.role,
      });
      return okResponse('Member role updated successfully.', updated);
    },
  );

  app.delete(
    '/api/v1/spaces/:spaceId/members/:userId',
    { preHandler: requireUserAuth },
    async (request) => {
      const { spaceId, userId } = memberParamSchema.parse(request.params);
      const q = removeMemberQuerySchema.parse(request.query);
      const body = removeMemberBodySchema.parse(request.body);
      const permanentBlock = body?.permanentBlock ?? body?.ban ?? q.permanent ?? q.ban;
      const res = await spacesService.removeMember({
        spaceId,
        actorUserId: request.authUser!.userId,
        targetUserId: userId,
        ban: q.ban,
        permanentBlock,
        reason: body?.reason ?? q.reason,
      });
      return okResponse('Space member removed successfully.', res);
    },
  );

  app.get(
    '/api/v1/spaces/:spaceId/bans',
    { preHandler: requireUserAuth },
    async (request) => {
      const { spaceId } = spaceIdParamSchema.parse(request.params);
      const res = await spacesService.listBannedMembers(spaceId, request.authUser!.userId);
      return okResponse('Space blocked users loaded successfully.', res);
    },
  );

  app.delete(
    '/api/v1/spaces/:spaceId/bans/:userId',
    { preHandler: requireUserAuth },
    async (request) => {
      const { spaceId, userId } = memberParamSchema.parse(request.params);
      const res = await spacesService.unbanMember({
        spaceId,
        actorUserId: request.authUser!.userId,
        targetUserId: userId,
      });
      return okResponse('Space member unblocked successfully.', res);
    },
  );

  app.post(
    '/api/v1/spaces/:spaceId/transfer-ownership',
    { preHandler: requireUserAuth },
    async (request) => {
      const { spaceId } = spaceIdParamSchema.parse(request.params);
      const body = transferOwnershipBodySchema.parse(request.body);
      const space = await spacesService.transferOwnership(
        spaceId,
        request.authUser!.userId,
        body.targetUserId,
      );
      return okResponse('Space ownership transferred successfully.', { space });
    },
  );

  app.get('/api/v1/spaces/:spaceId/activity', { preHandler: requireUserAuth }, async (request) => {
    const { spaceId } = spaceIdParamSchema.parse(request.params);
    const q = activityQuerySchema.parse(request.query);
    const activity = await spacesService.listActivity(spaceId, request.authUser!.userId, q);
    return okResponse('Space activity loaded successfully.', activity);
  });

  // Invitations
  app.post(
    '/api/v1/spaces/:spaceId/invitations',
    { preHandler: requireUserAuth },
    async (request, reply) => {
      const { spaceId } = spaceIdParamSchema.parse(request.params);
      const body = createSpaceInviteBodySchema.parse(request.body ?? {});
      const created = await spacesService.createInvitation({
        spaceId,
        actorUserId: request.authUser!.userId,
        targetUserId: body.targetUserId,
        proposedRole: body.proposedRole,
        message: body.message,
        maxUses: body.maxUses,
        expiresInMinutes: body.expiresInMinutes,
      });
      return sendCreated(reply, 'Space invitation created.', created);
    },
  );

  app.get(
    '/api/v1/spaces/:spaceId/invitations',
    { preHandler: requireUserAuth },
    async (request) => {
      const { spaceId } = spaceIdParamSchema.parse(request.params);
      const invitations = await spacesService.listSpaceInvitations(
        spaceId,
        request.authUser!.userId,
      );
      return okResponse('Space invitations loaded.', { invitations });
    },
  );

  app.post(
    '/api/v1/invitations/:invitationId/accept',
    { preHandler: requireUserAuth },
    async (request) => {
      const { invitationId } = invitationIdParamSchema.parse(request.params);
      const result = await spacesService.acceptInvitation(invitationId, request.authUser!.userId);
      return okResponse('Space invitation accepted.', result);
    },
  );

  app.post(
    '/api/v1/invitations/:invitationId/reject',
    { preHandler: requireUserAuth },
    async (request) => {
      const { invitationId } = invitationIdParamSchema.parse(request.params);
      const result = await spacesService.rejectInvitation(invitationId, request.authUser!.userId);
      return okResponse('Space invitation rejected.', result);
    },
  );

  app.delete(
    '/api/v1/invitations/:invitationId',
    { preHandler: requireUserAuth },
    async (request) => {
      const { invitationId } = invitationIdParamSchema.parse(request.params);
      await spacesService.deleteInvitation(invitationId, request.authUser!.userId);
      return okResponse('Space invitation deleted.', { invitationId, revoked: true });
    },
  );

  // Join Requests
  app.post(
    '/api/v1/spaces/:spaceId/join-requests',
    { preHandler: requireUserAuth },
    async (request, reply) => {
      const { spaceId } = spaceIdParamSchema.parse(request.params);
      const body = joinRequestBodySchema.parse(request.body ?? {});
      const req = await spacesService.createJoinRequest(
        spaceId,
        request.authUser!.userId,
        body.message,
      );
      return sendCreated(reply, 'Join request submitted.', { joinRequest: req });
    },
  );

  app.get(
    '/api/v1/spaces/:spaceId/join-requests',
    { preHandler: requireUserAuth },
    async (request) => {
      const { spaceId } = spaceIdParamSchema.parse(request.params);
      const requests = await spacesService.listJoinRequests(spaceId, request.authUser!.userId);
      return okResponse('Join requests loaded.', { requests });
    },
  );

  app.post(
    '/api/v1/join-requests/:requestId/approve',
    { preHandler: requireUserAuth },
    async (request) => {
      const { requestId } = joinRequestIdParamSchema.parse(request.params);
      const res = await spacesService.approveJoinRequest(requestId, request.authUser!.userId);
      return okResponse('Join request approved.', res);
    },
  );

  app.post(
    '/api/v1/join-requests/:requestId/reject',
    { preHandler: requireUserAuth },
    async (request) => {
      const { requestId } = joinRequestIdParamSchema.parse(request.params);
      const body = rejectReasonBodySchema.parse(request.body ?? {});
      const res = await spacesService.rejectJoinRequest(
        requestId,
        request.authUser!.userId,
        body.reason,
      );
      return okResponse('Join request rejected.', res);
    },
  );
}
