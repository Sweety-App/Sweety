import type * as LiveKitNative from '@livekit/react-native';
import { Linking, NativeEventEmitter, NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { logVoice } from '@/services/diagnostics';
import { ensureLiveKitGlobals, hasNativeWebRtcModule } from './livekitGlobals';
import type {
  VoiceAudioInterruptionEvent,
  VoiceAudioOutputRoute,
  VoiceAudioSessionAdapter,
  VoiceNetworkChangeEvent,
  VoiceNetworkTransport,
  VoicePermissionState,
} from './voice.types';

type LiveKitNativeModule = typeof LiveKitNative;

interface TweoVoiceAudioNativeModule {
  startForegroundSession(title: string, subtitle: string): Promise<boolean>;
  stopForegroundSession(): Promise<boolean>;
  startMonitors(): Promise<boolean>;
  stopMonitors(): Promise<boolean>;
  getRoutingDiagnostics(): Promise<{
    hasMicPermission?: boolean;
    androidAudioMode?: number;
    isSpeakerphoneOn?: boolean;
    isBluetoothScoOn?: boolean;
    isMicrophoneMute?: boolean;
    communicationDeviceType?: number;
    communicationDeviceRoute?: string;
  }>;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

const KNOWN_OUTPUTS = new Set<VoiceAudioOutputRoute>([
  'bluetooth',
  'headset',
  'speaker',
  'earpiece',
]);

const OUTPUT_PRIORITY: readonly VoiceAudioOutputRoute[] = [
  'bluetooth',
  'headset',
  'speaker',
  'earpiece',
];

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

function getTweoVoiceNative(): TweoVoiceAudioNativeModule | null {
  const mod = NativeModules?.TweoVoiceAudioModule as TweoVoiceAudioNativeModule | undefined;
  return mod && typeof mod.startMonitors === 'function' ? mod : null;
}

function normalizeOutputs(raw: string[]): VoiceAudioOutputRoute[] {
  const out = new Set<VoiceAudioOutputRoute>();
  for (const item of raw) {
    if (Platform.OS === 'ios') {
      if (item === 'force_speaker') {
        out.add('speaker');
        continue;
      }
      if (item === 'default') {
        out.add('earpiece');
        continue;
      }
    }
    if (KNOWN_OUTPUTS.has(item as VoiceAudioOutputRoute)) {
      out.add(item as VoiceAudioOutputRoute);
    }
  }
  if (out.size === 0) {
    out.add('speaker');
  }
  return OUTPUT_PRIORITY.filter((route) => out.has(route));
}

function pickPreferredOutput(outputs: VoiceAudioOutputRoute[]): VoiceAudioOutputRoute {
  for (const candidate of OUTPUT_PRIORITY) {
    if (outputs.includes(candidate)) return candidate;
  }
  return 'speaker';
}

function toNativeRouteId(route: VoiceAudioOutputRoute): string {
  if (Platform.OS === 'ios') {
    return route === 'speaker' ? 'force_speaker' : 'default';
  }
  return route;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function queryMicrophonePermissionStatus(): Promise<VoicePermissionState> {
  if (Platform.OS === 'android') {
    const hasPermission = await PermissionsAndroid.check(
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
    );
    return hasPermission ? 'granted' : 'unknown';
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
}

async function requestMicrophonePermissionsNative(): Promise<VoicePermissionState> {
  if (Platform.OS === 'android') {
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
        logVoice('warn', 'Microphone permission permanently blocked');
        return 'blocked';
      }
      if (result !== PermissionsAndroid.RESULTS.GRANTED) {
        logVoice('warn', 'Microphone permission denied');
        return 'denied';
      }
    }

    // Opportunistically request Android 12+ Bluetooth permission so BT headsets & SCO mic route cleanly.
    if (typeof Platform.Version === 'number' && Platform.Version >= 31) {
      const btPerm = PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT;
      if (btPerm) {
        await PermissionsAndroid.request(btPerm).catch(() => undefined);
      }
    }

    logVoice('info', 'Microphone permission granted');
    return 'granted';
  }

  if (Platform.OS === 'ios') {
    const lkWebrtc = NativeModules?.LKRNWebRTCModule as
      | { requestPermission?: (name: string) => Promise<boolean> }
      | undefined;
    if (lkWebrtc?.requestPermission) {
      const granted = await lkWebrtc.requestPermission('microphone').catch(() => false);
      logVoice(granted ? 'info' : 'warn', granted ? 'Microphone permission granted' : 'Microphone permission denied');
      return granted ? 'granted' : 'denied';
    }
  }

  return 'granted';
}

/**
 * Configures LiveKit native audio management lazily so non-voice screens still boot if native
 * WebRTC modules are absent (e.g. Expo Go), while dev/prod builds run full Android & iOS audio routing,
 * foreground services, network monitoring, and interruption recovery.
 */
export function createLiveKitAudioSessionAdapter(): VoiceAudioSessionAdapter {
  let started = false;
  let currentSelectedRoute: VoiceAudioOutputRoute = 'speaker';
  let monitorRefCount = 0;

  const ensureNativeMonitorsStarted = (): NativeEventEmitter | null => {
    const tweoMod = getTweoVoiceNative();
    if (!tweoMod) return null;
    if (monitorRefCount === 0) {
      void tweoMod.startMonitors().catch(() => false);
    }
    monitorRefCount += 1;
    return new NativeEventEmitter(tweoMod as unknown as ConstructorParameters<typeof NativeEventEmitter>[0]);
  };

  const releaseNativeMonitorRef = (): void => {
    monitorRefCount = Math.max(0, monitorRefCount - 1);
    if (monitorRefCount === 0) {
      const tweoMod = getTweoVoiceNative();
      void tweoMod?.stopMonitors().catch(() => false);
    }
  };

  const queryNormalizedOutputs = async (): Promise<VoiceAudioOutputRoute[]> => {
    const livekit = getLiveKitNative();
    if (!livekit) return ['speaker'];
    let raw = await livekit.AudioSession.getAudioOutputs().catch(() => [] as string[]);
    // Android AudioSwitchManager posts start() asynchronously onto MainLooper; yield briefly if empty.
    if (Platform.OS === 'android' && raw.length === 0) {
      await sleep(75);
      raw = await livekit.AudioSession.getAudioOutputs().catch(() => [] as string[]);
    }
    return normalizeOutputs(raw);
  };

  const selectVerifiedOutput = async (
    requested: VoiceAudioOutputRoute,
  ): Promise<VoiceAudioOutputRoute> => {
    const livekit = getLiveKitNative();
    if (!livekit) return 'speaker';
    const available = await queryNormalizedOutputs();
    const target = available.includes(requested)
      ? requested
      : pickPreferredOutput(available);

    await livekit.AudioSession.selectAudioOutput(toNativeRouteId(target)).catch(() => { });
    currentSelectedRoute = target;

    const tweoMod = getTweoVoiceNative();
    if (Platform.OS === 'android' && tweoMod) {
      const diag = await tweoMod.getRoutingDiagnostics().catch(() => null);
      if (diag?.communicationDeviceRoute && KNOWN_OUTPUTS.has(diag.communicationDeviceRoute as VoiceAudioOutputRoute)) {
        const verified = diag.communicationDeviceRoute as VoiceAudioOutputRoute;
        if (available.includes(verified)) {
          currentSelectedRoute = verified;
        }
      }
      logVoice('info', 'Audio route changed', {
        requested,
        applied: target,
        verifiedRoute: currentSelectedRoute,
        available,
        diag,
      });
    } else {
      logVoice('info', 'Audio route changed', { requested, applied: target, available });
    }
    return currentSelectedRoute;
  };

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
      await AudioSession.setDefaultRemoteAudioTrackVolume(1.0).catch(() => { });

      if (!started) {
        await AudioSession.startAudioSession();
        started = true;
      }

      const outputs = await queryNormalizedOutputs();
      const initialRoute = pickPreferredOutput(outputs);
      await selectVerifiedOutput(initialRoute);
      logVoice('info', 'Audio session configured', {
        outputs,
        selectedRoute: currentSelectedRoute,
        platform: Platform.OS,
      });
      return outputs;
    },

    async stop(): Promise<void> {
      const tweoMod = getTweoVoiceNative();
      await tweoMod?.stopForegroundSession().catch(() => false);
      if (!started) return;
      started = false;
      const livekit = getLiveKitNative();
      if (!livekit) return;
      await livekit.AudioSession.stopAudioSession().catch(() => { });
    },

    async getAudioOutputs(): Promise<VoiceAudioOutputRoute[]> {
      return queryNormalizedOutputs();
    },

    async selectAudioOutput(route: VoiceAudioOutputRoute): Promise<VoiceAudioOutputRoute> {
      return selectVerifiedOutput(route);
    },

    async getSelectedAudioOutput(): Promise<VoiceAudioOutputRoute> {
      const outputs = await queryNormalizedOutputs();
      if (!outputs.includes(currentSelectedRoute)) {
        currentSelectedRoute = pickPreferredOutput(outputs);
      }
      return currentSelectedRoute;
    },

    async openAudioRoutePicker(): Promise<void> {
      const livekit = getLiveKitNative();
      if (Platform.OS === 'ios' && livekit?.AudioSession?.showAudioRoutePicker) {
        await livekit.AudioSession.showAudioRoutePicker().catch(() => { });
      }
    },

    async openPermissionSettings(): Promise<void> {
      await Linking.openSettings().catch(() => { });
    },

    ensureMicrophonePermission(): Promise<VoicePermissionState> {
      return requestMicrophonePermissionsNative();
    },

    checkMicrophonePermission(): Promise<VoicePermissionState> {
      return queryMicrophonePermissionStatus();
    },

    async startForegroundSession(title: string, subtitle?: string): Promise<boolean> {
      const tweoMod = getTweoVoiceNative();
      if (!tweoMod) return false;
      return tweoMod.startForegroundSession(title, subtitle ?? 'Live voice connection active').catch(() => false);
    },

    async stopForegroundSession(): Promise<void> {
      const tweoMod = getTweoVoiceNative();
      await tweoMod?.stopForegroundSession().catch(() => false);
    },

    subscribeDeviceUpdates(listener: (outputs: VoiceAudioOutputRoute[]) => void): () => void {
      const livekit = getLiveKitNative();
      const unsubs: Array<() => void> = [];

      // iOS device updates via LiveKit WebRTC AudioDeviceModule
      if (Platform.OS === 'ios' && livekit?.audioDeviceModuleEvents) {
        const handler = () => {
          void queryNormalizedOutputs()
            .then((outputs) => listener(outputs))
            .catch(() => { });
        };
        livekit.audioDeviceModuleEvents.addDevicesUpdatedListener(handler);
        unsubs.push(() => {
          livekit.audioDeviceModuleEvents.removeDevicesUpdatedListener(handler);
        });
      }

      // Android native AudioDeviceCallback + BECOMING_NOISY monitor
      const emitter = ensureNativeMonitorsStarted();
      if (emitter) {
        const sub = emitter.addListener('TweoVoiceAudioDevicesChanged', () => {
          void queryNormalizedOutputs()
            .then((outputs) => listener(outputs))
            .catch(() => { });
        });
        unsubs.push(() => {
          sub.remove();
          releaseNativeMonitorRef();
        });
      }

      return () => {
        for (const u of unsubs) u();
      };
    },

    subscribeNetworkChanges(listener: (event: VoiceNetworkChangeEvent) => void): () => void {
      const emitter = ensureNativeMonitorsStarted();
      if (!emitter) return () => { };
      const sub = emitter.addListener(
        'TweoVoiceNetworkChanged',
        (payload: { isConnected?: boolean; transport?: string } | undefined) => {
          const transportRaw = payload?.transport ?? 'unknown';
          const transport: VoiceNetworkTransport =
            transportRaw === 'wifi' ||
            transportRaw === 'cellular' ||
            transportRaw === 'ethernet' ||
            transportRaw === 'other' ||
            transportRaw === 'none'
              ? transportRaw
              : 'unknown';
          listener({
            isConnected: Boolean(payload?.isConnected),
            transport,
          });
        },
      );
      return () => {
        sub.remove();
        releaseNativeMonitorRef();
      };
    },

    subscribeInterruptions(listener: (event: VoiceAudioInterruptionEvent) => void): () => void {
      const emitter = ensureNativeMonitorsStarted();
      if (!emitter) return () => { };
      const sub = emitter.addListener(
        'TweoVoiceAudioInterruption',
        (payload: { phase?: string; reason?: string } | undefined) => {
          const phase =
            payload?.phase === 'began' || payload?.phase === 'ended' || payload?.phase === 'noisy'
              ? payload.phase
              : 'ended';
          listener({
            phase,
            reason: payload?.reason ?? 'system_interruption',
          });
        },
      );
      return () => {
        sub.remove();
        releaseNativeMonitorRef();
      };
    },
  };
}
