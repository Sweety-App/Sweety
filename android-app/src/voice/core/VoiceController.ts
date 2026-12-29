import { VoiceEventEmitter } from './VoiceEvents';
import {
  areParticipantsEqual,
  areSpeakersEqual,
  canTransitionVoiceState,
  createInitialVoiceState,
  isVoiceRolePublishCapable,
  normalizeVoiceRole,
} from './VoiceState';
import type {
  VoiceAudioRoute,
  VoiceConnectionState,
  VoiceControllerState,
  VoiceCredentials,
  VoiceDirectoryEntry,
  VoiceDomainEvent,
  VoiceErrorInfo,
  VoiceMicPermission,
  VoicePermissionManager,
  VoiceRole,
  VoiceServerRoleSyncOptions,
  VoiceTokenClient,
} from './VoiceTypes';
import { LiveKitAdapter } from '../livekit/LiveKitAdapter';
import type { LiveKitConnectionCallbacks } from '../livekit/LiveKitConnection';
import { createMicrophonePermissionManager } from '../permissions/MicrophonePermission';
import { createVoiceTokenService } from '../services/VoiceTokenService';
import {
  classifyVoiceBackendError,
  resolveLiveKitDisconnectReason,
} from '../utils/voiceErrors';
import { logVoiceV2 } from '../utils/voiceLogger';

export interface VoiceControllerDependencies {
  adapter?: LiveKitAdapter;
  permissionManager?: VoicePermissionManager;
  tokenClient?: VoiceTokenClient;
}

export interface VoiceConnectParams {
  sessionId: string;
  mode?: 'session' | 'legacy';
  roomTitle?: string;
  initialCredentials?: VoiceCredentials | null;
  directoryEntries?: VoiceDirectoryEntry[];
  invitationToken?: string;
  autoEnableMicIfAllowed?: boolean;
  requestMicOnConnect?: boolean;
  isBackendMuted?: boolean;
  force?: boolean;
}

export interface VoiceDisconnectOptions {
  skipBackendReport?: boolean;
  reason?: string;
  endedReason?: string | null;
}

const TOKEN_REFRESH_LEAD_SECONDS = 90;
const MIN_TOKEN_REFRESH_SECONDS = 30;
const SESSION_HEARTBEAT_INTERVAL_MS = 12_000;
const OUTPUT_CYCLE_ORDER: VoiceAudioRoute[] = ['bluetooth', 'headset', 'speaker', 'earpiece'];

let connectionSequence = 0;

function nextConnectionId(): string {
  connectionSequence += 1;
  return `v2_${Date.now().toString(36)}_${connectionSequence}`;
}

export class VoiceController {
  private readonly adapter: LiveKitAdapter;
  private readonly permissionManager: VoicePermissionManager;
  private readonly tokenClient: VoiceTokenClient;
  private readonly stateEmitter = new VoiceEventEmitter<VoiceControllerState>();
  private readonly eventEmitter = new VoiceEventEmitter<VoiceDomainEvent>();

  private state: VoiceControllerState = createInitialVoiceState();
  private generationId = 0;
  private isDisposed = false;
  private mode: 'session' | 'legacy' = 'session';
  private roomTitle = 'Live Voice Room';
  private lastInvitationToken: string | undefined;
  private lastConnectParams: VoiceConnectParams | null = null;
  private cachedCredentials: VoiceCredentials | null = null;
  private lastConnectedCredentials: VoiceCredentials | null = null;
  private pendingSyncedRole: VoiceRole | null = null;
  private pendingSyncOptions: VoiceServerRoleSyncOptions | null = null;
  private backendCanPublish: boolean | null = null;
  private autoRefreshedConnectionId: string | null = null;
  private isBackendMuted = false;
  private isBackgrounded = false;
  private wasMicEnabledBeforeInterruption = false;
  private wantsMicrophoneActive = false;
  private connectInFlight: { sessionId: string; promise: Promise<VoiceControllerState> } | null = null;
  private disconnectInFlight: Promise<void> | null = null;
  private tokenRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private postConnectDiagTimers: Array<ReturnType<typeof setTimeout>> = [];
  private audioSubscriptions: Array<() => void> = [];

  constructor(deps: VoiceControllerDependencies = {}) {
    this.adapter = deps.adapter ?? new LiveKitAdapter();
    this.permissionManager = deps.permissionManager ?? createMicrophonePermissionManager();
    this.tokenClient = deps.tokenClient ?? createVoiceTokenService();
  }

  getState(): VoiceControllerState {
    return this.state;
  }

  getRegisteredListenerCount(): number {
    return this.adapter.getRegisteredListenerCount();
  }

  getSubscriberCount(): number {
    return this.stateEmitter.listenerCount() + this.eventEmitter.listenerCount();
  }

  subscribe(listener: (state: VoiceControllerState) => void): () => void {
    const unsubscribe = this.stateEmitter.subscribe(listener);
    listener(this.state);
    return unsubscribe;
  }

  subscribeEvents(listener: (event: VoiceDomainEvent) => void): () => void {
    return this.eventEmitter.subscribe(listener);
  }

  private isStale(generation: number): boolean {
    return this.isDisposed || generation !== this.generationId;
  }

