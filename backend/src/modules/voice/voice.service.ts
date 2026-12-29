import type { Pool } from 'pg';
import type { AppEnv } from '../../config/env.js';
import { processLiveKitWebhookEvent } from '../../database/queries/room-lifecycle.queries.js';
import type { RoomEventBus } from '../rooms/room-events.service.js';
import type { RoomPresenceService } from '../rooms/room-presence.service.js';
import type { Room2RedisLayer } from '../room2/redis.services.js';
import { processRoom2OutboxEvents } from '../room2/outbox.service.js';
import { resolveLiveKitRoleGrants } from '../rooms/room-permissions.service.js';
import {
  type LiveKitAdapter,
  LIVEKIT_DEFAULT_TOKEN_TTL_SECONDS,
  type VoiceModerationResult,
  type VoiceTokenResponse,
} from './voice.types.js';
import { applyVoiceModeration } from './livekit/livekit.moderation.service.js';
import { authorizeVoiceRoomMember } from './voice.repository.js';
import type { RoomModerationAction, RoomRealtimeEventType } from '../../types/contracts.js';

export interface VoiceServiceDeps {
  pool: Pool;
  env: AppEnv;
  livekitAdapter: LiveKitAdapter;
  roomPresence?: RoomPresenceService;
  roomEventBus?: RoomEventBus;
  room2RedisLayer?: Room2RedisLayer;
}

export async function issueVoiceRoomToken(
  deps: VoiceServiceDeps,
  input: { roomId: string; userId: string; ttlSeconds?: number },
): Promise<VoiceTokenResponse> {
  const claim = await authorizeVoiceRoomMember(deps.pool, input.roomId, input.userId, {
    moderatorCanPublish: deps.env.MODERATOR_CAN_PUBLISH_AUDIO,
  });
  const expiresInSeconds = input.ttlSeconds ?? LIVEKIT_DEFAULT_TOKEN_TTL_SECONDS;
  const rtcToken = await deps.livekitAdapter.signParticipantToken({
    livekitRoomName: claim.livekitRoomName,
    identity: claim.participantId,
    userId: input.userId,
    spaceId: claim.spaceId,
    sessionId: claim.sessionId,
    username: claim.username,
    role: claim.role,
    managementRole: claim.managementRole,
    spaceRole: claim.spaceRole,
    stagePosition: claim.stagePosition,
    ttlSeconds: expiresInSeconds,
  });

  // Verify role capabilities cleanly via centralized policy
  const grants = resolveLiveKitRoleGrants(claim.role, {
    moderatorCanPublish: deps.env.MODERATOR_CAN_PUBLISH_AUDIO,
    spaceRole: claim.spaceRole,
    managementRole: claim.managementRole,
    stagePosition: claim.stagePosition,
  });

  return {
    rtcToken,
    token: rtcToken,
    rtcUrl: deps.env.LIVEKIT_URL,
    livekitUrl: deps.env.LIVEKIT_URL,
    participantId: claim.participantId,
    livekitRoomName: claim.livekitRoomName,
    ...(claim.spaceId !== undefined ? { spaceId: claim.spaceId } : {}),
    ...(claim.sessionId !== undefined ? { sessionId: claim.sessionId } : {}),
    role: claim.role,
    ...(claim.spaceRole !== undefined ? { spaceRole: claim.spaceRole } : {}),
    ...(claim.managementRole !== undefined ? { managementRole: claim.managementRole } : {}),
    ...(claim.stagePosition !== undefined ? { stagePosition: claim.stagePosition } : {}),
    canPublishAudio: grants.canPublish,
    expiresInSeconds,
    expiresAt: new Date(Date.now() + expiresInSeconds * 1000).toISOString(),
  };
}

