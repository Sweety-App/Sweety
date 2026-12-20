import type { RoomRole } from '@/types/api';
import { DEFAULT_AVATAR_ID } from '@/constants/avatars';
import { createLiveKitAudioSessionAdapter } from './LiveKitAudioSession';
import { createLiveKitRoomInstance } from './livekitClientFactory';
import {
  LIVEKIT_ROOM_EVENTS,
  type LiveKitParticipantLike,
  type LiveKitRoomLike,
  type LiveKitTrackPublicationLike,
} from './livekitClientTypes';
import type { VoiceProviderConnectInput, VoiceRoomProvider } from './VoiceRoomProvider';
import type {
  VoiceAudioOutputRoute,
  VoiceAudioSessionAdapter,
  VoiceConnectionState,
  VoiceDirectoryParticipant,
  VoiceNetworkQuality,
  VoiceParticipantState,
  VoiceRoomEvent,
} from './voice.types';

export interface LiveKitVoiceProviderOptions {
  roomFactory?: () => LiveKitRoomLike;
  audioSession?: VoiceAudioSessionAdapter;
}

function mapNetworkQuality(raw?: string): VoiceNetworkQuality {
  if (raw === 'excellent' || raw === 'good' || raw === 'poor' || raw === 'lost') {
    return raw;
  }
  return 'unknown';
}

function parseRoleFromMetadata(metadata?: string, canPublish?: boolean): RoomRole {
  if (metadata) {
    try {
      const parsed = JSON.parse(metadata) as { role?: string };
      const upper = parsed.role?.toUpperCase();
      if (upper === 'HOST') return 'host';
      if (upper === 'CO_HOST' || upper === 'MODERATOR') return 'moderator';
      if (upper === 'SPEAKER') return 'speaker';
      if (upper === 'LISTENER') return 'listener';
    } catch {
      // Ignore unparseable participant metadata
    }
  }
  return canPublish ? 'speaker' : 'listener';
}

function mapConnectionState(raw: string): VoiceConnectionState {
  switch (raw) {
    case 'connecting':
      return 'connecting';
    case 'connected':
      return 'connected';
    case 'reconnecting':
    case 'signalReconnecting':
      return 'reconnecting';
    case 'disconnected':
    default:
      return 'disconnected';
  }
}

function resolveDisconnectOutcome(reason: unknown): {
  nextState: VoiceConnectionState;
  endedReason: string | null;
  terminal: boolean;
} {

  if (reason === 4 || reason === 'participantRemoved') {
    return {
      nextState: 'ended',
      endedReason: 'You were removed from this voice room.',
      terminal: true,
    };
  }
  if (reason === 5 || reason === 'roomDeleted' || reason === 10 || reason === 'roomClosed') {
    return {
      nextState: 'ended',
      endedReason: 'This voice room has ended.',
      terminal: true,
    };
  }
  if (reason === 2 || reason === 'duplicateIdentity') {
    return {
      nextState: 'failed',
      endedReason: null,
      terminal: false,
    };
  }
  if (reason === 1 || reason === 'clientInitiated' || reason === undefined) {
    return {
      nextState: 'disconnected',
      endedReason: null,
      terminal: false,
    };
  }
  return {
    nextState: 'failed',
    endedReason: null,
    terminal: false,
  };
}

/**
 * LiveKit implementation of `VoiceRoomProvider`.
 * Keeps all LiveKit WebRTC room events, audio-only publication guards, and native
 * `AudioSession` lifecycle cleanly encapsulated away from React screens/components.
 */
export class LiveKitVoiceProvider implements VoiceRoomProvider {
  private readonly roomFactory: () => LiveKitRoomLike;
  private readonly audioSession: VoiceAudioSessionAdapter;
  private room: LiveKitRoomLike | null = null;
  private connectionState: VoiceConnectionState = 'disconnected';
  private activeRoomId: string | null = null;
  private fallbackRole: RoomRole = 'listener';
  private directoryByIdentity = new Map<string, VoiceDirectoryParticipant>();
  private directoryByUserId = new Map<string, VoiceDirectoryParticipant>();
  private readonly eventListeners = new Set<(event: VoiceRoomEvent) => void>();
  private readonly stateListeners = new Set<(state: VoiceConnectionState) => void>();
  private cleanups: Array<() => void> = [];
  private deviceUnsub: (() => void) | null = null;

  constructor(options: LiveKitVoiceProviderOptions = {}) {
    this.roomFactory = options.roomFactory ?? createLiveKitRoomInstance;
    this.audioSession = options.audioSession ?? createLiveKitAudioSessionAdapter();
  }

  getConnectionState(): VoiceConnectionState {
    return this.connectionState;
  }

