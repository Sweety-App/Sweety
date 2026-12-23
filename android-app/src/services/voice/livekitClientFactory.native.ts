import type * as LiveKitClient from 'livekit-client';
import { ensureLiveKitGlobals } from './livekitGlobals';
import type { LiveKitRoomLike } from './livekitClientTypes';

export { type LiveKitRoomLike, LIVEKIT_ROOM_EVENTS } from './livekitClientTypes';

/**
 * Speech-first LiveKit Room factory for React Native voice rooms:
 * - Native hardware/WebRTC AEC, NS, and AGC enabled.
 * - Opus mono speech bitrate (28 kbps) with DTX (silence bandwidth savings) and RED (packet-loss FEC).
 * - Keeps `stopMicTrackOnMute: false` to avoid Bluetooth HFP/A2DP profile thrashing on mute toggles,
 *   while `stopLocalTrackOnUnpublish: true` releases the mic immediately when demoted/disconnected.
 * - Disables `disconnectOnPageLeave` so navigation/minimization preserves ongoing audio.
 */
export function createLiveKitRoomInstance(): LiveKitRoomLike {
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
  return room as unknown as LiveKitRoomLike;
}

export function isNativeRoomConnected(state: string): boolean {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ConnectionState } = require('livekit-client') as typeof LiveKitClient;
  return state === ConnectionState.Connected;
}
