import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { VoiceController, VoiceDisconnectOptions } from '../core/VoiceController';
import { createInitialVoiceState } from '../core/VoiceState';
import type {
  VoiceAudioRoute,
  VoiceControllerState,
  VoiceCredentials,
  VoiceDirectoryEntry,
  VoiceErrorInfo,
  VoiceMicPermission,
  VoiceRole,
  VoiceServerRoleSyncOptions,
} from '../core/VoiceTypes';
import {
  acquireVoiceController,
  isVoiceSessionMinimized,
  releaseVoiceController,
  setMinimizedVoiceSession,
} from '../lifecycle/VoiceLifecycleManager';

export interface UseVoiceRoomV2Options {
  sessionId: string;
  roomTitle?: string;
  mode?: 'session' | 'legacy';
  enabled?: boolean;
  initialCredentials?: VoiceCredentials | null;
  directoryParticipants?: VoiceDirectoryEntry[];
  autoEnableMicIfAllowed?: boolean;
  requestMicOnConnect?: boolean;
  invitationToken?: string;
  isBackendMuted?: boolean;
  controller?: VoiceController;
  onRoomEnded?: (reason: string) => void;
  onError?: (error: VoiceErrorInfo) => void;
}

export interface UseVoiceRoomV2Result extends VoiceControllerState {
  connect: () => Promise<VoiceControllerState | null>;
  disconnect: (options?: VoiceDisconnectOptions) => Promise<void>;
  leaveVoiceRoom: (options?: VoiceDisconnectOptions) => Promise<void>;
  retryConnect: () => Promise<VoiceControllerState | null>;
  enableMicrophone: () => Promise<boolean>;
  disableMicrophone: () => Promise<boolean>;
  toggleMicrophone: () => Promise<boolean>;
  refreshPermissions: (reason?: string) => Promise<boolean>;
  syncBackendRole: (
    role: VoiceRole | string | null | undefined,
    options?: VoiceServerRoleSyncOptions,
  ) => Promise<void>;
  syncServerRole: (
    role: VoiceRole | string | null | undefined,
    options?: VoiceServerRoleSyncOptions,
  ) => Promise<void>;
  syncBackendMuted: (muted: boolean) => Promise<void>;
  selectAudioOutput: (route: VoiceAudioRoute) => Promise<VoiceAudioRoute>;
  cycleAudioOutput: () => Promise<VoiceAudioRoute>;
  openAudioRoutePicker: () => Promise<void>;
  openPermissionSettings: () => Promise<void>;
  requestMicrophonePermission: () => Promise<VoiceMicPermission>;
  markMinimized: (targetSessionId?: string) => void;
}

