/**
 * Non-native / web / test fallback for LiveKit global initialization.
 * Native iOS and Android builds resolve `livekitGlobals.native.ts` via Metro.
 */
export function hasNativeWebRtcModule(): boolean {
  return false;
}

export function ensureLiveKitGlobals(): boolean {
  return false;
}

export function isLiveKitGlobalsRegistered(): boolean {
  return false;
}
