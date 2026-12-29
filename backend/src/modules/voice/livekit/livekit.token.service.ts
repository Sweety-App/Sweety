import { AccessToken, type ClaimGrants, TokenVerifier } from 'livekit-server-sdk';
import type { AppEnv } from '../../../config/env.js';
import type { RoomRole } from '../../../types/contracts.js';
import { logMicAuthDiag } from '../../room2/permissions.service.js';
import type {
  SessionManagementRole,
  SessionStagePosition,
  SpaceRole,
  VoiceSessionRole,
} from '../../room2/room2.types.js';
import { resolveVoiceRoleGrants } from '../voice.types.js';
import { clampLiveKitTokenTtl } from '../voice.validation.js';

export interface MintLiveKitAccessTokenInput {
  env: AppEnv;
  livekitRoomName: string;
  participantIdentity: string;
  userId?: string;
  spaceId?: string | null;
  sessionId?: string | null;
  username: string;
  role: RoomRole | VoiceSessionRole;
  managementRole?: SessionManagementRole | null;
  spaceRole?: SpaceRole | null;
  stagePosition?: SessionStagePosition | null;
  ttlSeconds?: number;
}

export interface MintedLiveKitToken {
  token: string;
  expiresInSeconds: number;
  expiresAt: string;
}

/**
 * Generates short-lived LiveKit participant tokens via the official `livekit-server-sdk`.
 * Uses opaque identities (`lk_...`) and explicitly denies `canPublish` and `canPublishData` for listeners.
 */
export async function mintLiveKitAccessToken(
  input: MintLiveKitAccessTokenInput,
): Promise<MintedLiveKitToken> {
  const ttlSeconds = clampLiveKitTokenTtl(input.ttlSeconds);
  const grants = resolveVoiceRoleGrants(input.role, {
    moderatorCanPublish: input.env.MODERATOR_CAN_PUBLISH_AUDIO,
    stagePosition: input.stagePosition,
    spaceRole: input.spaceRole,
    managementRole: input.managementRole,
    diagContext: {
      userId: input.userId ?? null,
      spaceId: input.spaceId ?? null,
      sessionId: input.sessionId ?? null,
      source: 'mintLiveKitAccessToken',
    },
  });

  logMicAuthDiag({
    stage: 'LIVEKIT_TOKEN_GRANT',
    userId: input.userId ?? null,
    spaceId: input.spaceId ?? null,
    sessionId: input.sessionId ?? null,
    spaceRole: input.spaceRole ?? null,
    sessionRole: input.role,
    stagePosition: input.stagePosition ?? null,
    managementRole: input.managementRole ?? null,
    canPublish: grants.canPublish,
    canSubscribe: grants.canSubscribe,
    canPublishData: grants.canPublishData,
    source: 'mintLiveKitAccessToken',
  });

  const token = new AccessToken(input.env.LIVEKIT_API_KEY, input.env.LIVEKIT_API_SECRET, {
    identity: input.participantIdentity,
    name: input.username,
    ttl: ttlSeconds,
    metadata: JSON.stringify({
      role: input.role,
      managementRole: input.managementRole ?? null,
      spaceRole: input.spaceRole ?? null,
      stagePosition: input.stagePosition ?? null,
      canPublishAudio: grants.canPublish,
    }),
  });

  token.addGrant({
    roomJoin: true,
    room: input.livekitRoomName,
    canPublish: grants.canPublish,
    canSubscribe: grants.canSubscribe,
    canPublishData: grants.canPublishData,
  });

  const jwt = await token.toJwt();
  return {
    token: jwt,
    expiresInSeconds: ttlSeconds,
    expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
  };
}

export async function verifyLiveKitAccessToken(
  env: AppEnv,
  token: string,
): Promise<ClaimGrants> {
  const verifier = new TokenVerifier(env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET);
  return verifier.verify(token);
}