  private updateState(
    patch: Partial<VoiceControllerState>,
    options?: { forceEmit?: boolean },
  ): void {
    const nextConnectionState = patch.connectionState ?? this.state.connectionState;
    const isConnected = nextConnectionState === 'connected';
    const isConnecting =
      nextConnectionState === 'requesting_permission' || nextConnectionState === 'connecting';
    const isReconnecting = nextConnectionState === 'reconnecting';
    const nextRole = patch.role !== undefined ? patch.role : this.state.role;
    const livekitCanPublish = patch.livekitCanPublish ?? this.state.livekitCanPublish;
    const canPublishAudio =
      isConnected &&
      livekitCanPublish &&
      (nextRole === null || isVoiceRolePublishCapable(nextRole));

    const merged: VoiceControllerState = {
      ...this.state,
      ...patch,
      connectionState: nextConnectionState,
      isConnected,
      isConnecting,
      isReconnecting,
      livekitCanPublish,
      canPublishAudio,
      diagnostics: {
        ...this.state.diagnostics,
        ...(patch.diagnostics ?? {}),
        connectionId: patch.connectionId !== undefined ? patch.connectionId : this.state.connectionId,
        generationId: this.generationId,
        micPermissionGranted:
          (patch.micPermission ?? this.state.micPermission) === 'granted',
        activeOutputRoute: patch.audioOutput ?? this.state.audioOutput,
        lastErrorCode:
          (patch.error !== undefined ? patch.error : this.state.error)?.code ?? null,
      },
    };

    const changed =
      options?.forceEmit ||
      merged.sessionId !== this.state.sessionId ||
      merged.livekitRoomName !== this.state.livekitRoomName ||
      merged.connectionId !== this.state.connectionId ||
      merged.localIdentity !== this.state.localIdentity ||
      merged.connectionState !== this.state.connectionState ||
      merged.role !== this.state.role ||
      merged.livekitCanPublish !== this.state.livekitCanPublish ||
      merged.canPublishAudio !== this.state.canPublishAudio ||
      merged.isMicrophoneEnabled !== this.state.isMicrophoneEnabled ||
      merged.isMicrophoneMuted !== this.state.isMicrophoneMuted ||
      merged.isBackgrounded !== this.state.isBackgrounded ||
      merged.micPermission !== this.state.micPermission ||
      merged.audioOutput !== this.state.audioOutput ||
      merged.audioInterruptionActive !== this.state.audioInterruptionActive ||
      merged.networkTransport !== this.state.networkTransport ||
      merged.lastError !== this.state.lastError ||
      merged.endedReason !== this.state.endedReason ||
      merged.availableAudioOutputs.length !== this.state.availableAudioOutputs.length ||
      merged.availableAudioOutputs.some((v, idx) => v !== this.state.availableAudioOutputs[idx]) ||
      !areParticipantsEqual(merged.participants, this.state.participants) ||
      !areSpeakersEqual(merged.activeSpeakers, this.state.activeSpeakers);

    if (!changed) {
      return;
    }

    this.state = merged;
    this.stateEmitter.emit(this.state);
  }

  private transitionTo(
    nextState: VoiceConnectionState,
    reason: string,
    patch?: Partial<VoiceControllerState>,
  ): boolean {
    const prev = this.state.connectionState;
    if (!canTransitionVoiceState(prev, nextState)) {
      logVoiceV2(
        'warn',
        'invalid_state_transition_ignored',
        { from: prev, to: nextState, reason },
        this.state.connectionId ?? undefined,
      );
      return false;
    }

    logVoiceV2(
      'info',
      'state_transition',
      { from: prev, to: nextState, reason, generationId: this.generationId },
      patch?.connectionId ?? this.state.connectionId ?? undefined,
    );

    this.updateState(
      {
        ...patch,
        connectionState: nextState,
      },
      { forceEmit: prev !== nextState },
    );

    if (prev !== nextState) {
      this.eventEmitter.emit({
        type: 'state_changed',
        from: prev,
        to: nextState,
        reason,
      });
    }
    return true;
  }

  async connect(params: VoiceConnectParams): Promise<VoiceControllerState> {
    if (this.isDisposed) {
      return this.state;
    }

    if (
      !params.force &&
      this.connectInFlight &&
      this.connectInFlight.sessionId === params.sessionId
    ) {
      return this.connectInFlight.promise;
    }

    if (
      !params.force &&
      this.state.sessionId === params.sessionId &&
      (this.state.connectionState === 'connected' ||
        this.state.connectionState === 'connecting' ||
        this.state.connectionState === 'requesting_permission')
    ) {
      if (params.directoryEntries) {
        this.syncDirectory(params.directoryEntries);
      }
      return this.state;
    }

    if (
      this.state.sessionId &&
      this.state.sessionId !== params.sessionId &&
      this.state.connectionState !== 'idle' &&
      this.state.connectionState !== 'disconnected'
    ) {
      await this.disconnect({ skipBackendReport: false, reason: 'switch_room' });
    } else if (params.force && this.state.connectionState !== 'idle' && this.state.connectionState !== 'disconnected') {
      await this.disconnect({ skipBackendReport: true, reason: 'force_reconnect' });
    }

    if (this.disconnectInFlight) {
      await this.disconnectInFlight;
    }

    const promise = this.executeConnect(params).finally(() => {
      if (this.connectInFlight?.promise === promise) {
        this.connectInFlight = null;
      }
    });
    this.connectInFlight = { sessionId: params.sessionId, promise };
    return promise;
  }

