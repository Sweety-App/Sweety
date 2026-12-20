import type { Pool } from 'pg';
import type { AppEnv } from '../../config/env.js';
import type { HostLeavePolicy } from '../../types/contracts.js';
import { AppError } from '../../utils/errors.js';
import {
  changeFamilyMemberRole,
  createFamily,
  createFamilyAnnouncement,
  getFamilyDetail,
  getFamilySpaceMapping,
  inviteFamilyMember,
  joinFamily,
  leaveFamily,
  listFamilies,
  listFamilyMembers,
  removeFamilyMember,
  transferFamilyOwnership,
  updateFamily,
} from '../../database/queries/families.queries.js';
import { removeSpaceMember } from '../../database/queries/spaces.queries.js';
import { processRoom2OutboxEvents } from '../room2/outbox.service.js';
import type { Room2RedisLayer } from '../room2/redis.services.js';
import type { FamilyRole } from '../room2/room2.types.js';
import type { SessionsService } from '../sessions/sessions.service.js';
import type { LiveKitAdapter } from '../../providers/livekit.provider.js';

export interface FamiliesServiceDeps {
  pool: Pool;
  env: AppEnv;
  livekitAdapter: LiveKitAdapter;
  redisLayer: Room2RedisLayer;
  sessionsService: SessionsService;
}

export class FamiliesService {
  constructor(private readonly deps: FamiliesServiceDeps) {}

  private async flushOutbox() {
    await processRoom2OutboxEvents(this.deps.pool, {
      livekitAdapter: this.deps.livekitAdapter,
      publisher: this.deps.redisLayer.events,
    }).catch(() => {});
  }

  async createFamily(input: {
    ownerUserId: string;
    name: string;
    description?: string | null;
    tag?: string | null;
    coverImageId?: 'cover_01' | 'cover_02' | 'cover_03' | 'cover_04' | null;
    visibility?: 'PUBLIC' | 'PRIVATE' | 'HIDDEN';
    maxMembers?: number;
  }) {
    const family = await createFamily(this.deps.pool, {
      ...input,
      maxOwnedLimit: this.deps.env.MAX_FAMILIES_OWNED_PER_USER,
      maxJoinedLimit: this.deps.env.MAX_FAMILIES_JOINED_PER_USER,
    });
    await this.flushOutbox();
    return family;
  }

  async listFamilies(
    viewerUserId: string,
    options?: { mineOnly?: boolean; cursor?: string; limit?: number },
  ) {
    return listFamilies(this.deps.pool, viewerUserId, options);
  }

  async getFamily(familyId: string, viewerUserId: string) {
    return getFamilyDetail(this.deps.pool, familyId, viewerUserId);
  }

  async updateFamily(input: Parameters<typeof updateFamily>[1]) {
    const updated = await updateFamily(this.deps.pool, input);
    await this.flushOutbox();
    return updated;
  }

  async listMembers(familyId: string, viewerUserId: string) {
    return listFamilyMembers(this.deps.pool, familyId, viewerUserId);
  }

  async inviteMember(input: {
    familyId: string;
    actorUserId: string;
    targetUserId: string;
    proposedRole?: Exclude<FamilyRole, 'OWNER'>;
  }) {
    const res = await inviteFamilyMember(this.deps.pool, input);
    await this.flushOutbox();
    return res;
  }

  async joinFamily(familyId: string, userId: string) {
    const res = await joinFamily(this.deps.pool, {
      familyId,
      userId,
      maxJoinedLimit: this.deps.env.MAX_FAMILIES_JOINED_PER_USER,
    });
    await this.flushOutbox();
    return res;
  }

  async changeMemberRole(input: {
    familyId: string;
    actorUserId: string;
    targetUserId: string;
    nextRole: FamilyRole;
  }) {
    const res = await changeFamilyMemberRole(this.deps.pool, input);
    await this.flushOutbox();
    return res;
  }

  async removeMember(input: { familyId: string; actorUserId: string; targetUserId: string }) {
    const mapping = await getFamilySpaceMapping(this.deps.pool, input.familyId);
    if (!mapping) throw new AppError(404, 'FAMILY_NOT_FOUND', 'Family not found.');
    const removed = await removeFamilyMember(this.deps.pool, input);
    // Also evict from active voice session if inside Space's session
    await removeSpaceMember(this.deps.pool, {
      spaceId: mapping.spaceId,
      actorUserId: input.actorUserId,
      targetUserId: input.targetUserId,
      reason: 'removed_from_family',
    }).catch(() => {});
    await this.flushOutbox();
    return removed;
  }

  async leaveFamily(familyId: string, userId: string) {
    await leaveFamily(this.deps.pool, familyId, userId);
    await this.flushOutbox();
  }

  async transferOwnership(familyId: string, actorUserId: string, targetUserId: string) {
    const res = await transferFamilyOwnership(this.deps.pool, {
      familyId,
      actorUserId,
      targetUserId,
    });
    await this.flushOutbox();
    return res;
  }

  async publishAnnouncement(input: {
    familyId: string;
    authorUserId: string;
    title: string;
    body: string;
    isPinned?: boolean;
  }) {
    const res = await createFamilyAnnouncement(this.deps.pool, input);
    await this.flushOutbox();
    return res;
  }

  async startSession(input: {
    familyId: string;
    starterUserId: string;
    title?: string;
    maxSpeakers?: number;
    maxParticipants?: number;
    hostLeavePolicy?: HostLeavePolicy;
    idempotencyKey?: string;
  }) {
    const mapping = await getFamilySpaceMapping(this.deps.pool, input.familyId);
    if (!mapping) throw new AppError(404, 'FAMILY_NOT_FOUND', 'Family not found.');
    return this.deps.sessionsService.startSession({
      spaceId: mapping.spaceId,
      starterUserId: input.starterUserId,
      title: input.title,
      maxSpeakers: input.maxSpeakers,
      maxParticipants: input.maxParticipants,
      hostLeavePolicy: input.hostLeavePolicy,
      idempotencyKey: input.idempotencyKey,
    });
  }

  async getActiveSession(familyId: string, viewerUserId: string) {
    const mapping = await getFamilySpaceMapping(this.deps.pool, familyId);
    if (!mapping) throw new AppError(404, 'FAMILY_NOT_FOUND', 'Family not found.');
    return this.deps.sessionsService.getActiveSessionForSpace(mapping.spaceId, viewerUserId);
  }
}
