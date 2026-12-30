import type { Pool } from 'pg';
import type { AppEnv } from '../../config/env.js';
import type { LiveKitAdapter } from '../../providers/livekit.provider.js';
import type { HostLeavePolicy } from '../../types/contracts.js';
import {
  authorizeSessionLiveKitMember,
  claimSessionSeatTx,
  clearSessionChatTx,
  confirmMicActivationXp,
  createSessionSpeakerRequest,
  deleteSessionMessage,
  endVoiceSession,
  getActiveSessionForSpace,
  getSessionDetail,
  getSessionSeatsSnapshot,
  hostDesignationForRole,
  joinVoiceSession,
  leaveMySeatTx,
  leaveVoiceSession,
  listSessionMessages,
  listSessionSpeakerRequests,
  listSpaceSessions,
  listUserActiveAndHistoricalSessions,
  mutateSessionParticipantRoleTx,
  postSessionMessage,
  reconcileSessionListenerMilestones,
  recordSessionParticipantHeartbeat,
  removeSeatOccupantTx,
  removeSessionParticipant,
  revertSessionRoleAfterLiveKitFailure,
  reviewSessionSpeakerRequest,
  setSessionParticipantMute,
  startVoiceSessionTx,
  switchSessionSeatTx,
  updateCoHostPermissionsTx,
} from '../../database/queries/sessions.queries.js';
import { logMicAuthDiag, resolveSessionPermissions } from '../room2/permissions.service.js';
import { processRoom2OutboxEvents } from '../room2/outbox.service.js';
import type { Room2RedisLayer } from '../room2/redis.services.js';
import type { CoHostPermissions, VoiceSessionRole } from '../room2/room2.types.js';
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
  constructor(private readonly deps: SessionsServiceDeps) { }

  private async flushOutbox(): Promise<void> {
    await processRoom2OutboxEvents(this.deps.pool, {
      livekitAdapter: this.deps.livekitAdapter,
      publisher: this.deps.redisLayer.events,
    }).catch(() => { });
  }

  async startSession(input: {
    spaceId: string;
    starterUserId: string;
    title?: string;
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
    const detail = await getSessionDetail(this.deps.pool, sessionId, viewerUserId, onlineIds, {
      moderatorCanPublish: this.deps.env.MODERATOR_CAN_PUBLISH_AUDIO,
    });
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
    const joinStartedAt = performance.now();

    const measure = async <T,>(
      stage: string,
      operation: () => Promise<T>
    ): Promise<T> => {
      const startedAt = performance.now();

      try {
        const result = await operation();

        console.info('[JOIN INTERNAL]', {
          stage,
          status: 'SUCCESS',
          durationMs: Math.round(performance.now() - startedAt),
          totalDurationMs: Math.round(
            performance.now() - joinStartedAt
          ),
          sessionId: input.sessionId,
          userId: input.userId,
        });

        return result;
      } catch (error) {
        console.error('[JOIN INTERNAL ERROR]', {
          stage,
          status: 'FAILED',
          durationMs: Math.round(performance.now() - startedAt),
          totalDurationMs: Math.round(
            performance.now() - joinStartedAt
          ),
          sessionId: input.sessionId,
          userId: input.userId,
          error:
            error instanceof Error
              ? error.message
              : String(error),
          stack:
            error instanceof Error ? error.stack : undefined,
        });

        throw error;
      }
    };

    try {
      // 1. Redis rate limit
      await measure('REDIS_RATE_LIMIT', () =>
        this.deps.redisLayer.rateLimit.consume(
          input.userId,
          'join_session',
          this.deps.env.ROOM2_RATE_LIMIT_MAX_ACTIONS,
          this.deps.env.ROOM2_RATE_LIMIT_WINDOW_SECONDS
        )
      );

      // 2. PostgreSQL join transaction
      const joined = await measure('POSTGRES_JOIN_VOICE_SESSION', () =>
        joinVoiceSession(
          this.deps.pool,
          input.sessionId,
          input.userId,
          {
            idempotencyKey: input.idempotencyKey,
            moderatorCanPublish: this.deps.env.MODERATOR_CAN_PUBLISH_AUDIO,
          }
        )
      );

      // 3. Redis user presence
      await measure('REDIS_MARK_USER_ONLINE', () =>
        this.deps.redisLayer.presence.markUserOnline(
          input.userId,
          input.connectionId
        )
      );

      // 4. Redis space presence
      await measure('REDIS_TOUCH_SPACE_PRESENCE', () =>
        this.deps.redisLayer.presence.touchSpacePresence(
          joined.session.spaceId,
          input.userId
        )
      );

      // 5. Redis session participant presence
      await measure('REDIS_TOUCH_SESSION_PARTICIPANT', () =>
        this.deps.redisLayer.sessionPresence.touchSessionParticipant({
          sessionId: joined.session.id,
          spaceId: joined.session.spaceId,
          userId: input.userId,
          role: joined.role,
          connectionId: input.connectionId,
          isMuted: joined.session.myMuted,
        })
      );

      // 6. Register connection only if connectionId exists
      if (input.connectionId) {
        await measure('REDIS_REGISTER_CONNECTION', () =>
          this.deps.redisLayer.connections.registerConnection({
            userId: input.userId,
            connectionId: input.connectionId!,
            spaceId: joined.session.spaceId,
            sessionId: joined.session.id,
            deviceLabel: input.deviceLabel ?? null,
          })
        );
      } else {
        console.info('[JOIN INTERNAL]', {
          stage: 'REDIS_REGISTER_CONNECTION',
          status: 'SKIPPED',
          reason: 'No connectionId provided',
        });
      }

      // 7. Invalidate session cache
      await measure('REDIS_INVALIDATE_SESSION_CACHE', () =>
        this.deps.redisLayer.sessionStateCache.invalidate(
          joined.session.id
        )
      );

      // 8. Generate LiveKit token
      const tokenPayload = await measure('ISSUE_LIVEKIT_TOKEN', () =>
        this.issueToken(joined.session.id, input.userId)
      );

      // 8b. Evaluate listener milestones once Redis presence has been updated
      if (joined.stagePosition === 'LISTENER' || joined.role === 'LISTENER') {
        const rawOnlineIds = this.deps.redisLayer.connection.isAvailable()
          ? await this.deps.redisLayer.sessionPresence.getSessionOnlineUserIds(joined.session.id)
          : null;
        await reconcileSessionListenerMilestones(this.deps.pool, {
          sessionId: joined.session.id,
          spaceId: joined.session.spaceId,
          onlinePresenceUserIds: rawOnlineIds && rawOnlineIds.size > 0 ? rawOnlineIds : null,
        }).catch(() => { });
      }

      // 9. Process outbox events
      await measure('FLUSH_OUTBOX', () =>
        this.flushOutbox()
      );

      // 10. Final result
      console.info('[JOIN INTERNAL COMPLETE]', {
        sessionId: input.sessionId,
        userId: input.userId,
        totalDurationMs: Math.round(
          performance.now() - joinStartedAt
        ),
      });

      return {
        session: joined.session,
        ...tokenPayload,
      };
    } catch (error) {
      console.error('[JOIN INTERNAL FAILED]', {
        sessionId: input.sessionId,
        userId: input.userId,
        totalDurationMs: Math.round(
          performance.now() - joinStartedAt
        ),
        error:
          error instanceof Error
            ? error.message
            : String(error),
      });

      throw error;
    }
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
    const measure = async <T>(stage: string, operation: () => Promise<T>): Promise<T> => {
      const startedAt = Date.now();

      try {
        const result = await operation();

        console.info("[TOKEN PERFORMANCE]", {
          stage,
          durationMs: Date.now() - startedAt,
          status: "success",
        });

        return result;
      } catch (error) {
        console.error("[TOKEN PERFORMANCE ERROR]", {
          stage,
          durationMs: Date.now() - startedAt,
          error: error instanceof Error ? error.message : String(error),
        });

        throw error;
      }
    };

    const totalStartedAt = Date.now();

    // 1. Measure PostgreSQL authorization
    const claim = await measure(
      "POSTGRES_AUTHORIZE_LIVEKIT_MEMBER",
      () =>
        authorizeSessionLiveKitMember(this.deps.pool, sessionId, userId, {
          moderatorCanPublish: this.deps.env.MODERATOR_CAN_PUBLISH_AUDIO,
        }),
    );

    logMicAuthDiag({
      stage: "BACKEND_AUTH_CLAIM",
      userId,
      spaceId: claim.spaceId,
      sessionId: claim.sessionId,
      spaceRole: claim.spaceRole,
      sessionRole: claim.role,
      stagePosition: claim.stagePosition,
      managementRole: claim.managementRole,
      moderatorCanPublish: this.deps.env.MODERATOR_CAN_PUBLISH_AUDIO,
      canPublish: claim.canPublishAudio,
      canSubscribe: true,
      canPublishData: claim.canPublishAudio,
      source: "SessionsService.issueToken",
    });

    const effectiveTtl = ttlSeconds ?? LIVEKIT_DEFAULT_TOKEN_TTL_SECONDS;

    // 2. Measure LiveKit token signing
    const rtcToken = await measure(
      "LIVEKIT_TOKEN_SIGNING",
      () =>
        this.deps.livekitAdapter.signParticipantToken({
          livekitRoomName: claim.livekitRoomName,
          identity: claim.participantIdentity,
          userId,
          spaceId: claim.spaceId,
          sessionId: claim.sessionId,
          username: claim.username,
          role: claim.role,
          managementRole: claim.managementRole,
          spaceRole: claim.spaceRole,
          stagePosition: claim.stagePosition,
          ttlSeconds: effectiveTtl,
        }),
    );

    const expiresAt = new Date(Date.now() + effectiveTtl * 1000).toISOString();

    const permissions = resolveSessionPermissions(claim.managementRole, claim.spaceRole, {
      moderatorCanPublish: this.deps.env.MODERATOR_CAN_PUBLISH_AUDIO,
      stagePosition: claim.stagePosition,
      coHostPermissions: claim.coHostPermissions,
    });

    console.info("[TOKEN PERFORMANCE COMPLETE]", {
      totalDurationMs: Date.now() - totalStartedAt,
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
      managementRole: claim.managementRole,
      stagePosition: claim.stagePosition,
      spaceRole: claim.spaceRole,
      canPublishAudio: claim.canPublishAudio,
      coHostPermissions: claim.coHostPermissions,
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
    preserveManagementOnStageChange?: boolean;
    stripManagementRole?: boolean;
    coHostPermissions?: Partial<CoHostPermissions>;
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
            managementRole: updated.nextManagementRole,
            spaceRole: updated.targetSpaceRole,
            stagePosition: updated.nextStagePosition,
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
            previousManagementRole: updated.previousManagementRole,
            previousStagePosition: updated.previousStagePosition,
            previousMuted: updated.previousMuted,
            operationKey: opKey,
          });
          throw error;
        }
      }
      return updated;
    });

    if (res.previousStagePosition === 'LISTENER' && res.nextStagePosition === 'SPEAKER') {
      await confirmMicActivationXp(this.deps.pool, {
        sessionId: input.sessionId,
        userId: input.targetUserId,
      }).catch(() => { });
    }

    await this.deps.redisLayer.sessionStateCache.invalidate(input.sessionId);
    await this.flushOutbox();
    return {
      sessionId: input.sessionId,
      spaceId: res.spaceId,
      userId: input.targetUserId,
      previousRole: res.previousRole,
      previousManagementRole: res.previousManagementRole,
      previousStagePosition: res.previousStagePosition,
      role: res.nextRole,
      managementRole: res.nextManagementRole,
      stagePosition: res.nextStagePosition,
      coHostPermissions: res.coHostPermissions,
      hostDesignation: hostDesignationForRole(
        res.nextManagementRole === 'HOST' ||
          res.nextManagementRole === 'CO_HOST' ||
          res.nextManagementRole === 'MODERATOR'
          ? res.nextManagementRole
          : res.nextRole,
      ),
      seatNumber: res.seatNumber,
      version: res.version,
    };
  }

  async updateCoHostPermissions(input: {
    sessionId: string;
    actorUserId: string;
    targetUserId: string;
    canClearChat: boolean;
  }) {
    const res = await this.deps.redisLayer.locks.withLock(`session:${input.sessionId}`, async () =>
      updateCoHostPermissionsTx(this.deps.pool, input),
    );
    await this.deps.redisLayer.sessionStateCache.invalidate(input.sessionId);
    await this.flushOutbox();
    return res;
  }

  async heartbeat(input: {
    sessionId: string;
    userId: string;
    connectionId?: string;
    isBackgrounded?: boolean;
  }) {
    const rawOnlineIds = this.deps.redisLayer.connection.isAvailable()
      ? await this.deps.redisLayer.sessionPresence.getSessionOnlineUserIds(input.sessionId)
      : null;

    const onlineIds = rawOnlineIds && rawOnlineIds.size > 0 ? rawOnlineIds : null;
    if (onlineIds) {
      onlineIds.add(input.userId);
    }

    const res = await recordSessionParticipantHeartbeat(this.deps.pool, {
      sessionId: input.sessionId,
      userId: input.userId,
      isBackgrounded: input.isBackgrounded,
      onlinePresenceUserIds: onlineIds,
    });

    await this.deps.redisLayer.presence.markUserOnline(input.userId, input.connectionId);
    await this.deps.redisLayer.presence.touchSpacePresence(res.spaceId, input.userId);
    await this.deps.redisLayer.sessionPresence.touchSessionParticipant({
      sessionId: input.sessionId,
      spaceId: res.spaceId,
      userId: input.userId,
      role: res.role,
      connectionId: input.connectionId,
      isMuted: res.isMuted,
    });
    await this.deps.redisLayer.sessionStateCache.invalidate(input.sessionId);
    await this.flushOutbox();
    return res;
  }

  async setMuted(input: {
    sessionId: string;
    actorUserId: string;
    targetUserId: string;
    muted: boolean;
  }) {
    const res = await setSessionParticipantMute(this.deps.pool, {
      ...input,
      moderatorCanPublish: this.deps.env.MODERATOR_CAN_PUBLISH_AUDIO,
    });
    if (this.deps.livekitAdapter.enabled) {
      const isSelfSync = input.actorUserId === input.targetUserId;
      try {
        await this.deps.livekitAdapter.muteParticipantAudio?.({
          livekitRoomName: res.livekitRoomName,
          identity: res.targetIdentity,
          muted: res.isMuted,
        });
      } catch (error) {
        // Self mic toggle already executed locally in LiveKit SDK; do not block WebSocket mute state broadcast.
        if (!isSelfSync) {
          throw error;
        }
      }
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
    blockFromSpace?: boolean;
    permanentBlock?: boolean;
  }) {
    const res = await removeSessionParticipant(this.deps.pool, input);
    if (this.deps.livekitAdapter.enabled) {
      await this.deps.livekitAdapter
        .removeParticipant({
          livekitRoomName: res.livekitRoomName,
          identity: res.targetIdentity,
        })
        .catch(() => { });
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
      blockedInSpace: res.blockedInSpace,
      banType: res.banType,
      banExpiresAt: res.banExpiresAt,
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
        const promotedRole: VoiceSessionRole =
          reviewed.managementRole === 'HOST' ||
            reviewed.managementRole === 'CO_HOST' ||
            reviewed.managementRole === 'MODERATOR'
            ? reviewed.managementRole
            : 'SPEAKER';
        try {
          await this.deps.livekitAdapter.updateParticipantPermissions({
            livekitRoomName: reviewed.livekitRoomName,
            identity: reviewed.targetIdentity,
            role: promotedRole,
            managementRole: reviewed.managementRole,
            spaceRole: reviewed.spaceRole,
            stagePosition: 'SPEAKER',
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
            previousRole: reviewed.previousRole ?? 'LISTENER',
            previousManagementRole: reviewed.managementRole,
            previousStagePosition: 'LISTENER',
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

    if (res.approved) {
      await confirmMicActivationXp(this.deps.pool, {
        sessionId: input.sessionId,
        userId: res.targetUserId,
      }).catch(() => { });
    }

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
    mentionedUserIds?: string[];
    mentions?: Array<{ userId: string; offset?: number; length?: number }>;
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

  async clearChat(input: { sessionId: string; actorUserId: string }) {
    const res = await this.deps.redisLayer.locks.withLock(`session:${input.sessionId}`, async () =>
      clearSessionChatTx(this.deps.pool, input),
    );
    await this.deps.redisLayer.sessionStateCache.invalidate(input.sessionId);
    await this.deps.redisLayer.events.publish({
      event: 'session.chat.cleared',
      spaceId: res.spaceId,
      sessionId: input.sessionId,
      actorId: input.actorUserId,
      payload: {
        type: 'ROOM_CHAT_CLEARED',
        sessionId: res.sessionId,
        spaceId: res.spaceId,
        clearVersion: res.clearVersion,
        clearedAt: res.clearedAt,
        clearedByUserId: res.clearedByUserId,
        clearedCount: res.clearedCount,
      },
    });
    return res;
  }

  async getSeatsSnapshot(sessionId: string, viewerUserId: string) {
    return getSessionSeatsSnapshot(this.deps.pool, sessionId, viewerUserId);
  }

  async claimSeat(input: { sessionId: string; userId: string; seatId: string }) {
    const res = await this.deps.redisLayer.locks.withLock(`session:${input.sessionId}`, async () =>
      claimSessionSeatTx(this.deps.pool, input),
    );
    if (!res.noop) {
      await this.deps.redisLayer.sessionStateCache.invalidate(input.sessionId);
      await this.flushOutbox();
    }
    return res;
  }

  async switchSeat(input: { sessionId: string; userId: string; seatId: string }) {
    const res = await this.deps.redisLayer.locks.withLock(`session:${input.sessionId}`, async () =>
      switchSessionSeatTx(this.deps.pool, input),
    );
    if (!res.noop) {
      await this.deps.redisLayer.sessionStateCache.invalidate(input.sessionId);
      await this.flushOutbox();
    }
    return res;
  }

  async leaveSeat(input: { sessionId: string; userId: string }) {
    const res = await this.deps.redisLayer.locks.withLock(`session:${input.sessionId}`, async () =>
      leaveMySeatTx(this.deps.pool, input),
    );
    if (!res.noop) {
      await this.deps.redisLayer.sessionStateCache.invalidate(input.sessionId);
      await this.flushOutbox();
    }
    return res;
  }

  async removeSeatOccupant(input: { sessionId: string; actorUserId: string; seatId: string }) {
    const res = await this.deps.redisLayer.locks.withLock(`session:${input.sessionId}`, async () =>
      removeSeatOccupantTx(this.deps.pool, input),
    );
    if (!res.noop) {
      await this.deps.redisLayer.sessionStateCache.invalidate(input.sessionId);
      await this.flushOutbox();
    }
    return res;
  }

  async listMySessions(userId: string, activeOnly: boolean, options?: { cursor?: string; limit?: number }) {
    return listUserActiveAndHistoricalSessions(this.deps.pool, userId, {
      activeOnly,
      ...options,
    });
  }
}
