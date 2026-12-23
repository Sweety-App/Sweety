import { mapSessionRoleToRoomRole, type RoomRole } from '@/types/api';
import { ApiError, api } from '@/services/api';
import { logVoice } from '@/services/diagnostics';
import { createLiveKitAudioSessionAdapter } from './LiveKitAudioSession';
import { LiveKitVoiceProvider } from './LiveKitVoiceProvider';
import type { VoiceRoomProvider } from './VoiceRoomProvider';
import type {
  ActiveSpeakerState,
  VoiceAudioOutputRoute,
  VoiceAudioSessionAdapter,
  VoiceConnectCredentials,
  VoiceDiagnosticsSnapshot,
  VoiceDirectoryParticipant,
  VoiceNetworkTransport,
  VoiceParticipantState,
  VoiceRoomEvent,
  VoiceRoomSnapshot,
} from './voice.types';

export interface VoiceRoomBackendBridge {
  fetchCredentials(
    roomId: string,
    options?: {
      invitationToken?: string;
      useJoinEndpoint?: boolean;
      useReconnectEndpoint?: boolean;
      connectionId?: string;
    },
  ): Promise<VoiceConnectCredentials>;
  reconnectRoom?(roomId: string, connectionId?: string): Promise<VoiceConnectCredentials>;
  sendHeartbeat?(roomId: string, connectionId: string): Promise<void>;
  disconnectPresence?(roomId: string, connectionId: string): Promise<void>;
  reportLeave(roomId: string, connectionId?: string): Promise<void>;
}

const DEFAULT_TOKEN_TTL_SECONDS = 600;
const MIN_REFRESH_DELAY_MS = 20_000;
const HEARTBEAT_INTERVAL_MS = 20_000;
const STATS_INTERVAL_MS = 15_000;
const OUTPUT_PRIORITY: readonly VoiceAudioOutputRoute[] = [
  'bluetooth',
  'headset',
  'speaker',
  'earpiece',
];

