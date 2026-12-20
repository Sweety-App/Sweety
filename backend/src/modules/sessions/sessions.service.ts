import type { Pool } from 'pg';
import type { AppEnv } from '../../config/env.js';
import type { LiveKitAdapter } from '../../providers/livekit.provider.js';
import type { HostLeavePolicy } from '../../types/contracts.js';
import {
  authorizeSessionLiveKitMember,
  createSessionSpeakerRequest,
  deleteSessionMessage,
  endVoiceSession,
  getActiveSessionForSpace,
  getSessionDetail,
  joinVoiceSession,
  leaveVoiceSession,
  listSessionMessages,
  listSessionSpeakerRequests,
  listSpaceSessions,
  listUserActiveAndHistoricalSessions,
  mutateSessionParticipantRoleTx,
  postSessionMessage,
  removeSessionParticipant,
  revertSessionRoleAfterLiveKitFailure,
  reviewSessionSpeakerRequest,
  setSessionParticipantMute,
  startVoiceSessionTx,
} from '../../database/queries/sessions.queries.js';
import { resolveSessionPermissions } from '../room2/permissions.service.js';
import { processRoom2OutboxEvents } from '../room2/outbox.service.js';
import type { Room2RedisLayer } from '../room2/redis.services.js';
import type { VoiceSessionRole } from '../room2/room2.types.js';
import { LIVEKIT_DEFAULT_TOKEN_TTL_SECONDS } from '../voice/voice.types.js';

export interface SessionsServiceDeps {
  pool: Pool;
  env: AppEnv;
  livekitAdapter: LiveKitAdapter;
  redisLayer: Room2RedisLayer;
  onSessionMessageCreated?: (input: {
    sessionId: string;
    spaceId: string;
    message: Record<string, unknown>;
  }) => Promise<void> | void;
  onSessionMessageDeleted?: (input: {
    sessionId: string;
    spaceId: string;
    messageId: string;
  }) => Promise<void> | void;
  onParticipantRemovedFromSession?: (sessionId: string, userId: string, reason: string) => void;
}

export class SessionsService {
  constructor(private readonly deps: SessionsServiceDeps) {}

  private async flushOutbox(): Promise<void> {
    await processRoom2OutboxEvents(this.deps.pool, {
      livekitAdapter: this.deps.livekitAdapter,
      publisher: this.deps.redisLayer.events,
    }).catch(() => {});
  }

  async startSession(input: {
    spaceId: string;
    starterUserId: string;
    title?: string;
    maxSpeakers?: number;
    maxParticipants?: number;
    hostLeavePolicy?: HostLeavePolicy;
    idempotencyKey?: string;
  }) {
    await this.deps.redisLayer.rateLimit.consume(
      input.starterUserId,
      'start_session',
      10,
      this.deps.env.ROOM2_RATE_LIMIT_WINDOW_SECONDS,
    );

    const session = await this.deps.redisLayer.locks.withLock(
      `space:${input.spaceId}:start`,
      async () => {
        const created = await startVoiceSessionTx(this.deps.pool, input);
        if (this.deps.livekitAdapter.enabled) {
          await this.deps.livekitAdapter.ensureRoomCreated({
            livekitRoomName: created.livekitRoomName,
            maxParticipants: created.maxParticipants,
            emptyTimeoutSeconds: this.deps.env.SESSION_EMPTY_GRACE_SECONDS,
          });
        }
        return created;
      },
      {
        ttlMs: 5000,
        conflictMessage: 'Session startup is already in progress for this Space.',
      },
    );

    await this.deps.redisLayer.presence.markUserOnline(input.starterUserId);
    await this.deps.redisLayer.presence.touchSpacePresence(session.spaceId, input.starterUserId);
    await this.deps.redisLayer.sessionPresence.touchSessionParticipant({
      sessionId: session.id,
      spaceId: session.spaceId,
      userId: input.starterUserId,
      role: 'HOST',
      isMuted: false,
    });
    await this.deps.redisLayer.sessionStateCache.invalidate(session.id);
    await this.flushOutbox();

    return session;
  }

  async listSessionsForSpace(
    spaceId: string,
    viewerUserId: string,
    options?: { cursor?: string; limit?: number },
  ) {
    return listSpaceSessions(this.deps.pool, spaceId, viewerUserId, options);
  }