  private async executeConnect(params: VoiceConnectParams): Promise<VoiceControllerState> {
    const generation = ++this.generationId;
    const connectionId = nextConnectionId();

    this.mode = params.mode ?? 'session';
    this.roomTitle = params.roomTitle?.trim() || 'Live Voice Room';
    this.lastInvitationToken = params.invitationToken;
    this.lastConnectParams = params;
    this.isBackendMuted = Boolean(params.isBackendMuted);
    this.pendingSyncedRole = null;
    this.wasMicEnabledBeforeInterruption = false;
    if (params.autoEnableMicIfAllowed) {
      this.wantsMicrophoneActive = true;
    }

    if (params.directoryEntries) {
      this.adapter.syncDirectory(params.directoryEntries);
    }

    const initialRole = normalizeVoiceRole(params.initialCredentials?.role) ?? this.state.role;

    this.transitionTo('requesting_permission', 'connect_started', {
      sessionId: params.sessionId,
      connectionId,
      role: initialRole,
      livekitCanPublish: false,
      isMicrophoneEnabled: false,
      isMicrophoneMuted: true,
      error: null,
      lastError: null,
      endedReason: null,
    });

    let micPermission = await this.permissionManager.check();
    if (this.isStale(generation)) return this.state;

    const shouldRequestPermission =
      micPermission !== 'granted' &&
      Boolean(
        params.requestMicOnConnect ||
        params.autoEnableMicIfAllowed ||
        isVoiceRolePublishCapable(initialRole),
      );

    if (shouldRequestPermission) {
      micPermission = await this.permissionManager.request();
      if (this.isStale(generation)) return this.state;
    }

    this.updateState({ micPermission });

    this.transitionTo('connecting', 'permissions_checked', {
      sessionId: params.sessionId,
      connectionId,
      micPermission,
    });

    let credentials: VoiceCredentials;
    let usedProvidedInitialCredentials = false;
    try {
      const provided = params.initialCredentials;
      const providedExpiryMs = provided?.expiresAt ? Date.parse(provided.expiresAt) : Number.NaN;
      const providedStillFresh =
        !Number.isFinite(providedExpiryMs) || providedExpiryMs - Date.now() > 60_000;
      const pendingMismatch =
        this.pendingSyncOptions?.canPublishAudio !== undefined &&
        provided?.canPublishAudio !== undefined &&
        Boolean(provided.canPublishAudio) !== Boolean(this.pendingSyncOptions.canPublishAudio);
      if (
        provided &&
        provided.sessionId === params.sessionId &&
        provided.rtcToken &&
        provided.rtcUrl &&
        providedStillFresh &&
        !pendingMismatch &&
        this.lastConnectedCredentials !== provided
      ) {
        credentials = provided;
        this.cachedCredentials = provided;
        usedProvidedInitialCredentials = true;
      } else {
        credentials = await this.tokenClient.joinSession(params.sessionId, {
          connectionId,
          invitationToken: params.invitationToken,
          mode: this.mode,
        });
        this.cachedCredentials = credentials;
      }
    } catch (error) {
      if (this.isStale(generation)) return this.state;
      const classified = classifyVoiceBackendError(error);
      logVoiceV2(
        'error',
        'connect_credentials_failed',
        { code: classified.code, terminal: classified.terminal },
        connectionId,
      );
      this.transitionTo('failed', 'credentials_failed', {
        error: classified,
        lastError: classified.message,
        endedReason: classified.terminal ? classified.message : null,
      });
      this.eventEmitter.emit({ type: 'error', error: classified });
      if (classified.terminal) {
        this.eventEmitter.emit({ type: 'session_ended', reason: classified.message });
      }
      return this.state;
    }

    if (this.isStale(generation)) return this.state;

    this.ensureAudioSubscriptions(generation);
    this.lastConnectedCredentials = credentials;

    try {
      const room = await this.adapter.connect(
        credentials.rtcUrl,
        credentials.rtcToken,
        this.createLiveKitCallbacks(generation, connectionId),
        () => this.isStale(generation),
        connectionId,
      );

      if (!room || this.isStale(generation)) {
        return this.state;
      }

      await this.adapter.audio.startForegroundSession?.(
        this.roomTitle,
        'Live voice audio active',
      ).catch(() => false);

      if (this.isStale(generation)) return this.state;

      const availableOutputs = await this.adapter.audio.getAudioOutputs().catch(() => ['speaker'] as VoiceAudioRoute[]);
      const selectedOutput =
        (await this.adapter.audio.getSelectedAudioOutput?.().catch(() => undefined)) ??
        availableOutputs[0] ??
        'speaker';

      if (this.isStale(generation)) return this.state;

      const syncedDuringConnect = this.pendingSyncedRole;
      const syncedOptions = this.pendingSyncOptions;
      this.pendingSyncedRole = null;
      this.pendingSyncOptions = null;
      const baseRole = normalizeVoiceRole(credentials.role) ?? initialRole ?? 'LISTENER';
      const resolvedRole = syncedDuringConnect ?? baseRole;
      if (syncedOptions?.canPublishAudio !== undefined) {
        this.backendCanPublish = syncedOptions.canPublishAudio;
      } else if (credentials.canPublishAudio !== undefined) {
        this.backendCanPublish = credentials.canPublishAudio;
      }
      const livekitCanPublish = this.adapter.getLocalCanPublish();
      const localIdentity =
        this.adapter.getLocalIdentity() ?? credentials.participantIdentity ?? null;

      console.info('[MIC_AUTH_DIAG]', {
        stage: 'ANDROID_LOCAL_PARTICIPANT_PERMISSION',
        source: 'VoiceController.executeConnect',
        sessionId: credentials.sessionId || params.sessionId,
        spaceRole: syncedOptions?.spaceRole ?? credentials.spaceRole ?? null,
        sessionRole: resolvedRole,
        stagePosition: syncedOptions?.stagePosition ?? credentials.stagePosition ?? null,
        managementRole: syncedOptions?.managementRole ?? credentials.managementRole ?? null,
        canPublish: livekitCanPublish,
        backendCanPublish: this.backendCanPublish,
      });

      this.transitionTo('connected', 'livekit_connected', {
        sessionId: credentials.sessionId || params.sessionId,
        livekitRoomName: credentials.livekitRoomName,
        connectionId,
        localIdentity,
        role: resolvedRole,
        livekitCanPublish,
        availableAudioOutputs: availableOutputs,
        audioOutput: selectedOutput,
        error: null,
        lastError: null,
      });

      this.syncParticipantsSnapshot(connectionId);
      this.scheduleTokenRefresh(credentials, generation, connectionId);
      this.schedulePostConnectRouteDiagnostics(generation, connectionId);
      if (!this.isBackgrounded) {
        this.startSessionHeartbeatTimer(credentials.sessionId || params.sessionId, generation, connectionId);
      }

      const expectsPublish =
        this.backendCanPublish !== null
          ? this.backendCanPublish
          : isVoiceRolePublishCapable(resolvedRole);

      if (
        (syncedDuringConnect !== null ||
          usedProvidedInitialCredentials ||
          credentials.canPublishAudio === true) &&
        expectsPublish &&
        !livekitCanPublish &&
        this.autoRefreshedConnectionId !== connectionId
      ) {
        this.autoRefreshedConnectionId = connectionId;
        await this.refreshPermissions('role_promoted');
        return this.state;
      }

      if (
        (syncedDuringConnect !== null ||
          usedProvidedInitialCredentials ||
          credentials.canPublishAudio === false) &&
        !expectsPublish &&
        livekitCanPublish &&
        this.autoRefreshedConnectionId !== connectionId
      ) {
        this.autoRefreshedConnectionId = connectionId;
        await this.refreshPermissions('role_demoted');
        return this.state;
      }

      if (
        params.autoEnableMicIfAllowed &&
        livekitCanPublish &&
        !this.isBackendMuted &&
        !this.isBackgrounded &&
        micPermission === 'granted'
      ) {
        await this.enableMicrophone();
      }
    } catch (error) {
      if (this.isStale(generation)) return this.state;
      const errInfo: VoiceErrorInfo = {
        code: 'LIVEKIT_CONNECT_FAILED',
        message: error instanceof Error ? error.message : 'Unable to connect to voice server.',
        terminal: false,
        recoverable: true,
      };
      logVoiceV2('error', 'livekit_connect_failed', { message: errInfo.message }, connectionId);
      await this.adapter.disconnect(connectionId).catch(() => { });
      this.clearAudioSubscriptions();
      this.transitionTo('failed', 'livekit_connect_failed', {
        error: errInfo,
        lastError: errInfo.message,
      });
      this.eventEmitter.emit({ type: 'error', error: errInfo });
    }

    return this.state;
  }

