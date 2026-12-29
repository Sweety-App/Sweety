import type { RoomModerationAction, RoomRole } from '../../types/contracts.js';
import type {
  SessionManagementRole,
  SessionStagePosition,
  SpaceRole,
  VoiceSessionRole,
} from '../room2/room2.types.js';
import { type MicAuthDiagPayload, resolveSessionLiveKitGrants } from '../room2/permissions.service.js';

export const LIVEKIT_DEFAULT_TOKEN_TTL_SECONDS = 600;
export const LIVEKIT_MIN_TOKEN_TTL_SECONDS = 60;
export const LIVEKIT_MAX_TOKEN_TTL_SECONDS = 900;

export interface VoiceRoleGrants {
  canPublish: boolean;
  canSubscribe: boolean;
  canPublishData: boolean;
}

/**
 * Authoritative stage-and-audience permission mapping delegated to the centralized permission policy.
 */
export function resolveVoiceRoleGrants(
  role: RoomRole | VoiceSessionRole,
  options: {
    moderatorCanPublish?: boolean;
    stagePosition?: SessionStagePosition | null;
    spaceRole?: SpaceRole | null;
    managementRole?: SessionManagementRole | null;
    diagContext?: MicAuthDiagPayload extends never ? never : {
      userId?: string | null;
      spaceId?: string | null;
      sessionId?: string | null;
      roomId?: string | null;
      source?: string;
    };
  } = {},
): VoiceRoleGrants {
  return resolveSessionLiveKitGrants(role, options);
}

export interface LiveKitWebhookEvent {
  id: string;
  event: string;
  createdAt: Date;
  roomName: string | null;
  participantIdentity: string | null;
  participantSid: string | null;
  trackSid?: string | null;
  trackType?: 'audio' | 'video' | 'data' | null;
}

export interface SignParticipantTokenInput {
  livekitRoomName: string;
  /** Opaque per-membership LiveKit identity (`lk_...`). Falls back cleanly only if omitted. */
  identity?: string;
  /** Legacy caller alias retained cleanly for test compatibility; never exposed if identity set. */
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

export interface LiveKitAdapter {
  readonly enabled: boolean;
  signParticipantToken(input: SignParticipantTokenInput): Promise<string>;
  ensureRoomCreated(input: {
    livekitRoomName: string;
    maxParticipants: number;
    emptyTimeoutSeconds?: number;
  }): Promise<void>;
  updateParticipantPermissions(input: {
    livekitRoomName: string;
    identity: string;
    role: RoomRole | VoiceSessionRole;
    managementRole?: SessionManagementRole | null;
    spaceRole?: SpaceRole | null;
    stagePosition?: SessionStagePosition | null;
  }): Promise<void>;
  muteParticipantAudio?(input: {
    livekitRoomName: string;
    identity: string;
    muted: boolean;
  }): Promise<void>;
  removeParticipant(input: {
    livekitRoomName: string;
    identity: string;
  }): Promise<void>;
  deleteRoom(input: { livekitRoomName: string }): Promise<void>;
  verifyWebhookRequest(input: {
    authorizationHeader: string | undefined;
    authorizeHeaderValue?: string | undefined;
    rawBody: Buffer;
  }): Promise<LiveKitWebhookEvent>;
}

export interface AuthorizedVoiceTokenClaim {
  roomId: string;
  spaceId?: string | null;
  sessionId?: string | null;
  livekitRoomName: string;
  participantId: string;
  username: string;
  role: RoomRole;
  spaceRole?: SpaceRole | null;
  managementRole?: SessionManagementRole | null;
  stagePosition?: SessionStagePosition | null;
  canPublishAudio?: boolean;
}

export interface VoiceTokenResponse {
  rtcToken: string;
  token: string;
  rtcUrl: string;
  livekitUrl: string;
  participantId: string;
  livekitRoomName: string;
  spaceId?: string | null;
  sessionId?: string | null;
  role: RoomRole;
  spaceRole?: SpaceRole | null;
  managementRole?: SessionManagementRole | null;
  stagePosition?: SessionStagePosition | null;
  canPublishAudio?: boolean;
  expiresInSeconds: number;
  expiresAt: string;
}

export interface VoiceModerationResult {
  roomId: string;
  livekitRoomName: string;
  targetUserId: string;
  action: RoomModerationAction;
  nextRole: RoomRole | null;
  seatIndex: number | null;
  isMuted: boolean;
  roomVersion?: number;
}
