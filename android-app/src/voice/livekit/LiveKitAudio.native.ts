import type * as LiveKitNative from '@livekit/react-native';
import { NativeEventEmitter, NativeModules, Platform } from 'react-native';
import type {
  VoiceAudioInterruptionEvent,
  VoiceAudioManager,
  VoiceAudioRoute,
  VoiceNetworkChangeEvent,
  VoiceNetworkTransport,
} from '../core/VoiceTypes';
import { logVoiceV2 } from '../utils/voiceLogger';
import { ensureLiveKitGlobals, hasNativeWebRtcModule } from './livekitRuntime.native';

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

const KNOWN_OUTPUTS = new Set<VoiceAudioRoute>(['bluetooth', 'headset', 'speaker', 'earpiece']);
const OUTPUT_PRIORITY: readonly VoiceAudioRoute[] = ['bluetooth', 'headset', 'speaker', 'earpiece'];

function getLiveKitNative(): LiveKitNativeModule | null {
  if (!hasNativeWebRtcModule()) return null;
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

function normalizeOutputs(raw: string[]): VoiceAudioRoute[] {
  const out = new Set<VoiceAudioRoute>();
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
    if (KNOWN_OUTPUTS.has(item as VoiceAudioRoute)) {
      out.add(item as VoiceAudioRoute);
    }
  }
  if (out.size === 0) out.add('speaker');
  return OUTPUT_PRIORITY.filter((route) => out.has(route));
}

function pickPreferredOutput(outputs: VoiceAudioRoute[]): VoiceAudioRoute {
  for (const candidate of OUTPUT_PRIORITY) {
    if (outputs.includes(candidate)) return candidate;
  }
  return 'speaker';
}

