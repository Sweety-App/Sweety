import type {
  VoiceActiveSpeaker,
  VoiceAnyRoleInput,
  VoiceConnectionState,
  VoiceControllerState,
  VoiceParticipant,
  VoiceRole,
} from './VoiceTypes';

export const ALLOWED_VOICE_TRANSITIONS: Record<VoiceConnectionState, ReadonlySet<VoiceConnectionState>> = {
  idle: new Set<VoiceConnectionState>([
    'requesting_permission',
    'connecting',
    'disconnecting',
    'disconnected',
    'failed',
  ]),
  requesting_permission: new Set<VoiceConnectionState>([
    'connecting',
    'disconnecting',
    'disconnected',
    'failed',
  ]),
  connecting: new Set<VoiceConnectionState>([
    'connected',
    'reconnecting',
    'disconnecting',
    'disconnected',
    'failed',
  ]),
  connected: new Set<VoiceConnectionState>([
    'reconnecting',
    'disconnecting',
    'disconnected',
    'failed',
  ]),
  reconnecting: new Set<VoiceConnectionState>([
    'connected',
    'disconnecting',
    'disconnected',
    'failed',
  ]),
  disconnecting: new Set<VoiceConnectionState>([
    'disconnected',
    'idle',
    'failed',
  ]),
  disconnected: new Set<VoiceConnectionState>([
    'idle',
    'requesting_permission',
    'connecting',
    'disconnecting',
    'failed',
  ]),
  failed: new Set<VoiceConnectionState>([
    'idle',
    'requesting_permission',
    'connecting',
    'disconnecting',
    'disconnected',
  ]),
};

export function canTransitionVoiceState(
  from: VoiceConnectionState,
  to: VoiceConnectionState,
): boolean {
  if (from === to) return true;
  return ALLOWED_VOICE_TRANSITIONS[from]?.has(to) ?? false;
}

export function normalizeVoiceRole(role: VoiceAnyRoleInput): VoiceRole | null {
  if (!role) return null;
  const upper = String(role).toUpperCase();
  if (upper === 'HOST' || upper === 'OWNER') return 'HOST';
  if (upper === 'CO_HOST' || upper === 'MODERATOR') return 'MODERATOR';
  if (upper === 'SPEAKER' || upper === 'ADMIN') return 'SPEAKER';
  if (upper === 'LISTENER') return 'LISTENER';
  return null;
}

export function isVoiceRolePublishCapable(role: VoiceRole | null): boolean {
  return role === 'HOST' || role === 'MODERATOR' || role === 'SPEAKER';
}

export function createInitialVoiceState(): VoiceControllerState {
  return {
    sessionId: null,
    livekitRoomName: null,
    connectionId: null,
    localIdentity: null,
    connectionState: 'idle',
    isConnected: false,
    isConnecting: false,
    isReconnecting: false,
    role: null,
    livekitCanPublish: false,
    canPublishAudio: false,
    isMicrophoneEnabled: false,
    isMicrophoneMuted: true,
    isBackgrounded: false,
    micPermission: 'unknown',
    audioOutput: 'speaker',
    availableAudioOutputs: ['speaker'],
    audioInterruptionActive: false,
    networkTransport: 'unknown',
    participants: [],
    localParticipant: null,
    remoteParticipants: [],
    activeSpeakers: [],
    activeSpeakerIdentities: [],
    error: null,
    lastError: null,
    endedReason: null,
    diagnostics: {
      connectionId: null,
      generationId: 0,
      micPermissionGranted: false,
      audioSessionActive: false,
      localTrackPublished: false,
      subscribedAudioTrackCount: 0,
      activeOutputRoute: 'speaker',
      lastErrorCode: null,
    },
  };
}

export function areParticipantsEqual(
  a: readonly VoiceParticipant[],
  b: readonly VoiceParticipant[],
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    if (
      left.identity !== right.identity ||
      left.userId !== right.userId ||
      left.displayName !== right.displayName ||
      left.avatarId !== right.avatarId ||
      left.role !== right.role ||
      left.seatIndex !== right.seatIndex ||
      left.isLocal !== right.isLocal ||
      left.isMuted !== right.isMuted ||
      left.isSpeaking !== right.isSpeaking ||
      left.hasRaisedHand !== right.hasRaisedHand ||
      left.isOnline !== right.isOnline ||
      left.isDisconnected !== right.isDisconnected ||
      left.canPublish !== right.canPublish ||
      left.isTrackPublished !== right.isTrackPublished ||
      left.isTrackSubscribed !== right.isTrackSubscribed ||
      left.trackSid !== right.trackSid ||
      left.networkQuality !== right.networkQuality ||
      left.isConnectedOnRtc !== right.isConnectedOnRtc
    ) {
      return false;
    }
  }
  return true;
}

export function areSpeakersEqual(
  a: readonly VoiceActiveSpeaker[],
  b: readonly VoiceActiveSpeaker[],
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    if (left.participantId !== right.participantId || left.isSpeaking !== right.isSpeaking) {
      return false;
    }
  }
  return true;
}
