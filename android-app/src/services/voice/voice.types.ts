import type { AvatarId, RoomRole } from '@/types/api';

export type VoiceConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'ended'
  | 'failed';

export type VoicePermissionState = 'unknown' | 'granted' | 'denied' | 'blocked';

export type VoiceNetworkQuality = 'excellent' | 'good' | 'poor' | 'lost' | 'unknown';

export type VoiceAudioOutputRoute = 'bluetooth' | 'headset' | 'speaker' | 'earpiece';

export interface VoiceConnectCredentials {
  roomId: string;
  livekitRoomName: string;
  rtcToken: string;
  rtcUrl: string;
  participantId?: string;
  role: RoomRole;
  expiresInSeconds?: number;
  expiresAt?: string;
}

export interface VoiceParticipantState {
  identity: string;
  userId?: string;
  username: string;
  displayName: string;
  avatarId: AvatarId;
  role: RoomRole;
  seatIndex: number | null;
  isLocal: boolean;
  isMuted: boolean;
  isSpeaking: boolean;
  hasRaisedHand?: boolean;
  isOnline?: boolean;
  isDisconnected?: boolean;
  canPublish: boolean;
  audioLevel: number;
  networkQuality: VoiceNetworkQuality;
  isConnectedOnRtc: boolean;
}

export type VoiceRoomEvent =
  | { type: 'participant_joined'; participant: VoiceParticipantState }
  | { type: 'participant_left'; identity: string }
  | { type: 'track_published'; identity: string }
  | { type: 'track_unpublished'; identity: string }
  | { type: 'participant_muted'; identity: string; muted: boolean }
  | { type: 'role_changed'; identity: string; role: RoomRole; canPublish: boolean }
  | { type: 'active_speakers_changed'; speakerIdentities: string[] }
  | { type: 'connection_quality_changed'; identity: string; quality: VoiceNetworkQuality }
  | { type: 'reconnecting' }
  | { type: 'reconnected' }
  | { type: 'room_ended'; reason: string }
  | { type: 'error'; message: string; code?: string };

export interface VoiceRoomSnapshot {
  roomId: string | null;
  livekitRoomName: string | null;
  participantId: string | null;
  connectionState: VoiceConnectionState;
  myRole: RoomRole | null;
  isMicrophoneEnabled: boolean;
  canPublishAudio: boolean;
  micPermission: VoicePermissionState;
  participants: VoiceParticipantState[];
  activeSpeakerIdentities: string[];
  audioOutput: VoiceAudioOutputRoute;
  availableAudioOutputs: VoiceAudioOutputRoute[];
  lastError: string | null;
  endedReason: string | null;
}

export interface VoiceDirectoryParticipant {
  userId: string;
  livekitIdentity?: string;
  username: string;
  displayName: string;
  avatarId: AvatarId;
  role: RoomRole;
  seatIndex: number | null;
  isMuted: boolean;
  isOnline?: boolean;
  isDisconnected?: boolean;
}

export interface VoiceAudioSessionAdapter {
  configureAndStart(): Promise<VoiceAudioOutputRoute[]>;
  stop(): Promise<void>;
  getAudioOutputs(): Promise<VoiceAudioOutputRoute[]>;
  selectAudioOutput(route: VoiceAudioOutputRoute): Promise<void>;
  ensureMicrophonePermission(): Promise<VoicePermissionState>;
  checkMicrophonePermission(): Promise<VoicePermissionState>;
  subscribeDeviceUpdates(listener: (outputs: VoiceAudioOutputRoute[]) => void): () => void;
}
