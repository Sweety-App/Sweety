import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { preHandlerHookHandler } from 'fastify';
import { emptyLifecycleActionSchema } from '../../types/contracts.js';
import type { VoiceServiceDeps } from './voice.service.js';
import {
  handleVerifiedLiveKitWebhook,
  handleVoiceModeration,
  issueVoiceRoomToken,
} from './voice.service.js';
import { voiceModerationBodySchema, voiceRoomIdParamSchema } from './voice.validation.js';

export interface VoiceControllerOptions extends VoiceServiceDeps {
  requireUserAuth: preHandlerHookHandler;
  onParticipantRemoved?: (roomId: string, userId: string, reason: string) => void;
}

/**
 * Registers authoritative LiveKit token refresh, moderation, and webhook endpoints.
 * Keeps existing `/api/v1/rooms/*` and `/api/webhooks/livekit` URL contracts intact.
 */
export function registerVoiceControllerRoutes(
  app: FastifyInstance,
  options: VoiceControllerOptions,
): void {
  const { requireUserAuth, onParticipantRemoved, ...serviceDeps } = options;

  app.post('/api/v1/rooms/:roomId/token', { preHandler: requireUserAuth }, async (request) => {
    const { roomId } = voiceRoomIdParamSchema.parse(request.params);
    if (request.body !== undefined) {
      emptyLifecycleActionSchema.parse(request.body);
    }
    const tokenPayload = await issueVoiceRoomToken(serviceDeps, {
      roomId,
      userId: request.authUser!.userId,
    });
    request.log.info({
      module: 'room_management',
      operation: 'livekit.token_issued',
      roomId,
      userId: request.authUser!.userId,
      role: tokenPayload.role,
      outcome: 'success',
    });
    return tokenPayload;
  });

  app.post('/api/v1/rooms/:roomId/moderate', { preHandler: requireUserAuth }, async (request) => {
    const { roomId } = voiceRoomIdParamSchema.parse(request.params);
    const body = voiceModerationBodySchema.parse(request.body);
    const moderation = await handleVoiceModeration(serviceDeps, {
      roomId,
      actorUserId: request.authUser!.userId,
      targetUserId: body.targetUserId,
      action: body.action,
      reason: body.reason,
      banExpiresInMinutes: body.banExpiresInMinutes,
    });
    request.log.info({
      module: 'room_management',
      operation: `moderation.${body.action}`,
      roomId,
      actorUserId: request.authUser!.userId,
      targetUserId: body.targetUserId,
      nextRole: moderation.nextRole,
      outcome: 'success',
    });
    if (body.action === 'kick' || body.action === 'room_ban') {
      onParticipantRemoved?.(roomId, body.targetUserId, body.action);
    }
    return { moderation };
  });

  // Isolated Fastify encapsulated scope preserves exact raw request bytes for SHA-256 webhook digest verification.
  void app.register(async (webhookScope) => {
    const parseRawBuffer = (
      _req: FastifyRequest,
      payload: Buffer,
      done: (err: Error | null, body?: Buffer) => void,
    ) => {
      done(null, payload);
    };

    webhookScope.addContentTypeParser('application/webhook+json', { parseAs: 'buffer' }, parseRawBuffer);
    webhookScope.addContentTypeParser('application/json', { parseAs: 'buffer' }, parseRawBuffer);

    const handleWebhook = async (request: FastifyRequest, _reply: FastifyReply) => {
      const rawBody = Buffer.isBuffer(request.body)
        ? request.body
        : Buffer.from(
            typeof request.body === 'string'
              ? request.body
              : JSON.stringify(request.body ?? {}),
            'utf8',
          );
      const authorizeHeader =
        typeof request.headers.authorize === 'string' ? request.headers.authorize : undefined;
      const result = await handleVerifiedLiveKitWebhook(serviceDeps, {
        authorizationHeader: request.headers.authorization,
        authorizeHeaderValue: authorizeHeader,
        rawBody,
      });
      return { ok: true, ...result };
    };

    webhookScope.post('/api/v1/webhooks/livekit', handleWebhook);
    webhookScope.post('/api/webhooks/livekit', handleWebhook);
  });
}
