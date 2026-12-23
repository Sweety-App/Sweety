import { useCallback, useEffect, useState } from 'react';
import { getActiveSharedVoiceService } from '@/services/voice/VoiceSessionManager';
import type { VoiceAudioOutputRoute, VoiceRoomSnapshot } from '@/services/voice/voice.types';

export interface UseAudioDevicesResult {
  audioOutput: VoiceAudioOutputRoute;
  availableAudioOutputs: VoiceAudioOutputRoute[];
  selectAudioOutput: (route: VoiceAudioOutputRoute) => Promise<VoiceAudioOutputRoute>;
  cycleAudioOutput: () => Promise<VoiceAudioOutputRoute>;
  openAudioRoutePicker: () => Promise<void>;
}

/**
 * Isolated hook exposing verified audio output routing (`bluetooth`, `headset`, `speaker`, `earpiece`)
 * and automatic fallback state from the active voice service.
 */
export function useAudioDevices(): UseAudioDevicesResult {
  const [state, setState] = useState<{
    audioOutput: VoiceAudioOutputRoute;
    availableAudioOutputs: VoiceAudioOutputRoute[];
  }>(() => {
    const svc = getActiveSharedVoiceService();
    const snap = svc?.getSnapshot();
    return {
      audioOutput: snap?.audioOutput ?? 'speaker',
      availableAudioOutputs: snap?.availableAudioOutputs ?? ['speaker'],
    };
  });

  useEffect(() => {
    const svc = getActiveSharedVoiceService();
    if (!svc) return;
    return svc.subscribe((snap: VoiceRoomSnapshot) => {
      setState((prev) => {
        if (
          prev.audioOutput === snap.audioOutput &&
          prev.availableAudioOutputs.join(',') === snap.availableAudioOutputs.join(',')
        ) {
          return prev;
        }
        return {
          audioOutput: snap.audioOutput,
          availableAudioOutputs: snap.availableAudioOutputs,
        };
      });
    });
  }, []);

  const selectAudioOutput = useCallback(async (route: VoiceAudioOutputRoute) => {
    const svc = getActiveSharedVoiceService();
    if (!svc) return 'speaker';
    return svc.selectAudioOutput(route);
  }, []);

  const cycleAudioOutput = useCallback(async () => {
    const svc = getActiveSharedVoiceService();
    if (!svc) return 'speaker';
    const snap = svc.getSnapshot();
    const outputs = snap.availableAudioOutputs.length > 0 ? snap.availableAudioOutputs : ['speaker' as const];
    const idx = outputs.indexOf(snap.audioOutput);
    const nextRoute = outputs[(idx + 1) % outputs.length] ?? 'speaker';
    return svc.selectAudioOutput(nextRoute);
  }, []);

  const openAudioRoutePicker = useCallback(async () => {
    const svc = getActiveSharedVoiceService();
    await svc?.openAudioRoutePicker();
  }, []);

  return {
    audioOutput: state.audioOutput,
    availableAudioOutputs: state.availableAudioOutputs,
    selectAudioOutput,
    cycleAudioOutput,
    openAudioRoutePicker,
  };
}
