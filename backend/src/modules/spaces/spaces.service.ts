import type { Pool } from 'pg';
import type { AppEnv } from '../../config/env.js';
import type { LiveKitAdapter } from '../../providers/livekit.provider.js';
import {
  archiveSpace,
  cancelOrRevokeInvitation,
  changeSpaceMemberRole,
  createSpace,
  createSpaceInvitation,
  createSpaceJoinRequest,
  followSpaceTx,
  getSpaceDetail,
  joinSpace,
  leaveSpace,
  listSpaceActivity,
  listSpaceBannedMembers,
  listSpaceFollowers,
  listSpaceInvitations,
  listSpaceJoinRequests,
  listSpaceMembers,
  listSpacesForDiscovery,
  listUserSpaceInvitations,
  removeSpaceMember,
  respondToSpaceInvitation,
  reviewSpaceJoinRequest,
  transferSpaceOwnership,
  unbanSpaceMember,
  unfollowSpaceTx,
  updateSpace,
} from '../../database/queries/spaces.queries.js';
import { processRoom2OutboxEvents } from '../room2/outbox.service.js';
import type { Room2RedisLayer } from '../room2/redis.services.js';
import type { SpaceRole, SpaceType } from '../room2/room2.types.js';

export interface SpacesServiceDeps {
  pool: Pool;
  env: AppEnv;
  livekitAdapter: LiveKitAdapter;
  redisLayer: Room2RedisLayer;
  onMemberRemovedFromSession?: (sessionId: string, userId: string, reason: string) => void;
}

export class SpacesService {
  constructor(private readonly deps: SpacesServiceDeps) {}

  private async flushOutbox() {
    await processRoom2OutboxEvents(this.deps.pool, {
      livekitAdapter: this.deps.livekitAdapter,
      publisher: this.deps.redisLayer.events,
    }).catch(() => {});
  }

  async createSpace(input: Parameters<typeof createSpace>[1]) {
    await this.deps.redisLayer.rateLimit.consume(
      input.ownerUserId,
      'create_space',
      10,
      this.deps.env.ROOM2_RATE_LIMIT_WINDOW_SECONDS,
    );
    const space = await createSpace(this.deps.pool, {
      ...input,
      maxOwnedLimit: input.maxOwnedLimit ?? this.deps.env.MAX_SPACES_OWNED_PER_USER,
    });
    await this.deps.redisLayer.presence.markUserOnline(input.ownerUserId);
    await this.deps.redisLayer.presence.touchSpacePresence(space.id, input.ownerUserId);
    await this.flushOutbox();
    return space;
  }

  async listSpaces(
    viewerUserId: string,
    options?: {
      category?: string;
      spaceType?: SpaceType | 'ALL';
      q?: string;
      hasActiveSession?: boolean;
      sort?: 'active' | 'trending' | 'recommended' | 'recent';
      mineOnly?: boolean;
      cursor?: string;
      limit?: number;
    },
  ) {
    return listSpacesForDiscovery(this.deps.pool, viewerUserId, options);
  }

  async getSpace(spaceId: string, viewerUserId: string) {
    const space = await getSpaceDetail(this.deps.pool, spaceId, viewerUserId);
    if (space?.myRole) {
      await this.deps.redisLayer.presence.touchSpacePresence(spaceId, viewerUserId);
    }
    return space;
  }

  async updateSpace(input: Parameters<typeof updateSpace>[1]) {
    const space = await updateSpace(this.deps.pool, input);
    await this.flushOutbox();
    return space;
  }

  async archiveSpace(spaceId: string, actorUserId: string) {
    const archived = await archiveSpace(this.deps.pool, spaceId, actorUserId);
    for (const lkRoom of archived.closedLiveKitRoomNames) {
      if (this.deps.livekitAdapter.enabled) {
        await this.deps.livekitAdapter.deleteRoom({ livekitRoomName: lkRoom }).catch(() => {});
      }
    }
    if (archived.closedLiveKitRoomNames.length > 0) {
      const sessRes = await this.deps.pool.query<{ id: string }>(
        `SELECT id FROM voice_sessions WHERE space_id = $1 AND ended_reason = 'space_archived'`,
        [spaceId],
      );
      for (const row of sessRes.rows) {
        await this.deps.redisLayer.sessionPresence.clearSession(row.id);
      }
    }
    await this.flushOutbox();
    return { spaceId: archived.spaceId, status: archived.status };
  }

  async listMembers(
    spaceId: string,
    viewerUserId: string,
    options?: { role?: SpaceRole; cursor?: string; limit?: number },
  ) {
    const res = await listSpaceMembers(this.deps.pool, spaceId, viewerUserId, options);
    const onlineIds = await this.deps.redisLayer.presence.getSpaceOnlineUserIds(spaceId);
    return {
      members: res.members.map((m) => ({
        ...m,
        isOnline: onlineIds.has(m.userId),
      })),
      nextCursor: res.nextCursor,
    };
  }

  async joinSpace(spaceId: string, userId: string, invitationToken?: string) {
    const detail = await joinSpace(this.deps.pool, spaceId, userId, {
      invitationToken,
      maxFamiliesJoinedLimit: this.deps.env.MAX_FAMILIES_JOINED_PER_USER,
    });
    await this.deps.redisLayer.presence.touchSpacePresence(spaceId, userId);
    await this.flushOutbox();
    return detail;
  }

  async followSpace(spaceId: string, userId: string) {
    const res = await followSpaceTx(this.deps.pool, spaceId, userId);
    await this.flushOutbox();
    return res;
  }

  async unfollowSpace(spaceId: string, userId: string) {
    const res = await unfollowSpaceTx(this.deps.pool, spaceId, userId);
    await this.flushOutbox();
    return res;
  }