  private createLiveKitCallbacks(
    generation: number,
    connectionId: string,
  ): LiveKitConnectionCallbacks {
    return {
      onConnectionStateChanged: (rawState: string) => {
        if (this.isStale(generation)) return;
        const normalized = rawState.toLowerCase();
        logVoiceV2('debug', 'livekit_state_event', { rawState: normalized }, connectionId);
        if (normalized === 'reconnecting' && this.state.connectionState === 'connected') {
          this.transitionTo('reconnecting', 'livekit_state_reconnecting');
        } else if (normalized === 'connected' && this.state.connectionState === 'reconnecting') {
          this.transitionTo('connected', 'livekit_state_connected', {
            livekitCanPublish: this.adapter.getLocalCanPublish(),
            error: null,
            lastError: null,
          });
          this.syncParticipantsSnapshot(connectionId);
        }
      },
      onSignalReconnecting: () => {
        if (this.isStale(generation)) return;
        if (this.state.connectionState === 'connected' || this.state.connectionState === 'connecting') {
          this.transitionTo('reconnecting', 'signal_reconnecting');
        }
      },
      onMediaReconnecting: () => {
        if (this.isStale(generation)) return;
        if (this.state.connectionState === 'connected' || this.state.connectionState === 'connecting') {
          this.transitionTo('reconnecting', 'media_reconnecting');
        }
      },
      onReconnected: () => {
        if (this.isStale(generation)) return;
        const canPublish = this.adapter.getLocalCanPublish();
        this.transitionTo('connected', 'livekit_reconnected', {
          livekitCanPublish: canPublish,
          error: null,
          lastError: null,
        });
        this.syncParticipantsSnapshot(connectionId);
        this.schedulePostConnectRouteDiagnostics(generation, connectionId);
        void this.refreshPermissions('reconnected');
      },
      onDisconnected: (reason: unknown) => {
        if (this.isStale(generation)) return;
        const currentState = this.state.connectionState;
        if (currentState === 'disconnecting' || currentState === 'disconnected' || currentState === 'idle') {
          return;
        }
        const resolved = resolveLiveKitDisconnectReason(reason);
        this.clearTokenRefreshTimer();
        void this.adapter.audio.stopForegroundSession?.().catch(() => { });
        void this.adapter.disconnect(connectionId).catch(() => { });

        if (resolved.terminal && resolved.endedReason) {
          this.clearAudioSubscriptions();
          this.transitionTo('disconnected', 'livekit_terminal_disconnect', {
            livekitCanPublish: false,
            isMicrophoneEnabled: false,
            isMicrophoneMuted: true,
            endedReason: resolved.endedReason,
            error: {
              code: 'SESSION_ENDED',
              message: resolved.endedReason,
              terminal: true,
              recoverable: false,
            },
            lastError: resolved.endedReason,
            participants: [],
            localParticipant: null,
            remoteParticipants: [],
            activeSpeakers: [],
            activeSpeakerIdentities: [],
          });
          this.eventEmitter.emit({ type: 'session_ended', reason: resolved.endedReason });
          return;
        }

        const errInfo: VoiceErrorInfo = {
          code: 'DISCONNECTED_UNEXPECTED',
          message: resolved.message,
          terminal: false,
          recoverable: true,
        };
        this.transitionTo('failed', 'livekit_unexpected_disconnect', {
          livekitCanPublish: false,
          isMicrophoneEnabled: false,
          isMicrophoneMuted: true,
          error: errInfo,
          lastError: errInfo.message,
        });
        this.eventEmitter.emit({ type: 'error', error: errInfo });
      },
      onParticipantJoined: () => {
        if (this.isStale(generation)) return;
        this.syncParticipantsSnapshot(connectionId);
      },
      onParticipantLeft: () => {
        if (this.isStale(generation)) return;
        this.syncParticipantsSnapshot(connectionId);
      },
      onTrackMuted: () => {
        if (this.isStale(generation)) return;
        this.syncParticipantsSnapshot(connectionId);
      },
      onTracksChanged: () => {
        if (this.isStale(generation)) return;
        this.syncParticipantsSnapshot(connectionId);
      },
      onActiveSpeakersChanged: (speakerIdentities: string[]) => {
        if (this.isStale(generation)) return;
        this.adapter.setActiveSpeakerIdentities(speakerIdentities);
        this.syncParticipantsSnapshot(connectionId);
      },
      onLocalPermissionsChanged: (canPublish: boolean) => {
        if (this.isStale(generation)) return;
        console.info('[MIC_AUTH_DIAG]', {
          stage: 'ANDROID_LOCAL_PARTICIPANT_PERMISSION',
          source: 'onLocalPermissionsChanged',
          sessionId: this.state.sessionId,
          sessionRole: this.state.role,
          canPublish,
          backendCanPublish: this.backendCanPublish,
        });
        logVoiceV2('info', 'livekit_permissions_changed', { canPublish }, connectionId);
        if (!canPublish) {
          this.wantsMicrophoneActive = false;
          const hadMic = this.state.isMicrophoneEnabled;
          this.updateState({
            livekitCanPublish: false,
            isMicrophoneEnabled: false,
            isMicrophoneMuted: true,
          });
          this.eventEmitter.emit({
            type: 'permissions_changed',
            canPublish,
            role: this.state.role,
          });
          if (hadMic) {
            void this.disableMicrophone();
            return;
          }
          this.syncParticipantsSnapshot(connectionId);
          return;
        }
        this.updateState({ livekitCanPublish: canPublish });
        this.eventEmitter.emit({
          type: 'permissions_changed',
          canPublish,
          role: this.state.role,
        });
        this.syncParticipantsSnapshot(connectionId);
      },
      onMediaDevicesError: (err: unknown) => {
        if (this.isStale(generation)) return;
        const msg = err instanceof Error ? err.message : 'Microphone hardware error occurred.';
        const errInfo: VoiceErrorInfo = {
          code: 'MEDIA_DEVICE_ERROR',
          message: msg,
          terminal: false,
          recoverable: true,
        };
        logVoiceV2('error', 'media_devices_error', { message: msg }, connectionId);
        this.updateState({ error: errInfo, lastError: msg });
        this.eventEmitter.emit({ type: 'error', error: errInfo });
      },
    };
  }

