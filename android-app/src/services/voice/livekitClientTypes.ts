export interface LiveKitTrackLike {
  sid?: string;
  kind?: string;
  isMuted?: boolean;
  mediaStreamTrack?: {
    id?: string;
    enabled?: boolean;
    readyState?: string;
  };
  setVolume?(volume: number): void;
  getSenderStats?(): Promise<Record<string, unknown> | undefined>;
  getReceiverStats?(): Promise<Record<string, unknown> | undefined>;
}

export interface LiveKitTrackPublicationLike {
  trackSid?: string;
  kind?: string;
  source?: string;
  isMuted?: boolean;
  isSubscribed?: boolean;
  track?: LiveKitTrackLike;
}

export interface LiveKitParticipantLike {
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
  audioTrackPublications?: Map<string, LiveKitTrackPublicationLike>;
  trackPublications?: Map<string, LiveKitTrackPublicationLike>;
  setMicrophoneEnabled?(enabled: boolean): Promise<unknown>;
  getTrackPublication?(source: string): LiveKitTrackPublicationLike | undefined;
}

export interface LiveKitRoomLike {
  readonly state: string;
  readonly localParticipant: LiveKitParticipantLike;
  readonly remoteParticipants: Map<string, LiveKitParticipantLike>;
  readonly activeSpeakers: LiveKitParticipantLike[];
  canPlaybackAudio?: boolean;
  connect(url: string, token: string, opts?: { autoSubscribe?: boolean }): Promise<void>;
  disconnect(stopTracks?: boolean): Promise<void>;
  startAudio?(): Promise<void>;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  off(event: string, listener: (...args: unknown[]) => void): unknown;
}

export const LIVEKIT_ROOM_EVENTS = {
  ConnectionStateChanged: 'connectionStateChanged',
  SignalReconnecting: 'signalReconnecting',
  Reconnecting: 'reconnecting',
  Reconnected: 'reconnected',
  Disconnected: 'disconnected',
  ParticipantConnected: 'participantConnected',
  ParticipantDisconnected: 'participantDisconnected',
  TrackPublished: 'trackPublished',
  TrackUnpublished: 'trackUnpublished',
  TrackSubscribed: 'trackSubscribed',
  TrackUnsubscribed: 'trackUnsubscribed',
  TrackSubscriptionFailed: 'trackSubscriptionFailed',
  TrackMuted: 'trackMuted',
  TrackUnmuted: 'trackUnmuted',
  LocalTrackPublished: 'localTrackPublished',
  LocalTrackUnpublished: 'localTrackUnpublished',
  LocalTrackSubscribed: 'localTrackSubscribed',
  ActiveSpeakersChanged: 'activeSpeakersChanged',
  ConnectionQualityChanged: 'connectionQualityChanged',
  ParticipantPermissionsChanged: 'participantPermissionsChanged',
  AudioPlaybackStatusChanged: 'audioPlaybackChanged',
  MediaDevicesError: 'mediaDevicesError',
} as const;

/**
 * Default room factory on non-native environments (Web / Node Vitest).
 * Unit tests inject a lightweight mock `roomFactory`; native Android/iOS builds
 * resolve `livekitClientFactory.native.ts` via Metro.
 */
export function createLiveKitRoomInstance(): LiveKitRoomLike {
  throw new Error(
    'LiveKit WebRTC native client requires an Android/iOS development build or an injected roomFactory.',
  );
}
