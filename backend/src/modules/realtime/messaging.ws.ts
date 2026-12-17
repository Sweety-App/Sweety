import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Pool } from 'pg';
import type { RawData } from 'ws';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { encodeCursor } from '../../database/connection/pool.js';
import { authenticateBearerToken } from '../../middleware/auth.middleware.js';
import type { FirebaseTokenVerifier } from '../auth/auth.model.js';
import { getRoomDetail } from '../../database/queries/room-helpers.js';
import {
  insertRoomMessageResult,
  listRoomMessages,
} from '../../database/queries/rooms.queries.js';
import {
  getDmThreadForUser,
  listDmMessages,
  sendDmMessageResult,
} from '../../database/queries/social.queries.js';
import {
  DM_MESSAGE_MAX_LENGTH,
  ROOM_CHAT_MAX_LENGTH,
  type DmMessage,
  type DmThreadSummary,
  type RoomChatMessage,
  type RoomGiftDeliveredEvent,
} from '../../types/contracts.js';
import { AppError } from '../../utils/errors.js';

const wsClientFrameSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ping') }).strict(),
  z
    .object({
      type: z.literal('room.subscribe'),
      roomId: z.string().uuid(),
      after: z.string().trim().min(1).max(512).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('room.unsubscribe'),
      roomId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      type: z.literal('dm.subscribe'),
      threadId: z.string().uuid(),
      after: z.string().trim().min(1).max(512).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('dm.unsubscribe'),
      threadId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      type: z.literal('room.message.send'),
      roomId: z.string().uuid(),
      body: z.string().trim().min(1).max(ROOM_CHAT_MAX_LENGTH),
      idempotencyKey: z.string().trim().min(8).max(128).optional(),
      requestId: z.string().trim().min(1).max(128).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('dm.message.send'),
      threadId: z.string().uuid(),
      body: z.string().trim().min(1).max(DM_MESSAGE_MAX_LENGTH),
      idempotencyKey: z.string().trim().min(8).max(128).optional(),
      requestId: z.string().trim().min(1).max(128).optional(),
    })
    .strict(),
]);

export type WsServerEvent =
  | { type: 'connected'; userId: string; serverTime: string }
  | { type: 'pong'; serverTime: string }
  | { type: 'room.subscribed'; roomId: string; syncCursor: string | null }
  | { type: 'room.unsubscribed'; roomId: string; reason?: string }
  | {
      type: 'room.sync';
      roomId: string;
      messages: RoomChatMessage[];
      syncCursor: string | null;
    }
  | {
      type: 'room.message.created';
      roomId: string;
      message: RoomChatMessage;
      cursor: string;
    }
  | {
      type: 'room.gift.delivered';
      roomId: string;
      gift: RoomGiftDeliveredEvent;
    }
  | { type: 'room.ended'; roomId: string }
  | { type: 'dm.subscribed'; threadId: string; syncCursor: string | null }
  | { type: 'dm.unsubscribed'; threadId: string }
  | {
      type: 'dm.sync';
      thread: DmThreadSummary;
      messages: DmMessage[];
      syncCursor: string | null;
    }
  | {
      type: 'dm.message.created';
      threadId: string;
      message: DmMessage;
      cursor: string;
    }
  | { type: 'dm.inbox.updated'; thread: DmThreadSummary }
  | {
      type: 'dm.thread.read';
      threadId: string;
      userId: string;
      readAt: string;
      unreadCount: number;
    }
  | { type: 'dm.peer.read'; threadId: string; userId: string; readAt: string }
  | {
      type: 'social.relationship.updated';
      kind:
        | 'request_sent'
        | 'request_accepted'
        | 'request_rejected'
        | 'request_cancelled'
        | 'friend_removed'
        | 'user_blocked';
      peerUserId: string;
      requestId?: string;
    }
  | {
      type: 'ack';
      requestId?: string;
      idempotencyKey?: string;
      message: RoomChatMessage | DmMessage;
    }
  | {
      type: 'error';
      code: string;
      message: string;
      requestId?: string;
      targetId?: string;
    };

