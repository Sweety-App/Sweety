import { registerGlobals } from '@livekit/react-native';

let registered = false;

/**
 * Registers WebRTC and LiveKit runtime globals exactly once during native app initialization.
 */
export function ensureLiveKitGlobals(): boolean {
  if (registered) {
    return true;
  }
  registerGlobals({ autoConfigureAudioSession: true });
  registered = true;
  return true;
}

export function isLiveKitGlobalsRegistered(): boolean {
  return registered;
}