  async listFollowers(spaceId: string, viewerUserId: string, options?: { cursor?: string; limit?: number }) {
    const res = await listSpaceFollowers(this.deps.pool, spaceId, viewerUserId, options);
    const onlineIds = await this.deps.redisLayer.presence.getSpaceOnlineUserIds(spaceId).catch(() => new Set<string>());
    return {
      followers: res.followers.map((f) => ({
        ...f,
        isOnline: onlineIds.has(f.userId),
      })),
      nextCursor: res.nextCursor,
    };
  }

  async leaveSpace(spaceId: string, userId: string) {
    await leaveSpace(this.deps.pool, spaceId, userId);
    await this.flushOutbox();
  }

  async changeMemberRole(input: {
    spaceId: string;
    actorUserId: string;
    targetUserId: string;
    nextRole: SpaceRole;
  }) {
    const res = await changeSpaceMemberRole(this.deps.pool, {
      ...input,
      moderatorCanPublish: this.deps.env.MODERATOR_CAN_PUBLISH_AUDIO,
    });
    if (res.affectedSessionIds.length > 0) {
      await Promise.all(
        res.affectedSessionIds.map((sessionId) =>
          this.deps.redisLayer.sessionStateCache.invalidate(sessionId),
        ),
      );
    }
    await this.flushOutbox();
    return res;
  }

  async removeMember(input: {
    spaceId: string;
    actorUserId: string;
    targetUserId: string;
    ban?: boolean;
    permanentBlock?: boolean;
    reason?: string;
  }) {
    const res = await removeSpaceMember(this.deps.pool, input);
    if (res.removedLiveKitRoomName && res.removedLiveKitIdentity && this.deps.livekitAdapter.enabled) {
      await this.deps.livekitAdapter
        .removeParticipant({
          livekitRoomName: res.removedLiveKitRoomName,
          identity: res.removedLiveKitIdentity,
        })
        .catch(() => {});
    }
    if (res.removedSessionId) {
      await this.deps.redisLayer.sessionPresence.removeSessionParticipant(
        res.removedSessionId,
        input.targetUserId,
      );
      await this.deps.redisLayer.sessionStateCache.invalidate(res.removedSessionId);
      this.deps.onMemberRemovedFromSession?.(
        res.removedSessionId,
        input.targetUserId,
        'removed_from_space',
      );
    }
    await this.flushOutbox();
    return res;
  }

  async listBannedMembers(spaceId: string, viewerUserId: string) {
    return listSpaceBannedMembers(this.deps.pool, spaceId, viewerUserId);
  }

  async unbanMember(input: {
    spaceId: string;
    actorUserId: string;
    targetUserId: string;
  }) {
    const res = await unbanSpaceMember(this.deps.pool, input);
    await this.flushOutbox();
    return res;
  }

  async transferOwnership(spaceId: string, actorUserId: string, targetUserId: string) {
    const res = await transferSpaceOwnership(this.deps.pool, {
      spaceId,
      actorUserId,
      targetUserId,
    });
    await this.flushOutbox();
    return res;
  }

  async createInvitation(input: Parameters<typeof createSpaceInvitation>[1]) {
    const res = await createSpaceInvitation(this.deps.pool, input);
    await this.flushOutbox();
    return res;
  }

  async listSpaceInvitations(spaceId: string, viewerUserId: string) {
    return listSpaceInvitations(this.deps.pool, spaceId, viewerUserId);
  }

  async listMyInvitations(userId: string) {
    return listUserSpaceInvitations(this.deps.pool, userId);
  }

  async acceptInvitation(invitationId: string, actorUserId: string) {
    const res = await respondToSpaceInvitation(this.deps.pool, {
      invitationId,
      actorUserId,
      accept: true,
    });
    await this.deps.redisLayer.presence.touchSpacePresence(res.spaceId, actorUserId);
    await this.flushOutbox();
    return res;
  }

  async rejectInvitation(invitationId: string, actorUserId: string) {
    const res = await respondToSpaceInvitation(this.deps.pool, {
      invitationId,
      actorUserId,
      accept: false,
    });
    await this.flushOutbox();
    return res;
  }

  async deleteInvitation(invitationId: string, actorUserId: string) {
    await cancelOrRevokeInvitation(this.deps.pool, invitationId, actorUserId);
    await this.flushOutbox();
  }

  async createJoinRequest(spaceId: string, userId: string, message?: string) {
    const res = await createSpaceJoinRequest(this.deps.pool, spaceId, userId, message);
    await this.flushOutbox();
    return res;
  }

  async listJoinRequests(spaceId: string, reviewerUserId: string) {
    return listSpaceJoinRequests(this.deps.pool, spaceId, reviewerUserId);
  }

  async approveJoinRequest(requestId: string, reviewerUserId: string) {
    const res = await reviewSpaceJoinRequest(this.deps.pool, {
      requestId,
      reviewerUserId,
      approve: true,
    });
    await this.deps.redisLayer.presence.touchSpacePresence(res.spaceId, res.userId);
    await this.flushOutbox();
    return res;
  }

  async rejectJoinRequest(requestId: string, reviewerUserId: string, reason?: string) {
    const res = await reviewSpaceJoinRequest(this.deps.pool, {
      requestId,
      reviewerUserId,
      approve: false,
      reason,
    });
    await this.flushOutbox();
    return res;
  }

  async listActivity(
    spaceId: string,
    viewerUserId: string,
    options?: { cursor?: string; limit?: number },
  ) {
    return listSpaceActivity(this.deps.pool, spaceId, viewerUserId, options);
  }
}