  private syncParticipantsSnapshot(connectionId?: string): void {
    const snap = this.adapter.buildParticipants();
    const micState = this.adapter.getLocalMicrophoneState();
    const livekitCanPublish = this.adapter.getLocalCanPublish();

    this.updateState({
      localIdentity: snap.localParticipant?.identity ?? this.state.localIdentity,
      livekitCanPublish,
      isMicrophoneEnabled: micState.enabled,
      isMicrophoneMuted: !micState.enabled,
      participants: snap.participants,
      localParticipant: snap.localParticipant,
      remoteParticipants: snap.remoteParticipants,
      activeSpeakers: snap.activeSpeakers,
      activeSpeakerIdentities: snap.activeSpeakerIdentities,
      diagnostics: {
        ...this.state.diagnostics,
        connectionId: connectionId ?? this.state.connectionId,
        generationId: this.generationId,
        micPermissionGranted: this.state.micPermission === 'granted',
        audioSessionActive: this.state.connectionState === 'connected',
        localTrackPublished: snap.localTrackPublished,
        subscribedAudioTrackCount: snap.subscribedAudioTrackCount,
        activeOutputRoute: this.state.audioOutput,
        lastErrorCode: this.state.error?.code ?? null,
      },
    });
  }

  syncDirectory(entries: VoiceDirectoryEntry[]): void {
    this.adapter.syncDirectory(entries);
    if (this.state.connectionState === 'connected' || this.state.connectionState === 'reconnecting') {
      // Only rebuild snapshot if we already have local/remote participants in the room
      if (this.adapter.getRoom()) {
        this.syncParticipantsSnapshot(this.state.connectionId ?? undefined);
      }
    }
  }

  async enableMicrophone(): Promise<boolean> {
    if (!this.state.isConnected) {
      return false;
    }

    if (this.isBackgrounded) {
      const errInfo: VoiceErrorInfo = {
        code: 'BACKGROUND_MIC_BLOCKED',
        message: 'Microphone is automatically disabled while Tweo is in the background.',
        terminal: false,
        recoverable: true,
      };
      this.updateState({
        isMicrophoneEnabled: false,
        isMicrophoneMuted: true,
        error: errInfo,
        lastError: errInfo.message,
      });
      this.eventEmitter.emit({ type: 'error', error: errInfo });
      return false;
    }

    let micPermission = await this.permissionManager.check();
    if (micPermission !== 'granted') {
      micPermission = await this.permissionManager.request();
    }
    this.updateState({ micPermission });

    if (micPermission !== 'granted') {
      const errInfo: VoiceErrorInfo = {
        code:
          micPermission === 'blocked'
            ? 'MICROPHONE_PERMISSION_BLOCKED'
            : 'MICROPHONE_PERMISSION_DENIED',
        message:
          micPermission === 'blocked'
            ? 'Microphone permission is blocked in Android settings.'
            : 'Microphone permission is required to speak on stage.',
        terminal: false,
        recoverable: true,
      };
      this.updateState({ error: errInfo, lastError: errInfo.message });
      this.eventEmitter.emit({ type: 'error', error: errInfo });
      return false;
    }

    let canPublish = this.adapter.getLocalCanPublish();
    if (!canPublish) {
      await this.refreshPermissions('mic_requested');
      canPublish = this.adapter.getLocalCanPublish();
    }

    if (!canPublish) {
      const errInfo: VoiceErrorInfo = {
        code: 'PUBLISH_NOT_PERMITTED',
        message: 'LiveKit stage publishing permission has not been granted yet.',
        terminal: false,
        recoverable: true,
      };
      this.updateState({
        livekitCanPublish: false,
        error: errInfo,
        lastError: errInfo.message,
      });
      this.eventEmitter.emit({ type: 'error', error: errInfo });
      return false;
    }

    const result = await this.adapter.setMicrophoneEnabled(
      true,
      this.state.connectionId ?? undefined,
    );

    if (!result.ok) {
      if (result.error) {
        this.updateState({ error: result.error, lastError: result.error.message });
        this.eventEmitter.emit({ type: 'error', error: result.error });
      }
      this.syncParticipantsSnapshot(this.state.connectionId ?? undefined);
      return false;
    }

    this.wantsMicrophoneActive = result.enabled;
    this.updateState({
      isMicrophoneEnabled: result.enabled,
      isMicrophoneMuted: !result.enabled,
      error: null,
      lastError: null,
    });
    this.syncParticipantsSnapshot(this.state.connectionId ?? undefined);
    this.eventEmitter.emit({ type: 'microphone_changed', enabled: result.enabled });
    return result.enabled;
  }

  async disableMicrophone(): Promise<boolean> {
    this.wasMicEnabledBeforeInterruption = false;
    this.wantsMicrophoneActive = false;
    this.updateState({
      isMicrophoneEnabled: false,
      isMicrophoneMuted: true,
    });
    const result = await this.adapter.setMicrophoneEnabled(
      false,
      this.state.connectionId ?? undefined,
    );
    this.updateState({
      isMicrophoneEnabled: result.enabled,
      isMicrophoneMuted: !result.enabled,
    });
    this.syncParticipantsSnapshot(this.state.connectionId ?? undefined);
    this.eventEmitter.emit({ type: 'microphone_changed', enabled: result.enabled });
    return !result.enabled;
  }

  async toggleMicrophone(): Promise<boolean> {
    if (this.state.isMicrophoneEnabled) {
      await this.disableMicrophone();
      return false;
    }
    return this.enableMicrophone();
  }

  async requestMicrophonePermission(): Promise<VoiceMicPermission> {
    const status = await this.permissionManager.request();
    this.updateState({ micPermission: status });
    return status;
  }

