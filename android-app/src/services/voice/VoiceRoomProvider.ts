import type {
  VoiceAudioOutputRoute,
  VoiceConnectCredentials,
  VoiceConnectionState,
  VoiceDiagnosticsSnapshot,
  VoiceDirectoryParticipant,
  VoiceParticipantState,
  VoiceRoomEvent,
} from './voice.types';

export interface VoiceProviderConnectInput {
  credentials: VoiceConnectCredentials;
  initialDirectory?: VoiceDirectoryParticipant[];
  autoEnableMicIfAllowed?: boolean;
  forceReconnect?: boolean;
}

/**
 * Provider-independent real-time voice transport contract.
 * Screens, hooks, and domain services depend solely on this interface rather than LiveKit SDK APIs.
 */
export interface VoiceRoomProvider {
  joinRoom(roomId: string, input: VoiceProviderConnectInput): Promise<void>;
  leaveRoom(): Promise<void>;
  setMicrophoneEnabled(enabled: boolean): Promise<boolean>;
  getConnectionState(): VoiceConnectionState;
  getParticipants(): VoiceParticipantState[];
  subscribeToRoomEvents(listener: (event: VoiceRoomEvent) => void): () => void;
  subscribeToConnectionState(listener: (state: VoiceConnectionState) => void): () => void;
  disconnect(): Promise<void>;
  syncDirectoryParticipants?(participants: VoiceDirectoryParticipant[]): void;
  getAvailableAudioOutputs?(): Promise<VoiceAudioOutputRoute[]>;
  selectAudioOutput?(route: VoiceAudioOutputRoute): Promise<VoiceAudioOutputRoute | void>;
  getLocalCanPublish?(): boolean;
  collectDiagnostics?(): Promise<Partial<VoiceDiagnosticsSnapshot>>;
}
