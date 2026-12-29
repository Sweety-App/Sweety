import type {
  AvatarId,
  RoomRole,
  SessionManagementRole,
  SessionStagePosition,
  SpaceRole,
  VoiceSessionRole,
} from '@/types/api';

export type VoiceConnectionState =
  | 'idle'
  | 'requesting_permission'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnecting'
  | 'disconnected'
  | 'failed';

export type VoiceRole = 'HOST' | 'MODERATOR' | 'SPEAKER' | 'LISTENER';

export type VoiceMicPermission = 'unknown' | 'granted' | 'denied' | 'blocked';

export type VoiceAudioRoute = 'bluetooth' | 'headset' | 'speaker' | 'earpiece';

export type VoiceNetworkTransport =
  | 'wifi'
  | 'cellular'
  | 'ethernet'
  | 'other'
  | 'none'
  | 'unknown';

export type VoiceNetworkQuality = 'excellent' | 'good' | 'poor' | 'lost' | 'unknown';

export interface VoiceErrorInfo {
  code: string;
  message: string;
  terminal: boolean;
  recoverable: boolean;
}

export interface VoiceCredentials {
  sessionId: string;
  livekitRoomName: string;
  rtcToken: string;
  rtcUrl: string;
  participantIdentity?: string;
  role: VoiceRole;
  spaceRole?: SpaceRole | null;
  managementRole?: SessionManagementRole | string | null;
  stagePosition?: SessionStagePosition | null;
  canPublishAudio?: boolean;
  expiresInSeconds?: number;
  expiresAt?: string;
}

export interface VoiceServerRoleSyncOptions {
  canPublishAudio?: boolean;
  spaceRole?: SpaceRole | null;
  managementRole?: SessionManagementRole | string | null;
  stagePosition?: SessionStagePosition | null;
}

export interface VoiceDirectoryEntry {
  userId: string;
  livekitIdentity?: string | null;
  username: string;
  displayName: string;
  avatarId: AvatarId | null;
  role: VoiceRole;
  seatIndex: number | null;
  isMuted: boolean;
  isOnline?: boolean;
  isDisconnected?: boolean;
  hasRaisedHand?: boolean;
}

export interface VoiceParticipant {
  identity: string;
  userId?: string;
  username: string;
  displayName: string;
  avatarId: AvatarId | null;
  role: VoiceRole;
  seatIndex: number | null;
  isLocal: boolean;
  isMuted: boolean;
  isSpeaking: boolean;
  hasRaisedHand: boolean;
  isOnline: boolean;
  isDisconnected: boolean;
  canPublish: boolean;
  isTrackPublished: boolean;
  isTrackSubscribed: boolean;
  trackSid: string | null;
  audioLevel: number;
  networkQuality: VoiceNetworkQuality;
  isConnectedOnRtc: boolean;
}

export interface VoiceActiveSpeaker {
  participantId: string;
  isSpeaking: boolean;
  audioLevel: number;
}

export interface VoiceDiagnostics {
  connectionId: string | null;
  generationId: number;
  micPermissionGranted: boolean;
  audioSessionActive: boolean;
  localTrackPublished: boolean;
  subscribedAudioTrackCount: number;
  activeOutputRoute: VoiceAudioRoute;
  lastErrorCode: string | null;
}

export interface VoiceControllerState {
  sessionId: string | null;
  livekitRoomName: string | null;
  connectionId: string | null;
  localIdentity: string | null;
  connectionState: VoiceConnectionState;
  isConnected: boolean;
  isConnecting: boolean;
  isReconnecting: boolean;
  role: VoiceRole | null;
  livekitCanPublish: boolean;
  canPublishAudio: boolean;
  isMicrophoneEnabled: boolean;
  isMicrophoneMuted: boolean;
  isBackgrounded: boolean;
  micPermission: VoiceMicPermission;
  audioOutput: VoiceAudioRoute;
  availableAudioOutputs: VoiceAudioRoute[];
  audioInterruptionActive: boolean;
  networkTransport: VoiceNetworkTransport;
  participants: VoiceParticipant[];
  localParticipant: VoiceParticipant | null;
  remoteParticipants: VoiceParticipant[];
  activeSpeakers: VoiceActiveSpeaker[];
  activeSpeakerIdentities: string[];
  error: VoiceErrorInfo | null;
  lastError: string | null;
  endedReason: string | null;
  diagnostics: VoiceDiagnostics;
}

