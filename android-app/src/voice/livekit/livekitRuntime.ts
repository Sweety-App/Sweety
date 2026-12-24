import type { LiveKitRoomHandle } from '../core/VoiceTypes';

export { LIVEKIT_EVENTS } from './livekitEvents';

export function hasNativeWebRtcModule(): boolean {
  return false;
}

export function ensureLiveKitGlobals(): boolean {
  return false;
}

export function isLiveKitGlobalsRegistered(): boolean {
  return false;
}

export function createLiveKitRoom(): LiveKitRoomHandle {
  throw new Error(
    'LiveKit WebRTC native client requires an Android/iOS development build or an injected roomFactory.',
  );
}
