import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import {
  VoiceRoomService,
  type VoiceRoomServiceOptions,
} from '@/services/voice/VoiceRoomService';
import {
  acquireSharedVoiceService,
  getMinimizedVoiceRoomId,
  leaveSharedVoiceSession,
  setMinimizedVoiceRoom,
} from '@/services/voice/VoiceSessionManager';
import type { RoomRole, VoiceSessionRole } from '@/types/api';
import { mapSessionRoleToRoomRole } from '@/types/api';
import type {
  VoiceAudioOutputRoute,
  VoiceConnectCredentials,
  VoiceDirectoryParticipant,
  VoiceRoomSnapshot,
} from '@/services/voice/voice.types';

export interface UseVoiceRoomOptions extends VoiceRoomServiceOptions {
  roomId: string;
  roomTitle?: string;
  mode?: 'legacy' | 'session';
  enabled?: boolean;
  initialCredentials?: VoiceConnectCredentials | null;
  directoryParticipants?: VoiceDirectoryParticipant[];
  invitationToken?: string;
  autoEnableMicIfAllowed?: boolean;
  onRoomEnded?: (reason: string) => void;
}

const SPEAKER_BATCH_INTERVAL_MS = 140;

/**
 * React hook bridging `VoiceRoomService` into screens with batched active-speaker updates,
 * foreground/background audio recovery, directory correlation, verified output routing, and cleanup.
 */