function generateDeviceConnectionId(): string {
  return `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function isVitestRuntime(): boolean {
  return typeof process !== 'undefined' && process.env?.VITEST === 'true';
}

function pickFallbackOutput(outputs: VoiceAudioOutputRoute[]): VoiceAudioOutputRoute {
  for (const route of OUTPUT_PRIORITY) {
    if (outputs.includes(route)) return route;
  }
  return 'speaker';
}

export function createDefaultVoiceBackendBridge(): VoiceRoomBackendBridge {
  return {
    async fetchCredentials(roomId, options) {
      if (options?.useJoinEndpoint) {
        const joined = await api.joinRoom(roomId, {
          invitationToken: options.invitationToken,
        });
        return {
          roomId: joined.room.id,
          livekitRoomName: joined.livekitRoomName ?? joined.room.livekitRoomName ?? roomId,
          rtcToken: joined.token ?? joined.rtcToken,
          rtcUrl: joined.livekitUrl ?? joined.rtcUrl,
          participantId: joined.participantId,
          role: joined.role ?? joined.room.myRole ?? 'listener',
          expiresInSeconds: joined.expiresInSeconds ?? DEFAULT_TOKEN_TTL_SECONDS,
          expiresAt: joined.expiresAt,
        };
      }
      if (options?.useReconnectEndpoint) {
        const reconnected = await api.reconnectRoom(roomId);
        return {
          roomId: reconnected.room.id,
          livekitRoomName:
            reconnected.livekitRoomName ?? reconnected.room.livekitRoomName ?? roomId,
          rtcToken: reconnected.token ?? reconnected.rtcToken,
          rtcUrl: reconnected.livekitUrl ?? reconnected.rtcUrl,
          participantId: reconnected.participantId,
          role: reconnected.role ?? reconnected.room.myRole ?? 'listener',
          expiresInSeconds: reconnected.expiresInSeconds ?? DEFAULT_TOKEN_TTL_SECONDS,
          expiresAt: reconnected.expiresAt,
        };
      }
      const refreshed = await api.refreshRoomToken(roomId);
      return {
        roomId,
        livekitRoomName: refreshed.livekitRoomName,
        rtcToken: refreshed.token ?? refreshed.rtcToken,
        rtcUrl: refreshed.livekitUrl ?? refreshed.rtcUrl,
        participantId: refreshed.participantId,
        role: refreshed.role,
        expiresInSeconds: refreshed.expiresInSeconds ?? DEFAULT_TOKEN_TTL_SECONDS,
        expiresAt: refreshed.expiresAt,
      };
    },

    async reconnectRoom(roomId) {
      const reconnected = await api.reconnectRoom(roomId);
      return {
        roomId: reconnected.room.id,
        livekitRoomName:
          reconnected.livekitRoomName ?? reconnected.room.livekitRoomName ?? roomId,
        rtcToken: reconnected.token ?? reconnected.rtcToken,
        rtcUrl: reconnected.livekitUrl ?? reconnected.rtcUrl,
        participantId: reconnected.participantId,
        role: reconnected.role ?? reconnected.room.myRole ?? 'listener',
        expiresInSeconds: reconnected.expiresInSeconds ?? DEFAULT_TOKEN_TTL_SECONDS,
        expiresAt: reconnected.expiresAt,
      };
    },

    async sendHeartbeat(roomId, connectionId) {
      await api.sendRoomHeartbeat(roomId, { connectionId });
    },

    async disconnectPresence(roomId, connectionId) {
      await api.disconnectRoomPresence(roomId, connectionId).catch(() => {});
    },

    async reportLeave(roomId) {
      await api.leaveRoom(roomId).catch(() => {});
    },
  };
}

export function createSessionVoiceBackendBridge(): VoiceRoomBackendBridge {
  return {
    async fetchCredentials(sessionId, options) {
      if (options?.useJoinEndpoint || options?.useReconnectEndpoint) {
        const joined = await api.joinSession(sessionId, {
          connectionId: options.connectionId,
          deviceLabel: 'Android Mobile',
        });
        return {
          roomId: joined.session.id,
          livekitRoomName: joined.livekitRoomName ?? joined.session.livekitRoomName ?? sessionId,
          rtcToken: joined.rtcToken ?? joined.token,
          rtcUrl: joined.rtcUrl ?? joined.livekitUrl,
          participantId: joined.participantIdentity ?? joined.participantId,
          role: mapSessionRoleToRoomRole(joined.role ?? joined.session.myRole ?? 'LISTENER'),
          expiresInSeconds: joined.expiresInSeconds ?? DEFAULT_TOKEN_TTL_SECONDS,
          expiresAt: joined.expiresAt,
        };
      }
      const refreshed = await api.refreshSessionToken(sessionId);
      return {
        roomId: sessionId,
        livekitRoomName: refreshed.livekitRoomName,
        rtcToken: refreshed.rtcToken ?? refreshed.token,
        rtcUrl: refreshed.rtcUrl ?? refreshed.livekitUrl,
        participantId: refreshed.participantIdentity ?? refreshed.participantId,
        role: mapSessionRoleToRoomRole(refreshed.role),
        expiresInSeconds: refreshed.expiresInSeconds ?? DEFAULT_TOKEN_TTL_SECONDS,
        expiresAt: refreshed.expiresAt,
      };
    },

    async reconnectRoom(sessionId, connectionId) {
      const rejoined = await api.joinSession(sessionId, {
        connectionId,
        deviceLabel: 'Android Mobile',
      });
      return {
        roomId: rejoined.session.id,
        livekitRoomName: rejoined.livekitRoomName ?? rejoined.session.livekitRoomName ?? sessionId,
        rtcToken: rejoined.rtcToken ?? rejoined.token,
        rtcUrl: rejoined.rtcUrl ?? rejoined.livekitUrl,
        participantId: rejoined.participantIdentity ?? rejoined.participantId,
        role: mapSessionRoleToRoomRole(rejoined.role ?? rejoined.session.myRole ?? 'LISTENER'),
        expiresInSeconds: rejoined.expiresInSeconds ?? DEFAULT_TOKEN_TTL_SECONDS,
        expiresAt: rejoined.expiresAt,
      };
    },

    async reportLeave(sessionId, connectionId) {
      await api.leaveSession(sessionId, connectionId).catch(() => {});
    },
  };
}

function isTerminalBackendError(error: unknown): { terminal: boolean; message: string } {
  if (error instanceof ApiError) {
    if (
      error.code === 'ROOM_ENDED' ||
      error.code === 'ROOM_EXPIRED' ||
      error.code === 'ROOM_BANNED' ||
      error.code === 'NOT_ROOM_MEMBER' ||
      error.code === 'ROOM_NOT_FOUND' ||
      error.code === 'SESSION_ENDED' ||
      error.code === 'SPACE_BANNED' ||
      error.code === 'PRIVATE_SPACE_FORBIDDEN' ||
      error.code === 'NOT_SESSION_PARTICIPANT' ||
      error.code === 'SESSION_NOT_FOUND' ||
      error.status === 410 ||
      error.status === 403 ||
      error.status === 404
    ) {
      return { terminal: true, message: error.message };
    }
    return { terminal: false, message: error.message };
  }
  return {
    terminal: false,
    message: error instanceof Error ? error.message : 'Unable to reach voice room server.',
  };
}

export interface VoiceRoomServiceOptions {
  provider?: VoiceRoomProvider;
  audioSession?: VoiceAudioSessionAdapter;
  backendBridge?: VoiceRoomBackendBridge;
  mode?: 'legacy' | 'session';
}

const INITIAL_DIAGNOSTICS: VoiceDiagnosticsSnapshot = {
  micPermissionGranted: false,
  audioSessionActive: false,
  localTrackCreated: false,
  localTrackPublished: false,
  subscribedAudioTrackCount: 0,
  activeOutputVerified: 'speaker',
  packetLossPct: null,
  jitterMs: null,
  rttMs: null,
  bitrateKbps: null,
  localAudioLevel: 0,
  lastStatsAt: null,
};

/**
 * Coordinates provider connection state, backend short-lived token refresh,
 * deduplicated room join transitions, audio routing & fallback, network switching,
 * phone call interruptions, foreground service lifecycle, and cleanup.
 */
export class VoiceRoomService {
  private readonly provider: VoiceRoomProvider;
  private readonly audioSession: VoiceAudioSessionAdapter;
  private backend: VoiceRoomBackendBridge;
  private readonly customBackendProvided: boolean;
  private readonly snapshotListeners = new Set<(snapshot: VoiceRoomSnapshot) => void>();
  private readonly eventListeners = new Set<(event: VoiceRoomEvent) => void>();

  private activeJoinPromise: Promise<void> | null = null;
  private activeReconnectPromise: Promise<void> | null = null;
  private credentialRefresh: { roomId: string; promise: Promise<void> } | null = null;
  private joiningRoomId: string | null = null;
  private activeRoomTitle = 'Tweo Voice Room';
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private roleVerifyTimer: ReturnType<typeof setTimeout> | null = null;
  private networkRecoverTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private connectionId: string | null = null;
  private providerEventUnsub: (() => void) | null = null;
  private providerStateUnsub: (() => void) | null = null;
  private deviceOutputsUnsub: (() => void) | null = null;
  private networkUnsub: (() => void) | null = null;
  private interruptionUnsub: (() => void) | null = null;
  private activeSpeakerSet = new Set<string>();
  private desiredMicrophoneEnabled = false;
  private lastNetworkTransport: VoiceNetworkTransport = 'unknown';
  private isDisposed = false;

  private snapshot: VoiceRoomSnapshot = {
    roomId: null,
    livekitRoomName: null,
    participantId: null,
    connectionState: 'disconnected',
    myRole: null,
    isMicrophoneEnabled: false,
    canPublishAudio: false,
    micPermission: 'unknown',
    isAudioSessionActive: false,
    isLocalTrackPublished: false,
    networkTransport: 'unknown',
    audioInterruptionActive: false,
    participants: [],
    activeSpeakerIdentities: [],
    activeSpeakers: [],
    audioOutput: 'speaker',
    availableAudioOutputs: ['speaker'],
    diagnostics: { ...INITIAL_DIAGNOSTICS },
    lastError: null,
    endedReason: null,
  };

  constructor(options: VoiceRoomServiceOptions = {}) {
    this.audioSession = options.audioSession ?? createLiveKitAudioSessionAdapter();
    this.provider =
      options.provider ??
      new LiveKitVoiceProvider({
        audioSession: this.audioSession,
      });
    this.customBackendProvided = Boolean(options.backendBridge);
    this.backend =
      options.backendBridge ??
      (options.mode === 'session'
        ? createSessionVoiceBackendBridge()
        : createDefaultVoiceBackendBridge());
    this.bindSubscriptions();
  }

  setMode(mode: 'legacy' | 'session'): void {
    if (this.customBackendProvided) return;
    this.backend =
      mode === 'session' ? createSessionVoiceBackendBridge() : createDefaultVoiceBackendBridge();
  }

  getSnapshot(): VoiceRoomSnapshot {
    return this.snapshot;
  }

  subscribe(listener: (snapshot: VoiceRoomSnapshot) => void): () => void {
    this.snapshotListeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.snapshotListeners.delete(listener);
    };
  }

  subscribeToEvents(listener: (event: VoiceRoomEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  syncDirectoryParticipants(participants: VoiceDirectoryParticipant[]): void {
    this.provider.syncDirectoryParticipants?.(participants);
    this.refreshParticipantsFromProvider();
  }

  async joinRoom(
    roomId: string,
    options?: {
      roomTitle?: string;
      initialCredentials?: VoiceConnectCredentials;
      initialDirectory?: VoiceDirectoryParticipant[];
      invitationToken?: string;
      autoEnableMicIfAllowed?: boolean;
      useJoinEndpoint?: boolean;
    },
  ): Promise<void> {
    if (this.isDisposed) return;

    if (options?.roomTitle) {
      this.activeRoomTitle = options.roomTitle;
    }

    // Prevent duplicate room connections for the same room
    if (this.activeJoinPromise && this.joiningRoomId === roomId) {
      return this.activeJoinPromise;
    }

    if (
      this.snapshot.roomId === roomId &&
      (this.snapshot.connectionState === 'connected' ||
        this.snapshot.connectionState === 'connecting' ||
        this.snapshot.connectionState === 'reconnecting')
    ) {
      if (options?.initialDirectory) {
        this.syncDirectoryParticipants(options.initialDirectory);
      }
      return;
    }

    if (this.snapshot.roomId && this.snapshot.roomId !== roomId) {
      await this.leaveRoom({ skipBackendReport: false });
    }

    this.joiningRoomId = roomId;
    const run = async () => {
      try {
        this.clearRefreshTimer();
        this.desiredMicrophoneEnabled = false;
        this.patchSnapshot({
          roomId,
          connectionState: 'connecting',
          lastError: null,
          endedReason: null,
          audioInterruptionActive: false,
        });

        const connId = this.getOrCreateConnectionId();
        const credentials =
          options?.initialCredentials ??
          (await this.backend.fetchCredentials(roomId, {
            invitationToken: options?.invitationToken,
            useJoinEndpoint: options?.useJoinEndpoint,
            connectionId: connId,
          }));

        if (this.joiningRoomId !== roomId || this.isDisposed) return;

        const canPublish = credentials.role !== 'listener';
        const micPerm = await this.audioSession.checkMicrophonePermission();
        const outputs = await this.audioSession.getAudioOutputs();
        const preferred = pickFallbackOutput(outputs);

        this.patchSnapshot({
          livekitRoomName: credentials.livekitRoomName,
          participantId: credentials.participantId ?? null,
          myRole: credentials.role,
          canPublishAudio: canPublish,
          isMicrophoneEnabled: false,
          micPermission: micPerm,
          availableAudioOutputs: outputs,
          audioOutput: preferred,
          diagnostics: {
            ...this.snapshot.diagnostics,
            micPermissionGranted: micPerm === 'granted',
            activeOutputVerified: preferred,
          },
        });

        const autoUnmute = Boolean(options?.autoEnableMicIfAllowed && canPublish);
        if (autoUnmute) {
          this.desiredMicrophoneEnabled = true;
        }

        await this.provider.joinRoom(roomId, {
          credentials,
          initialDirectory: options?.initialDirectory,
          autoEnableMicIfAllowed: autoUnmute,
        });

        if (this.joiningRoomId !== roomId || this.isDisposed) {
          await this.provider.disconnect();
          return;
        }

        // Verify actual mic state after connect (permission might have been denied).
        const localAfterJoin = this.provider.getParticipants().find((p) => p.isLocal);
        const actualMicEnabled = Boolean(localAfterJoin && !localAfterJoin.isMuted && localAfterJoin.canPublish);
        if (autoUnmute && !actualMicEnabled) {
          this.desiredMicrophoneEnabled = false;
        }

        const refreshedOutputs = await this.audioSession.getAudioOutputs();
        const verifiedOut =
          (await this.audioSession.getSelectedAudioOutput?.().catch(() => null)) ??
          pickFallbackOutput(refreshedOutputs);
        const postPerm = await this.audioSession.checkMicrophonePermission();

        // Start ongoing Android foreground notification so background audio/mic stays active cleanly
        await this.audioSession
          .startForegroundSession?.(
            this.activeRoomTitle,
            canPublish ? 'Voice stage live' : 'Listening to live voice room',
          )
          .catch(() => false);

        this.patchSnapshot({
          isAudioSessionActive: true,
          isMicrophoneEnabled: actualMicEnabled,
          micPermission: postPerm,
          availableAudioOutputs: refreshedOutputs,
          audioOutput: verifiedOut,
          isLocalTrackPublished: Boolean(localAfterJoin?.isTrackPublished),
          diagnostics: {
            ...this.snapshot.diagnostics,
            micPermissionGranted: postPerm === 'granted',
            audioSessionActive: true,
            activeOutputVerified: verifiedOut,
          },
        });

        this.refreshParticipantsFromProvider();
        this.scheduleTokenRefresh(roomId, credentials.expiresInSeconds);
        this.startHeartbeatLoop(roomId);
        this.startDiagnosticsLoop();
      } catch (error) {
        const outcome = isTerminalBackendError(error);
        this.desiredMicrophoneEnabled = false;
        await this.audioSession.stopForegroundSession?.().catch(() => {});
        this.patchSnapshot({
          connectionState: outcome.terminal ? 'ended' : 'failed',
          endedReason: outcome.terminal ? outcome.message : null,
          lastError: outcome.message,
          isMicrophoneEnabled: false,
          isAudioSessionActive: false,
        });
        throw error;
      } finally {
        if (this.joiningRoomId === roomId) {
          this.activeJoinPromise = null;
          this.joiningRoomId = null;
        }
      }
    };

    this.activeJoinPromise = run();
    return this.activeJoinPromise;
  }

  async setMicrophoneEnabled(enabled: boolean): Promise<boolean> {
    if (!this.snapshot.roomId || this.snapshot.connectionState !== 'connected') {
      return false;
    }

    if (enabled && !this.snapshot.canPublishAudio) {
      this.desiredMicrophoneEnabled = false;
      this.patchSnapshot({
        isMicrophoneEnabled: false,
        lastError: 'Only hosts, moderators, and stage speakers can unmute.',
      });
      return false;
    }

    this.desiredMicrophoneEnabled = enabled;
    if (
      enabled &&
      this.snapshot.canPublishAudio &&
      this.provider.getLocalCanPublish &&
      !this.provider.getLocalCanPublish()
    ) {
      await this.reconnectRoom(this.snapshot.roomId);
      if (this.snapshot.connectionState !== 'connected') {
        this.desiredMicrophoneEnabled = false;
        return false;
      }
    }

    const prevPerm = this.snapshot.micPermission;
    const resulting = await this.provider.setMicrophoneEnabled(enabled);
    const micPermission = await this.audioSession.checkMicrophonePermission();

    if (enabled && !resulting) {
      this.desiredMicrophoneEnabled = false;
    }

    // Upgrade Android foreground service type to MICROPHONE if RECORD_AUDIO was just granted!
    if (resulting && prevPerm !== 'granted' && micPermission === 'granted') {
      await this.audioSession
        .startForegroundSession?.(this.activeRoomTitle, 'Microphone active in voice room')
        .catch(() => false);
    }

    const nextPerm =
      enabled && !resulting && micPermission === 'unknown'
        ? this.snapshot.micPermission === 'blocked'
          ? 'blocked'
          : 'denied'
        : micPermission;

    this.patchSnapshot({
      isMicrophoneEnabled: enabled ? resulting : false,
      micPermission: nextPerm,
      lastError: enabled && !resulting ? this.snapshot.lastError : null,
      diagnostics: {
        ...this.snapshot.diagnostics,
        micPermissionGranted: nextPerm === 'granted',
      },
    });
    this.refreshParticipantsFromProvider();
    return resulting;
  }

  async selectAudioOutput(route: VoiceAudioOutputRoute): Promise<VoiceAudioOutputRoute> {
    const available = await this.audioSession.getAudioOutputs();
    const resolved = await this.audioSession.selectAudioOutput(route);
    const activeRoute = resolved ?? (available.includes(route) ? route : pickFallbackOutput(available));
    this.patchSnapshot({
      availableAudioOutputs: available,
      audioOutput: activeRoute,
      diagnostics: {
        ...this.snapshot.diagnostics,
        activeOutputVerified: activeRoute,
      },
    });
    this.emitServiceEvent({
      type: 'audio_route_changed',
      route: activeRoute,
      availableRoutes: available,
    });
    return activeRoute;
  }

  async openAudioRoutePicker(): Promise<void> {
    await this.audioSession.openAudioRoutePicker?.();
    const outputs = await this.audioSession.getAudioOutputs();
    const selected =
      (await this.audioSession.getSelectedAudioOutput?.().catch(() => null)) ??
      pickFallbackOutput(outputs);
    this.patchSnapshot({
      availableAudioOutputs: outputs,
      audioOutput: selected,
    });
  }

  async openPermissionSettings(): Promise<void> {
    await this.audioSession.openPermissionSettings?.();
  }

  async requestMicrophoneAccess(): Promise<VoiceRoomSnapshot['micPermission']> {
    const permission = await this.audioSession.ensureMicrophonePermission();
    this.patchSnapshot({
      micPermission: permission,
      ...(permission === 'granted' ? { lastError: null } : {}),
      diagnostics: {
        ...this.snapshot.diagnostics,
        micPermissionGranted: permission === 'granted',
      },
    });
    if (permission === 'granted' && this.snapshot.roomId) {
      await this.audioSession
        .startForegroundSession?.(this.activeRoomTitle, 'Voice room audio active')
        .catch(() => false);
    }
    return permission;
  }

  /**
   * Synchronizes server-authorized role transitions (promote/demote/kick) while connected
   * and fetches a fresh short-lived LiveKit token so SFU publish grants stay consistent.
   */
  async syncServerRole(serverRole: RoomRole | null): Promise<void> {
    const roomId = this.snapshot.roomId;
    if (this.isDisposed || !roomId || this.snapshot.connectionState === 'ended') {
      return;
    }
    if (serverRole === null) {
      await this.terminateStoppedSession('You are no longer participating in this room.');
      return;
    }
    if (serverRole === this.snapshot.myRole) {
      return;
    }

    this.clearRoleVerifyTimer();

    const canPublish = serverRole !== 'listener';
    if (!canPublish) {
      this.desiredMicrophoneEnabled = false;
      if (this.snapshot.isMicrophoneEnabled) {
        await this.provider.setMicrophoneEnabled(false).catch(() => {});
      }
    }

    this.patchSnapshot({
      myRole: serverRole,
      canPublishAudio: canPublish,
      isMicrophoneEnabled: canPublish ? this.snapshot.isMicrophoneEnabled : false,
    });

    await this.refreshCredentials(roomId, false);

    // Resilience guard: if backend didn't push LiveKit permission update (e.g. LIVEKIT_SYNC_ENABLED=false
    // or RPC hiccup), reconnect seamlessly using the refreshed token so SFU publish grants take effect.
    if (
      canPublish &&
      !isVitestRuntime() &&
      this.provider.getLocalCanPublish &&
      !this.provider.getLocalCanPublish()
    ) {
      this.roleVerifyTimer = setTimeout(() => {
        if (
          this.isDisposed ||
          this.snapshot.roomId !== roomId ||
          !this.snapshot.canPublishAudio ||
          this.provider.getLocalCanPublish?.()
        ) {
          return;
        }
        void this.reconnectRoom(roomId);
      }, 950);
    }
  }

  async handleForegroundResume(): Promise<void> {
    const roomId = this.snapshot.roomId;
    if (!roomId || this.snapshot.connectionState === 'ended') {
      return;
    }
    const outputs = await this.audioSession.getAudioOutputs();
    const micPerm = await this.audioSession.checkMicrophonePermission();
    const verifiedOut =
      (await this.audioSession.getSelectedAudioOutput?.().catch(() => null)) ??
      pickFallbackOutput(outputs);

    this.patchSnapshot({
      availableAudioOutputs: outputs,
      audioOutput: outputs.includes(this.snapshot.audioOutput)
        ? this.snapshot.audioOutput
        : verifiedOut,
      micPermission: micPerm,
      diagnostics: {
        ...this.snapshot.diagnostics,
        micPermissionGranted: micPerm === 'granted',
        activeOutputVerified: verifiedOut,
      },
    });

    if (
      this.snapshot.connectionState === 'reconnecting' ||
      this.snapshot.connectionState === 'failed' ||
      this.snapshot.connectionState === 'disconnected'
    ) {
      await this.reconnectRoom(roomId);
    } else {
      await this.sendImmediateHeartbeat(roomId);
      // Re-verify mic state after resume if user intended mic enabled (e.g. recovered from call)
      if (
        this.desiredMicrophoneEnabled &&
        this.snapshot.canPublishAudio &&
        !this.snapshot.isMicrophoneEnabled &&
        micPerm === 'granted' &&
        !this.snapshot.audioInterruptionActive
      ) {
        await this.setMicrophoneEnabled(true);
      }
    }
  }

  async reconnectRoom(roomIdOverride?: string): Promise<void> {
    const roomId = roomIdOverride ?? this.snapshot.roomId;
    if (this.isDisposed || !roomId || this.snapshot.connectionState === 'ended') {
      return;
    }
    if (this.activeReconnectPromise) {
      return this.activeReconnectPromise;
    }

    const run = async () => {
      this.startHeartbeatLoop(roomId);
      await this.sendImmediateHeartbeat(roomId);

      try {
        logVoice('info', 'Reconnecting', { roomId });
        const connId = this.getOrCreateConnectionId();
        const next = this.backend.reconnectRoom
          ? await this.backend.reconnectRoom(roomId, connId)
          : await this.backend.fetchCredentials(roomId, {
              useJoinEndpoint: false,
              useReconnectEndpoint: true,
              connectionId: connId,
            });
        if (this.isDisposed || this.snapshot.roomId !== roomId) return;

        const canPublish = next.role !== 'listener';
        if (!canPublish) {
          this.desiredMicrophoneEnabled = false;
        }
        const restoreMic = Boolean(
          canPublish && this.desiredMicrophoneEnabled && !this.snapshot.audioInterruptionActive,
        );

        this.patchSnapshot({
          myRole: next.role,
          canPublishAudio: canPublish,
          participantId: next.participantId ?? this.snapshot.participantId,
          lastError: null,
        });

        await this.provider.joinRoom(roomId, {
          credentials: next,
          autoEnableMicIfAllowed: restoreMic,
          forceReconnect: true,
        });

        this.patchSnapshot({
          isAudioSessionActive: true,
          isMicrophoneEnabled: restoreMic && Boolean(this.provider.getParticipants().find((p) => p.isLocal && !p.isMuted)),
        });
        this.scheduleTokenRefresh(roomId, next.expiresInSeconds);
        this.refreshParticipantsFromProvider();
        logVoice('info', 'Reconnected successfully', { roomId, restoredMic: restoreMic });
      } catch (error) {
        const outcome = isTerminalBackendError(error);
        if (outcome.terminal) {
          await this.terminateStoppedSession(outcome.message);
        } else {
          this.patchSnapshot({
            connectionState: 'failed',
            lastError: outcome.message,
          });
        }
      } finally {
        this.activeReconnectPromise = null;
      }
    };

    this.activeReconnectPromise = run();
    return this.activeReconnectPromise;
  }

  async leaveRoom(options: { skipBackendReport?: boolean } = {}): Promise<void> {
    const prevRoomId = this.snapshot.roomId;
    const prevConnectionId = this.connectionId;
    this.clearRefreshTimer();
    this.clearRoleVerifyTimer();
    this.clearNetworkRecoverTimer();
    this.stopHeartbeatLoop();
    this.stopDiagnosticsLoop();
    this.connectionId = null;
    this.joiningRoomId = null;
    this.activeJoinPromise = null;
    this.activeReconnectPromise = null;
    this.desiredMicrophoneEnabled = false;
    this.activeSpeakerSet.clear();

    await this.provider.leaveRoom();
    await this.audioSession.stopForegroundSession?.().catch(() => {});

    if (prevRoomId && !options.skipBackendReport) {
      await this.backend.reportLeave(prevRoomId, prevConnectionId ?? undefined);
    } else if (prevRoomId && prevConnectionId && options.skipBackendReport) {
      await this.backend.disconnectPresence?.(prevRoomId, prevConnectionId);
    }

    this.patchSnapshot({
      roomId: null,
      livekitRoomName: null,
      participantId: null,
      connectionState: 'disconnected',
      myRole: null,
      isMicrophoneEnabled: false,
      canPublishAudio: false,
      isAudioSessionActive: false,
      isLocalTrackPublished: false,
      audioInterruptionActive: false,
      participants: [],
      activeSpeakerIdentities: [],
      activeSpeakers: [],
      diagnostics: { ...INITIAL_DIAGNOSTICS },
      lastError: null,
      endedReason: null,
    });
  }

  async dispose(): Promise<void> {
    this.isDisposed = true;
    await this.leaveRoom({ skipBackendReport: false });
    this.providerEventUnsub?.();
    this.providerStateUnsub?.();
    this.deviceOutputsUnsub?.();
    this.networkUnsub?.();
    this.interruptionUnsub?.();
    this.providerEventUnsub = null;
    this.providerStateUnsub = null;
    this.deviceOutputsUnsub = null;
    this.networkUnsub = null;
    this.interruptionUnsub = null;
    this.snapshotListeners.clear();
    this.eventListeners.clear();
  }

  private scheduleTokenRefresh(roomId: string, ttlSeconds?: number): void {
    this.clearRefreshTimer();
    const ttl = ttlSeconds ?? DEFAULT_TOKEN_TTL_SECONDS;
    const delayMs = Math.max(MIN_REFRESH_DELAY_MS, (ttl - 90) * 1000);
    this.refreshTimer = setTimeout(() => {
      void this.refreshCredentials(roomId, false);
    }, delayMs);
  }

  private refreshCredentials(roomId: string, reconnectIfDisconnected: boolean): Promise<void> {
    if (this.credentialRefresh?.roomId === roomId) return this.credentialRefresh.promise;
    const promise = this.performCredentialRefresh(roomId, reconnectIfDisconnected).finally(() => {
      if (this.credentialRefresh?.promise === promise) this.credentialRefresh = null;
    });
    this.credentialRefresh = { roomId, promise };
    return promise;
  }

  private async performCredentialRefresh(roomId: string, reconnectIfDisconnected: boolean): Promise<void> {
    if (this.isDisposed || this.snapshot.roomId !== roomId || this.snapshot.connectionState === 'ended') {
      return;
    }
    try {
      const next = await this.backend.fetchCredentials(roomId, { useJoinEndpoint: false });
      if (this.isDisposed || this.snapshot.roomId !== roomId) return;

      const canPublish = next.role !== 'listener';
      this.patchSnapshot({
        myRole: next.role,
        canPublishAudio: canPublish,
        participantId: next.participantId ?? this.snapshot.participantId,
      });

      if (reconnectIfDisconnected && this.snapshot.connectionState === 'failed') {
        await this.provider.joinRoom(roomId, { credentials: next, forceReconnect: true });
      }
      this.scheduleTokenRefresh(roomId, next.expiresInSeconds);
    } catch (error) {
      const outcome = isTerminalBackendError(error);
      if (outcome.terminal) {
        await this.terminateStoppedSession(outcome.message);
      } else {
        this.patchSnapshot({ lastError: outcome.message });
      }
    }
  }

  private async terminateStoppedSession(reason: string): Promise<void> {
    this.clearRefreshTimer();
    this.clearRoleVerifyTimer();
    this.clearNetworkRecoverTimer();
    this.stopHeartbeatLoop();
    this.stopDiagnosticsLoop();
    this.desiredMicrophoneEnabled = false;
    await this.audioSession.stopForegroundSession?.().catch(() => {});
    await this.provider.disconnect();
    this.patchSnapshot({
      connectionState: 'ended',
      isMicrophoneEnabled: false,
      canPublishAudio: false,
      isAudioSessionActive: false,
      isLocalTrackPublished: false,
      activeSpeakerIdentities: [],
      activeSpeakers: [],
      endedReason: reason,
      lastError: reason,
    });
  }

  private getOrCreateConnectionId(): string {
    if (!this.connectionId) {
      this.connectionId = generateDeviceConnectionId();
    }
    return this.connectionId;
  }

  private startHeartbeatLoop(roomId: string): void {
    this.stopHeartbeatLoop();
    if (!this.backend.sendHeartbeat) return;
    const connId = this.getOrCreateConnectionId();
    void this.sendImmediateHeartbeat(roomId, connId);
    this.heartbeatTimer = setInterval(() => {
      void this.sendImmediateHeartbeat(roomId, connId);
    }, HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeatLoop(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private startDiagnosticsLoop(): void {
    this.stopDiagnosticsLoop();
    if (isVitestRuntime() || !this.provider.collectDiagnostics) return;
    this.statsTimer = setInterval(() => {
      if (this.isDisposed || !this.snapshot.roomId || this.snapshot.connectionState !== 'connected') {
        return;
      }
      void this.provider.collectDiagnostics?.().then((statsPatch) => {
        if (!statsPatch) return;
        this.patchSnapshot({
          isLocalTrackPublished: statsPatch.localTrackPublished ?? this.snapshot.isLocalTrackPublished,
          diagnostics: {
            ...this.snapshot.diagnostics,
            ...statsPatch,
            micPermissionGranted: this.snapshot.micPermission === 'granted',
            audioSessionActive: this.snapshot.isAudioSessionActive,
            activeOutputVerified: this.snapshot.audioOutput,
          },
        });
      }).catch(() => {});
    }, STATS_INTERVAL_MS);
  }

  private stopDiagnosticsLoop(): void {
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
  }

  private async sendImmediateHeartbeat(roomId: string, connIdOverride?: string): Promise<void> {
    if (this.isDisposed || this.snapshot.roomId !== roomId || this.snapshot.connectionState === 'ended') {
      return;
    }
    if (!this.backend.sendHeartbeat) return;
    const connId = connIdOverride ?? this.getOrCreateConnectionId();
    try {
      await this.backend.sendHeartbeat(roomId, connId);
    } catch (error) {
      if (
        error instanceof ApiError &&
        (error.code === 'ROOM_ENDED' ||
          error.code === 'ROOM_EXPIRED' ||
          error.code === 'ROOM_BANNED' ||
          error.code === 'SESSION_ENDED' ||
          error.code === 'SPACE_BANNED')
      ) {
        await this.terminateStoppedSession(error.message);
      }
    }
  }

  private clearRefreshTimer(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  private clearRoleVerifyTimer(): void {
    if (this.roleVerifyTimer) {
      clearTimeout(this.roleVerifyTimer);
      this.roleVerifyTimer = null;
    }
  }

  private clearNetworkRecoverTimer(): void {
    if (this.networkRecoverTimer) {
      clearTimeout(this.networkRecoverTimer);
      this.networkRecoverTimer = null;
    }
  }

  private emitServiceEvent(event: VoiceRoomEvent): void {
    for (const listener of this.eventListeners) {
      listener(event);
    }
  }

  private bindSubscriptions(): void {
    this.providerStateUnsub = this.provider.subscribeToConnectionState((state) => {
      if (this.snapshot.connectionState === 'ended' && state !== 'disconnected') {
        return;
      }
      this.patchSnapshot({
        connectionState: state,
        ...(state === 'connected' ? { lastError: null, isAudioSessionActive: true } : {}),
        ...(state === 'disconnected' || state === 'failed'
          ? { activeSpeakerIdentities: [], activeSpeakers: [] }
          : {}),
      });
    });

    this.providerEventUnsub = this.provider.subscribeToRoomEvents((event) => {
      this.emitServiceEvent(event);

      switch (event.type) {
        case 'active_speakers_changed': {
          this.activeSpeakerSet = new Set(event.speakerIdentities);
          const speakers: ActiveSpeakerState[] =
            event.speakers ??
            event.speakerIdentities.map((participantId) => ({
              participantId,
              isSpeaking: true,
            }));
          this.patchSnapshot({
            activeSpeakerIdentities: event.speakerIdentities,
            activeSpeakers: speakers,
          });
          this.refreshParticipantsFromProvider();
          break;
        }
        case 'role_changed': {
          if (event.identity === this.snapshot.participantId) {
            this.clearRoleVerifyTimer();
            if (!event.canPublish) {
              this.desiredMicrophoneEnabled = false;
            }
          }
          const isMe = event.identity === this.snapshot.participantId;
          const nextParticipants = this.snapshot.participants.map((p) =>
            p.identity === event.identity
              ? { ...p, role: event.role, canPublish: event.canPublish, isMuted: !event.canPublish ? true : p.isMuted }
              : p,
          );
          this.patchSnapshot({
            participants: nextParticipants,
            ...(isMe
              ? {
                  myRole: event.role,
                  canPublishAudio: event.canPublish,
                  isMicrophoneEnabled: event.canPublish ? this.snapshot.isMicrophoneEnabled : false,
                }
              : {}),
          });
          break;
        }
        case 'participant_muted': {
          const isMe = event.identity === this.snapshot.participantId;
          if (event.muted && this.activeSpeakerSet.has(event.identity)) {
            this.activeSpeakerSet.delete(event.identity);
          }
          const nextParticipants = this.snapshot.participants.map((p) =>
            p.identity === event.identity
              ? { ...p, isMuted: event.muted, isSpeaking: event.muted ? false : p.isSpeaking }
              : p,
          );
          this.patchSnapshot({
            participants: nextParticipants,
            ...(isMe ? { isMicrophoneEnabled: !event.muted } : {}),
            ...(event.muted
              ? {
                  activeSpeakerIdentities: this.snapshot.activeSpeakerIdentities.filter(
                    (id) => id !== event.identity,
                  ),
                  activeSpeakers: this.snapshot.activeSpeakers.filter(
                    (sp) => sp.participantId !== event.identity,
                  ),
                }
              : {}),
          });
          break;
        }
        case 'room_ended': {
          void this.terminateStoppedSession(event.reason);
          break;
        }
        case 'reconnected': {
          if (this.snapshot.roomId) {
            void this.refreshCredentials(this.snapshot.roomId, false);
            void this.sendImmediateHeartbeat(this.snapshot.roomId);
          }
          // Restore mic ONLY if user had unmuted AND is permitted to publish
          if (
            this.desiredMicrophoneEnabled &&
            this.snapshot.canPublishAudio &&
            !this.snapshot.isMicrophoneEnabled &&
            !this.snapshot.audioInterruptionActive
          ) {
            void this.setMicrophoneEnabled(true);
          }
          this.refreshParticipantsFromProvider();
          break;
        }
        case 'error': {
          this.patchSnapshot({
            lastError: event.message,
            ...(event.code === 'MICROPHONE_PERMISSION_BLOCKED'
              ? { micPermission: 'blocked', isMicrophoneEnabled: false }
              : event.code === 'MICROPHONE_PERMISSION_DENIED'
                ? { micPermission: 'denied', isMicrophoneEnabled: false }
                : {}),
          });
          break;
        }
        case 'participant_left': {
          if (this.activeSpeakerSet.has(event.identity)) {
            this.activeSpeakerSet.delete(event.identity);
            this.patchSnapshot({
              activeSpeakerIdentities: this.snapshot.activeSpeakerIdentities.filter(
                (id) => id !== event.identity,
              ),
              activeSpeakers: this.snapshot.activeSpeakers.filter(
                (sp) => sp.participantId !== event.identity,
              ),
            });
          }
          this.refreshParticipantsFromProvider();
          break;
        }
        case 'participant_joined':
        case 'track_published':
        case 'track_unpublished':
        case 'track_subscribed':
        case 'track_unsubscribed':
        case 'connection_quality_changed': {
          this.refreshParticipantsFromProvider();
          break;
        }
      }
    });

    this.deviceOutputsUnsub = this.audioSession.subscribeDeviceUpdates((outputs) => {
      const currentValid = outputs.includes(this.snapshot.audioOutput);
      const nextRoute = currentValid ? this.snapshot.audioOutput : pickFallbackOutput(outputs);
      if (!currentValid) {
        logVoice('warn', 'Audio device disconnected, switching fallback route', {
          previousRoute: this.snapshot.audioOutput,
          fallbackRoute: nextRoute,
          availableRoutes: outputs,
        });
        void this.audioSession.selectAudioOutput(nextRoute);
      }
      this.patchSnapshot({
        availableAudioOutputs: outputs,
        audioOutput: nextRoute,
        diagnostics: {
          ...this.snapshot.diagnostics,
          activeOutputVerified: nextRoute,
        },
      });
    });

    this.networkUnsub =
      this.audioSession.subscribeNetworkChanges?.((netEvent) => {
        const prevTransport = this.lastNetworkTransport;
        this.lastNetworkTransport = netEvent.transport;
        this.patchSnapshot({ networkTransport: netEvent.transport });

        const roomId = this.snapshot.roomId;
        if (!roomId || this.snapshot.connectionState === 'ended') {
          return;
        }

        if (!netEvent.isConnected || netEvent.transport === 'none') {
          logVoice('warn', 'Network interruption detected', {
            previousTransport: prevTransport,
            transport: netEvent.transport,
          });
          return;
        }

        const transportSwitched =
          prevTransport !== 'unknown' && prevTransport !== netEvent.transport;
        if (transportSwitched) {
          logVoice('info', 'Network transport switched', {
            from: prevTransport,
            to: netEvent.transport,
          });
        }

        // Allow LiveKit SDK ICE restart a brief grace window first; recover automatically if stalled.
        if (
          transportSwitched ||
          this.snapshot.connectionState === 'failed' ||
          this.snapshot.connectionState === 'reconnecting' ||
          this.snapshot.connectionState === 'disconnected'
        ) {
          this.clearNetworkRecoverTimer();
          this.networkRecoverTimer = setTimeout(() => {
            if (this.isDisposed || this.snapshot.roomId !== roomId) return;
            if (
              this.snapshot.connectionState === 'reconnecting' ||
              this.snapshot.connectionState === 'failed' ||
              this.snapshot.connectionState === 'disconnected'
            ) {
              void this.reconnectRoom(roomId);
            } else if (this.snapshot.connectionState === 'connected') {
              void this.sendImmediateHeartbeat(roomId);
            }
          }, 1200);
        }
      }) ?? null;

    this.interruptionUnsub =
      this.audioSession.subscribeInterruptions?.((evt) => {
        const roomId = this.snapshot.roomId;
        if (!roomId || this.snapshot.connectionState === 'ended') return;

        if (evt.phase === 'began') {
          logVoice('warn', 'Audio interruption started', { reason: evt.reason });
          this.patchSnapshot({ audioInterruptionActive: true });
          this.emitServiceEvent({ type: 'interruption_started', reason: evt.reason });
          if (this.snapshot.isMicrophoneEnabled) {
            // Pause mic during phone call without erasing desiredMicrophoneEnabled intent
            void this.provider.setMicrophoneEnabled(false).then(() => {
              this.patchSnapshot({ isMicrophoneEnabled: false });
            });
          }
          return;
        }

        if (evt.phase === 'ended') {
          this.patchSnapshot({ audioInterruptionActive: false });
          void (async () => {
            await this.audioSession.configureAndStart().catch(() => []);
            const outputs = await this.audioSession.getAudioOutputs();
            const fallback = pickFallbackOutput(outputs);
            if (!outputs.includes(this.snapshot.audioOutput)) {
              await this.audioSession.selectAudioOutput(fallback);
            }
            this.patchSnapshot({
              availableAudioOutputs: outputs,
              audioOutput: outputs.includes(this.snapshot.audioOutput)
                ? this.snapshot.audioOutput
                : fallback,
              isAudioSessionActive: true,
            });
            logVoice('info', 'Audio session recovered', { reason: evt.reason });
            this.emitServiceEvent({ type: 'interruption_ended', reason: evt.reason });
            // Restore mic ONLY if user previously wanted it active AND role still permits publishing
            if (
              this.desiredMicrophoneEnabled &&
              this.snapshot.canPublishAudio &&
              this.snapshot.connectionState === 'connected'
            ) {
              await this.setMicrophoneEnabled(true);
            }
          })();
        }
      }) ?? null;
  }

  private refreshParticipantsFromProvider(): void {
    const raw = this.provider.getParticipants();
    let subscribedCount = 0;
    let localPublished = false;
    let localLevel = 0;
    const activeSpeakers: ActiveSpeakerState[] = [];

    const enriched: VoiceParticipantState[] = raw.map((p) => {
      const speaking = !p.isMuted && (this.activeSpeakerSet.has(p.identity) || p.isSpeaking);
      if (p.isLocal) {
        localPublished = Boolean(p.isTrackPublished);
        localLevel = p.audioLevel ?? 0;
      } else if (p.isTrackSubscribed) {
        subscribedCount += 1;
      }
      if (speaking) {
        activeSpeakers.push({
          participantId: p.identity,
          isSpeaking: true,
          audioLevel: p.audioLevel,
        });
      }
      return {
        ...p,
        isSpeaking: speaking,
      };
    });

    this.patchSnapshot({
      participants: enriched,
      activeSpeakers,
      isLocalTrackPublished: localPublished,
      diagnostics: {
        ...this.snapshot.diagnostics,
        localTrackPublished: localPublished,
        subscribedAudioTrackCount: subscribedCount,
        localAudioLevel: localLevel,
      },
    });
  }

  private patchSnapshot(patch: Partial<VoiceRoomSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.snapshotListeners) {
      listener(this.snapshot);
    }
  }
}

export function getNextRoleForModerationAction(action: string, currentRole: RoomRole): RoomRole {
  switch (action) {
    case 'promote_speaker':
      return currentRole === 'moderator' || currentRole === 'host' ? currentRole : 'speaker';
    case 'demote_listener':
      return 'listener';
    case 'assign_moderator':
      return currentRole === 'host' ? 'host' : 'moderator';
    case 'remove_moderator':
      return 'speaker';
    default:
      return currentRole;
  }
}
