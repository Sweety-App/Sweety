import type * as LiveKitNative from '@livekit/react-native';
import { PermissionsAndroid, Platform } from 'react-native';
import { ensureLiveKitGlobals, hasNativeWebRtcModule } from './livekitGlobals';
import type {
  VoiceAudioOutputRoute,
  VoiceAudioSessionAdapter,
  VoicePermissionState,
} from './voice.types';

type LiveKitNativeModule = typeof LiveKitNative;

const KNOWN_OUTPUTS = new Set<VoiceAudioOutputRoute>([
  'bluetooth',
  'headset',
  'speaker',
  'earpiece',
]);

function getLiveKitNative(): LiveKitNativeModule | null {
  if (!hasNativeWebRtcModule()) {
    return null;
  }
  try {
    ensureLiveKitGlobals();
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('@livekit/react-native') as LiveKitNativeModule;
  } catch {
    return null;
  }
}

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
      message: 'Tweo uses your microphone only when speaking on stage in voice rooms.',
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
 * Configures LiveKit native audio management lazily so non-voice screens still boot if native
 * WebRTC modules are absent (e.g. Expo Go), while dev/prod builds run full Android audio routing.
 */
export function createLiveKitAudioSessionAdapter(): VoiceAudioSessionAdapter {
  let started = false;

  return {
    async configureAndStart(): Promise<VoiceAudioOutputRoute[]> {
      const livekit = getLiveKitNative();
      if (!livekit) {
        throw new Error(
          'WebRTC native module not found. Live voice audio requires an Android development build (npx expo run:android), not Expo Go.',
        );
      }

      const { AndroidAudioTypePresets, AudioSession } = livekit;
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
      const livekit = getLiveKitNative();
      if (!livekit) return;
      await livekit.AudioSession.stopAudioSession().catch(() => { });
    },

    async getAudioOutputs(): Promise<VoiceAudioOutputRoute[]> {
      const livekit = getLiveKitNative();
      if (!livekit) return ['speaker'];
      const outputs = await livekit.AudioSession.getAudioOutputs().catch(() => ['speaker']);
      return normalizeOutputs(outputs);
    },

    async selectAudioOutput(route: VoiceAudioOutputRoute): Promise<void> {
      const livekit = getLiveKitNative();
      if (!livekit) return;
      await livekit.AudioSession.selectAudioOutput(route);
    },

    ensureMicrophonePermission(): Promise<VoicePermissionState> {
      return requestMicrophonePermissionsAndroid();
    },

    checkMicrophonePermission(): Promise<VoicePermissionState> {
      return queryMicrophonePermissionStatus();
    },

    subscribeDeviceUpdates(listener: (outputs: VoiceAudioOutputRoute[]) => void): () => void {
      const livekit = getLiveKitNative();
      if (!livekit) {
        return () => { };
      }
      const { AudioSession, audioDeviceModuleEvents } = livekit;
      const handler = () => {
        void AudioSession.getAudioOutputs()
          .then((outputs) => listener(normalizeOutputs(outputs)))
          .catch(() => { });
      };
      audioDeviceModuleEvents.addDevicesUpdatedListener(handler);
      return () => {
        audioDeviceModuleEvents.removeDevicesUpdatedListener(handler);
      };
    },
  };
}
