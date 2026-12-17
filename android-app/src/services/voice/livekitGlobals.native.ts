import type * as LiveKitNative from '@livekit/react-native';
import { NativeModules } from 'react-native';

let registered = false;

/**
 * Checks whether `@livekit/react-native-webrtc`'s native `LKRNWebRTCModule` is linked in this binary.
 * Returns `false` in Expo Go or binaries built without native WebRTC so app startup stays safe.
 */
export function hasNativeWebRtcModule(): boolean {
  return Boolean(NativeModules?.LKRNWebRTCModule);
}

/**
 * Registers WebRTC and LiveKit runtime globals lazily once native WebRTC bindings are present.
 */
export function ensureLiveKitGlobals(): boolean {
  if (registered) {
    return true;
  }
  if (!hasNativeWebRtcModule()) {
    return false;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const livekit = require('@livekit/react-native') as typeof LiveKitNative;
    livekit.registerGlobals({ autoConfigureAudioSession: true });
    registered = true;
    return true;
  } catch {
    return false;
  }
}

export function isLiveKitGlobalsRegistered(): boolean {
  return registered;
}