export type VoiceDomainEvent =
  | { type: 'state_changed'; from: VoiceConnectionState; to: VoiceConnectionState; reason: string }
  | { type: 'session_ended'; reason: string }
  | { type: 'permissions_changed'; canPublish: boolean; role: VoiceRole | null }
  | { type: 'microphone_changed'; enabled: boolean }
  | { type: 'error'; error: VoiceErrorInfo };

export interface VoiceNetworkChangeEvent {
  isConnected: boolean;
  transport: VoiceNetworkTransport;
}

export interface VoiceAudioInterruptionEvent {
  phase: 'began' | 'ended' | 'noisy';
  reason: string;
}

export interface LiveKitTrackHandle {
  sid?: string;
  kind?: string;
  isMuted?: boolean;
  mediaStreamTrack?: {
    id?: string;
    enabled?: boolean;
    readyState?: string;
  };
  setVolume?(volume: number): void;
}

export interface LiveKitPublicationHandle {
  trackSid?: string;
  kind?: string;
  source?: string;
  isMuted?: boolean;
  isSubscribed?: boolean;
  track?: LiveKitTrackHandle;
}

export interface LiveKitParticipantHandle {
  identity: string;
  name?: string;
  metadata?: string;
  permissions?: {
    canPublish?: boolean;
    canSubscribe?: boolean;
    canPublishData?: boolean;
  };
  isMicrophoneEnabled: boolean;
  isSpeaking?: boolean;
  audioLevel?: number;
  connectionQuality?: string;
  audioTrackPublications?: Map<string, LiveKitPublicationHandle>;
  trackPublications?: Map<string, LiveKitPublicationHandle>;
  setMicrophoneEnabled?(enabled: boolean): Promise<unknown>;
  getTrackPublication?(source: string): LiveKitPublicationHandle | undefined;
}

export interface LiveKitRoomHandle {
  readonly state: string;
  readonly localParticipant: LiveKitParticipantHandle;
  readonly remoteParticipants: Map<string, LiveKitParticipantHandle>;
  readonly activeSpeakers: LiveKitParticipantHandle[];
  canPlaybackAudio?: boolean;
  connect(url: string, token: string, opts?: { autoSubscribe?: boolean }): Promise<void>;
  disconnect(stopTracks?: boolean): Promise<void>;
  startAudio?(): Promise<void>;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  off(event: string, listener: (...args: unknown[]) => void): unknown;
}

export interface VoiceAudioManager {
  configureAndStart(): Promise<VoiceAudioRoute[]>;
  stop(): Promise<void>;
  getAudioOutputs(): Promise<VoiceAudioRoute[]>;
  selectAudioOutput(route: VoiceAudioRoute): Promise<VoiceAudioRoute>;
  getSelectedAudioOutput?(): Promise<VoiceAudioRoute>;
  logRoutingState?(phase: string): Promise<VoiceAudioRoute>;
  openAudioRoutePicker?(): Promise<void>;
  startForegroundSession?(title: string, subtitle?: string): Promise<boolean>;
  stopForegroundSession?(): Promise<void>;
  subscribeDeviceUpdates(listener: (outputs: VoiceAudioRoute[]) => void): () => void;
  subscribeNetworkChanges?(listener: (evt: VoiceNetworkChangeEvent) => void): () => void;
  subscribeInterruptions?(listener: (evt: VoiceAudioInterruptionEvent) => void): () => void;
}

export interface VoicePermissionManager {
  check(): Promise<VoiceMicPermission>;
  request(): Promise<VoiceMicPermission>;
  openSettings(): Promise<void>;
}

export interface VoiceTokenClient {
  joinSession(
    sessionId: string,
    options?: { connectionId?: string; invitationToken?: string; mode?: 'session' | 'legacy' },
  ): Promise<VoiceCredentials>;
  refreshToken(sessionId: string, options?: { mode?: 'session' | 'legacy' }): Promise<VoiceCredentials>;
  leaveSession(
    sessionId: string,
    options?: { connectionId?: string; mode?: 'session' | 'legacy' },
  ): Promise<void>;
  sendHeartbeat?(
    sessionId: string,
    options?: { connectionId?: string; isBackgrounded?: boolean; mode?: 'session' | 'legacy' },
  ): Promise<void>;
  setBackgroundState?(
    sessionId: string,
    options: { isBackgrounded: boolean; connectionId?: string; mode?: 'session' | 'legacy' },
  ): Promise<void>;
}

export type VoiceAnyRoleInput =
  | VoiceRole
  | VoiceSessionRole
  | RoomRole
  | SessionManagementRole
  | SpaceRole
  | (string & {})
  | null
  | undefined;
