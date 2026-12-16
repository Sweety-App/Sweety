import { PermissionsAndroid, Platform } from 'react-native';
import {
  AndroidAudioTypePresets,
  AudioSession,
  audioDeviceModuleEvents,
} from '@livekit/react-native';
import type {
  VoiceAudioOutputRoute,
  VoiceAudioSessionAdapter,
  VoicePermissionState,
} from './voice.types';

const KNOWN_OUTPUTS = new Set<VoiceAudioOutputRoute>([
  'bluetooth',
  'headset',
  'speaker',
  'earpiece',
]);

function normalizeOutputs(raw: string[]): VoiceAudioOutputRoute[] {
  const filtered = raw.filter((item): item is VoiceAudioOutputRoute =>
    KNOWN_OUTPUTS.has(item as VoiceAudioOutputRoute),
  );
  return filtered.length > 0 ? filtered : ['speaker'];
}

async function queryMicrophonePermissionStatus(): Promise<VoicePermissionState> {
  if (Platform.OS !== 'android') {
    return 'granted';
  }
  const hasPermission = await PermissionsAndroid.check(
    PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
  );
  return hasPermission ? 'granted' : 'unknown';
}

async function requestMicrophonePermissionsAndroid(): Promise<VoicePermissionState> {
  if (Platform.OS !== 'android') {
    return 'granted';
  }

  const alreadyGranted = await PermissionsAndroid.check(
    PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
  );
  if (!alreadyGranted) {
    const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO, {
      title: 'Microphone access required',
      message: 'Cadence uses your microphone only when speaking on stage in voice rooms.',
      buttonPositive: 'Allow microphone',
      buttonNegative: 'Stay listener',
    });

    if (result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
      return 'blocked';
    }
    if (result !== PermissionsAndroid.RESULTS.GRANTED) {
      return 'denied';
    }
  }

  // Request Bluetooth headset routing permission silently/opportunistically on Android 12+ (API 31+)
  if (typeof Platform.Version === 'number' && Platform.Version >= 31) {
    const btPerm = PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT;
    if (btPerm) {
      await PermissionsAndroid.request(btPerm).catch(() => undefined);
    }
  }

  return 'granted';
}

/**
 * Configures LiveKit native audio management for voice communication:
 * communication mode, hardware/software AEC, audio focus duck/pause on phone calls,
 * and automatic Bluetooth -> wired headset -> speaker -> earpiece routing priority.
 */
export function createLiveKitAudioSessionAdapter(): VoiceAudioSessionAdapter {
  let started = false;

  return {
    async configureAndStart(): Promise<VoiceAudioOutputRoute[]> {
      await AudioSession.configureAudio({
        android: {
          preferredOutputList: ['bluetooth', 'headset', 'speaker', 'earpiece'],
          audioTypeOptions: AndroidAudioTypePresets.communication,
        },
        ios: {
          defaultOutput: 'speaker',
        },
      });
      if (!started) {
        await AudioSession.startAudioSession();
        started = true;
      }
      const outputs = await AudioSession.getAudioOutputs().catch(() => ['speaker']);
      return normalizeOutputs(outputs);
    },

    async stop(): Promise<void> {
      if (!started) return;
      started = false;
      await AudioSession.stopAudioSession().catch(() => {});
    },

    async getAudioOutputs(): Promise<VoiceAudioOutputRoute[]> {
      const outputs = await AudioSession.getAudioOutputs().catch(() => ['speaker']);
      return normalizeOutputs(outputs);
    },

    async selectAudioOutput(route: VoiceAudioOutputRoute): Promise<void> {
      await AudioSession.selectAudioOutput(route);
    },

    ensureMicrophonePermission(): Promise<VoicePermissionState> {
      return requestMicrophonePermissionsAndroid();
    },

    checkMicrophonePermission(): Promise<VoicePermissionState> {
      return queryMicrophonePermissionStatus();
    },

    subscribeDeviceUpdates(listener: (outputs: VoiceAudioOutputRoute[]) => void): () => void {
      const handler = () => {
        void AudioSession.getAudioOutputs()
          .then((outputs) => listener(normalizeOutputs(outputs)))
          .catch(() => {});
      };
      audioDeviceModuleEvents.addDevicesUpdatedListener(handler);
      return () => {
        audioDeviceModuleEvents.removeDevicesUpdatedListener(handler);
      };
    },
  };
}
