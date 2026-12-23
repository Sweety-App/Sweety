import type { RoomRole } from '@/types/api';
import { DEFAULT_AVATAR_ID } from '@/constants/avatars';
import { logVoice } from '@/services/diagnostics';
import { createLiveKitAudioSessionAdapter } from './LiveKitAudioSession';
import { createLiveKitRoomInstance } from './livekitClientFactory';
import {
  LIVEKIT_ROOM_EVENTS,
  type LiveKitParticipantLike,
  type LiveKitRoomLike,
  type LiveKitTrackLike,
  type LiveKitTrackPublicationLike,
} from './livekitClientTypes';
import type { VoiceProviderConnectInput, VoiceRoomProvider } from './VoiceRoomProvider';
import type {
  ActiveSpeakerState,
  VoiceAudioOutputRoute,
  VoiceAudioSessionAdapter,
  VoiceConnectionState,
  VoiceDiagnosticsSnapshot,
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

function classifyMediaError(error: unknown): { code: string; message: string } {
  const raw = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? '');
  const lower = raw.toLowerCase();
  if (lower.includes('notallowed') || lower.includes('permission') || lower.includes('security')) {
    return {
      code: 'MICROPHONE_PERMISSION_DENIED',
      message: 'Microphone permission was denied. Enable it to speak on stage.',
    };
  }
  if (lower.includes('notreadable') || lower.includes('in use') || lower.includes('busy') || lower.includes('audiorecord')) {
    return {
      code: 'MICROPHONE_UNAVAILABLE',
      message: 'Microphone is currently in use by another app or unavailable.',
    };
  }
  return {
    code: 'MICROPHONE_PUBLISH_FAILED',
    message: error instanceof Error && error.message ? error.message : 'Unable to enable microphone audio.',
  };
}

function getAudioPublicationInfo(p: LiveKitParticipantLike): {
  isTrackPublished: boolean;
  isTrackSubscribed: boolean;
  trackSid: string | null;
  pubMuted: boolean | null;
} {
  const pubs = p.audioTrackPublications ?? p.trackPublications;
  if (!pubs || pubs.size === 0) {
    return {
      isTrackPublished: false,
      isTrackSubscribed: false,
      trackSid: null,
      pubMuted: null,
    };
  }
  for (const pub of pubs.values()) {
    if (pub.kind && pub.kind !== 'audio') continue;
    return {
      isTrackPublished: true,
      isTrackSubscribed: Boolean(pub.isSubscribed ?? pub.track),
      trackSid: pub.trackSid ?? pub.track?.sid ?? null,
      pubMuted: typeof pub.isMuted === 'boolean' ? pub.isMuted : null,
    };
  }
  return {
    isTrackPublished: false,
    isTrackSubscribed: false,
    trackSid: null,
    pubMuted: null,
  };
}

