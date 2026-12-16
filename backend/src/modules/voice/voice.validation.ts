import crypto from 'node:crypto';
import { z } from 'zod';
import {
  LIVEKIT_DEFAULT_TOKEN_TTL_SECONDS,
  LIVEKIT_MAX_TOKEN_TTL_SECONDS,
  LIVEKIT_MIN_TOKEN_TTL_SECONDS,
} from './voice.types.js';
import { ROOM_MODERATION_ACTIONS } from '../../types/contracts.js';

export const voiceRoomIdParamSchema = z.object({
  roomId: z.string().uuid('Invalid room ID.'),
});

export const voiceModerationBodySchema = z
  .object({
    action: z.enum(ROOM_MODERATION_ACTIONS),
    targetUserId: z.string().uuid('Invalid target user ID.'),
    reason: z.string().trim().max(300, 'Reason cannot exceed 300 characters.').optional(),
    banExpiresInMinutes: z.coerce.number().int().min(1).max(43200).optional(),
  })
  .strict();

export function clampLiveKitTokenTtl(ttlSeconds?: number): number {
  const raw = ttlSeconds ?? LIVEKIT_DEFAULT_TOKEN_TTL_SECONDS;
  return Math.min(Math.max(Math.trunc(raw), LIVEKIT_MIN_TOKEN_TTL_SECONDS), LIVEKIT_MAX_TOKEN_TTL_SECONDS);
}

export function generateOpaqueParticipantIdentity(): string {
  return `lk_${crypto.randomBytes(16).toString('hex')}`;
}