export function useVoiceRoom(options: UseVoiceRoomOptions) {
  const {
    roomId,
    roomTitle,
    mode = 'legacy',
    enabled = true,
    initialCredentials = null,
    directoryParticipants,
    invitationToken,
    autoEnableMicIfAllowed = false,
    onRoomEnded,
    provider,
    audioSession,
    backendBridge,
  } = options;

  const isIsolatedTestInstanceRef = useRef(Boolean(provider || audioSession || backendBridge));
  const serviceRef = useRef<VoiceRoomService | null>(null);
  if (!serviceRef.current) {
    serviceRef.current = isIsolatedTestInstanceRef.current
      ? new VoiceRoomService({
          mode,
          provider,
          audioSession,
          backendBridge,
        })
      : acquireSharedVoiceService(mode);
  }

  const [snapshot, setSnapshot] = useState<VoiceRoomSnapshot>(() =>
    serviceRef.current!.getSnapshot(),
  );
  const onRoomEndedRef = useRef(onRoomEnded);
  onRoomEndedRef.current = onRoomEnded;

  const batchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSnapshotRef = useRef<VoiceRoomSnapshot | null>(null);
  const lastEndNotifiedRef = useRef<string | null>(null);
  const manualLeaveReportedRef = useRef(false);

  const initialCredentialsRef = useRef(initialCredentials);
  initialCredentialsRef.current = initialCredentials;
  const directoryRef = useRef(directoryParticipants);
  directoryRef.current = directoryParticipants;
  const invitationTokenRef = useRef(invitationToken);
  invitationTokenRef.current = invitationToken;
  const autoEnableMicRef = useRef(autoEnableMicIfAllowed);
  autoEnableMicRef.current = autoEnableMicIfAllowed;
  const roomTitleRef = useRef(roomTitle);
  roomTitleRef.current = roomTitle;

  useEffect(() => {
    const service = serviceRef.current!;

    const unsubSnapshot = service.subscribe((next) => {
      const prev = pendingSnapshotRef.current ?? service.getSnapshot();
      const isStructuralChange =
        next.connectionState !== prev.connectionState ||
        next.isMicrophoneEnabled !== prev.isMicrophoneEnabled ||
        next.canPublishAudio !== prev.canPublishAudio ||
        next.myRole !== prev.myRole ||
        next.micPermission !== prev.micPermission ||
        next.audioOutput !== prev.audioOutput ||
        next.isAudioSessionActive !== prev.isAudioSessionActive ||
        next.audioInterruptionActive !== prev.audioInterruptionActive ||
        next.networkTransport !== prev.networkTransport ||
        next.lastError !== prev.lastError ||
        next.participants.length !== prev.participants.length ||
        next.availableAudioOutputs.length !== prev.availableAudioOutputs.length;

      pendingSnapshotRef.current = next;

      if (
        next.connectionState === 'ended' &&
        next.endedReason &&
        lastEndNotifiedRef.current !== next.endedReason
      ) {
        lastEndNotifiedRef.current = next.endedReason;
        onRoomEndedRef.current?.(next.endedReason);
      }

      if (isStructuralChange) {
        if (batchTimerRef.current) {
          clearTimeout(batchTimerRef.current);
          batchTimerRef.current = null;
        }
        setSnapshot(next);
        return;
      }

      if (!batchTimerRef.current) {
        batchTimerRef.current = setTimeout(() => {
          batchTimerRef.current = null;
          if (pendingSnapshotRef.current) {
            setSnapshot(pendingSnapshotRef.current);
          }
        }, SPEAKER_BATCH_INTERVAL_MS);
      }
    });

    return () => {
      unsubSnapshot();
      if (batchTimerRef.current) {
        clearTimeout(batchTimerRef.current);
        batchTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!directoryParticipants) return;
    serviceRef.current?.syncDirectoryParticipants(directoryParticipants);
  }, [directoryParticipants]);

  useEffect(() => {
    if (!enabled || !roomId) return;
    manualLeaveReportedRef.current = false;
    if (getMinimizedVoiceRoomId() === roomId) {
      setMinimizedVoiceRoom(null);
    }

    void serviceRef.current
      ?.joinRoom(roomId, {
        roomTitle: roomTitleRef.current,
        initialCredentials: initialCredentialsRef.current ?? undefined,
        initialDirectory: directoryRef.current,
        invitationToken: invitationTokenRef.current,
        autoEnableMicIfAllowed: autoEnableMicRef.current,
        useJoinEndpoint: !initialCredentialsRef.current,
      })
      .catch(() => {
        // Error surfaced cleanly via snapshot.lastError / connectionState='failed'
      });
  }, [enabled, roomId]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState === 'active') {
        void serviceRef.current?.handleForegroundResume();
      }
    });
    return () => {
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    const service = serviceRef.current!;
    const isolated = isIsolatedTestInstanceRef.current;
    return () => {
      const currentRoomId = service.getSnapshot().roomId;
      if (!isolated && currentRoomId && getMinimizedVoiceRoomId() === currentRoomId) {
        return;
      }
      if (!isolated) {
        void leaveSharedVoiceSession({ skipBackendReport: manualLeaveReportedRef.current });
      } else if (manualLeaveReportedRef.current) {
        void service.leaveRoom({ skipBackendReport: true }).then(() => service.dispose());
      } else {
        void service.dispose();
      }
    };
  }, []);

  const toggleMicrophone = useCallback(async () => {
    const service = serviceRef.current!;
    const before = service.getSnapshot().isMicrophoneEnabled;
    return service.setMicrophoneEnabled(!before);
  }, []);

  const setMicrophoneEnabled = useCallback(async (next: boolean) => {
    return serviceRef.current!.setMicrophoneEnabled(next);
  }, []);

  const selectAudioOutput = useCallback(async (route: VoiceAudioOutputRoute) => {
    return serviceRef.current!.selectAudioOutput(route);
  }, []);

  const cycleAudioOutput = useCallback(async () => {
    const service = serviceRef.current!;
    const snap = service.getSnapshot();
    const list: VoiceAudioOutputRoute[] =
      snap.availableAudioOutputs.length > 0 ? snap.availableAudioOutputs : ['speaker'];
    const idx = list.indexOf(snap.audioOutput);
    const nextRoute = list[(idx + 1) % list.length] ?? 'speaker';
    await service.selectAudioOutput(nextRoute);
  }, []);

  const openAudioRoutePicker = useCallback(async () => {
    await serviceRef.current!.openAudioRoutePicker();
  }, []);

  const openPermissionSettings = useCallback(async () => {
    await serviceRef.current!.openPermissionSettings();
  }, []);

  const retryConnect = useCallback(async () => {
    if (!roomId) return;
    await serviceRef.current!.reconnectRoom(roomId);
  }, [roomId]);

  const leaveVoiceRoom = useCallback(async () => {
    manualLeaveReportedRef.current = true;
    setMinimizedVoiceRoom(null);
    if (!isIsolatedTestInstanceRef.current) {
      await leaveSharedVoiceSession({ skipBackendReport: false });
      return;
    }
    await serviceRef.current!.leaveRoom({ skipBackendReport: false });
  }, []);

  const syncServerRole = useCallback(async (role: RoomRole | VoiceSessionRole | null) => {
    await serviceRef.current!.syncServerRole(role ? mapSessionRoleToRoomRole(role) : null);
  }, []);

  const requestMicrophoneAccess = useCallback(async () => {
    return serviceRef.current!.requestMicrophoneAccess();
  }, []);

  const markMinimized = useCallback((minimizedRoomId: string | null) => {
    setMinimizedVoiceRoom(minimizedRoomId);
  }, []);

  const localParticipant = useMemo(
    () => snapshot.participants.find((p) => p.isLocal) ?? null,
    [snapshot.participants],
  );

  return useMemo(
    () => ({
      ...snapshot,
      localParticipant,
      toggleMicrophone,
      setMicrophoneEnabled,
      selectAudioOutput,
      cycleAudioOutput,
      openAudioRoutePicker,
      openPermissionSettings,
      retryConnect,
      leaveVoiceRoom,
      syncServerRole,
      requestMicrophoneAccess,
      markMinimized,
    }),
    [
      snapshot,
      localParticipant,
      toggleMicrophone,
      setMicrophoneEnabled,
      selectAudioOutput,
      cycleAudioOutput,
      openAudioRoutePicker,
      openPermissionSettings,
      retryConnect,
      leaveVoiceRoom,
      syncServerRole,
      requestMicrophoneAccess,
      markMinimized,
    ],
  );
}