interface ClientConnection {
  ws: WebSocket;
  userId: string;
  sessionId: string;
  isAlive: boolean;
  subscribedRooms: Set<string>;
  subscribedThreads: Set<string>;
}

export interface MessagingRealtimeHub {
  attachToServer: (server: HttpServer) => void;
  close: () => Promise<void>;
  broadcastRoomMessage: (
    roomId: string,
    message: RoomChatMessage,
    cursorOverride?: string,
  ) => Promise<void>;
  broadcastRoomGiftDelivered: (roomId: string, gift: RoomGiftDeliveredEvent) => Promise<void>;
  broadcastRoomEnded: (roomId: string) => void;
  unsubscribeUserFromRoom: (userId: string, roomId: string, reason?: string) => void;
  broadcastDmMessage: (input: {
    threadId: string;
    senderUserId: string;
    recipientUserId: string;
    message: DmMessage;
    cursorOverride?: string;
  }) => Promise<void>;
  broadcastDmRead: (input: {
    threadId: string;
    readerUserId: string;
    readAt: string;
  }) => Promise<void>;
  broadcastSocialRelationshipEvent: (input: {
    userId: string;
    peerUserId: string;
    kind:
      | 'request_sent'
      | 'request_accepted'
      | 'request_rejected'
      | 'request_cancelled'
      | 'friend_removed'
      | 'user_blocked';
    requestId?: string;
  }) => void;
  getConnectedClientCount: () => number;
}

function sendJson(ws: WebSocket, event: WsServerEvent): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify(event));
}

function rejectUpgrade(socket: Duplex, statusCode: number, reason: string): void {
  if (!socket.destroyed) {
    socket.write(`HTTP/1.1 ${statusCode} ${reason}\r\nConnection: close\r\n\r\n`);
    socket.destroy();
  }
}

function extractWsToken(request: IncomingMessage): string | null {
  const authHeader = request.headers.authorization;
  if (typeof authHeader === 'string') {
    const match = authHeader.trim().match(/^Bearer\s+(.+)$/i);
    if (match?.[1]) return match[1].trim();
  }

  try {
    const url = new URL(request.url ?? '', 'http://127.0.0.1');
    const queryToken = url.searchParams.get('token')?.trim();
    if (queryToken) return queryToken;
  } catch {
    return null;
  }

  return null;
}

function getUpgradePathname(request: IncomingMessage): string {
  try {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    return url.pathname;
  } catch {
    return '';
  }
}