export function useVoiceRoomV2(options: UseVoiceRoomV2Options): UseVoiceRoomV2Result {
  const {
    sessionId,
    roomTitle,
    mode = 'session',
    enabled = true,
    initialCredentials,
    directoryParticipants,
    autoEnableMicIfAllowed = false,
    requestMicOnConnect = false,
    invitationToken,
    isBackendMuted = false,
    controller: injectedController,
    onRoomEnded,
    onError,
  } = options;

  const [state, setState] = useState<VoiceControllerState>(() => createInitialVoiceState());
  const stateRef = useRef<VoiceControllerState>(state);

  const controllerRef = useRef<VoiceController | null>(injectedController ?? null);
  const pendingRoleSyncRef = useRef<{
    role: VoiceRole | string | null | undefined;
    options?: VoiceServerRoleSyncOptions;
  } | null>(null);
  const onRoomEndedRef = useRef(onRoomEnded);
  const onErrorRef = useRef(onError);
  const directoryRef = useRef<VoiceDirectoryEntry[]>(directoryParticipants ?? []);
  const initialCredsRef = useRef<VoiceCredentials | null | undefined>(initialCredentials);
  const connectParamsRef = useRef({
    sessionId,
    roomTitle,
    mode,
    autoEnableMicIfAllowed,
    requestMicOnConnect,
    invitationToken,
    isBackendMuted,
  });

  onRoomEndedRef.current = onRoomEnded;
  onErrorRef.current = onError;
  directoryRef.current = directoryParticipants ?? [];
  initialCredsRef.current = initialCredentials;
  connectParamsRef.current = {
    sessionId,
    roomTitle,
    mode,
    autoEnableMicIfAllowed,
    requestMicOnConnect,
    invitationToken,
    isBackendMuted,
  };

  useEffect(() => {
    if (!enabled || !sessionId) {
      setState(createInitialVoiceState());
      return;
    }

    let cancelled = false;
    let unsubState: (() => void) | null = null;
    let unsubEvents: (() => void) | null = null;
    let attachPromise: Promise<void> | null = null;

    const attachAndConnect = async () => {
      const startedAt = Date.now();
      let timeoutId: ReturnType<typeof setTimeout> | undefined;

      console.log('[VOICE V2] voice_attach_start', {
        sessionId,
        hasInjectedController: Boolean(injectedController),
        timestamp: new Date().toISOString(),
      });

      try {
        if (!injectedController) {
          setMinimizedVoiceSession(null);
        }

        const controller =
          injectedController ?? (await acquireVoiceController(sessionId));

        console.log('[VOICE V2] controller_acquired', {
          sessionId,
          elapsedMs: Date.now() - startedAt,
          timestamp: new Date().toISOString(),
        });

        if (cancelled) {
          if (
            !injectedController &&
            !isVoiceSessionMinimized(sessionId)
          ) {
            await releaseVoiceController(sessionId, {
              skipBackendReport: true,
            });
          }
          return;
        }

        controllerRef.current = controller;

        if (pendingRoleSyncRef.current) {
          const pendingSync = pendingRoleSyncRef.current;
          pendingRoleSyncRef.current = null;
          await controller.syncBackendRole(pendingSync.role, pendingSync.options);
        }

        unsubState = controller.subscribe((nextState) => {
          if (!cancelled) {
            stateRef.current = nextState;
            setState(nextState);
          }
        });

        unsubEvents = controller.subscribeEvents((evt) => {
          if (cancelled) return;

          if (evt.type === 'session_ended') {
            onRoomEndedRef.current?.(evt.reason);
          } else if (evt.type === 'error') {
            onErrorRef.current?.(evt.error);
          }
        });

        const currentParams = connectParamsRef.current;

        console.log('[VOICE V2] voice_connect_start', {
          sessionId: currentParams.sessionId,
          activeState: stateRef.current,
          elapsedMs: Date.now() - startedAt,
        });

        timeoutId = setTimeout(() => {
          console.warn('[VOICE V2] voice_connect_timeout', {
            sessionId: currentParams.sessionId,
            activeState: stateRef.current,
            elapsedMs: Date.now() - startedAt,
            timestamp: new Date().toISOString(),
          });
        }, 5000);

        await controller.connect({
          sessionId: currentParams.sessionId,
          roomTitle: currentParams.roomTitle,
          mode: currentParams.mode,
          initialCredentials: initialCredsRef.current,
          directoryEntries: directoryRef.current,
          invitationToken: currentParams.invitationToken,
          autoEnableMicIfAllowed: currentParams.autoEnableMicIfAllowed,
          requestMicOnConnect: currentParams.requestMicOnConnect,
          isBackendMuted: currentParams.isBackendMuted,
        });

        console.log('[VOICE V2] voice_connect_done', {
          sessionId: currentParams.sessionId,
          activeState: stateRef.current,
          elapsedMs: Date.now() - startedAt,
          timestamp: new Date().toISOString(),
        });
      } catch (error) {
        console.error('[VOICE V2] voice_attach_error', {
          sessionId,
          activeState: stateRef.current,
          elapsedMs: Date.now() - startedAt,
          error,
        });
      } finally {
        if (timeoutId) {
          clearTimeout(timeoutId);
        }

        console.log('[VOICE V2] voice_attach_finally', {
          sessionId,
          cancelled,
          activeState: stateRef.current,
          elapsedMs: Date.now() - startedAt,
        });
      }
    };

    attachPromise = attachAndConnect();
    void attachPromise.catch((error) => {
      if (!cancelled) {
        console.error('[VOICE V2][HOOK] Connection lifecycle failed', error);
      }
    });

    return () => {
      cancelled = true;

      unsubState?.();
      unsubEvents?.();

      unsubState = null;
      unsubEvents = null;

      if (!injectedController) {
        controllerRef.current = null;

        if (!isVoiceSessionMinimized(sessionId)) {
          void (async () => {
            // Wait until acquisition/connection setup has settled.
            try {
              await attachPromise;
            } catch {
              // Connection failure is already handled above.
            }

            // Do not release a controller belonging to a newer lifecycle.
            if (!isVoiceSessionMinimized(sessionId)) {
              await releaseVoiceController(sessionId, {
                skipBackendReport: false,
              });
            }
          })();
        }
      }
    };
  }, [enabled, injectedController, sessionId]);

  useEffect(() => {
    if (!enabled || !sessionId || !controllerRef.current) return;
    controllerRef.current.syncDirectory(directoryParticipants ?? []);
  }, [directoryParticipants, enabled, sessionId]);

  useEffect(() => {
    if (!enabled || !sessionId || !controllerRef.current) return;
    void controllerRef.current.syncBackendMuted(Boolean(isBackendMuted));
  }, [enabled, isBackendMuted, sessionId]);

  const connect = useCallback(async () => {
    const controller = controllerRef.current;
    if (!controller) return null;
    const p = connectParamsRef.current;
    return controller.connect({
      sessionId: p.sessionId,
      roomTitle: p.roomTitle,
      mode: p.mode,
      initialCredentials: initialCredsRef.current,
      directoryEntries: directoryRef.current,
      invitationToken: p.invitationToken,
      autoEnableMicIfAllowed: p.autoEnableMicIfAllowed,
      requestMicOnConnect: p.requestMicOnConnect,
      isBackendMuted: p.isBackendMuted,
    });
  }, []);

  const disconnect = useCallback(
    async (disconnectOptions?: VoiceDisconnectOptions) => {
      if (injectedController) {
        await injectedController.disconnect(disconnectOptions);
        return;
      }
      if (sessionId) {
        setMinimizedVoiceSession(null);
        await releaseVoiceController(sessionId, {
          skipBackendReport: disconnectOptions?.skipBackendReport,
          force: true,
        });
      }
    },
    [injectedController, sessionId],
  );

  const retryConnect = useCallback(async () => {
    return controllerRef.current ? controllerRef.current.retryConnect() : null;
  }, []);

  const enableMicrophone = useCallback(async () => {
    return controllerRef.current ? controllerRef.current.enableMicrophone() : false;
  }, []);

  const disableMicrophone = useCallback(async () => {
    return controllerRef.current ? controllerRef.current.disableMicrophone() : false;
  }, []);

  const toggleMicrophone = useCallback(async () => {
    return controllerRef.current ? controllerRef.current.toggleMicrophone() : false;
  }, []);

  const refreshPermissions = useCallback(async (reason?: string) => {
    return controllerRef.current ? controllerRef.current.refreshPermissions(reason) : false;
  }, []);

  const syncBackendRole = useCallback(
    async (
      role: VoiceRole | string | null | undefined,
      syncOptions?: VoiceServerRoleSyncOptions,
    ) => {
      if (!controllerRef.current) {
        pendingRoleSyncRef.current = { role, options: syncOptions };
        return;
      }
      pendingRoleSyncRef.current = null;
      await controllerRef.current.syncBackendRole(role, syncOptions);
    },
    [],
  );

  const syncBackendMuted = useCallback(async (muted: boolean) => {
    if (!controllerRef.current) return;
    await controllerRef.current.syncBackendMuted(muted);
  }, []);

  const selectAudioOutput = useCallback(async (route: VoiceAudioRoute) => {
    return controllerRef.current ? controllerRef.current.selectAudioOutput(route) : route;
  }, []);

  const cycleAudioOutput = useCallback(async () => {
    return controllerRef.current ? controllerRef.current.cycleAudioOutput() : 'speaker';
  }, []);

  const openAudioRoutePicker = useCallback(async () => {
    if (controllerRef.current) {
      await controllerRef.current.openAudioRoutePicker();
    }
  }, []);

  const openPermissionSettings = useCallback(async () => {
    if (controllerRef.current) {
      await controllerRef.current.openPermissionSettings();
    }
  }, []);

  const requestMicrophonePermission = useCallback(async () => {
    return controllerRef.current
      ? controllerRef.current.requestMicrophonePermission()
      : 'unknown';
  }, []);

  const markMinimized = useCallback(
    (targetSessionId?: string) => {
      setMinimizedVoiceSession(targetSessionId ?? sessionId);
    },
    [sessionId],
  );

  return useMemo<UseVoiceRoomV2Result>(
    () => ({
      ...state,
      connect,
      disconnect,
      leaveVoiceRoom: disconnect,
      retryConnect,
      enableMicrophone,
      disableMicrophone,
      toggleMicrophone,
      refreshPermissions,
      syncBackendRole,
      syncServerRole: syncBackendRole,
      syncBackendMuted,
      selectAudioOutput,
      cycleAudioOutput,
      openAudioRoutePicker,
      openPermissionSettings,
      requestMicrophonePermission,
      markMinimized,
    }),
    [
      connect,
      cycleAudioOutput,
      disableMicrophone,
      disconnect,
      enableMicrophone,
      markMinimized,
      openAudioRoutePicker,
      openPermissionSettings,
      refreshPermissions,
      requestMicrophonePermission,
      retryConnect,
      selectAudioOutput,
      state,
      syncBackendMuted,
      syncBackendRole,
      toggleMicrophone,
    ],
  );
}
