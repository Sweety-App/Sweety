import type { VoiceAudioManager, VoiceAudioRoute } from '../core/VoiceTypes';

export function createLiveKitAudioManager(): VoiceAudioManager {
  let currentRoute: VoiceAudioRoute = 'speaker';

  return {
    async configureAndStart(): Promise<VoiceAudioRoute[]> {
      return ['speaker'];
    },
    async stop(): Promise<void> { },
    async getAudioOutputs(): Promise<VoiceAudioRoute[]> {
      return ['speaker'];
    },
    async selectAudioOutput(route: VoiceAudioRoute): Promise<VoiceAudioRoute> {
      currentRoute = route;
      return currentRoute;
    },
    async getSelectedAudioOutput(): Promise<VoiceAudioRoute> {
      return currentRoute;
    },
    async openAudioRoutePicker(): Promise<void> { },
    async startForegroundSession(): Promise<boolean> {
      return false;
    },
    async stopForegroundSession(): Promise<void> { },
    subscribeDeviceUpdates(): () => void {
      return () => { };
    },
    subscribeNetworkChanges(): () => void {
      return () => { };
    },
    subscribeInterruptions(): () => void {
      return () => { };
    },
  };
}
