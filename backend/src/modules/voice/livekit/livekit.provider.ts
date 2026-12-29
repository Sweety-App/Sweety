import { RoomServiceClient, ServerError, TrackType } from 'livekit-server-sdk';
import type { AppEnv } from '../../../config/env.js';
import { AppError } from '../../../utils/errors.js';
import { type LiveKitAdapter, resolveVoiceRoleGrants } from '../voice.types.js';
import { mintLiveKitAccessToken } from './livekit.token.service.js';
import { verifyLiveKitWebhookPayload } from './livekit.webhook.controller.js';

export function resolveLiveKitHttpBaseUrl(env: AppEnv): string {
  if (env.LIVEKIT_API_URL) {
    return env.LIVEKIT_API_URL.replace(/\/+$/, '');
  }
  return env.LIVEKIT_URL.replace(/^wss:\/\//i, 'https://')
    .replace(/^ws:\/\//i, 'http://')
    .replace(/\/+$/, '');
}

function isNotFoundRpcError(error: unknown): boolean {
  return error instanceof ServerError && (error.status === 404 || error.code === 'not_found');
}

function wrapLiveKitRpcError(operation: string, error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof ServerError) {
    return new AppError(
      502,
      'LIVEKIT_PROVIDER_ERROR',
      `LiveKit ${operation} failed (${error.status}): ${error.message.slice(0, 200)}`,
    );
  }
  const msg = error instanceof Error ? error.message.slice(0, 200) : 'Unknown error';
  return new AppError(502, 'LIVEKIT_PROVIDER_ERROR', `LiveKit ${operation} failed: ${msg}`);
}

export function createLiveKitAdapter(env: AppEnv): LiveKitAdapter {
  const enabled = Boolean(env.LIVEKIT_SYNC_ENABLED);
  let roomServiceClient: RoomServiceClient | null = null;

  const getRoomService = (): RoomServiceClient => {
    if (!roomServiceClient) {
      roomServiceClient = new RoomServiceClient(
        resolveLiveKitHttpBaseUrl(env),
        env.LIVEKIT_API_KEY,
        env.LIVEKIT_API_SECRET,
        { requestTimeout: 5 },
      );
    }
    return roomServiceClient;
  };

  const muteParticipantAudio: NonNullable<LiveKitAdapter['muteParticipantAudio']> = async (input) => {
    if (!enabled) return;
    try {
      const client = getRoomService();
      const participant = await client.getParticipant(input.livekitRoomName, input.identity);
      const audioTracks = participant.tracks.filter((track) => track.type === TrackType.AUDIO);
      if (audioTracks.length === 0) return;
      await Promise.all(
        audioTracks.map((track) =>
          client.mutePublishedTrack(input.livekitRoomName, input.identity, track.sid, input.muted),
        ),
      );
    } catch (error) {
      if (isNotFoundRpcError(error)) return;
      // LiveKit Cloud disables server-initiated unmuting (muted = false) unless enable_remote_unmute
      // is turned on; local SDK already handles self-unmute safely without failing the HTTP sync.
      if (!input.muted && error instanceof ServerError && error.status >= 400 && error.status < 500) {
        return;
      }
      throw wrapLiveKitRpcError('MutePublishedTrack', error);
    }
  };

  return {
    enabled,

    async signParticipantToken(input) {
      const identity = input.identity ?? input.userId;
      if (!identity) {
        throw new AppError(400, 'INVALID_PARTICIPANT_IDENTITY', 'Participant identity is required.');
      }
      const { token } = await mintLiveKitAccessToken({
        env,
        livekitRoomName: input.livekitRoomName,
        participantIdentity: identity,
        userId: input.userId,
        spaceId: input.spaceId,
        sessionId: input.sessionId,
        username: input.username,
        role: input.role,
        managementRole: input.managementRole,
        spaceRole: input.spaceRole,
        stagePosition: input.stagePosition,
        ttlSeconds: input.ttlSeconds,
      });
      return token;
    },

    async ensureRoomCreated(input) {
      if (!enabled) return;
      try {
        await getRoomService().createRoom({
          name: input.livekitRoomName,
          maxParticipants: input.maxParticipants,
          emptyTimeout: input.emptyTimeoutSeconds ?? env.ROOM_EMPTY_GRACE_SECONDS,
        });
      } catch (error) {
        throw wrapLiveKitRpcError('CreateRoom', error);
      }
    },

    async updateParticipantPermissions(input) {
      if (!enabled) return;
      const grants = resolveVoiceRoleGrants(input.role, {
        moderatorCanPublish: env.MODERATOR_CAN_PUBLISH_AUDIO,
        stagePosition: input.stagePosition,
        spaceRole: input.spaceRole,
        managementRole: input.managementRole,
      });
      try {
        const client = getRoomService();
        await client.updateParticipant(input.livekitRoomName, input.identity, {
          permission: {
            canPublish: grants.canPublish,
            canSubscribe: grants.canSubscribe,
            canPublishData: grants.canPublishData,
          },
        });
        if (!grants.canPublish) {
          await muteParticipantAudio({
            livekitRoomName: input.livekitRoomName,
            identity: input.identity,
            muted: true,
          });
        }
      } catch (error) {
        if (isNotFoundRpcError(error)) return;
        throw wrapLiveKitRpcError('UpdateParticipant', error);
      }
    },

    muteParticipantAudio,

    async removeParticipant(input) {
      if (!enabled) return;
      try {
        await getRoomService().removeParticipant(input.livekitRoomName, input.identity);
      } catch (error) {
        if (isNotFoundRpcError(error)) return;
        throw wrapLiveKitRpcError('RemoveParticipant', error);
      }
    },

    async deleteRoom(input) {
      if (!enabled) return;
      try {
        await getRoomService().deleteRoom(input.livekitRoomName);
      } catch (error) {
        if (isNotFoundRpcError(error)) return;
        throw wrapLiveKitRpcError('DeleteRoom', error);
      }
    },

    verifyWebhookRequest(input) {
      return verifyLiveKitWebhookPayload(
        env,
        input.authorizationHeader,
        input.rawBody,
        input.authorizeHeaderValue,
      );
    },
  };
}
