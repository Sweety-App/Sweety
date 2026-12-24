import { ApiError } from '@/services/api';
import type { VoiceErrorInfo } from '../core/VoiceTypes';

const TERMINAL_API_CODES = new Set([
  'ROOM_ENDED',
  'ROOM_EXPIRED',
  'ROOM_BANNED',
  'NOT_ROOM_MEMBER',
  'ROOM_NOT_FOUND',
  'SESSION_ENDED',
  'SPACE_BANNED',
  'PRIVATE_SPACE_FORBIDDEN',
  'NOT_SESSION_PARTICIPANT',
  'SESSION_NOT_FOUND',
]);

export function classifyVoiceBackendError(error: unknown): VoiceErrorInfo {
  if (error instanceof ApiError) {
    const terminal =
      TERMINAL_API_CODES.has(error.code) ||
      error.status === 403 ||
      error.status === 404 ||
      error.status === 410;
    return {
      code: error.code || `HTTP_${error.status}`,
      message: error.message,
      terminal,
      recoverable: !terminal,
    };
  }
  return {
    code: 'VOICE_BACKEND_ERROR',
    message: error instanceof Error ? error.message : 'Unable to reach voice session server.',
    terminal: false,
    recoverable: true,
  };
}

export function classifyLiveKitMediaError(error: unknown): VoiceErrorInfo {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const lower = raw.toLowerCase();

  if (lower.includes('permission') || lower.includes('notallowed')) {
    return {
      code: 'MICROPHONE_PERMISSION_DENIED',
      message: 'Microphone permission was denied. Enable it to speak on stage.',
      terminal: false,
      recoverable: true,
    };
  }
  if (lower.includes('insufficient permissions') || lower.includes('403')) {
    return {
      code: 'PUBLISH_NOT_PERMITTED',
      message: 'LiveKit has not granted microphone publishing permission yet.',
      terminal: false,
      recoverable: true,
    };
  }
  if (lower.includes('notfound') || lower.includes('device')) {
    return {
      code: 'MICROPHONE_UNAVAILABLE',
      message: 'Microphone hardware is unavailable right now.',
      terminal: false,
      recoverable: true,
    };
  }
  return {
    code: 'LIVEKIT_MEDIA_ERROR',
    message: raw || 'LiveKit audio error occurred.',
    terminal: false,
    recoverable: true,
  };
}

export function resolveLiveKitDisconnectReason(reason: unknown): {
  terminal: boolean;
  endedReason: string | null;
  message: string;
} {
  const normalized =
    typeof reason === 'number'
      ? reason
      : typeof reason === 'string'
        ? reason.trim().toLowerCase()
        : '';

  if (normalized === 5 || normalized === 'room_deleted' || normalized === 'roomdeleted') {
    return {
      terminal: true,
      endedReason: 'This voice session has ended.',
      message: 'This voice session has ended.',
    };
  }
  if (normalized === 4 || normalized === 'participant_removed' || normalized === 'participantremoved') {
    return {
      terminal: true,
      endedReason: 'You were removed from this voice session.',
      message: 'You were removed from this voice session.',
    };
  }
  if (normalized === 2 || normalized === 'duplicate_identity' || normalized === 'duplicateidentity') {
    return {
      terminal: true,
      endedReason: 'Your account connected from another device.',
      message: 'Connected from another device.',
    };
  }

  return {
    terminal: false,
    endedReason: null,
    message: 'Voice connection interrupted. Tap reconnect to resume audio.',
  };
}
