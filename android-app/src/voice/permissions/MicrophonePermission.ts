import type { VoiceMicPermission, VoicePermissionManager } from '../core/VoiceTypes';

export function createMicrophonePermissionManager(): VoicePermissionManager {
  return {
    async check(): Promise<VoiceMicPermission> {
      if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
        try {
          const status = await navigator.permissions.query({
            name: 'microphone' as PermissionName,
          });
          if (status.state === 'granted') return 'granted';
          if (status.state === 'denied') return 'denied';
        } catch {
          // Ignore unsupported Permissions API
        }
      }
      return 'unknown';
    },

    async request(): Promise<VoiceMicPermission> {
      if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          for (const track of stream.getTracks()) {
            track.stop();
          }
          return 'granted';
        } catch {
          return 'denied';
        }
      }
      return 'granted';
    },

    async openSettings(): Promise<void> { },
  };
}
