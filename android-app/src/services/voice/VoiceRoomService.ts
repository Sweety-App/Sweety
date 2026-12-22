import { mapSessionRoleToRoomRole, type RoomRole } from '@/types/api';
import { ApiError, api } from '@/services/api';
import { createLiveKitAudioSessionAdapter } from './LiveKitAudioSession';
import { LiveKitVoiceProvider } from './LiveKitVoiceProvider';
import type { VoiceRoomProvider } from './VoiceRoomProvider';
import type {
  VoiceAudioOutputRoute,
  VoiceAudioSessionAdapter,
  VoiceConnectCredentials,
  VoiceDirectoryParticipant,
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

function generateDeviceConnectionId(): string {
  return `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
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

/**
 * Coordinates provider connection state, backend short-lived token refresh,
 * deduplicated room join transitions, listener publish guards, and lifecycle cleanup.
 */
export class VoiceRoomService {
  private readonly provider: VoiceRoomProvider;
  private readonly audioSession: VoiceAudioSessionAdapter;
  private backend: VoiceRoomBackendBridge;
  private readonly customBackendProvided: boolean;
  private readonly snapshotListeners = new Set<(snapshot: VoiceRoomSnapshot) => void>();
  private readonly eventListeners = new Set<(event: VoiceRoomEvent) => void>();

  private activeJoinPromise: Promise<void> | null = null;
  private credentialRefresh: { roomId: string; promise: Promise<void> } | null = null;
  private joiningRoomId: string | null = null;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private connectionId: string | null = null;
  private providerEventUnsub: (() => void) | null = null;
  private providerStateUnsub: (() => void) | null = null;
  private deviceOutputsUnsub: (() => void) | null = null;
  private activeSpeakerSet = new Set<string>();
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
    participants: [],
    activeSpeakerIdentities: [],
    audioOutput: 'speaker',
    availableAudioOutputs: ['speaker'],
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
    this.bindProviderSubscriptions();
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
      initialCredentials?: VoiceConnectCredentials;
      initialDirectory?: VoiceDirectoryParticipant[];
      invitationToken?: string;
      autoEnableMicIfAllowed?: boolean;
      useJoinEndpoint?: boolean;
    },
  ): Promise<void> {
    if (this.isDisposed) return;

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
        this.patchSnapshot({
          roomId,
          connectionState: 'connecting',
          lastError: null,
          endedReason: null,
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

        this.patchSnapshot({
          livekitRoomName: credentials.livekitRoomName,
          participantId: credentials.participantId ?? null,
          myRole: credentials.role,
          canPublishAudio: canPublish,
          isMicrophoneEnabled: false,
          micPermission: micPerm,
          availableAudioOutputs: outputs,
          audioOutput: outputs[0] ?? 'speaker',
        });

        await this.provider.joinRoom(roomId, {
          credentials,
          initialDirectory: options?.initialDirectory,
          autoEnableMicIfAllowed: Boolean(options?.autoEnableMicIfAllowed && canPublish),
        });

        if (this.joiningRoomId !== roomId || this.isDisposed) {
          await this.provider.disconnect();
          return;
        }

        const refreshedOutputs = await this.audioSession.getAudioOutputs();
        this.patchSnapshot({
          availableAudioOutputs: refreshedOutputs,
          audioOutput: refreshedOutputs[0] ?? this.snapshot.audioOutput,
        });
        this.refreshParticipantsFromProvider();
        this.scheduleTokenRefresh(roomId, credentials.expiresInSeconds);
        this.startHeartbeatLoop(roomId);
      } catch (error) {
        const outcome = isTerminalBackendError(error);
        this.patchSnapshot({
          connectionState: outcome.terminal ? 'ended' : 'failed',
          endedReason: outcome.terminal ? outcome.message : null,
          lastError: outcome.message,
          isMicrophoneEnabled: false,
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
      this.patchSnapshot({
        isMicrophoneEnabled: false,
        lastError: 'Only hosts, moderators, and stage speakers can unmute.',
      });
      return false;
    }

    const resulting = await this.provider.setMicrophoneEnabled(enabled);
    const micPermission = await this.audioSession.checkMicrophonePermission();
    this.patchSnapshot({
      isMicrophoneEnabled: enabled ? resulting : false,
      micPermission:
        enabled && !resulting && micPermission === 'unknown' ? 'denied' : micPermission,
      lastError: enabled && !resulting ? this.snapshot.lastError : null,
    });
    this.refreshParticipantsFromProvider();
    return resulting;
  }

  async selectAudioOutput(route: VoiceAudioOutputRoute): Promise<void> {
    await this.audioSession.selectAudioOutput(route);
    this.patchSnapshot({ audioOutput: route });
  }

  async requestMicrophoneAccess(): Promise<VoiceRoomSnapshot['micPermission']> {
    const permission = await this.audioSession.ensureMicrophonePermission();
    this.patchSnapshot({
      micPermission: permission,
      ...(permission === 'granted' ? { lastError: null } : {}),
    });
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

    const canPublish = serverRole !== 'listener';
    if (!canPublish && this.snapshot.isMicrophoneEnabled) {
      await this.provider.setMicrophoneEnabled(false).catch(() => {});
    }

    this.patchSnapshot({
      myRole: serverRole,
      canPublishAudio: canPublish,
      isMicrophoneEnabled: canPublish ? this.snapshot.isMicrophoneEnabled : false,
    });

    await this.refreshCredentials(roomId, false);
  }

  async handleForegroundResume(): Promise<void> {
    const roomId = this.snapshot.roomId;
    if (!roomId || this.snapshot.connectionState === 'ended') {
      return;
    }
    const outputs = await this.audioSession.getAudioOutputs();
    const micPerm = await this.audioSession.checkMicrophonePermission();
    this.patchSnapshot({
      availableAudioOutputs: outputs,
      micPermission: micPerm,
    });
    if (this.snapshot.connectionState === 'reconnecting' || this.snapshot.connectionState === 'failed') {
      await this.reconnectRoom(roomId);
    } else {
      await this.sendImmediateHeartbeat(roomId);
    }
  }

  async reconnectRoom(roomIdOverride?: string): Promise<void> {
    const roomId = roomIdOverride ?? this.snapshot.roomId;
    if (this.isDisposed || !roomId || this.snapshot.connectionState === 'ended') {
      return;
    }
    this.startHeartbeatLoop(roomId);
    await this.sendImmediateHeartbeat(roomId);

    try {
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
      this.patchSnapshot({
        myRole: next.role,
        canPublishAudio: canPublish,
        participantId: next.participantId ?? this.snapshot.participantId,
        lastError: null,
      });

      await this.provider.joinRoom(roomId, { credentials: next });
      this.scheduleTokenRefresh(roomId, next.expiresInSeconds);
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
    }
  }

  async leaveRoom(options: { skipBackendReport?: boolean } = {}): Promise<void> {
    const prevRoomId = this.snapshot.roomId;
    const prevConnectionId = this.connectionId;
    this.clearRefreshTimer();
    this.stopHeartbeatLoop();
    this.connectionId = null;
    this.joiningRoomId = null;
    this.activeJoinPromise = null;
    this.activeSpeakerSet.clear();

    await this.provider.leaveRoom();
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
      participants: [],
      activeSpeakerIdentities: [],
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
    this.providerEventUnsub = null;
    this.providerStateUnsub = null;
    this.deviceOutputsUnsub = null;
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
        await this.provider.joinRoom(roomId, { credentials: next });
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
    this.stopHeartbeatLoop();
    await this.provider.disconnect();
    this.patchSnapshot({
      connectionState: 'ended',
      isMicrophoneEnabled: false,
      canPublishAudio: false,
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

  private bindProviderSubscriptions(): void {
    this.providerStateUnsub = this.provider.subscribeToConnectionState((state) => {
      if (this.snapshot.connectionState === 'ended' && state !== 'disconnected') {
        return;
      }
      this.patchSnapshot({
        connectionState: state,
        ...(state === 'connected' ? { lastError: null } : {}),
      });
    });

    this.providerEventUnsub = this.provider.subscribeToRoomEvents((event) => {
      for (const listener of this.eventListeners) {
        listener(event);
      }

      switch (event.type) {
        case 'active_speakers_changed': {
          this.activeSpeakerSet = new Set(event.speakerIdentities);
          this.patchSnapshot({ activeSpeakerIdentities: event.speakerIdentities });
          this.refreshParticipantsFromProvider();
          break;
        }
        case 'role_changed': {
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
          const nextParticipants = this.snapshot.participants.map((p) =>
            p.identity === event.identity ? { ...p, isMuted: event.muted } : p,
          );
          this.patchSnapshot({
            participants: nextParticipants,
            ...(isMe ? { isMicrophoneEnabled: !event.muted } : {}),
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
          }
          this.refreshParticipantsFromProvider();
          break;
        }
        case 'error': {
          this.patchSnapshot({
            lastError: event.message,
            ...(event.code === 'MICROPHONE_PERMISSION_DENIED' ? { micPermission: 'denied', isMicrophoneEnabled: false } : {}),
          });
          break;
        }
        case 'participant_joined':
        case 'participant_left':
        case 'track_published':
        case 'track_unpublished':
        case 'connection_quality_changed': {
          this.refreshParticipantsFromProvider();
          break;
        }
      }
    });

    this.deviceOutputsUnsub = this.audioSession.subscribeDeviceUpdates((outputs) => {
      this.patchSnapshot({
        availableAudioOutputs: outputs,
        audioOutput: outputs.includes(this.snapshot.audioOutput)
          ? this.snapshot.audioOutput
          : (outputs[0] ?? 'speaker'),
      });
    });
  }

  private refreshParticipantsFromProvider(): void {
    const raw = this.provider.getParticipants();
    const enriched: VoiceParticipantState[] = raw.map((p) => ({
      ...p,
      isSpeaking: this.activeSpeakerSet.has(p.identity) || p.isSpeaking,
    }));
    this.patchSnapshot({ participants: enriched });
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
    case 'grant_moderator':
      return 'moderator';
    case 'revoke_moderator':
      return 'speaker';
    default:
      return currentRole;
  }
}
