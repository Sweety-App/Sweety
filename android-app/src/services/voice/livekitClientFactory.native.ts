import { ConnectionState, Room, RoomEvent } from 'livekit-client';
import { ensureLiveKitGlobals } from './livekitGlobals';
import type { LiveKitRoomLike } from './livekitClientTypes'

export { type LiveKitRoomLike, LIVEKIT_ROOM_EVENTS } from './livekitClientTypes';

export function createLiveKitRoomInstance(): LiveKitRoomLike {
  ensureLiveKitGlobals();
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
  return state === ConnectionState.Connected;
}

export const LIVEKIT_NATIVE_EVENTS = RoomEvent;
