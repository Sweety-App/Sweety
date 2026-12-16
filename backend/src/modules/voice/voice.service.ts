import type { Pool } from 'pg';
import type { AppEnv } from '../../config/env.js';
import { processLiveKitWebhookEvent } from '../../database/queries/room-lifecycle.queries.js';
import {
  type LiveKitAdapter,
  LIVEKIT_DEFAULT_TOKEN_TTL_SECONDS,
  type VoiceModerationResult,
  type VoiceTokenResponse,
} from './voice.types.js';
import { applyVoiceModeration } from './livekit/livekit.moderation.service.js';
import { authorizeVoiceRoomMember } from './voice.repository.js';
import type { RoomModerationAction } from '../../types/contracts.js';

export interface VoiceServiceDeps {
  pool: Pool;
  env: AppEnv;
  livekitAdapter: LiveKitAdapter;
}

export async function issueVoiceRoomToken(
  deps: VoiceServiceDeps,
  input: { roomId: string; userId: string; ttlSeconds?: number },
): Promise<VoiceTokenResponse> {
  const claim = await authorizeVoiceRoomMember(deps.pool, input.roomId, input.userId);
  const expiresInSeconds = input.ttlSeconds ?? LIVEKIT_DEFAULT_TOKEN_TTL_SECONDS;
  const rtcToken = await deps.livekitAdapter.signParticipantToken({
    livekitRoomName: claim.livekitRoomName,
    identity: claim.participantId,
    userId: input.userId,
    username: claim.username,
    role: claim.role,
    ttlSeconds: expiresInSeconds,
  });

  return {
    rtcToken,
    token: rtcToken,
    rtcUrl: deps.env.LIVEKIT_URL,
    livekitUrl: deps.env.LIVEKIT_URL,
    participantId: claim.participantId,
    livekitRoomName: claim.livekitRoomName,
    role: claim.role,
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
  return applyVoiceModeration({
    pool: deps.pool,
    livekitAdapter: deps.livekitAdapter,
    ...input,
  });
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
  return processLiveKitWebhookEvent(deps.pool, verifiedEvent, deps.livekitAdapter);
}