  async openPermissionSettings(): Promise<void> {
    await this.permissionManager.openSettings();
  }

  async refreshPermissions(reason = 'manual'): Promise<boolean> {
    const sessionId = this.state.sessionId;
    if (!sessionId || this.isDisposed) return false;
    const generation = this.generationId;
    const connectionId = this.state.connectionId ?? undefined;

    try {
      const credentials = await this.tokenClient.refreshToken(sessionId, { mode: this.mode });
      if (this.isStale(generation)) return false;

      this.cachedCredentials = credentials;
      if (credentials.canPublishAudio !== undefined) {
        this.backendCanPublish = credentials.canPublishAudio;
      }
      const nextRole = normalizeVoiceRole(credentials.role) ?? this.state.role;
      this.updateState({ role: nextRole });
      this.scheduleTokenRefresh(credentials, generation, connectionId);

      const livekitCanPublish = this.adapter.getLocalCanPublish();
      this.updateState({ livekitCanPublish });

      const backendAllowsPublish =
        credentials.canPublishAudio !== undefined
          ? credentials.canPublishAudio
          : isVoiceRolePublishCapable(nextRole);

      if (
        backendAllowsPublish &&
        !livekitCanPublish &&
        this.state.isConnected &&
        (reason === 'role_promoted' || reason === 'mic_requested' || reason === 'reconnected')
      ) {
        this.autoRefreshedConnectionId = connectionId ?? this.state.connectionId;
        logVoiceV2('info', 'reconnecting_for_promoted_permissions', { nextRole, reason }, connectionId);
        await this.reconnect('role_promoted', credentials);
        return this.adapter.getLocalCanPublish();
      }

      if (!backendAllowsPublish) {
        this.wantsMicrophoneActive = false;
        if (this.state.isMicrophoneEnabled) {
          await this.disableMicrophone();
        }
        if (livekitCanPublish && this.state.isConnected && reason === 'role_demoted') {
          this.autoRefreshedConnectionId = connectionId ?? this.state.connectionId;
          logVoiceV2('info', 'reconnecting_for_demoted_permissions', { nextRole, reason }, connectionId);
          await this.reconnect('role_demoted', credentials, true);
          return this.adapter.getLocalCanPublish();
        }
      }

      this.eventEmitter.emit({
        type: 'permissions_changed',
        canPublish: this.adapter.getLocalCanPublish(),
        role: nextRole,
      });
      return this.adapter.getLocalCanPublish();
    } catch (error) {
      if (this.isStale(generation)) return false;
      const classified = classifyVoiceBackendError(error);
      logVoiceV2('warn', 'refresh_permissions_failed', { code: classified.code, reason }, connectionId);
      if (classified.terminal) {
        await this.disconnect({
          skipBackendReport: true,
          reason: 'terminal_token_refresh',
          endedReason: classified.message,
        });
      }
      return false;
    }
  }

  async syncServerRole(
    roleInput: VoiceRole | string | null | undefined,
    syncOptions?: VoiceServerRoleSyncOptions,
  ): Promise<void> {
    await this.syncBackendRole(roleInput, syncOptions);
  }

  async syncBackendRole(
    roleInput: VoiceRole | string | null | undefined,
    syncOptions?: VoiceServerRoleSyncOptions,
  ): Promise<void> {
    const parsedRole = normalizeVoiceRole(roleInput);
    if (!parsedRole || this.isDisposed) return;

    const nextRole: VoiceRole =
      syncOptions?.canPublishAudio === false ? 'LISTENER' : parsedRole;

    if (syncOptions?.canPublishAudio !== undefined) {
      this.backendCanPublish = syncOptions.canPublishAudio;
    }

    const prevRole = this.state.role;
    const wasPublishCapable = isVoiceRolePublishCapable(prevRole);
    const willBePublishCapable =
      syncOptions?.canPublishAudio !== undefined
        ? syncOptions.canPublishAudio
        : isVoiceRolePublishCapable(nextRole);

    if (!this.state.isConnected || this.connectInFlight) {
      this.pendingSyncedRole = nextRole;
      this.pendingSyncOptions = syncOptions ?? null;
      this.updateState({ role: nextRole });
      return;
    }

    const localCanPublish = this.adapter.getLocalCanPublish();
    if (prevRole === nextRole && willBePublishCapable === localCanPublish) {
      return;
    }

    this.updateState({ role: nextRole });

    if (!willBePublishCapable && (wasPublishCapable || localCanPublish)) {
      this.wantsMicrophoneActive = false;
      if (this.state.isMicrophoneEnabled) {
        await this.disableMicrophone();
      }
      this.updateState({ livekitCanPublish: this.adapter.getLocalCanPublish() });
      if (localCanPublish) {
        await this.refreshPermissions('role_demoted');
      }
      return;
    }

    if (
      willBePublishCapable &&
      !localCanPublish &&
      this.autoRefreshedConnectionId !== this.state.connectionId
    ) {
      this.autoRefreshedConnectionId = this.state.connectionId;
      await this.refreshPermissions('role_promoted');
    }
  }

  async syncBackendMuted(muted: boolean): Promise<void> {
    this.isBackendMuted = Boolean(muted);
    if (muted) {
      this.wantsMicrophoneActive = false;
      if (this.state.isMicrophoneEnabled) {
        await this.disableMicrophone();
      }
    }
  }

  async selectAudioOutput(route: VoiceAudioRoute): Promise<VoiceAudioRoute> {
    const nextRoute = await this.adapter.audio.selectAudioOutput(route);
    this.updateState({ audioOutput: nextRoute });
    logVoiceV2('info', 'audio_output_selected', { route: nextRoute }, this.state.connectionId ?? undefined);
    return nextRoute;
  }

  async cycleAudioOutput(): Promise<VoiceAudioRoute> {
    const available =
      this.state.availableAudioOutputs.length > 0
        ? this.state.availableAudioOutputs
        : await this.adapter.audio.getAudioOutputs().catch(() => ['speaker', 'earpiece'] as VoiceAudioRoute[]);
    const ordered = OUTPUT_CYCLE_ORDER.filter((item) => available.includes(item));
    const list = ordered.length > 0 ? ordered : available;
    const currentIdx = list.indexOf(this.state.audioOutput);
    const nextRoute = list[(currentIdx + 1) % list.length] ?? 'speaker';
    return this.selectAudioOutput(nextRoute);
  }

