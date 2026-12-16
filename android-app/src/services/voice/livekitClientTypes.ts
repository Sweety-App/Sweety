export interface LiveKitTrackPublicationLike {
  trackSid?: string;
  kind?: string;
  isMuted?: boolean;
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
  setMicrophoneEnabled?(enabled: boolean): Promise<unknown>;
}

export interface LiveKitRoomLike {
  readonly state: string;
  readonly localParticipant: LiveKitParticipantLike;
  readonly remoteParticipants: Map<string, LiveKitParticipantLike>;
  readonly activeSpeakers: LiveKitParticipantLike[];
  connect(url: string, token: string, opts?: { autoSubscribe?: boolean }): Promise<void>;
  disconnect(stopTracks?: boolean): Promise<void>;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  off(event: string, listener: (...args: unknown[]) => void): unknown;
}

export const LIVEKIT_ROOM_EVENTS = {
  ConnectionStateChanged: 'connectionStateChanged',
  Reconnecting: 'reconnecting',
  Reconnected: 'reconnected',
  Disconnected: 'disconnected',
  ParticipantConnected: 'participantConnected',
  ParticipantDisconnected: 'participantDisconnected',
  TrackPublished: 'trackPublished',
  TrackUnpublished: 'trackUnpublished',
  TrackMuted: 'trackMuted',
  TrackUnmuted: 'trackUnmuted',
  LocalTrackPublished: 'localTrackPublished',
  LocalTrackUnpublished: 'localTrackUnpublished',
  ActiveSpeakersChanged: 'activeSpeakersChanged',
  ConnectionQualityChanged: 'connectionQualityChanged',
  ParticipantPermissionsChanged: 'participantPermissionsChanged',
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