  async getActiveSessionForSpace(spaceId: string, viewerUserId: string) {
    return getActiveSessionForSpace(this.deps.pool, spaceId, viewerUserId);
  }

  async getSession(sessionId: string, viewerUserId: string) {
    const onlineIds = await this.deps.redisLayer.sessionPresence.getSessionOnlineUserIds(sessionId);
    const detail = await getSessionDetail(this.deps.pool, sessionId, viewerUserId, onlineIds);
    if (detail) {
      await this.deps.redisLayer.sessionStateCache.set(sessionId, {
        id: detail.id,
        spaceId: detail.spaceId,
        status: detail.status,
        participantCount: detail.participantCount,
        version: detail.version,
      });
    }
    return detail;
  }

  async joinSession(input: {
    sessionId: string;
    userId: string;
    connectionId?: string;
    deviceLabel?: string;
    idempotencyKey?: string;
  }) {
    await this.deps.redisLayer.rateLimit.consume(
      input.userId,
      'join_session',
      this.deps.env.ROOM2_RATE_LIMIT_MAX_ACTIONS,
      this.deps.env.ROOM2_RATE_LIMIT_WINDOW_SECONDS,
    );

    const joined = await joinVoiceSession(this.deps.pool, input.sessionId, input.userId, {
      idempotencyKey: input.idempotencyKey,
    });

    await this.deps.redisLayer.presence.markUserOnline(input.userId, input.connectionId);
    await this.deps.redisLayer.presence.touchSpacePresence(joined.session.spaceId, input.userId);
    await this.deps.redisLayer.sessionPresence.touchSessionParticipant({
      sessionId: joined.session.id,
      spaceId: joined.session.spaceId,
      userId: input.userId,
      role: joined.role,
      connectionId: input.connectionId,
      isMuted: joined.session.myMuted,
    });
    if (input.connectionId) {
      await this.deps.redisLayer.connections.registerConnection({
        userId: input.userId,
        connectionId: input.connectionId,
        spaceId: joined.session.spaceId,
        sessionId: joined.session.id,
        deviceLabel: input.deviceLabel ?? null,
      });
    }
    await this.deps.redisLayer.sessionStateCache.invalidate(joined.session.id);

    const tokenPayload = await this.issueToken(joined.session.id, input.userId);
    await this.flushOutbox();

    return {
      session: joined.session,
      ...tokenPayload,
    };
  }

  async leaveSession(input: { sessionId: string; userId: string; connectionId?: string }) {
    const result = await leaveVoiceSession(this.deps.pool, input.sessionId, input.userId);

    if (input.connectionId) {
      await this.deps.redisLayer.connections.removeConnection(input.userId, input.connectionId);
    }
    await this.deps.redisLayer.sessionPresence.removeSessionParticipant(input.sessionId, input.userId);
    if (result.sessionEnded) {
      await this.deps.redisLayer.sessionPresence.clearSession(input.sessionId);
    }
    await this.deps.redisLayer.sessionStateCache.invalidate(input.sessionId);
    await this.flushOutbox();

    return {
      sessionId: input.sessionId,
      spaceId: result.spaceId,
      sessionEnded: result.sessionEnded,
      emptyTransitioned: result.emptyTransitioned,
      newHostUserId: result.newHostUserId,
      participantCount: result.participantCount,
    };
  }

  async endSession(sessionId: string, actorUserId: string, reason = 'ended_by_host') {
    const ended = await endVoiceSession(this.deps.pool, sessionId, actorUserId, reason);
    await this.deps.redisLayer.sessionPresence.clearSession(sessionId);
    await this.deps.redisLayer.sessionStateCache.invalidate(sessionId);
    await this.flushOutbox();
    return ended.session;
  }

