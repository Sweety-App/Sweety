import { Linking, NativeModules, PermissionsAndroid, Platform } from 'react-native';
import type { VoiceMicPermission, VoicePermissionManager } from '../core/VoiceTypes';
import { logVoiceV2 } from '../utils/voiceLogger';

export function createMicrophonePermissionManager(): VoicePermissionManager {
  return {
    async check(): Promise<VoiceMicPermission> {
      if (Platform.OS === 'android') {
        const granted = await PermissionsAndroid.check(
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        ).catch(() => false);
        return granted ? 'granted' : 'unknown';
      }

      if (Platform.OS === 'ios') {
        const lkWebrtc = NativeModules?.LKRNWebRTCModule as
          | { checkPermission?: (name: string) => Promise<string> }
          | undefined;
        if (lkWebrtc?.checkPermission) {
          const status = await lkWebrtc.checkPermission('microphone').catch(() => 'prompt');
          if (status === 'granted') return 'granted';
          if (status === 'denied') return 'denied';
        }
      }

      return 'unknown';
    },

    async request(): Promise<VoiceMicPermission> {
      if (Platform.OS === 'android') {
        const alreadyGranted = await PermissionsAndroid.check(
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        ).catch(() => false);

        if (!alreadyGranted) {
          const result = await PermissionsAndroid.request(
            PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
            {
              title: 'Microphone access required',
              message: 'Tweo uses your microphone only when speaking on stage in voice rooms.',
              buttonPositive: 'Allow microphone',
              buttonNegative: 'Stay listener',
            },
          );

          if (result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
            logVoiceV2('warn', 'mic_permission_blocked');
            return 'blocked';
          }
          if (result !== PermissionsAndroid.RESULTS.GRANTED) {
            logVoiceV2('warn', 'mic_permission_denied');
            return 'denied';
          }
        }

        if (typeof Platform.Version === 'number' && Platform.Version >= 31) {
          const btPerm = PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT;
          if (btPerm) {
            const hasBt = await PermissionsAndroid.check(btPerm).catch(() => true);
            if (!hasBt) {
              await PermissionsAndroid.request(btPerm).catch(() => undefined);
            }
          }
        }

        logVoiceV2('info', 'mic_permission_granted');
        return 'granted';
      }

      if (Platform.OS === 'ios') {
        const lkWebrtc = NativeModules?.LKRNWebRTCModule as
          | { requestPermission?: (name: string) => Promise<boolean> }
          | undefined;
        if (lkWebrtc?.requestPermission) {
          const granted = await lkWebrtc.requestPermission('microphone').catch(() => false);
          logVoiceV2(
            granted ? 'info' : 'warn',
            granted ? 'mic_permission_granted' : 'mic_permission_denied',
          );
          return granted ? 'granted' : 'denied';
        }
      }

      return 'granted';
    },

    async openSettings(): Promise<void> {
      await Linking.openSettings().catch(() => { });
    },
  };
}
