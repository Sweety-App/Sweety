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

export type VoiceNetworkTransport =
  | 'wifi'
  | 'cellular'
  | 'ethernet'
  | 'other'
  | 'none'
  | 'unknown';

export interface ActiveSpeakerState {
  participantId: string;
  isSpeaking: boolean;
  audioLevel?: number;
}

export interface VoiceAudioInterruptionEvent {
  phase: 'began' | 'ended' | 'noisy';
  reason: string;
}

export interface VoiceNetworkChangeEvent {
  isConnected: boolean;
  transport: VoiceNetworkTransport;
}

export interface VoiceDiagnosticsSnapshot {
  micPermissionGranted: boolean;
  audioSessionActive: boolean;
  localTrackCreated: boolean;
  localTrackPublished: boolean;
  subscribedAudioTrackCount: number;
  activeOutputVerified: VoiceAudioOutputRoute;
  packetLossPct: number | null;
  jitterMs: number | null;
  rttMs: number | null;
  bitrateKbps: number | null;
  localAudioLevel: number;
  lastStatsAt: string | null;
}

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
  isTrackPublished?: boolean;
  isTrackSubscribed?: boolean;
  trackSid?: string | null;
  audioLevel: number;
  networkQuality: VoiceNetworkQuality;
  isConnectedOnRtc: boolean;
}

export type VoiceRoomEvent =
  | { type: 'participant_joined'; participant: VoiceParticipantState }
  | { type: 'participant_left'; identity: string }
  | { type: 'track_published'; identity: string; trackSid?: string }
  | { type: 'track_unpublished'; identity: string; trackSid?: string }
  | { type: 'track_subscribed'; identity: string; trackSid?: string }
  | { type: 'track_unsubscribed'; identity: string; trackSid?: string }
  | { type: 'participant_muted'; identity: string; muted: boolean }
  | { type: 'role_changed'; identity: string; role: RoomRole; canPublish: boolean }
  | { type: 'active_speakers_changed'; speakerIdentities: string[]; speakers?: ActiveSpeakerState[] }
  | { type: 'connection_quality_changed'; identity: string; quality: VoiceNetworkQuality }
  | { type: 'audio_route_changed'; route: VoiceAudioOutputRoute; availableRoutes: VoiceAudioOutputRoute[] }
  | { type: 'interruption_started'; reason: string }
  | { type: 'interruption_ended'; reason: string }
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
  isAudioSessionActive: boolean;
  isLocalTrackPublished: boolean;
  networkTransport: VoiceNetworkTransport;
  audioInterruptionActive: boolean;
  participants: VoiceParticipantState[];
  activeSpeakerIdentities: string[];
  activeSpeakers: ActiveSpeakerState[];
  audioOutput: VoiceAudioOutputRoute;
  availableAudioOutputs: VoiceAudioOutputRoute[];
  diagnostics: VoiceDiagnosticsSnapshot;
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
  selectAudioOutput(route: VoiceAudioOutputRoute): Promise<VoiceAudioOutputRoute | void>;
  getSelectedAudioOutput?(): Promise<VoiceAudioOutputRoute>;
  openAudioRoutePicker?(): Promise<void>;
  openPermissionSettings?(): Promise<void>;
  ensureMicrophonePermission(): Promise<VoicePermissionState>;
  checkMicrophonePermission(): Promise<VoicePermissionState>;
  subscribeDeviceUpdates(listener: (outputs: VoiceAudioOutputRoute[]) => void): () => void;
  startForegroundSession?(title: string, subtitle?: string): Promise<boolean>;
  stopForegroundSession?(): Promise<void>;
  subscribeNetworkChanges?(listener: (event: VoiceNetworkChangeEvent) => void): () => void;
  subscribeInterruptions?(listener: (event: VoiceAudioInterruptionEvent) => void): () => void;
}