  async issueToken(sessionId: string, userId: string, ttlSeconds?: number) {
    const claim = await authorizeSessionLiveKitMember(this.deps.pool, sessionId, userId);
    const effectiveTtl = ttlSeconds ?? LIVEKIT_DEFAULT_TOKEN_TTL_SECONDS;
    const rtcToken = await this.deps.livekitAdapter.signParticipantToken({
      livekitRoomName: claim.livekitRoomName,
      identity: claim.participantIdentity,
      userId,
      username: claim.username,
      role: claim.role,
      ttlSeconds: effectiveTtl,
    });
    const expiresAt = new Date(Date.now() + effectiveTtl * 1000).toISOString();
    const permissions = resolveSessionPermissions(claim.role, null, {
      moderatorCanPublish: this.deps.env.MODERATOR_CAN_PUBLISH_AUDIO,
    });

    return {
      rtcToken,
      token: rtcToken,
      rtcUrl: this.deps.env.LIVEKIT_URL,
      livekitUrl: this.deps.env.LIVEKIT_URL,
      participantId: claim.participantIdentity,
      participantIdentity: claim.participantIdentity,
      livekitRoomName: claim.livekitRoomName,
      sessionId: claim.sessionId,
      spaceId: claim.spaceId,
      role: claim.role,
      permissions,
      expiresInSeconds: effectiveTtl,
      expiresAt,
    };
  }

  async changeParticipantRole(input: {
    sessionId: string;
    actorUserId: string;
    targetUserId: string;
    nextRole: VoiceSessionRole;
  }) {
    const opKey = `session:${input.sessionId}:role:${input.targetUserId}:${Date.now()}`;
    const res = await this.deps.redisLayer.locks.withLock(`session:${input.sessionId}`, async () => {
      const updated = await mutateSessionParticipantRoleTx(this.deps.pool, {
        ...input,
        operationKey: opKey,
      });

      if (this.deps.livekitAdapter.enabled) {
        try {
          await this.deps.livekitAdapter.updateParticipantPermissions({
            livekitRoomName: updated.livekitRoomName,
            identity: updated.targetIdentity,
            role: updated.nextRole,
          });
          await this.deps.pool.query(
            `UPDATE outbox_events SET status = 'processed', processed_at = now(), attempts = attempts + 1
             WHERE operation_key = $1`,
            [opKey],
          );
        } catch (error) {
          await revertSessionRoleAfterLiveKitFailure(this.deps.pool, {
            sessionId: input.sessionId,
            targetUserId: input.targetUserId,
            actorUserId: input.actorUserId,
            previousRole: updated.previousRole,
            previousMuted: updated.previousMuted,
            operationKey: opKey,
          });
          throw error;
        }
      }
      return updated;
    });

    await this.deps.redisLayer.sessionStateCache.invalidate(input.sessionId);
    await this.flushOutbox();
    return {
      sessionId: input.sessionId,
      spaceId: res.spaceId,
      userId: input.targetUserId,
      previousRole: res.previousRole,
      role: res.nextRole,
      seatNumber: res.seatNumber,
      version: res.version,
    };
  }

  async setMuted(input: {
    sessionId: string;
    actorUserId: string;
    targetUserId: string;
    muted: boolean;
  }) {
    const res = await setSessionParticipantMute(this.deps.pool, input);
    if (this.deps.livekitAdapter.enabled) {
      await this.deps.livekitAdapter.muteParticipantAudio?.({
        livekitRoomName: res.livekitRoomName,
        identity: res.targetIdentity,
        muted: res.isMuted,
      });
    }
    await this.deps.redisLayer.sessionStateCache.invalidate(input.sessionId);
    await this.flushOutbox();
    return {
      sessionId: input.sessionId,
      userId: input.targetUserId,
      isMuted: res.isMuted,
      version: res.version,
    };
  }

  async removeParticipant(input: {
    sessionId: string;
    actorUserId: string;
    targetUserId: string;
    reason?: string;
  }) {
    const res = await removeSessionParticipant(this.deps.pool, input);
    if (this.deps.livekitAdapter.enabled) {
      await this.deps.livekitAdapter
        .removeParticipant({
          livekitRoomName: res.livekitRoomName,
          identity: res.targetIdentity,
        })
        .catch(() => {});
    }
    await this.deps.redisLayer.sessionPresence.removeSessionParticipant(
      input.sessionId,
      input.targetUserId,
    );
    await this.deps.redisLayer.sessionStateCache.invalidate(input.sessionId);
    await this.flushOutbox();
    this.deps.onParticipantRemovedFromSession?.(
      input.sessionId,
      input.targetUserId,
      input.reason ?? 'removed',
    );
    return {
      sessionId: input.sessionId,
      removedUserId: input.targetUserId,
      participantCount: res.participantCount,
      version: res.version,
    };
  }

