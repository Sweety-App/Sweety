import type { VoiceAudioOutputRoute, VoiceAudioSessionAdapter, VoicePermissionState } from './voice.types';

/**
 * Non-native / Node test fallback for `AudioSession` and Android runtime microphone permissions.
 * Native iOS and Android builds resolve `LiveKitAudioSession.native.ts` via Metro.
 */
export function createLiveKitAudioSessionAdapter(): VoiceAudioSessionAdapter {
  return {
    async configureAndStart(): Promise<VoiceAudioOutputRoute[]> {
      return ['speaker'];
    },
    async stop(): Promise<void> {},
    async getAudioOutputs(): Promise<VoiceAudioOutputRoute[]> {
      return ['speaker'];
    },
    async selectAudioOutput(): Promise<void> {},
    async ensureMicrophonePermission(): Promise<VoicePermissionState> {
      return 'granted';
    },
    async checkMicrophonePermission(): Promise<VoicePermissionState> {
      return 'granted';
    },
    subscribeDeviceUpdates(): () => void {
      return () => {};
    },
  };
}
