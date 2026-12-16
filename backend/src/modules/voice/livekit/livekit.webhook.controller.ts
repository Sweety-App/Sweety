import crypto from 'node:crypto';
import { TrackType, WebhookReceiver } from 'livekit-server-sdk';
import type { AppEnv } from '../../../config/env.js';
import { AppError } from '../../../utils/errors.js';
import type { LiveKitWebhookEvent } from '../voice.types.js';

function mapTrackType(trackType?: TrackType): 'audio' | 'video' | 'data' | null {
  if (trackType === TrackType.AUDIO) return 'audio';
  if (trackType === TrackType.VIDEO) return 'video';
  if (trackType === TrackType.DATA) return 'data';
  return null;
}

/**
 * Verifies incoming LiveKit webhook signatures and SHA-256 body checksums using
 * the official `livekit-server-sdk` `WebhookReceiver`.
 */
export async function verifyLiveKitWebhookPayload(
  env: AppEnv,
  authorizationHeader: string | undefined,
  rawBody: Buffer,
  authorizeHeaderValue?: string | undefined,
): Promise<LiveKitWebhookEvent> {
  const headerVal = authorizationHeader ?? authorizeHeaderValue;
  if (!headerVal || !headerVal.trim()) {
    throw new AppError(401, 'WEBHOOK_SIGNATURE_MISSING', 'Missing LiveKit webhook signature.');
  }

  const trimmed = headerVal.trim();
  const rawJwt = trimmed.startsWith('Bearer ') ? trimmed.slice('Bearer '.length).trim() : trimmed;
  if (!rawJwt) {
    throw new AppError(401, 'WEBHOOK_SIGNATURE_MISSING', 'Missing LiveKit webhook signature.');
  }

  const secret = env.LIVEKIT_WEBHOOK_SECRET || env.LIVEKIT_API_SECRET;
  const receiver = new WebhookReceiver(env.LIVEKIT_API_KEY, secret);
  const rawBodyText = rawBody.toString('utf8');

  let parsedRawJson: { event?: unknown; createdAt?: unknown };
  try {
    parsedRawJson = JSON.parse(rawBodyText) as { event?: unknown; createdAt?: unknown };
  } catch {
    // Still verify signature before rejecting malformed JSON? If unauthenticated, return 401 first.
    parsedRawJson = {};
  }

  let webhookEvent;
  try {
    webhookEvent = await receiver.receive(rawBodyText, rawJwt);
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    if (msg.includes('checksum')) {
      throw new AppError(401, 'WEBHOOK_DIGEST_MISMATCH', 'LiveKit webhook body checksum mismatch.');
    }
    if (msg.includes('authorization header')) {
      throw new AppError(401, 'WEBHOOK_SIGNATURE_MISSING', 'Missing LiveKit webhook signature.');
    }
    if (msg.includes('json') || msg.includes('unexpected token')) {
      throw new AppError(400, 'INVALID_WEBHOOK_BODY', 'Malformed LiveKit webhook JSON.');
    }
    throw new AppError(401, 'WEBHOOK_SIGNATURE_INVALID', 'Invalid LiveKit webhook signature.');
  }

  const eventName =
    typeof webhookEvent.event === 'string' && webhookEvent.event
      ? webhookEvent.event
      : typeof parsedRawJson.event === 'string'
        ? parsedRawJson.event
        : '';

  if (!eventName) {
    throw new AppError(400, 'INVALID_WEBHOOK_BODY', 'Webhook event name is required.');
  }

  const createdSecBig = webhookEvent.createdAt ?? 0n;
  const createdSec =
    createdSecBig > 0n
      ? Number(createdSecBig)
      : typeof parsedRawJson.createdAt === 'number'
        ? parsedRawJson.createdAt
        : typeof parsedRawJson.createdAt === 'string'
          ? Number.parseInt(parsedRawJson.createdAt, 10)
          : NaN;

  const createdAt = Number.isFinite(createdSec) && createdSec > 0 ? new Date(createdSec * 1000) : new Date();
  const roomName = webhookEvent.room?.name || null;
  const participantIdentity = webhookEvent.participant?.identity || null;
  const participantSid = webhookEvent.participant?.sid || null;
  const trackSid = webhookEvent.track?.sid || null;
  const trackType = webhookEvent.track ? mapTrackType(webhookEvent.track.type) : null;

  const bodyDigest = crypto.createHash('sha256').update(rawBody).digest('base64');
  const fallbackEventId = crypto
    .createHash('sha256')
    .update(`${eventName}:${roomName ?? ''}:${participantIdentity ?? ''}:${String(createdSec)}:${bodyDigest}`)
    .digest('hex');

  return {
    id: webhookEvent.id || fallbackEventId,
    event: eventName,
    createdAt,
    roomName,
    participantIdentity,
    participantSid,
    trackSid,
    trackType,
  };
}