  subscribeToRoomEvents(listener: (event: VoiceRoomEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  subscribeToConnectionState(listener: (state: VoiceConnectionState) => void): () => void {
    this.stateListeners.add(listener);
    listener(this.connectionState);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  syncDirectoryParticipants(participants: VoiceDirectoryParticipant[]): void {
    this.directoryByIdentity.clear();
    this.directoryByUserId.clear();
    for (const entry of participants) {
      this.directoryByUserId.set(entry.userId, entry);
      if (entry.livekitIdentity) {
        this.directoryByIdentity.set(entry.livekitIdentity, entry);
      }
    }
  }

  getParticipants(): VoiceParticipantState[] {
    const list: VoiceParticipantState[] = [];
    const seenIdentities = new Set<string>();

    if (this.room) {
      const local = this.room.localParticipant;
      if (local?.identity) {
        const mappedLocal = this.toVoiceParticipant(local, true);
        list.push(mappedLocal);
        seenIdentities.add(local.identity);
      }

      for (const remote of this.room.remoteParticipants.values()) {
        if (!remote?.identity || seenIdentities.has(remote.identity)) continue;
        list.push(this.toVoiceParticipant(remote, false));
        seenIdentities.add(remote.identity);
      }
    }

    // Merge known directory members whose RTC session is still connecting or offline-synced
    for (const dirEntry of this.directoryByUserId.values()) {
      const key = dirEntry.livekitIdentity ?? dirEntry.userId;
      if (dirEntry.livekitIdentity && seenIdentities.has(dirEntry.livekitIdentity)) {
        continue;
      }
      if (seenIdentities.has(key)) continue;
      list.push({
        identity: key,
        userId: dirEntry.userId,
        username: dirEntry.username,
        displayName: dirEntry.displayName,
        avatarId: dirEntry.avatarId,
        role: dirEntry.role,
        seatIndex: dirEntry.seatIndex,
        isLocal: false,
        isMuted: dirEntry.isMuted,
        isSpeaking: false,
        canPublish: dirEntry.role !== 'listener',
        audioLevel: 0,
        networkQuality: 'unknown',
        isConnectedOnRtc: false,
      });
    }

    return list;
  }

  async getAvailableAudioOutputs(): Promise<VoiceAudioOutputRoute[]> {
    return this.audioSession.getAudioOutputs();
  }

  async selectAudioOutput(route: VoiceAudioOutputRoute): Promise<void> {
    await this.audioSession.selectAudioOutput(route);
  }

  async joinRoom(roomId: string, input: VoiceProviderConnectInput): Promise<void> {
    if (
      this.room &&
      this.activeRoomId === roomId &&
      (this.connectionState === 'connected' ||
        this.connectionState === 'connecting' ||
        this.connectionState === 'reconnecting')
    ) {
      return;
    }

    if (this.room) {
      await this.disconnect();
    }

    this.activeRoomId = roomId;
    this.fallbackRole = input.credentials.role;
    if (input.initialDirectory) {
      this.syncDirectoryParticipants(input.initialDirectory);
    }

    this.setConnectionState('connecting');

    try {
      await this.audioSession.configureAndStart();
      if (!this.deviceUnsub) {
        this.deviceUnsub = this.audioSession.subscribeDeviceUpdates(() => { });
      }

      const room = this.roomFactory();
      this.room = room;
      this.attachRoomListeners(room);

      await room.connect(input.credentials.rtcUrl, input.credentials.rtcToken, {
        autoSubscribe: true,
      });

      this.setConnectionState('connected');

      // Ensure camera is never enabled; enable mic only when speaker/host AND explicitly requested
      const canPublish =
        room.localParticipant.permissions?.canPublish ?? input.credentials.role !== 'listener';
      if (canPublish && input.autoEnableMicIfAllowed) {
        await this.setMicrophoneEnabled(true);
      }
    } catch (error) {
      await this.cleanupRoomOnly();
      this.setConnectionState('failed');
      const message = error instanceof Error ? error.message : 'Unable to connect to voice room.';
      this.emitEvent({ type: 'error', message });
      throw error;
    }
  }

  async setMicrophoneEnabled(enabled: boolean): Promise<boolean> {
    const room = this.room;
    if (!room || this.connectionState !== 'connected') {
      return false;
    }

    const canPublish =
      room.localParticipant.permissions?.canPublish ?? this.fallbackRole !== 'listener';
    if (enabled && !canPublish) {
      this.emitEvent({
        type: 'error',
        code: 'LISTENER_CANNOT_PUBLISH',
        message: 'Listeners cannot turn on their microphone until approved for stage.',
      });
      return false;
    }

    if (enabled) {
      const perm = await this.audioSession.ensureMicrophonePermission();
      if (perm !== 'granted') {
        this.emitEvent({
          type: 'error',
          code: 'MICROPHONE_PERMISSION_DENIED',
          message:
            perm === 'blocked'
              ? 'Microphone permission is blocked. Enable it in Android App Settings to speak.'
              : 'Microphone permission was denied. You can continue listening.',
        });
        return false;
      }
    }

    if (typeof room.localParticipant.setMicrophoneEnabled === 'function') {
      await room.localParticipant.setMicrophoneEnabled(enabled);
    }
    this.emitEvent({
      type: 'participant_muted',
      identity: room.localParticipant.identity,
      muted: !enabled,
    });
    return enabled;
  }

  async leaveRoom(): Promise<void> {
    await this.disconnect();
  }

  async disconnect(): Promise<void> {
    this.activeRoomId = null;
    await this.cleanupRoomOnly();
    this.setConnectionState('disconnected');
  }

  private async cleanupRoomOnly(): Promise<void> {
    if (this.deviceUnsub) {
      this.deviceUnsub();
      this.deviceUnsub = null;
    }

    const room = this.room;
    this.room = null;

    for (const unsub of this.cleanups) {
      try {
        unsub();
      } catch {
        // Ignore cleanup errors
      }
    }
    this.cleanups = [];

    if (room) {
      try {
        if (room.localParticipant?.isMicrophoneEnabled && room.localParticipant.setMicrophoneEnabled) {
          await room.localParticipant.setMicrophoneEnabled(false).catch(() => { });
        }
      } catch {
        // Ignore local mic unpublish failure during teardown
      }
      try {
        await room.disconnect(true);
      } catch {
        // Ignore disconnect error on already closed socket
      }
    }

    await this.audioSession.stop().catch(() => { });
  }

  private setConnectionState(next: VoiceConnectionState): void {
    if (this.connectionState === next) return;
    this.connectionState = next;
    for (const listener of this.stateListeners) {
      listener(next);
    }
  }

  private emitEvent(event: VoiceRoomEvent): void {
    for (const listener of this.eventListeners) {
      listener(event);
    }
  }

  private attachRoomListeners(room: LiveKitRoomLike): void {
    const register = (event: string, fn: (...args: unknown[]) => void) => {
      room.on(event, fn);
      this.cleanups.push(() => {
        room.off(event, fn);
      });
    };

    register(LIVEKIT_ROOM_EVENTS.ConnectionStateChanged, (rawState) => {
      if (this.connectionState === 'ended') return;
      if (typeof rawState === 'string') {
        const mapped = mapConnectionState(rawState);
        if (mapped === 'disconnected' && this.room) {
          // Wait for explicit Disconnected reason handler if socket dropped unexpectedly
          return;
        }
        this.setConnectionState(mapped);
      }
    });

    register(LIVEKIT_ROOM_EVENTS.Reconnecting, () => {
      if (this.connectionState === 'ended') return;
      this.setConnectionState('reconnecting');
      this.emitEvent({ type: 'reconnecting' });
    });

    register(LIVEKIT_ROOM_EVENTS.Reconnected, () => {
      this.setConnectionState('connected');
      this.emitEvent({ type: 'reconnected' });
    });

    register(LIVEKIT_ROOM_EVENTS.Disconnected, (reason) => {
      console.error('[LiveKit] DISCONNECTED', {
        reason,
        reasonType: typeof reason,
        reasonString: String(reason),
        roomId: this.activeRoomId,
        identity: room.localParticipant?.identity,
        timestamp: new Date().toISOString(),
      });

      const outcome = resolveDisconnectOutcome(reason);

      if (outcome.terminal) {
        this.setConnectionState('ended');
        this.emitEvent({
          type: 'room_ended',
          reason: outcome.endedReason ?? 'Voice session ended.',
        });
        void this.cleanupRoomOnly();
        return;
      }
      this.setConnectionState(outcome.nextState);
    });

    register(LIVEKIT_ROOM_EVENTS.ParticipantConnected, (participant) => {
      const p = participant as LiveKitParticipantLike | undefined;
      if (!p?.identity) return;
      this.emitEvent({
        type: 'participant_joined',
        participant: this.toVoiceParticipant(p, false),
      });
    });

    register(LIVEKIT_ROOM_EVENTS.ParticipantDisconnected, (participant) => {
      const p = participant as LiveKitParticipantLike | undefined;
      if (!p?.identity) return;
      this.emitEvent({
        type: 'participant_left',
        identity: p.identity,
      });
    });

    register(LIVEKIT_ROOM_EVENTS.TrackPublished, (_pub, participant) => {
      const p = participant as LiveKitParticipantLike | undefined;
      if (!p?.identity) return;
      this.emitEvent({ type: 'track_published', identity: p.identity });
    });

    register(LIVEKIT_ROOM_EVENTS.TrackUnpublished, (_pub, participant) => {
      const p = participant as LiveKitParticipantLike | undefined;
      if (!p?.identity) return;
      this.emitEvent({ type: 'track_unpublished', identity: p.identity });
    });

    register(LIVEKIT_ROOM_EVENTS.LocalTrackPublished, () => {
      const id = room.localParticipant?.identity;
      if (id) this.emitEvent({ type: 'track_published', identity: id });
    });

    register(LIVEKIT_ROOM_EVENTS.LocalTrackUnpublished, () => {
      const id = room.localParticipant?.identity;
      if (id) this.emitEvent({ type: 'track_unpublished', identity: id });
    });

    register(LIVEKIT_ROOM_EVENTS.TrackMuted, (pub, participant) => {
      const publication = pub as LiveKitTrackPublicationLike | undefined;
      const p = participant as LiveKitParticipantLike | undefined;
      if (!p?.identity || (publication?.kind && publication.kind !== 'audio')) return;
      this.emitEvent({ type: 'participant_muted', identity: p.identity, muted: true });
    });

    register(LIVEKIT_ROOM_EVENTS.TrackUnmuted, (pub, participant) => {
      const publication = pub as LiveKitTrackPublicationLike | undefined;
      const p = participant as LiveKitParticipantLike | undefined;
      if (!p?.identity || (publication?.kind && publication.kind !== 'audio')) return;
      this.emitEvent({ type: 'participant_muted', identity: p.identity, muted: false });
    });

    register(LIVEKIT_ROOM_EVENTS.ActiveSpeakersChanged, (speakers) => {
      const list = Array.isArray(speakers) ? (speakers as LiveKitParticipantLike[]) : [];
      this.emitEvent({
        type: 'active_speakers_changed',
        speakerIdentities: list.map((s) => s.identity).filter(Boolean),
      });
    });

    register(LIVEKIT_ROOM_EVENTS.ConnectionQualityChanged, (quality, participant) => {
      const p = participant as LiveKitParticipantLike | undefined;
      if (!p?.identity) return;
      this.emitEvent({
        type: 'connection_quality_changed',
        identity: p.identity,
        quality: mapNetworkQuality(typeof quality === 'string' ? quality : undefined),
      });
    });

    register(LIVEKIT_ROOM_EVENTS.ParticipantPermissionsChanged, (_prev, participant) => {
      const p = (participant as LiveKitParticipantLike | undefined) ?? room.localParticipant;
      if (!p?.identity) return;
      const canPublish = Boolean(p.permissions?.canPublish);
      const isLocal = p.identity === room.localParticipant?.identity;
      const dirRole = this.directoryByIdentity.get(p.identity)?.role;
      const nextRole: RoomRole = !canPublish
        ? 'listener'
        : dirRole && dirRole !== 'listener'
          ? dirRole
          : 'speaker';

      if (isLocal) {
        this.fallbackRole = nextRole;
        if (!canPublish && room.localParticipant.isMicrophoneEnabled) {
          void this.setMicrophoneEnabled(false);
        }
      }

      this.emitEvent({
        type: 'role_changed',
        identity: p.identity,
        role: nextRole,
        canPublish,
      });
    });
  }

  private toVoiceParticipant(p: LiveKitParticipantLike, isLocal: boolean): VoiceParticipantState {
    const dir = this.directoryByIdentity.get(p.identity);
    const canPublish =
      typeof p.permissions?.canPublish === 'boolean'
        ? p.permissions.canPublish
        : (dir ? dir.role !== 'listener' : isLocal ? this.fallbackRole !== 'listener' : false);

    const role = dir?.role ?? parseRoleFromMetadata(p.metadata, canPublish);

    return {
      identity: p.identity,
      userId: dir?.userId,
      username: dir?.username ?? p.name ?? p.identity,
      displayName: dir?.displayName ?? p.name ?? 'Speaker',
      avatarId: dir?.avatarId ?? DEFAULT_AVATAR_ID,
      role,
      seatIndex: dir?.seatIndex ?? null,
      isLocal,
      isMuted: !p.isMicrophoneEnabled,
      isSpeaking: Boolean(p.isSpeaking),
      canPublish,
      audioLevel: typeof p.audioLevel === 'number' ? p.audioLevel : 0,
      networkQuality: mapNetworkQuality(p.connectionQuality),
      isConnectedOnRtc: true,
    };
  }
}