  async requestSpeaker(sessionId: string, userId: string) {
    await this.deps.redisLayer.rateLimit.consume(
      userId,
      'speaker_request',
      15,
      this.deps.env.ROOM2_RATE_LIMIT_WINDOW_SECONDS,
    );
    const req = await createSessionSpeakerRequest(this.deps.pool, sessionId, userId);
    await this.flushOutbox();
    return req;
  }

  async listSpeakerRequests(sessionId: string, viewerUserId: string) {
    return listSessionSpeakerRequests(this.deps.pool, sessionId, viewerUserId);
  }

  async reviewSpeakerRequest(input: {
    sessionId: string;
    requestId: string;
    reviewerUserId: string;
    approve: boolean;
  }) {
    const res = await this.deps.redisLayer.locks.withLock(`session:${input.sessionId}`, async () => {
      const reviewed = await reviewSessionSpeakerRequest(this.deps.pool, input);
      if (reviewed.approved && reviewed.targetIdentity && this.deps.livekitAdapter.enabled) {
        const opKey = `session_req:${input.requestId}:approve`;
        try {
          await this.deps.livekitAdapter.updateParticipantPermissions({
            livekitRoomName: reviewed.livekitRoomName,
            identity: reviewed.targetIdentity,
            role: 'SPEAKER',
          });
          await this.deps.pool.query(
            `UPDATE outbox_events SET status = 'processed', processed_at = now(), attempts = attempts + 1
             WHERE operation_key = $1`,
            [opKey],
          );
        } catch (error) {
          await revertSessionRoleAfterLiveKitFailure(this.deps.pool, {
            sessionId: input.sessionId,
            targetUserId: reviewed.targetUserId,
            actorUserId: input.reviewerUserId,
            previousRole: 'LISTENER',
            previousMuted: true,
            operationKey: opKey,
          });
          await this.deps.pool.query(
            `UPDATE session_speaker_requests SET status = 'PENDING', reviewed_by = NULL, reviewed_at = NULL, updated_at = now()
             WHERE id = $1 AND status = 'APPROVED'`,
            [input.requestId],
          );
          throw error;
        }
      }
      return reviewed;
    });

    await this.deps.redisLayer.sessionStateCache.invalidate(input.sessionId);
    await this.flushOutbox();
    return {
      sessionId: input.sessionId,
      requestId: input.requestId,
      userId: res.targetUserId,
      approved: res.approved,
      seatNumber: res.seatNumber,
      version: res.version,
    };
  }

  async listMessages(
    sessionId: string,
    viewerUserId: string,
    options?: { cursor?: string; limit?: number },
  ) {
    return listSessionMessages(this.deps.pool, sessionId, viewerUserId, options);
  }

  async postMessage(input: {
    sessionId: string;
    senderUserId: string;
    body: string;
    idempotencyKey?: string;
  }) {
    await this.deps.redisLayer.rateLimit.consume(
      input.senderUserId,
      'session_chat',
      this.deps.env.ROOM2_RATE_LIMIT_MAX_ACTIONS,
      this.deps.env.ROOM2_RATE_LIMIT_WINDOW_SECONDS,
    );
    const res = await postSessionMessage(this.deps.pool, input);
    if (res.created) {
      await this.deps.redisLayer.events.publish({
        event: 'session.chat.message_created',
        spaceId: res.spaceId,
        sessionId: input.sessionId,
        actorId: input.senderUserId,
        payload: { message: res.message },
      });
      await this.deps.onSessionMessageCreated?.({
        sessionId: input.sessionId,
        spaceId: res.spaceId,
        message: res.message,
      });
    }
    return res;
  }

  async deleteMessage(input: { sessionId: string; messageId: string; actorUserId: string }) {
    const deleted = await deleteSessionMessage(this.deps.pool, input);
    await this.deps.redisLayer.events.publish({
      event: 'session.chat.message_deleted',
      spaceId: deleted.spaceId,
      sessionId: input.sessionId,
      actorId: input.actorUserId,
      payload: { messageId: deleted.messageId },
    });
    await this.deps.onSessionMessageDeleted?.({
      sessionId: input.sessionId,
      spaceId: deleted.spaceId,
      messageId: deleted.messageId,
    });
    return deleted;
  }

  async listMySessions(userId: string, activeOnly: boolean, options?: { cursor?: string; limit?: number }) {
    return listUserActiveAndHistoricalSessions(this.deps.pool, userId, {
      activeOnly,
      ...options,
    });
  }
}