export function createMessagingRealtimeHub(deps: {
  pool: Pool;
  env: AppEnv;
  heartbeatIntervalMs?: number;
  verifyFirebaseToken?: FirebaseTokenVerifier;
}): MessagingRealtimeHub {
  const { pool, env, heartbeatIntervalMs = 25_000, verifyFirebaseToken } = deps;
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

  const connectionsByUser = new Map<string, Set<ClientConnection>>();
  const connectionsByRoom = new Map<string, Set<ClientConnection>>();
  const connectionsByThread = new Map<string, Set<ClientConnection>>();
  const allConnections = new Set<ClientConnection>();

  let attachedServer: HttpServer | null = null;
  let upgradeHandler:
    | ((request: IncomingMessage, socket: Duplex, head: Buffer) => void)
    | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let closed = false;

  const addIndex = (map: Map<string, Set<ClientConnection>>, key: string, conn: ClientConnection) => {
    let set = map.get(key);
    if (!set) {
      set = new Set();
      map.set(key, set);
    }
    set.add(conn);
  };

  const removeIndex = (
    map: Map<string, Set<ClientConnection>>,
    key: string,
    conn: ClientConnection,
  ) => {
    const set = map.get(key);
    if (!set) return;
    set.delete(conn);
    if (set.size === 0) {
      map.delete(key);
    }
  };

  const cleanupConnection = (conn: ClientConnection) => {
    allConnections.delete(conn);
    removeIndex(connectionsByUser, conn.userId, conn);
    for (const roomId of conn.subscribedRooms) {
      removeIndex(connectionsByRoom, roomId, conn);
    }
    conn.subscribedRooms.clear();
    for (const threadId of conn.subscribedThreads) {
      removeIndex(connectionsByThread, threadId, conn);
    }
    conn.subscribedThreads.clear();
  };

  const verifyRoomSubscription = async (roomId: string, userId: string): Promise<boolean> => {
    const room = await getRoomDetail(pool, roomId, userId);
    if (!room || room.isBannedFromRoom) return false;
    return room.myRole !== null;
  };

  const broadcastRoomMessageInternal = async (
    roomId: string,
    message: RoomChatMessage,
    cursorOverride?: string,
  ): Promise<void> => {
    const subscribers = connectionsByRoom.get(roomId);
    if (!subscribers || subscribers.size === 0) return;

    const blocksRes = await pool.query<{ blocker_user_id: string; blocked_user_id: string }>(
      `SELECT blocker_user_id, blocked_user_id
       FROM user_blocks
       WHERE blocker_user_id = $1 OR blocked_user_id = $1`,
      [message.sender.id],
    );
    const blockedPeers = new Set<string>();
    for (const row of blocksRes.rows) {
      blockedPeers.add(
        row.blocker_user_id === message.sender.id ? row.blocked_user_id : row.blocker_user_id,
      );
    }

    const cursor = cursorOverride ?? encodeCursor({ ts: message.createdAt, id: message.id });
    for (const conn of [...subscribers]) {
      if (blockedPeers.has(conn.userId)) continue;
      sendJson(conn.ws, {
        type: 'room.message.created',
        roomId,
        message,
        cursor,
      });
    }
  };

  const broadcastRoomGiftDeliveredInternal = async (
    roomId: string,
    gift: RoomGiftDeliveredEvent,
  ): Promise<void> => {
    const subscribers = connectionsByRoom.get(roomId);
    if (!subscribers || subscribers.size === 0) return;

    const blocksRes = await pool.query<{ blocker_user_id: string; blocked_user_id: string }>(
      `SELECT blocker_user_id, blocked_user_id
       FROM user_blocks
       WHERE blocker_user_id = $1 OR blocked_user_id = $1`,
      [gift.sender.id],
    );
    const blockedPeers = new Set<string>();
    for (const row of blocksRes.rows) {
      blockedPeers.add(
        row.blocker_user_id === gift.sender.id ? row.blocked_user_id : row.blocker_user_id,
      );
    }

    for (const conn of [...subscribers]) {
      if (blockedPeers.has(conn.userId)) continue;
      sendJson(conn.ws, {
        type: 'room.gift.delivered',
        roomId,
        gift,
      });
    }
  };

  const broadcastDmMessageInternal = async (input: {
    threadId: string;
    senderUserId: string;
    recipientUserId: string;
    message: DmMessage;
    cursorOverride?: string;
  }): Promise<void> => {
    const [senderThread, recipientThread] = await Promise.all([
      getDmThreadForUser(pool, input.threadId, input.senderUserId),
      getDmThreadForUser(pool, input.threadId, input.recipientUserId),
    ]);

    if (!senderThread || !recipientThread || senderThread.isBlocked || recipientThread.isBlocked) {
      return;
    }

    const cursor =
      input.cursorOverride ?? encodeCursor({ ts: input.message.createdAt, id: input.message.id });
    const subscribers = connectionsByThread.get(input.threadId);
    if (subscribers) {
      for (const conn of [...subscribers]) {
        if (conn.userId !== input.senderUserId && conn.userId !== input.recipientUserId) {
          continue;
        }
        sendJson(conn.ws, {
          type: 'dm.message.created',
          threadId: input.threadId,
          message: input.message,
          cursor,
        });
      }
    }

    for (const [uid, threadSummary] of [
      [input.senderUserId, senderThread] as const,
      [input.recipientUserId, recipientThread] as const,
    ]) {
      const userSockets = connectionsByUser.get(uid);
      if (!userSockets) continue;
      for (const conn of [...userSockets]) {
        sendJson(conn.ws, { type: 'dm.inbox.updated', thread: threadSummary });
      }
    }
  };

  const handleClientFrame = async (conn: ClientConnection, rawText: string) => {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      sendJson(conn.ws, {
        type: 'error',
        code: 'INVALID_JSON',
        message: 'WebSocket payload must be valid JSON.',
      });
      return;
    }

    const frame = wsClientFrameSchema.safeParse(parsedJson);
    if (!frame.success) {
      sendJson(conn.ws, {
        type: 'error',
        code: 'VALIDATION_ERROR',
        message: frame.error.issues[0]?.message ?? 'Invalid WebSocket message.',
      });
      return;
    }

    const msg = frame.data;
    if (msg.type === 'ping') {
      sendJson(conn.ws, { type: 'pong', serverTime: new Date().toISOString() });
      return;
    }

    if (msg.type === 'room.subscribe') {
      const allowed = await verifyRoomSubscription(msg.roomId, conn.userId);
      if (!allowed) {
        sendJson(conn.ws, {
          type: 'error',
          code: 'NOT_ROOM_MEMBER',
          message: 'Join the room before subscribing to real-time room chat.',
          targetId: msg.roomId,
        });
        return;
      }

      conn.subscribedRooms.add(msg.roomId);
      addIndex(connectionsByRoom, msg.roomId, conn);

      if (msg.after) {
        const sync = await listRoomMessages(pool, msg.roomId, conn.userId, {
          after: msg.after,
          limit: 100,
        });
        sendJson(conn.ws, {
          type: 'room.subscribed',
          roomId: msg.roomId,
          syncCursor: sync.syncCursor,
        });
        sendJson(conn.ws, {
          type: 'room.sync',
          roomId: msg.roomId,
          messages: sync.messages,
          syncCursor: sync.syncCursor,
        });
      } else {
        const latest = await listRoomMessages(pool, msg.roomId, conn.userId, { limit: 1 });
        sendJson(conn.ws, {
          type: 'room.subscribed',
          roomId: msg.roomId,
          syncCursor: latest.syncCursor,
        });
      }
      return;
    }

    if (msg.type === 'room.unsubscribe') {
      conn.subscribedRooms.delete(msg.roomId);
      removeIndex(connectionsByRoom, msg.roomId, conn);
      sendJson(conn.ws, { type: 'room.unsubscribed', roomId: msg.roomId });
      return;
    }

    if (msg.type === 'dm.subscribe') {
      const thread = await getDmThreadForUser(pool, msg.threadId, conn.userId);
      if (!thread) {
        sendJson(conn.ws, {
          type: 'error',
          code: 'FORBIDDEN',
          message: 'You are not a member of this conversation.',
          targetId: msg.threadId,
        });
        return;
      }

      conn.subscribedThreads.add(msg.threadId);
      addIndex(connectionsByThread, msg.threadId, conn);

      if (msg.after) {
        const sync = await listDmMessages(pool, msg.threadId, conn.userId, {
          after: msg.after,
          limit: 100,
        });
        sendJson(conn.ws, {
          type: 'dm.subscribed',
          threadId: msg.threadId,
          syncCursor: sync.syncCursor,
        });
        sendJson(conn.ws, {
          type: 'dm.sync',
          thread: sync.thread,
          messages: sync.messages,
          syncCursor: sync.syncCursor,
        });
      } else {
        const latest = await listDmMessages(pool, msg.threadId, conn.userId, { limit: 1 });
        sendJson(conn.ws, {
          type: 'dm.subscribed',
          threadId: msg.threadId,
          syncCursor: latest.syncCursor,
        });
      }
      return;
    }

    if (msg.type === 'dm.unsubscribe') {
      conn.subscribedThreads.delete(msg.threadId);
      removeIndex(connectionsByThread, msg.threadId, conn);
      sendJson(conn.ws, { type: 'dm.unsubscribed', threadId: msg.threadId });
      return;
    }

    if (msg.type === 'room.message.send') {
      const result = await insertRoomMessageResult(pool, {
        roomId: msg.roomId,
        senderUserId: conn.userId,
        body: msg.body,
        idempotencyKey: msg.idempotencyKey ?? null,
      });
      sendJson(conn.ws, {
        type: 'ack',
        requestId: msg.requestId,
        idempotencyKey: msg.idempotencyKey,
        message: result.message,
      });
      if (result.created) {
        await broadcastRoomMessageInternal(msg.roomId, result.message, result.cursor);
      }
      return;
    }

    if (msg.type === 'dm.message.send') {
      const result = await sendDmMessageResult(pool, {
        conversationId: msg.threadId,
        senderUserId: conn.userId,
        body: msg.body,
        idempotencyKey: msg.idempotencyKey ?? null,
      });
      sendJson(conn.ws, {
        type: 'ack',
        requestId: msg.requestId,
        idempotencyKey: msg.idempotencyKey,
        message: result.message,
      });
      if (result.created) {
        await broadcastDmMessageInternal({
          threadId: msg.threadId,
          senderUserId: conn.userId,
          recipientUserId: result.recipientUserId,
          message: result.message,
          cursorOverride: result.cursor,
        });
      }
    }
  };

  const registerAuthenticatedSocket = (
    ws: WebSocket,
    auth: { userId: string; sessionId: string },
  ) => {
    const conn: ClientConnection = {
      ws,
      userId: auth.userId,
      sessionId: auth.sessionId,
      isAlive: true,
      subscribedRooms: new Set(),
      subscribedThreads: new Set(),
    };

    allConnections.add(conn);
    addIndex(connectionsByUser, conn.userId, conn);

    ws.on('pong', () => {
      conn.isAlive = true;
    });

    ws.on('message', (data: RawData) => {
      const raw =
        typeof data === 'string'
          ? data
          : Buffer.isBuffer(data)
            ? data.toString('utf8')
            : Array.isArray(data)
              ? Buffer.concat(data).toString('utf8')
              : Buffer.from(data).toString('utf8');
      void handleClientFrame(conn, raw).catch((error) => {
        if (error instanceof AppError) {
          sendJson(ws, {
            type: 'error',
            code: error.code,
            message: error.message,
          });
          return;
        }
        sendJson(ws, {
          type: 'error',
          code: 'INTERNAL_ERROR',
          message: 'Real-time message handling failed.',
        });
      });
    });

    ws.on('close', () => cleanupConnection(conn));
    ws.on('error', () => cleanupConnection(conn));

    sendJson(ws, {
      type: 'connected',
      userId: conn.userId,
      serverTime: new Date().toISOString(),
    });
  };

  if (heartbeatIntervalMs > 0) {
    heartbeatTimer = setInterval(() => {
      for (const conn of [...allConnections]) {
        if (!conn.isAlive) {
          cleanupConnection(conn);
          conn.ws.terminate();
          continue;
        }
        conn.isAlive = false;
        conn.ws.ping();
      }
    }, heartbeatIntervalMs);
    heartbeatTimer.unref();
  }

  return {
    attachToServer(server: HttpServer) {
      if (attachedServer === server || closed) return;
      attachedServer = server;
      upgradeHandler = (request, socket, head) => {
        const pathname = getUpgradePathname(request);
        if (pathname !== '/ws' && pathname !== '/api/v1/ws') {
          rejectUpgrade(socket, 404, 'Not Found');
          return;
        }

        const token = extractWsToken(request);
        if (!token) {
          rejectUpgrade(socket, 401, 'Unauthorized');
          return;
        }

        void (async () => {
          try {
            const claims = await authenticateBearerToken(pool, env, token, verifyFirebaseToken);
            if (closed || socket.destroyed) return;
            wss.handleUpgrade(request, socket, head, (ws) => {
              wss.emit('connection', ws, request);
              registerAuthenticatedSocket(ws, {
                userId: claims.userId,
                sessionId: claims.sessionId,
              });
            });
          } catch (error) {
            if (error instanceof AppError && error.statusCode === 403) {
              rejectUpgrade(socket, 403, 'Forbidden');
              return;
            }
            rejectUpgrade(socket, 401, 'Unauthorized');
          }
        })();
      };
      server.on('upgrade', upgradeHandler);
    },

    async close() {
      if (closed) return;
      closed = true;
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      if (attachedServer && upgradeHandler) {
        attachedServer.off('upgrade', upgradeHandler);
      }
      for (const conn of [...allConnections]) {
        cleanupConnection(conn);
        conn.ws.terminate();
      }
      for (const client of wss.clients) {
        client.terminate();
      }
      await Promise.race([
        new Promise<void>((resolve) => {
          wss.close(() => resolve());
        }),
        new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 1000);
          timer.unref();
        }),
      ]);
    },

    async broadcastRoomMessage(roomId, message, cursorOverride) {
      await broadcastRoomMessageInternal(roomId, message, cursorOverride);
    },

    async broadcastRoomGiftDelivered(roomId, gift) {
      await broadcastRoomGiftDeliveredInternal(roomId, gift);
    },

    broadcastRoomEnded(roomId) {
      const subscribers = connectionsByRoom.get(roomId);
      if (!subscribers) return;
      for (const conn of [...subscribers]) {
        conn.subscribedRooms.delete(roomId);
        removeIndex(connectionsByRoom, roomId, conn);
        sendJson(conn.ws, { type: 'room.ended', roomId });
      }
    },

    unsubscribeUserFromRoom(userId, roomId, reason) {
      const userSockets = connectionsByUser.get(userId);
      if (!userSockets) return;
      for (const conn of [...userSockets]) {
        if (!conn.subscribedRooms.has(roomId)) continue;
        conn.subscribedRooms.delete(roomId);
        removeIndex(connectionsByRoom, roomId, conn);
        sendJson(conn.ws, { type: 'room.unsubscribed', roomId, reason });
      }
    },

    async broadcastDmMessage(input) {
      await broadcastDmMessageInternal(input);
    },

    async broadcastDmRead(input) {
      const readerThread = await getDmThreadForUser(pool, input.threadId, input.readerUserId);
      if (readerThread) {
        const readerSockets = connectionsByUser.get(input.readerUserId);
        if (readerSockets) {
          for (const conn of [...readerSockets]) {
            sendJson(conn.ws, {
              type: 'dm.thread.read',
              threadId: input.threadId,
              userId: input.readerUserId,
              readAt: input.readAt,
              unreadCount: readerThread.unreadCount,
            });
            sendJson(conn.ws, { type: 'dm.inbox.updated', thread: readerThread });
          }
        }
        const peerSockets = connectionsByUser.get(readerThread.peer.id);
        if (peerSockets) {
          for (const conn of [...peerSockets]) {
            sendJson(conn.ws, {
              type: 'dm.peer.read',
              threadId: input.threadId,
              userId: input.readerUserId,
              readAt: input.readAt,
            });
          }
        }
      }
    },

    broadcastSocialRelationshipEvent(input) {
      const deliver = (targetUserId: string, peerUserId: string) => {
        const sockets = connectionsByUser.get(targetUserId);
        if (!sockets) return;
        for (const conn of [...sockets]) {
          sendJson(conn.ws, {
            type: 'social.relationship.updated',
            kind: input.kind,
            peerUserId,
            ...(input.requestId ? { requestId: input.requestId } : {}),
          });
        }
      };
      deliver(input.userId, input.peerUserId);
      deliver(input.peerUserId, input.userId);
    },

    getConnectedClientCount() {
      return allConnections.size;
    },
  };
}