  async openAudioRoutePicker(): Promise<void> {
    if (this.adapter.audio.openAudioRoutePicker) {
      await this.adapter.audio.openAudioRoutePicker();
    } else {
      await this.cycleAudioOutput();
    }
  }

  async handleAppBackground(): Promise<void> {
    if (this.isDisposed || !this.state.sessionId) return;
    const sessionId = this.state.sessionId;
    const connectionId = this.state.connectionId ?? undefined;

    this.isBackgrounded = true;
    this.clearSessionHeartbeatTimer();
    this.wasMicEnabledBeforeInterruption = false;
    this.wantsMicrophoneActive = false;

    const hadMic =
      this.state.isMicrophoneEnabled || this.adapter.getLocalMicrophoneState().enabled;

    this.updateState({
      isBackgrounded: true,
      isMicrophoneEnabled: false,
      isMicrophoneMuted: true,
    });

    if (hadMic) {
      await this.disableMicrophone().catch(() => false);
    }

    if (this.mode === 'session') {
      await this.tokenClient
        .setBackgroundState?.(sessionId, {
          isBackgrounded: true,
          connectionId,
          mode: this.mode,
        })
        .catch(() => { });
    }

    logVoiceV2(
      'info',
      'app_background_mic_disabled_playback_kept',
      { sessionId, hadMic },
      connectionId,
    );
  }

  async handleAppForeground(): Promise<void> {
    if (this.isDisposed || !this.state.sessionId) return;
    const sessionId = this.state.sessionId;
    const connectionId = this.state.connectionId ?? undefined;
    const returningFromBackground = this.isBackgrounded;

    this.isBackgrounded = false;
    this.updateState({ isBackgrounded: false });

    if (returningFromBackground && this.mode === 'session') {
      await this.tokenClient
        .setBackgroundState?.(sessionId, {
          isBackgrounded: false,
          connectionId,
          mode: this.mode,
        })
        .catch(() => { });
    }

    const currentRoomState = this.adapter.getRoom()?.state;
    if (this.state.connectionState === 'connected' && currentRoomState === 'connected') {
      this.startSessionHeartbeatTimer(sessionId, this.generationId, connectionId);
      logVoiceV2('debug', 'app_foreground_healthy', undefined, connectionId);
      this.syncParticipantsSnapshot(connectionId);
      return;
    }

    if (
      this.state.connectionState === 'reconnecting' ||
      (this.state.connectionState === 'failed' && this.state.error?.recoverable) ||
      (this.state.connectionState === 'connected' && currentRoomState !== 'connected')
    ) {
      await this.reconnect('app_foreground_recovery', undefined, returningFromBackground);
    }
  }

  async reconnect(
    reason = 'manual_retry',
    freshCredentials?: VoiceCredentials | null,
    skipAutoEnableMic = false,
  ): Promise<VoiceControllerState> {
    if (this.isDisposed) return this.state;
    const params = this.lastConnectParams;
    const sessionId = params?.sessionId ?? this.state.sessionId;
    if (!sessionId) return this.state;

    if (this.state.connectionState === 'connected') {
      this.transitionTo('reconnecting', reason);
    }

    return this.connect({
      sessionId,
      mode: params?.mode ?? this.mode,
      roomTitle: params?.roomTitle ?? this.roomTitle,
      invitationToken: this.lastInvitationToken,
      directoryEntries: params?.directoryEntries,
      autoEnableMicIfAllowed:
        !skipAutoEnableMic &&
        !this.isBackgrounded &&
        (this.wantsMicrophoneActive || this.state.isMicrophoneEnabled || Boolean(params?.autoEnableMicIfAllowed)) &&
        !this.isBackendMuted,
      isBackendMuted: this.isBackendMuted,
      initialCredentials: freshCredentials ?? undefined,
      force: true,
    });
  }

  async retryConnect(): Promise<VoiceControllerState> {
    return this.reconnect('manual_retry');
  }

  async disconnect(options: VoiceDisconnectOptions = {}): Promise<void> {
    if (this.disconnectInFlight) {
      return this.disconnectInFlight;
    }

    const promise = this.executeDisconnect(options).finally(() => {
      if (this.disconnectInFlight === promise) {
        this.disconnectInFlight = null;
      }
    });
    this.disconnectInFlight = promise;
    return promise;
  }

  private async executeDisconnect(options: VoiceDisconnectOptions): Promise<void> {
    const prevSessionId = this.state.sessionId;
    const prevConnectionId = this.state.connectionId ?? undefined;
    const mode = this.mode;

    this.generationId += 1;
    this.clearTokenRefreshTimer();
    this.clearSessionHeartbeatTimer();
    this.clearAudioSubscriptions();
    this.isBackgrounded = false;
    this.wasMicEnabledBeforeInterruption = false;
    if (options.reason !== 'force_reconnect') {
      this.wantsMicrophoneActive = false;
    }

    if (this.state.connectionState !== 'idle' && this.state.connectionState !== 'disconnected') {
      this.transitionTo('disconnecting', options.reason ?? 'disconnect');
    }

    await this.adapter.audio.stopForegroundSession?.().catch(() => { });
    await this.adapter.disconnect(prevConnectionId).catch(() => { });

    if (!options.skipBackendReport && prevSessionId) {
      await this.tokenClient
        .leaveSession(prevSessionId, {
          connectionId: prevConnectionId,
          mode,
        })
        .catch(() => { });
    }

    this.cachedCredentials = null;
    this.lastConnectedCredentials = null;
    this.pendingSyncedRole = null;
    this.pendingSyncOptions = null;
    this.backendCanPublish = null;
    this.transitionTo('disconnected', options.reason ?? 'disconnect_complete', {
      sessionId: null,
      livekitRoomName: null,
      connectionId: null,
      localIdentity: null,
      role: null,
      livekitCanPublish: false,
      isMicrophoneEnabled: false,
      isMicrophoneMuted: true,
      participants: [],
      localParticipant: null,
      remoteParticipants: [],
      activeSpeakers: [],
      activeSpeakerIdentities: [],
      endedReason: options.endedReason ?? null,
    });
  }

