import type {
  LiveKitRoomHandle,
  VoiceAudioManager,
  VoiceDirectoryEntry,
  VoiceTokenClient,
} from '../core/VoiceTypes';
import { createLiveKitAudioManager } from './LiveKitAudio';
import { LiveKitConnection, type LiveKitConnectionCallbacks } from './LiveKitConnection';
import { buildParticipantSnapshot, extractAudioPublication } from './LiveKitParticipants';
import { createLiveKitRoom } from './livekitRuntime';
import { classifyLiveKitMediaError } from '../utils/voiceErrors';
import { logVoiceV2 } from '../utils/voiceLogger';

export interface LiveKitAdapterOptions {
  roomFactory?: () => LiveKitRoomHandle;
  audioManager?: VoiceAudioManager;
}

export class LiveKitAdapter {
  readonly audio: VoiceAudioManager;
  private readonly roomFactory: () => LiveKitRoomHandle;
  private readonly connection = new LiveKitConnection();
  private directoryByIdentity = new Map<string, VoiceDirectoryEntry>();
  private directoryByUserId = new Map<string, VoiceDirectoryEntry>();
  private activeSpeakers = new Set<string>();

  constructor(options: LiveKitAdapterOptions = {}) {
    this.roomFactory = options.roomFactory ?? createLiveKitRoom;
    this.audio = options.audioManager ?? createLiveKitAudioManager();
  }

  getRoom(): LiveKitRoomHandle | null {
    return this.connection.getRoom();
  }

  getRegisteredListenerCount(): number {
    return this.connection.getListenerCount();
  }

  getLocalIdentity(): string | null {
    return this.connection.getRoom()?.localParticipant?.identity ?? null;
  }

  getLocalCanPublish(): boolean {
    const room = this.connection.getRoom();
    if (!room || room.state !== 'connected') {
      return false;
    }
    return Boolean(room.localParticipant?.permissions?.canPublish);
  }

  getLocalMicrophoneState(): { enabled: boolean; trackPublished: boolean } {
    const room = this.connection.getRoom();
    if (!room || room.state !== 'connected') {
      return { enabled: false, trackPublished: false };
    }
    const pub = extractAudioPublication(room.localParticipant);
    return {
      enabled: Boolean(room.localParticipant?.isMicrophoneEnabled),
      trackPublished: pub.isTrackPublished,
    };
  }

  syncDirectory(entries: VoiceDirectoryEntry[]): void {
    this.directoryByIdentity.clear();
    this.directoryByUserId.clear();
    for (const entry of entries) {
      this.directoryByUserId.set(entry.userId, entry);
      if (entry.livekitIdentity) {
        this.directoryByIdentity.set(entry.livekitIdentity, entry);
      }
    }
  }

  setActiveSpeakerIdentities(ids: string[]): void {
    this.activeSpeakers = new Set(ids);
  }

  buildParticipants() {
    return buildParticipantSnapshot(
      this.connection.getRoom(),
      this.directoryByIdentity,
      this.directoryByUserId,
      this.activeSpeakers,
    );
  }

  async connect(
    rtcUrl: string,
    rtcToken: string,
    callbacks: LiveKitConnectionCallbacks,
    isStale: () => boolean,
    connectionId: string,
  ): Promise<LiveKitRoomHandle | null> {
    await this.audio.configureAndStart();
    if (isStale()) {
      return null;
    }
    return this.connection.open(
      this.roomFactory,
      rtcUrl,
      rtcToken,
      callbacks,
      isStale,
      connectionId,
    );
  }

  async disconnect(connectionId?: string): Promise<void> {
    this.activeSpeakers.clear();
    await this.connection.close(connectionId);
    await this.audio.stop().catch(() => { });
  }

  async setMicrophoneEnabled(
    enabled: boolean,
    connectionId?: string,
  ): Promise<{ ok: boolean; enabled: boolean; error?: ReturnType<typeof classifyLiveKitMediaError> }> {
    const room = this.connection.getRoom();
    if (!room || room.state !== 'connected') {
      return { ok: false, enabled: false };
    }

    if (enabled && !this.getLocalCanPublish()) {
      const error = {
        code: 'PUBLISH_NOT_PERMITTED',
        message: 'LiveKit has not granted stage publishing permission yet.',
        terminal: false,
        recoverable: true,
      };
      logVoiceV2('warn', 'mic_publish_blocked_by_livekit_permissions', undefined, connectionId);
      return { ok: false, enabled: false, error };
    }

    try {
      if (typeof room.localParticipant?.setMicrophoneEnabled === 'function') {
        await room.localParticipant.setMicrophoneEnabled(enabled);
      }
    } catch (err) {
      const classified = classifyLiveKitMediaError(err);
      logVoiceV2('error', 'mic_toggle_failed', { code: classified.code, message: classified.message }, connectionId);
      return { ok: false, enabled: Boolean(room.localParticipant?.isMicrophoneEnabled), error: classified };
    }

    const actual = this.getLocalMicrophoneState();
    logVoiceV2(
      'info',
      actual.enabled ? 'mic_enabled' : 'mic_disabled',
      { trackPublished: actual.trackPublished },
      connectionId,
    );

    if (enabled && !actual.enabled) {
      return {
        ok: false,
        enabled: false,
        error: {
          code: 'MICROPHONE_UNAVAILABLE',
          message: 'Microphone track could not be published.',
          terminal: false,
          recoverable: true,
        },
      };
    }

    return { ok: true, enabled: actual.enabled };
  }
}

export type VoiceTokenServiceDeps = VoiceTokenClient;
