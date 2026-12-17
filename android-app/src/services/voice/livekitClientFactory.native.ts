import { ensureLiveKitGlobals } from './livekitGlobals';
import type { LiveKitRoomLike } from './livekitClientTypes';

export { type LiveKitRoomLike, LIVEKIT_ROOM_EVENTS } from './livekitClientTypes';

export function createLiveKitRoomInstance(): LiveKitRoomLike {
  if (!ensureLiveKitGlobals()) {
    throw new Error(
      'WebRTC native module not found. Live voice rooms require an Android development build (npx expo run:android), not Expo Go.',
    );
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Room } = require('livekit-client') as typeof import('livekit-client');
  const room = new Room({
    // Audio-only voice rooms: disable video stream scaling / dynacast overhead.
    adaptiveStream: false,
    dynacast: false,
    stopLocalTrackOnUnpublish: true,
    audioCaptureDefaults: {
      autoGainControl: true,
      echoCancellation: true,
      noiseSuppression: true,
    },
    publishDefaults: {
      dtx: true,
      red: true,
    },
  });
  return room as unknown as LiveKitRoomLike;
}

export function isNativeRoomConnected(state: string): boolean {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ConnectionState } = require('livekit-client') as typeof import('livekit-client');
  return state === ConnectionState.Connected;
}