export async function handleVoiceModeration(
  deps: VoiceServiceDeps,
  input: {
    roomId: string;
    actorUserId: string;
    targetUserId: string;
    action: RoomModerationAction;
    reason?: string;
    banExpiresInMinutes?: number;
  },
): Promise<VoiceModerationResult> {
  const result = await applyVoiceModeration({
    pool: deps.pool,
    livekitAdapter: deps.livekitAdapter,
    ...input,
  });

  if (input.action === 'kick' || input.action === 'room_ban') {
    await deps.roomPresence?.clearAllUserConnectionsInRoom(input.roomId, input.targetUserId).catch(() => {});
  }

  const eventTypeMap: Record<RoomModerationAction, RoomRealtimeEventType> = {
    mute: 'participant.muted',
    unmute: 'participant.unmuted',
    promote_speaker: 'participant.promoted',
    grant_moderator: 'participant.promoted',
    demote_listener: 'participant.demoted',
    revoke_moderator: 'participant.demoted',
    kick: 'participant.removed',
    room_ban: 'participant.banned',
    room_unban: 'participant.unbanned',
  };

  if (deps.roomEventBus) {
    const ver = result.roomVersion ?? 1;
    await deps.roomEventBus.publish({
      type: eventTypeMap[input.action],
      roomId: input.roomId,
      version: ver,
      data: {
        userId: input.targetUserId,
        actorUserId: input.actorUserId,
        action: input.action,
        role: result.nextRole,
        seatIndex: result.seatIndex,
        isMuted: result.isMuted,
      },
    });
    if (
      input.action === 'promote_speaker' ||
      input.action === 'demote_listener' ||
      input.action === 'grant_moderator' ||
      input.action === 'revoke_moderator'
    ) {
      await deps.roomEventBus.publish({
        type: 'participant.role_changed',
        roomId: input.roomId,
        version: ver,
        data: {
          userId: input.targetUserId,
          role: result.nextRole,
          seatIndex: result.seatIndex,
        },
      });
    }
    await deps.roomEventBus.publish({
      type: 'room.participants_updated',
      roomId: input.roomId,
      version: ver,
      data: { reason: `moderation_${input.action}` },
    });
    if (input.action === 'kick' || input.action === 'room_ban') {
      await deps.roomEventBus.publish({
        type: 'room.capacity_updated',
        roomId: input.roomId,
        version: ver,
        data: { reason: input.action },
      });
    }
  }

  return result;
}

export async function handleVerifiedLiveKitWebhook(
  deps: VoiceServiceDeps,
  input: {
    authorizationHeader: string | undefined;
    authorizeHeaderValue?: string | undefined;
    rawBody: Buffer;
  },
): Promise<{ duplicate: boolean; applied: boolean; reason?: string }> {
  const verifiedEvent = await deps.livekitAdapter.verifyWebhookRequest({
    authorizationHeader: input.authorizationHeader,
    authorizeHeaderValue: input.authorizeHeaderValue,
    rawBody: input.rawBody,
  });

  const outcome = await processLiveKitWebhookEvent(deps.pool, verifiedEvent, deps.livekitAdapter, {
    reconnectGraceSeconds: deps.env.ROOM_RECONNECT_GRACE_SECONDS,
    hasOtherActiveConnection: deps.roomPresence
      ? (roomId, userId) => deps.roomPresence!.hasActiveConnection(roomId, userId)
      : undefined,
  });

  if (deps.roomEventBus && outcome.applied && outcome.roomId) {
    const version = outcome.roomVersion ?? 1;
    if (verifiedEvent.event === 'room_started') {
      await deps.roomEventBus.publish({
        type: 'room.started',
        roomId: outcome.roomId,
        version,
        data: { viaWebhook: true },
      });
    } else if (verifiedEvent.event === 'participant_joined' && outcome.userId) {
      await deps.roomEventBus.publish({
        type: 'participant.joined',
        roomId: outcome.roomId,
        version,
        data: { userId: outcome.userId, viaWebhook: true },
      });
      await deps.roomEventBus.publish({
        type: 'room.participants_updated',
        roomId: outcome.roomId,
        version,
        data: { reason: 'webhook_participant_joined' },
      });
    } else if (
      (verifiedEvent.event === 'participant_left' ||
        verifiedEvent.event === 'participant_connection_aborted') &&
      outcome.userId
    ) {
      await deps.roomEventBus.publish({
        type: 'participant.offline',
        roomId: outcome.roomId,
        version,
        data: { userId: outcome.userId, gracePeriod: true, viaWebhook: true },
      });
      await deps.roomEventBus.publish({
        type: 'room.participants_updated',
        roomId: outcome.roomId,
        version,
        data: { reason: verifiedEvent.event },
      });
    } else if (verifiedEvent.event === 'track_published' && outcome.userId) {
      await deps.roomEventBus.publish({
        type: 'participant.unmuted',
        roomId: outcome.roomId,
        version,
        data: { userId: outcome.userId, viaWebhook: true },
      });
    } else if (verifiedEvent.event === 'track_unpublished' && outcome.userId) {
      await deps.roomEventBus.publish({
        type: 'participant.muted',
        roomId: outcome.roomId,
        version,
        data: { userId: outcome.userId, viaWebhook: true },
      });
    }
  }

  if (outcome.sessionId) {
    await processRoom2OutboxEvents(deps.pool, {
      livekitAdapter: deps.livekitAdapter,
      publisher: deps.room2RedisLayer?.events,
    }).catch(() => {});
  }

  return {
    duplicate: outcome.duplicate,
    applied: outcome.applied,
    ...(outcome.reason ? { reason: outcome.reason } : {}),
  };
}
