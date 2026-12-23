import { VoiceRoomService } from './VoiceRoomService';

let sharedVoiceService: VoiceRoomService | null = null;
let minimizedRoomId: string | null = null;

/**
 * Maintains an active shared `VoiceRoomService` across room minimize/restore transitions
 * so browsing other tabs with the mini-bar keeps LiveKit audio alive instead of leaving the room.
 */
export function acquireSharedVoiceService(mode: 'legacy' | 'session' = 'legacy'): VoiceRoomService {
  if (!sharedVoiceService) {
    sharedVoiceService = new VoiceRoomService({ mode });
  } else {
    sharedVoiceService.setMode(mode);
  }
  return sharedVoiceService;
}

export function getActiveSharedVoiceService(): VoiceRoomService | null {
  return sharedVoiceService;
}

export function setMinimizedVoiceRoom(roomId: string | null): void {
  minimizedRoomId = roomId;
}

export function getMinimizedVoiceRoomId(): string | null {
  return minimizedRoomId;
}

export async function toggleMinimizedVoiceMicrophone(): Promise<boolean> {
  if (!sharedVoiceService) return false;
  const current = sharedVoiceService.getSnapshot().isMicrophoneEnabled;
  return sharedVoiceService.setMicrophoneEnabled(!current);
}

export async function leaveSharedVoiceSession(options?: { skipBackendReport?: boolean }): Promise<void> {
  minimizedRoomId = null;
  if (!sharedVoiceService) return;
  const service = sharedVoiceService;
  sharedVoiceService = null;
  await service.leaveRoom({ skipBackendReport: options?.skipBackendReport ?? false }).catch(() => {});
  await service.dispose().catch(() => {});
}