  async dispose(): Promise<void> {
    if (this.isDisposed) return;
    this.isDisposed = true;
    await this.disconnect({ skipBackendReport: true, reason: 'dispose' }).catch(() => { });
    this.stateEmitter.clear();
    this.eventEmitter.clear();
  }

  private scheduleTokenRefresh(
    credentials: VoiceCredentials,
    generation: number,
    connectionId?: string,
  ): void {
    this.clearTokenRefreshTimer();
    const ttl = credentials.expiresInSeconds ?? 600;
    const refreshDelaySec = Math.max(MIN_TOKEN_REFRESH_SECONDS, ttl - TOKEN_REFRESH_LEAD_SECONDS);
    this.tokenRefreshTimer = setTimeout(() => {
      if (this.isStale(generation) || !this.state.sessionId) return;
      void this.refreshPermissions('token_ttl');
    }, refreshDelaySec * 1000);
    logVoiceV2(
      'debug',
      'token_refresh_scheduled',
      { refreshDelaySec },
      connectionId,
    );
  }

  private clearTokenRefreshTimer(): void {
    if (this.tokenRefreshTimer) {
      clearTimeout(this.tokenRefreshTimer);
      this.tokenRefreshTimer = null;
    }
  }

  private startSessionHeartbeatTimer(
    sessionId: string,
    generation: number,
    connectionId?: string,
  ): void {
    this.clearSessionHeartbeatTimer();
    if (this.mode !== 'session' || this.isBackgrounded || !sessionId) {
      return;
    }
    const tick = () => {
      if (
        this.isStale(generation) ||
        this.isBackgrounded ||
        this.state.connectionState !== 'connected'
      ) {
        return;
      }
      void this.tokenClient
        .sendHeartbeat?.(sessionId, {
          connectionId: this.state.connectionId ?? connectionId,
          isBackgrounded: false,
          mode: this.mode,
        })
        .catch(() => { });
    };
    tick();
    this.heartbeatTimer = setInterval(tick, SESSION_HEARTBEAT_INTERVAL_MS);
  }

  private clearSessionHeartbeatTimer(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private ensureAudioSubscriptions(generation: number): void {
    this.clearAudioSubscriptions();

    const unsubDevices = this.adapter.audio.subscribeDeviceUpdates((outputs) => {
      if (this.isStale(generation)) return;
      let nextOutput = this.state.audioOutput;
      if (outputs.length > 0 && !outputs.includes(nextOutput)) {
        nextOutput = outputs.includes('headset')
          ? 'headset'
          : outputs.includes('speaker')
            ? 'speaker'
            : outputs[0]!;
        void this.adapter.audio.selectAudioOutput(nextOutput).catch(() => { });
      }
      this.updateState({ availableAudioOutputs: outputs, audioOutput: nextOutput });
    });
    this.audioSubscriptions.push(unsubDevices);

    if (this.adapter.audio.subscribeNetworkChanges) {
      const unsubNetwork = this.adapter.audio.subscribeNetworkChanges((evt) => {
        if (this.isStale(generation)) return;
        this.updateState({ networkTransport: evt.transport });
        if (!evt.isConnected && this.state.connectionState === 'connected') {
          this.transitionTo('reconnecting', 'network_lost');
        } else if (
          evt.isConnected &&
          this.state.connectionState === 'failed' &&
          this.state.error?.recoverable
        ) {
          void this.reconnect('network_recovered');
        }
      });
      this.audioSubscriptions.push(unsubNetwork);
    }

    if (this.adapter.audio.subscribeInterruptions) {
      const unsubInterruptions = this.adapter.audio.subscribeInterruptions((evt) => {
        if (this.isStale(generation)) return;
        if (evt.phase === 'began') {
          this.wasMicEnabledBeforeInterruption = this.state.isMicrophoneEnabled;
          this.updateState({ audioInterruptionActive: true });
          if (this.state.isMicrophoneEnabled) {
            void this.adapter.setMicrophoneEnabled(false, this.state.connectionId ?? undefined).then(() => {
              if (!this.isStale(generation)) {
                this.syncParticipantsSnapshot(this.state.connectionId ?? undefined);
              }
            });
          }
          return;
        }
        if (evt.phase === 'ended') {
          const shouldResumeMic =
            this.wasMicEnabledBeforeInterruption &&
            !this.isBackendMuted &&
            !this.isBackgrounded &&
            this.state.livekitCanPublish &&
            this.state.isConnected;
          this.wasMicEnabledBeforeInterruption = false;
          this.updateState({ audioInterruptionActive: false });
          void this.adapter.audio.selectAudioOutput(this.state.audioOutput).catch(() => { });
          if (shouldResumeMic) {
            void this.enableMicrophone();
          }
        }
      });
      this.audioSubscriptions.push(unsubInterruptions);
    }
  }

  private schedulePostConnectRouteDiagnostics(generation: number, connectionId?: string): void {
    this.clearPostConnectDiagTimers();
    const logFn = this.adapter.audio.logRoutingState;
    if (!logFn) return;
    const syncRoute = async (phase: string) => {
      const observed = await logFn(phase).catch(() => null);
      if (!observed || this.isStale(generation)) return;
      if (observed !== this.state.audioOutput && this.state.availableAudioOutputs.includes(observed)) {
        this.updateState({ audioOutput: observed });
      }
    };
    void syncRoute('after_connect');
    for (const delayMs of [400, 1800]) {
      const timer = setTimeout(() => {
        if (this.isStale(generation) || this.state.connectionState !== 'connected') return;
        logVoiceV2('info', 'post_connect_route_check_tick', { delayMs }, connectionId);
        void syncRoute(`post_connect_${delayMs}ms`);
      }, delayMs);
      this.postConnectDiagTimers.push(timer);
    }
  }

  private clearPostConnectDiagTimers(): void {
    const timers = this.postConnectDiagTimers.splice(0, this.postConnectDiagTimers.length);
    for (const t of timers) clearTimeout(t);
  }

  private clearAudioSubscriptions(): void {
    this.clearPostConnectDiagTimers();
    const unsubs = this.audioSubscriptions.splice(0, this.audioSubscriptions.length);
    for (const unsub of unsubs) {
      try {
        unsub();
      } catch {
        // Ignore cleanup failure
      }
    }
  }
}