function toNativeRouteId(route: VoiceAudioRoute): string {
  if (Platform.OS === 'ios') {
    return route === 'speaker' ? 'force_speaker' : 'default';
  }
  return route;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface CreateLiveKitAudioManagerOptions {
  loadLiveKitModule?: () => LiveKitNativeModule | null;
}

export function createLiveKitAudioManager(
  options: CreateLiveKitAudioManagerOptions = {},
): VoiceAudioManager {
  const resolveLiveKit = options.loadLiveKitModule ?? getLiveKitNative;
  let started = false;
  let currentRoute: VoiceAudioRoute = 'speaker';
  let userSelectedRoute: VoiceAudioRoute | null = null;
  let lastObservedRoute: VoiceAudioRoute | 'unknown' | null = null;
  let hasReconciledInitialSpeaker = false;
  let monitorRefCount = 0;
  let sharedEmitter: NativeEventEmitter | null = null;

  const ensureMonitors = (): NativeEventEmitter | null => {
    const mod = getTweoVoiceNative();
    if (!mod) return null;
    if (monitorRefCount === 0) {
      void mod.startMonitors().catch(() => false);
    }
    monitorRefCount += 1;
    if (!sharedEmitter) {
      sharedEmitter = new NativeEventEmitter(
        mod as unknown as ConstructorParameters<typeof NativeEventEmitter>[0],
      );
    }
    return sharedEmitter;
  };

  const releaseMonitor = (): void => {
    monitorRefCount = Math.max(0, monitorRefCount - 1);
    if (monitorRefCount === 0) {
      sharedEmitter = null;
      void getTweoVoiceNative()?.stopMonitors().catch(() => false);
    }
  };

  const queryOutputs = async (): Promise<VoiceAudioRoute[]> => {
    const livekit = resolveLiveKit();
    if (!livekit) return ['speaker'];
    let raw = await livekit.AudioSession.getAudioOutputs().catch(() => [] as string[]);
    if (Platform.OS === 'android' && raw.length === 0) {
      await sleep(75);
      raw = await livekit.AudioSession.getAudioOutputs().catch(() => [] as string[]);
    }
    return normalizeOutputs(raw);
  };

  /**
   * AudioSwitchManager.start() posts AudioSwitch.start() asynchronously via Handler,
   * and Android's AudioDeviceCallback delivers available devices asynchronously.
   * Wait briefly so startup does not mistake a transient empty or earpiece-only list
   * for the full device set and lock AudioSwitch onto earpiece.
   */
  const waitForInitialAndroidOutputs = async (): Promise<VoiceAudioRoute[]> => {
    const livekit = resolveLiveKit();
    if (!livekit) return ['speaker'];
    let latest: VoiceAudioRoute[] = [];
    const maxAttempts = Platform.OS === 'android' ? 8 : 1;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const raw = await livekit.AudioSession.getAudioOutputs().catch(() => [] as string[]);
      latest = normalizeOutputs(raw);
      const hasPrimaryRoute =
        raw.includes('bluetooth') || raw.includes('headset') || raw.includes('speaker');
      if (Platform.OS !== 'android' || hasPrimaryRoute) {
        return latest;
      }
      if (attempt < maxAttempts - 1) {
        await sleep(60);
      }
    }
    return latest;
  };

  const emitRoutingDiagnostic = async (
    phase: string,
    preloadedOutputs?: VoiceAudioRoute[],
  ): Promise<VoiceAudioRoute> => {
    const outputs = preloadedOutputs ?? (await queryOutputs());
    const mod = getTweoVoiceNative();
    const diag = Platform.OS === 'android' && mod
      ? await mod.getRoutingDiagnostics().catch(() => null)
      : null;

    let observedRoute: VoiceAudioRoute | 'unknown' = currentRoute;
    const commRoute = diag?.communicationDeviceRoute;
    if (commRoute && KNOWN_OUTPUTS.has(commRoute as VoiceAudioRoute)) {
      observedRoute = commRoute as VoiceAudioRoute;
    } else if (Platform.OS === 'android' && diag) {
      if (diag.isBluetoothScoOn) {
        observedRoute = 'bluetooth';
      } else if (diag.isSpeakerphoneOn) {
        observedRoute = 'speaker';
      } else if (outputs.includes('earpiece')) {
        observedRoute = 'earpiece';
      }
    }

    logVoiceV2('info', 'audio_route_snapshot', {
      phase,
      selectedRoute: currentRoute,
      observedRoute,
      available: outputs,
      androidAudioMode: diag?.androidAudioMode ?? null,
      isSpeakerphoneOn: diag?.isSpeakerphoneOn ?? null,
      isBluetoothScoOn: diag?.isBluetoothScoOn ?? null,
      communicationDeviceType: diag?.communicationDeviceType ?? null,
      communicationDeviceRoute: diag?.communicationDeviceRoute ?? null,
      hasMicPermission: diag?.hasMicPermission ?? null,
    });

    if (observedRoute !== lastObservedRoute) {
      const previous = lastObservedRoute;
      lastObservedRoute = observedRoute;
      if (observedRoute === 'earpiece') {
        logVoiceV2('warn', 'audio_route_transition_to_earpiece', {
          phase,
          from: previous,
          to: 'earpiece',
          selectedRoute: currentRoute,
          available: outputs,
          androidAudioMode: diag?.androidAudioMode ?? null,
        });
      } else if (observedRoute === 'speaker') {
        logVoiceV2('info', 'audio_route_transition_to_speaker', {
          phase,
          from: previous,
          to: 'speaker',
          selectedRoute: currentRoute,
          available: outputs,
          androidAudioMode: diag?.androidAudioMode ?? null,
        });
      } else {
        logVoiceV2('info', 'audio_route_changed', {
          phase,
          from: previous,
          to: observedRoute,
          selectedRoute: currentRoute,
          available: outputs,
        });
      }
    }

    return observedRoute;
  };

  const readNativeDiagnostics = async () => {
    const mod = getTweoVoiceNative();
    if (Platform.OS !== 'android' || !mod) return null;
    return mod.getRoutingDiagnostics().catch(() => null);
  };

  const applyRouteAndVerify = async (
    requested: VoiceAudioRoute,
    preloaded?: VoiceAudioRoute[],
  ): Promise<VoiceAudioRoute> => {
    const livekit = resolveLiveKit();
    if (!livekit) return 'speaker';
    const available = preloaded ?? (await queryOutputs());
    const target = available.includes(requested) ? requested : pickPreferredOutput(available);

    await livekit.AudioSession.selectAudioOutput(toNativeRouteId(target)).catch(() => { });
    currentRoute = target;

    if (Platform.OS === 'android') {
      // AudioSwitchManager posts selectDevice onto MainLooper Handler; wait briefly for it to commit.
      for (let i = 0; i < 4; i += 1) {
        await sleep(45);
        const diag = await readNativeDiagnostics();
        const reported = diag?.communicationDeviceRoute as VoiceAudioRoute | undefined;
        const speakerAgreed =
          target === 'speaker' ? Boolean(diag?.isSpeakerphoneOn) || reported === 'speaker' : true;
        if ((reported && reported === target && speakerAgreed) || i === 3) {
          if (reported && KNOWN_OUTPUTS.has(reported) && available.includes(reported)) {
            currentRoute = reported;
          }
          break;
        }
      }
    }

    logVoiceV2('info', 'audio_route_selected', { requested, applied: currentRoute, available });
    await emitRoutingDiagnostic('select_output', available);
    return currentRoute;
  };

  return {
    async configureAndStart(): Promise<VoiceAudioRoute[]> {
      const livekit = resolveLiveKit();
      if (!livekit) {
        throw new Error(
          'WebRTC native module not found. Live voice audio requires an Android development build (npx expo run:android), not Expo Go.',
        );
      }

      if (!started) {
        userSelectedRoute = null;
        lastObservedRoute = null;
        hasReconciledInitialSpeaker = false;
        const { AndroidAudioTypePresets, AudioSession } = livekit;
        const androidConfig = {
          preferredOutputList: ['bluetooth', 'headset', 'speaker', 'earpiece'] as (
            | 'bluetooth'
            | 'headset'
            | 'speaker'
            | 'earpiece'
          )[],
          audioTypeOptions: AndroidAudioTypePresets.communication,
        };
        logVoiceV2('info', 'android_audio_session_config', {
          platform: Platform.OS,
          preferredOutputList: androidConfig.preferredOutputList,
          audioTypeOptions: androidConfig.audioTypeOptions,
        });
        await AudioSession.configureAudio({
          android: androidConfig,
          ios: {
            defaultOutput: 'speaker',
          },
        });
        await AudioSession.setDefaultRemoteAudioTrackVolume(1.0).catch(() => { });
        await AudioSession.startAudioSession();
        started = true;
      }

      const outputs = await waitForInitialAndroidOutputs();
      const preferred = pickPreferredOutput(outputs);
      if (Platform.OS !== 'android' || preferred !== 'earpiece') {
        currentRoute = preferred;
      } else {
        // Never lock AudioSwitch to earpiece before Android finishes enumerating speakerphone.
        currentRoute = 'speaker';
      }

      const diagAfterStart = await readNativeDiagnostics();
      logVoiceV2('info', 'audio_session_started', {
        outputs,
        selected: currentRoute,
        androidAudioMode: diagAfterStart?.androidAudioMode ?? null,
        isSpeakerphoneOn: diagAfterStart?.isSpeakerphoneOn ?? null,
        communicationDeviceRoute: diagAfterStart?.communicationDeviceRoute ?? null,
      });

      if (Platform.OS !== 'android' || preferred !== 'earpiece') {
        await applyRouteAndVerify(preferred, outputs);
        hasReconciledInitialSpeaker = preferred === 'speaker';
      } else {
        logVoiceV2('warn', 'android_startup_only_earpiece_enumerated_deferring_route', {
          outputs,
          selectedRoute: currentRoute,
        });
        await emitRoutingDiagnostic('startup_deferred', outputs);
      }

      return outputs;
    },

    async logRoutingState(phase: string): Promise<VoiceAudioRoute> {
      const outputs = await queryOutputs();
      if (
        Platform.OS === 'android' &&
        !userSelectedRoute &&
        !hasReconciledInitialSpeaker &&
        outputs.includes('speaker') &&
        !outputs.includes('bluetooth') &&
        !outputs.includes('headset')
      ) {
        const diag = await readNativeDiagnostics();
        if (diag?.communicationDeviceRoute === 'earpiece' || !diag?.isSpeakerphoneOn) {
          hasReconciledInitialSpeaker = true;
          await applyRouteAndVerify('speaker', outputs);
          return currentRoute;
        }
      }
      return emitRoutingDiagnostic(phase, outputs);
    },

    async stop(): Promise<void> {
      userSelectedRoute = null;
      lastObservedRoute = null;
      hasReconciledInitialSpeaker = false;
      await getTweoVoiceNative()?.stopForegroundSession().catch(() => false);
      if (!started) return;
      started = false;
      const livekit = resolveLiveKit();
      if (!livekit) return;
      await livekit.AudioSession.stopAudioSession().catch(() => { });
      logVoiceV2('info', 'audio_session_stopped');
    },

    async getAudioOutputs(): Promise<VoiceAudioRoute[]> {
      return queryOutputs();
    },

    async selectAudioOutput(route: VoiceAudioRoute): Promise<VoiceAudioRoute> {
      userSelectedRoute = route;
      return applyRouteAndVerify(route);
    },

    async getSelectedAudioOutput(): Promise<VoiceAudioRoute> {
      const outputs = await queryOutputs();
      const preferred = pickPreferredOutput(outputs);
      if (!outputs.includes(currentRoute) && (preferred !== 'earpiece' || userSelectedRoute === 'earpiece')) {
        currentRoute = preferred;
      }
      return currentRoute;
    },

    async openAudioRoutePicker(): Promise<void> {
      const livekit = resolveLiveKit();
      if (Platform.OS === 'ios' && livekit?.AudioSession?.showAudioRoutePicker) {
        await livekit.AudioSession.showAudioRoutePicker().catch(() => { });
      }
    },

    async startForegroundSession(title: string, subtitle?: string): Promise<boolean> {
      const mod = getTweoVoiceNative();
      if (!mod) return false;
      return mod
        .startForegroundSession(title, subtitle ?? 'Live voice connection active')
        .catch(() => false);
    },

    async stopForegroundSession(): Promise<void> {
      await getTweoVoiceNative()?.stopForegroundSession().catch(() => false);
    },

    subscribeDeviceUpdates(listener: (outputs: VoiceAudioRoute[]) => void): () => void {
      const livekit = resolveLiveKit();
      const unsubs: Array<() => void> = [];

      if (Platform.OS === 'ios' && livekit?.audioDeviceModuleEvents) {
        const handler = () => {
          void queryOutputs()
            .then(listener)
            .catch(() => { });
        };
        livekit.audioDeviceModuleEvents.addDevicesUpdatedListener(handler);
        unsubs.push(() => livekit.audioDeviceModuleEvents.removeDevicesUpdatedListener(handler));
      }

      const emitter = ensureMonitors();
      if (emitter) {
        const sub = emitter.addListener('TweoVoiceAudioDevicesChanged', () => {
          void queryOutputs()
            .then(async (outputs) => {
              if (Platform.OS === 'android' && !userSelectedRoute) {
                const preferred = pickPreferredOutput(outputs);
                if (preferred !== 'earpiece' && !hasReconciledInitialSpeaker && preferred === 'speaker') {
                  hasReconciledInitialSpeaker = true;
                  await applyRouteAndVerify(preferred, outputs);
                } else {
                  await emitRoutingDiagnostic('device_changed_event', outputs);
                }
              } else {
                await emitRoutingDiagnostic('device_changed_event', outputs);
              }
              listener(outputs);
            })
            .catch(() => { });
        });
        unsubs.push(() => {
          sub.remove();
          releaseMonitor();
        });
      }

      return () => {
        for (const u of unsubs) u();
      };
    },

    subscribeNetworkChanges(listener: (evt: VoiceNetworkChangeEvent) => void): () => void {
      const emitter = ensureMonitors();
      if (!emitter) return () => { };
      const sub = emitter.addListener(
        'TweoVoiceNetworkChanged',
        (payload: { isConnected?: boolean; transport?: string } | undefined) => {
          const raw = payload?.transport ?? 'unknown';
          const transport: VoiceNetworkTransport =
            raw === 'wifi' ||
            raw === 'cellular' ||
            raw === 'ethernet' ||
            raw === 'other' ||
            raw === 'none'
              ? raw
              : 'unknown';
          listener({
            isConnected: Boolean(payload?.isConnected),
            transport,
          });
        },
      );
      return () => {
        sub.remove();
        releaseMonitor();
      };
    },

    subscribeInterruptions(listener: (evt: VoiceAudioInterruptionEvent) => void): () => void {
      const emitter = ensureMonitors();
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
        releaseMonitor();
      };
    },
  };
}
