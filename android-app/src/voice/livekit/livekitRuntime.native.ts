import type * as LiveKitNative from '@livekit/react-native';
import type * as LiveKitClient from 'livekit-client';
import { NativeModules, Platform } from 'react-native';
import type { LiveKitRoomHandle } from '../core/VoiceTypes';
import { logVoiceV2 } from '../utils/voiceLogger';

export { LIVEKIT_EVENTS } from './livekitEvents';

let globalsRegistered = false;

/**
 * Checks whether `@livekit/react-native-webrtc`'s native `LKRNWebRTCModule` is linked in this binary.
 * Returns `false` in Expo Go or binaries without native WebRTC so app startup never crashes.
 */
export function hasNativeWebRtcModule(): boolean {
  return Boolean(NativeModules?.LKRNWebRTCModule);
}

/**
 * Lazily registers LiveKit/WebRTC globals once when native bindings are present.
 */
export function ensureLiveKitGlobals(): boolean {
  if (globalsRegistered) {
    return true;
  }
  if (!hasNativeWebRtcModule()) {
    logVoiceV2('warn', 'livekit_native_webrtc_missing');
    return false;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const livekit = require('@livekit/react-native') as typeof LiveKitNative;
    const autoConfigureAudioSession = true;
    logVoiceV2('info', 'livekit_audio_session_globals_config', {
      platform: Platform.OS,
      autoConfigureAudioSession,
      androidAutoConfigSupportedInRegisterGlobals: false,
    });
    livekit.registerGlobals({ autoConfigureAudioSession });
    globalsRegistered = true;
    logVoiceV2('info', 'livekit_globals_registered', { autoConfigureAudioSession, platform: Platform.OS });
    return true;
  } catch (error) {
    logVoiceV2('error', 'livekit_globals_registration_failed', {
      message: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

export function isLiveKitGlobalsRegistered(): boolean {
  return globalsRegistered;
}

export function createLiveKitRoom(): LiveKitRoomHandle {
  if (!ensureLiveKitGlobals()) {
    throw new Error(
      'WebRTC native module not found. Live voice rooms require an Android development build (npx expo run:android), not Expo Go.',
    );
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Room } = require('livekit-client') as typeof LiveKitClient;
  const room = new Room({
    adaptiveStream: false,
    dynacast: false,
    stopLocalTrackOnUnpublish: true,
    disconnectOnPageLeave: false,
    singlePeerConnection: true,
    audioCaptureDefaults: {
      deviceId: { ideal: 'default' },
      channelCount: 1,
      autoGainControl: true,
      echoCancellation: true,
      noiseSuppression: true,
      voiceIsolation: true,
    },
    publishDefaults: {
      audioPreset: {
        maxBitrate: 28_000,
        priority: 'high',
      },
      dtx: true,
      red: true,
      forceStereo: false,
      stopMicTrackOnMute: false,
    },
  });
  return room as unknown as LiveKitRoomHandle;
}
