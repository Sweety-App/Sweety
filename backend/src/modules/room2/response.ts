import type { FastifyReply } from 'fastify';

export interface Room2SuccessEnvelope<TData> {
  success: true;
  message: string;
  data: TData;
}

export interface Room2ErrorEnvelope {
  success: false;
  error: {
    code: string;
    message: string;
    fieldErrors?: Record<string, string>;
    retryAfterSeconds?: number;
  };
}

export function okResponse<TData>(
  message: string,
  data: TData,
): Room2SuccessEnvelope<TData> {
  return {
    success: true,
    message,
    data,
  };
}

export function sendCreated<TData>(
  reply: FastifyReply,
  message: string,
  data: TData,
) {
  return reply.code(201).send(okResponse(message, data));
}

export function isRoom2ApiUrl(rawUrl: string): boolean {
  const path = rawUrl.split('?')[0] ?? '';
  return (
    path === '/api/v1/rooms/live' ||
    path === '/api/v1/users/me/xp' ||
    path.startsWith('/api/v1/spaces') ||
    path.startsWith('/api/v1/sessions') ||
    path.startsWith('/api/v1/join-requests') ||
    path.startsWith('/api/v1/families') ||
    path.startsWith('/api/v1/discovery') ||
    path.startsWith('/api/v1/users/me/spaces') ||
    path.startsWith('/api/v1/users/me/invitations') ||
    path.startsWith('/api/v1/users/me/active-sessions') ||
    path.startsWith('/api/v1/users/me/room-history') ||
    /^\/api\/v1\/invitations\/[^/]+\/(accept|reject)$/.test(path)
  );
}