/**
 * LiveKit implementation of `VoiceRoomProvider`.
 * Keeps all LiveKit WebRTC room events, audio-only publication guards, track verification,
 * stats diagnostics, and native `AudioSession` lifecycle encapsulated away from React screens.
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
  private connectSeq = 0;

  constructor(options: LiveKitVoiceProviderOptions = {}) {
    this.roomFactory = options.roomFactory ?? createLiveKitRoomInstance;
    this.audioSession = options.audioSession ?? createLiveKitAudioSessionAdapter();
  }

  getConnectionState(): VoiceConnectionState {
    return this.connectionState;
  }

  getLocalCanPublish(): boolean {
    if (!this.room) return this.fallbackRole !== 'listener';
    return Boolean(this.room.localParticipant?.permissions?.canPublish ?? this.fallbackRole !== 'listener');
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
        isTrackPublished: false,
        isTrackSubscribed: false,
        trackSid: null,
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

  async selectAudioOutput(route: VoiceAudioOutputRoute): Promise<VoiceAudioOutputRoute | void> {
    return this.audioSession.selectAudioOutput(route);
  }

  async joinRoom(roomId: string, input: VoiceProviderConnectInput): Promise<void> {
    const shouldForceReconnect = Boolean(
      input.forceReconnect ||
      this.connectionState === 'reconnecting' ||
      this.connectionState === 'failed',
    );

    if (
      !shouldForceReconnect &&
      this.room &&
      this.activeRoomId === roomId &&
      (this.connectionState === 'connected' || this.connectionState === 'connecting')
    ) {
      return;
    }

    if (this.room) {
      await this.disconnect();
    }

    const mySeq = ++this.connectSeq;
    this.activeRoomId = roomId;
    this.fallbackRole = input.credentials.role;
    if (input.initialDirectory) {
      this.syncDirectoryParticipants(input.initialDirectory);
    }

    this.setConnectionState('connecting');

    try {
      logVoice('info', 'Initializing audio engine', { roomId, role: input.credentials.role });
      await this.audioSession.configureAndStart();

      if (mySeq !== this.connectSeq) return;

      if (!this.deviceUnsub) {
        this.deviceUnsub = this.audioSession.subscribeDeviceUpdates(() => { });
      }

      const room = this.roomFactory();
      this.room = room;
      this.attachRoomListeners(room);

      logVoice('info', 'Connecting to LiveKit', {
        roomId,
        livekitRoomName: input.credentials.livekitRoomName,
      });
      await room.connect(input.credentials.rtcUrl, input.credentials.rtcToken, {
        autoSubscribe: true,
      });

      if (mySeq !== this.connectSeq || this.room !== room) {
        await room.disconnect(true).catch(() => { });
        return;
      }

      logVoice('info', 'RTC connected', {
        roomId,
        identity: room.localParticipant?.identity,
        remoteCount: room.remoteParticipants.size,
      });

      this.setConnectionState('connected');

      // Unlock playback pipeline cleanly if platform provides startAudio (e.g. iOS/web autoplay guard)
      if (typeof room.startAudio === 'function') {
        await room.startAudio().catch(() => { });
      }

      // Ensure existing remote audio tracks present on join play at full volume
      this.reconcileExistingRemoteAudioTracks(room);

      const canPublish =
        room.localParticipant.permissions?.canPublish ?? input.credentials.role !== 'listener';
      if (canPublish && input.autoEnableMicIfAllowed) {
        await this.setMicrophoneEnabled(true);
      }
    } catch (error) {
      if (mySeq === this.connectSeq) {
        await this.cleanupRoomOnly();
        this.setConnectionState('failed');
      }
      const message = error instanceof Error ? error.message : 'Unable to connect to voice room.';
      logVoice('error', 'Connecting to LiveKit failed', { roomId, error: message });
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
          code: perm === 'blocked' ? 'MICROPHONE_PERMISSION_BLOCKED' : 'MICROPHONE_PERMISSION_DENIED',
          message:
            perm === 'blocked'
              ? 'Microphone permission is blocked. Enable it in App Settings to speak.'
              : 'Microphone permission was denied. You can continue listening.',
        });
        return false;
      }
      // Ensure audio session is running when transitioning to recording/publishing
      await this.audioSession.configureAndStart().catch(() => { });
    }

    try {
      if (typeof room.localParticipant.setMicrophoneEnabled === 'function') {
        await room.localParticipant.setMicrophoneEnabled(enabled);
      }
    } catch (err) {
      const classified = classifyMediaError(err);
      logVoice('error', 'Microphone toggle failed', {
        requestedEnabled: enabled,
        code: classified.code,
        error: classified.message,
      });
      this.emitEvent({
        type: 'error',
        code: classified.code,
        message: classified.message,
      });
      return false;
    }

    // Never trust requested boolean blindly — verify actual SDK track state after toggle.
    const pubInfo = getAudioPublicationInfo(room.localParticipant);
    const verifiedEnabled = enabled
      ? Boolean(room.localParticipant.isMicrophoneEnabled && (pubInfo.isTrackPublished || room.localParticipant.setMicrophoneEnabled))
      : false;

    if (enabled && !verifiedEnabled) {
      this.emitEvent({
        type: 'error',
        code: 'MICROPHONE_UNAVAILABLE',
        message: 'Microphone track could not be published. Check permissions or close other audio apps.',
      });
      return false;
    }

    logVoice('info', verifiedEnabled ? 'Microphone unmuted' : 'Microphone muted', {
      identity: room.localParticipant.identity,
      trackSid: pubInfo.trackSid,
      isTrackPublished: pubInfo.isTrackPublished,
    });

    this.emitEvent({
      type: 'participant_muted',
      identity: room.localParticipant.identity,
      muted: !verifiedEnabled,
    });
    return verifiedEnabled;
  }

  async leaveRoom(): Promise<void> {
    await this.disconnect();
  }

  async disconnect(): Promise<void> {
    this.connectSeq += 1;
    this.activeRoomId = null;
    await this.cleanupRoomOnly();
    this.setConnectionState('disconnected');
    logVoice('info', 'Voice session cleanup completed');
  }

  async collectDiagnostics(): Promise<Partial<VoiceDiagnosticsSnapshot>> {
    const room = this.room;
    if (!room) {
      return {
        localTrackCreated: false,
        localTrackPublished: false,
        subscribedAudioTrackCount: 0,
        packetLossPct: null,
        jitterMs: null,
        rttMs: null,
        bitrateKbps: null,
        localAudioLevel: 0,
        lastStatsAt: new Date().toISOString(),
      };
    }

    const localPubInfo = getAudioPublicationInfo(room.localParticipant);
    let localTrackObj: LiveKitTrackLike | undefined;
    const localPubs = room.localParticipant.audioTrackPublications ?? room.localParticipant.trackPublications;
    if (localPubs) {
      for (const pub of localPubs.values()) {
        if ((!pub.kind || pub.kind === 'audio') && pub.track) {
          localTrackObj = pub.track;
          break;
        }
      }
    }

    let subscribedAudioTrackCount = 0;
    let firstRemoteTrack: LiveKitTrackLike | undefined;
    for (const remote of room.remoteParticipants.values()) {
      const pubs = remote.audioTrackPublications ?? remote.trackPublications;
      if (!pubs) continue;
      for (const pub of pubs.values()) {
        if (pub.kind && pub.kind !== 'audio') continue;
        if (pub.isSubscribed ?? Boolean(pub.track)) {
          subscribedAudioTrackCount += 1;
          if (!firstRemoteTrack && pub.track) {
            firstRemoteTrack = pub.track;
          }
        }
      }
    }

    let packetLossPct: number | null = null;
    let jitterMs: number | null = null;
    let rttMs: number | null = null;
    let bitrateKbps: number | null = null;

    try {
      const senderStats = await localTrackObj?.getSenderStats?.();
      if (senderStats) {
        const packetsSent = Number(senderStats.packetsSent ?? 0);
        const packetsLost = Number(senderStats.packetsLost ?? 0);
        if (packetsSent + packetsLost > 0) {
          packetLossPct = Number(((packetsLost / (packetsSent + packetsLost)) * 100).toFixed(2));
        }
        if (typeof senderStats.roundTripTime === 'number') {
          rttMs = Math.round(senderStats.roundTripTime * 1000);
        }
        if (typeof senderStats.currentBitrate === 'number') {
          bitrateKbps = Math.round(senderStats.currentBitrate / 1000);
        }
      }
      const receiverStats = await firstRemoteTrack?.getReceiverStats?.();
      if (receiverStats && typeof receiverStats.jitter === 'number') {
        jitterMs = Math.round(receiverStats.jitter * 1000);
      }
    } catch {
      // Stats collection is best-effort diagnostics only.
    }

    const result: Partial<VoiceDiagnosticsSnapshot> = {
      localTrackCreated: Boolean(localTrackObj || localPubInfo.isTrackPublished),
      localTrackPublished: localPubInfo.isTrackPublished,
      subscribedAudioTrackCount,
      packetLossPct,
      jitterMs,
      rttMs,
      bitrateKbps,
      localAudioLevel: room.localParticipant?.audioLevel ?? 0,
      lastStatsAt: new Date().toISOString(),
    };

    logVoice('info', 'Audio stats', result as Record<string, unknown>);
    return result;
  }

  private reconcileExistingRemoteAudioTracks(room: LiveKitRoomLike): void {
    for (const remote of room.remoteParticipants.values()) {
      const pubs = remote.audioTrackPublications ?? remote.trackPublications;
      if (!pubs) continue;
      for (const pub of pubs.values()) {
        if (pub.kind && pub.kind !== 'audio') continue;
        if (pub.track) {
          pub.track.setVolume?.(1.0);
          logVoice('info', 'Remote audio track subscribed', {
            identity: remote.identity,
            trackSid: pub.trackSid,
          });
          logVoice('info', 'Remote audio playback active', {
            identity: remote.identity,
            trackSid: pub.trackSid,
            muted: Boolean(pub.isMuted),
          });
        }
      }
    }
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
      if (this.connectionState === 'ended' || this.room !== room) return;
      if (typeof rawState === 'string') {
        const mapped = mapConnectionState(rawState);
        if (mapped === 'disconnected' && this.room === room) {
          return;
        }
        this.setConnectionState(mapped);
      }
    });

    register(LIVEKIT_ROOM_EVENTS.SignalReconnecting, () => {
      if (this.connectionState === 'ended' || this.room !== room) return;
      logVoice('warn', 'Reconnecting', { phase: 'signal' });
      this.setConnectionState('reconnecting');
      this.emitEvent({ type: 'reconnecting' });
    });

    register(LIVEKIT_ROOM_EVENTS.Reconnecting, () => {
      if (this.connectionState === 'ended' || this.room !== room) return;
      logVoice('warn', 'Reconnecting', { phase: 'media' });
      this.setConnectionState('reconnecting');
      this.emitEvent({ type: 'reconnecting' });
    });

    register(LIVEKIT_ROOM_EVENTS.Reconnected, () => {
      if (this.connectionState === 'ended' || this.room !== room) return;
      logVoice('info', 'Reconnected successfully', {
        roomId: this.activeRoomId,
        identity: room.localParticipant?.identity,
      });
      this.setConnectionState('connected');
      this.reconcileExistingRemoteAudioTracks(room);
      this.emitEvent({ type: 'reconnected' });
    });

    register(LIVEKIT_ROOM_EVENTS.Disconnected, (reason) => {
      if (this.room !== room) return;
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
      this.emitEvent({ type: 'active_speakers_changed', speakerIdentities: [], speakers: [] });
      this.setConnectionState(outcome.nextState);
    });

    register(LIVEKIT_ROOM_EVENTS.ParticipantConnected, (participant) => {
      const p = participant as LiveKitParticipantLike | undefined;
      if (!p?.identity) return;
      logVoice('info', 'Remote participant joined', { identity: p.identity });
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

    register(LIVEKIT_ROOM_EVENTS.TrackPublished, (pub, participant) => {
      const publication = pub as LiveKitTrackPublicationLike | undefined;
      const p = participant as LiveKitParticipantLike | undefined;
      if (!p?.identity || (publication?.kind && publication.kind !== 'audio')) return;
      logVoice('info', 'Remote audio track published', {
        identity: p.identity,
        trackSid: publication?.trackSid,
      });
      this.emitEvent({ type: 'track_published', identity: p.identity, trackSid: publication?.trackSid });
    });

    register(LIVEKIT_ROOM_EVENTS.TrackUnpublished, (pub, participant) => {
      const publication = pub as LiveKitTrackPublicationLike | undefined;
      const p = participant as LiveKitParticipantLike | undefined;
      if (!p?.identity || (publication?.kind && publication.kind !== 'audio')) return;
      this.emitEvent({ type: 'track_unpublished', identity: p.identity, trackSid: publication?.trackSid });
    });

    register(LIVEKIT_ROOM_EVENTS.TrackSubscribed, (track, pub, participant) => {
      const tr = track as LiveKitTrackLike | undefined;
      const publication = pub as LiveKitTrackPublicationLike | undefined;
      const p = participant as LiveKitParticipantLike | undefined;
      if (!p?.identity) return;
      if ((tr?.kind && tr.kind !== 'audio') || (publication?.kind && publication.kind !== 'audio')) return;

      tr?.setVolume?.(1.0);
      if (tr?.mediaStreamTrack && tr.mediaStreamTrack.enabled === false) {
        tr.mediaStreamTrack.enabled = true;
      }
      logVoice('info', 'Remote audio track subscribed', {
        identity: p.identity,
        trackSid: publication?.trackSid ?? tr?.sid,
      });
      logVoice('info', 'Remote audio playback active', {
        identity: p.identity,
        trackSid: publication?.trackSid ?? tr?.sid,
        muted: Boolean(publication?.isMuted ?? tr?.isMuted),
      });
      this.emitEvent({
        type: 'track_subscribed',
        identity: p.identity,
        trackSid: publication?.trackSid ?? tr?.sid,
      });
    });

    register(LIVEKIT_ROOM_EVENTS.TrackUnsubscribed, (_track, pub, participant) => {
      const publication = pub as LiveKitTrackPublicationLike | undefined;
      const p = participant as LiveKitParticipantLike | undefined;
      if (!p?.identity || (publication?.kind && publication.kind !== 'audio')) return;
      this.emitEvent({
        type: 'track_unsubscribed',
        identity: p.identity,
        trackSid: publication?.trackSid,
      });
    });

    register(LIVEKIT_ROOM_EVENTS.TrackSubscriptionFailed, (trackSid, participant) => {
      const p = participant as LiveKitParticipantLike | undefined;
      logVoice('warn', 'Remote audio track subscription failed', {
        identity: p?.identity,
        trackSid: typeof trackSid === 'string' ? trackSid : undefined,
      });
    });

    register(LIVEKIT_ROOM_EVENTS.LocalTrackPublished, (pub) => {
      const publication = pub as LiveKitTrackPublicationLike | undefined;
      const id = room.localParticipant?.identity;
      logVoice('info', 'Microphone track created', { identity: id, trackSid: publication?.trackSid });
      logVoice('info', 'Microphone track published', { identity: id, trackSid: publication?.trackSid });
      if (id) {
        this.emitEvent({ type: 'track_published', identity: id, trackSid: publication?.trackSid });
      }
    });

    register(LIVEKIT_ROOM_EVENTS.LocalTrackUnpublished, (pub) => {
      const publication = pub as LiveKitTrackPublicationLike | undefined;
      const id = room.localParticipant?.identity;
      if (id) {
        this.emitEvent({ type: 'track_unpublished', identity: id, trackSid: publication?.trackSid });
      }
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
      const activeSpeakers: ActiveSpeakerState[] = [];
      const speakerIdentities: string[] = [];
      for (const s of list) {
        if (!s?.identity) continue;
        // Muted participants should never render as actively speaking.
        if (!s.isMicrophoneEnabled) continue;
        speakerIdentities.push(s.identity);
        activeSpeakers.push({
          participantId: s.identity,
          isSpeaking: true,
          audioLevel: typeof s.audioLevel === 'number' ? s.audioLevel : undefined,
        });
      }
      logVoice('info', 'Active speaker changed', { speakerCount: speakerIdentities.length });
      this.emitEvent({
        type: 'active_speakers_changed',
        speakerIdentities,
        speakers: activeSpeakers,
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

    register(LIVEKIT_ROOM_EVENTS.AudioPlaybackStatusChanged, () => {
      if (room.canPlaybackAudio === false && typeof room.startAudio === 'function') {
        void room.startAudio().catch(() => { });
      }
    });

    register(LIVEKIT_ROOM_EVENTS.MediaDevicesError, (error) => {
      const classified = classifyMediaError(error);
      logVoice('error', 'Media device error', { code: classified.code, error: classified.message });
      this.emitEvent({
        type: 'error',
        code: classified.code,
        message: classified.message,
      });
    });
  }

  private toVoiceParticipant(p: LiveKitParticipantLike, isLocal: boolean): VoiceParticipantState {
    const dir = this.directoryByIdentity.get(p.identity);
    const canPublish =
      typeof p.permissions?.canPublish === 'boolean'
        ? p.permissions.canPublish
        : dir
          ? dir.role !== 'listener'
          : isLocal
            ? this.fallbackRole !== 'listener'
            : false;

    const role = dir?.role ?? parseRoleFromMetadata(p.metadata, canPublish);
    const pubInfo = getAudioPublicationInfo(p);
    const isMuted = !canPublish
      ? true
      : typeof p.isMicrophoneEnabled === 'boolean'
        ? !p.isMicrophoneEnabled
        : (pubInfo.pubMuted ?? true);

    return {
      identity: p.identity,
      userId: dir?.userId,
      username: dir?.username ?? p.name ?? p.identity,
      displayName: dir?.displayName ?? p.name ?? 'Speaker',
      avatarId: dir?.avatarId ?? DEFAULT_AVATAR_ID,
      role,
      seatIndex: dir?.seatIndex ?? null,
      isLocal,
      isMuted,
      isSpeaking: !isMuted && Boolean(p.isSpeaking),
      canPublish,
      isTrackPublished: pubInfo.isTrackPublished,
      isTrackSubscribed: pubInfo.isTrackSubscribed,
      trackSid: pubInfo.trackSid,
      audioLevel: typeof p.audioLevel === 'number' ? p.audioLevel : 0,
      networkQuality: mapNetworkQuality(p.connectionQuality),
      isConnectedOnRtc: true,
    };
  }
}
