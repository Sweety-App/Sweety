import { getApiBaseUrl, isAccessTokenExpiringSoon } from '@/services/api';
import type {
  DmMessage,
  DmThreadSummary,
  Room2EventEnvelope,
  RoomChatMessage,
  RoomEventEnvelope,
  RoomGiftDeliveredEvent,
} from '@/types/api';

export type MessagingSocketConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting';

export type MessagingServerEvent =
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
  | {
      type: 'room.event';
      roomId: string;
      event: RoomEventEnvelope;
    }
  | {
      type: 'room.typing';
      roomId: string;
      userId: string;
      isTyping: boolean;
    }
  | { type: 'room.ended'; roomId: string }
  | { type: 'space.subscribed'; spaceId: string }
  | { type: 'space.unsubscribed'; spaceId: string; reason?: string }
  | { type: 'session.subscribed'; sessionId: string; spaceId: string }
  | { type: 'session.unsubscribed'; sessionId: string; reason?: string }
  | ({ type: 'room2.event' } & Room2EventEnvelope)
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
  | { type: 'session.revoked'; reason: string; sessionId?: string }
  | {
      type: 'error';
      code: string;
      message: string;
      requestId?: string;
      targetId?: string;
    };

export interface WebSocketLike {
  readyState: number;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null;
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
}

export interface MessagingSocketClientOptions {
  getAccessToken: () => string | null;
  refreshAccessToken?: () => Promise<string | null>;
  onSessionRevoked?: (reason: string) => void;
  getWsUrl?: () => string | null;
  webSocketFactory?: (url: string) => WebSocketLike;
  heartbeatIntervalMs?: number;
  baseReconnectDelayMs?: number;
  maxReconnectDelayMs?: number;
  maxReconnectAttempts?: number;
}

const WS_OPEN_STATE = 1;

export function deriveWebSocketUrl(
  wsEnvUrl = process.env.EXPO_PUBLIC_WS_URL,
  apiBaseUrl = getApiBaseUrl(),
): string | null {
  const configured = wsEnvUrl?.trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      }
      if (parsed.protocol === 'ws:' || parsed.protocol === 'wss:') {
        if (!parsed.pathname || parsed.pathname === '/') {
          parsed.pathname = '/ws';
        }
        return parsed.toString().replace(/\/+$/, '');
      }
      return null;
    } catch {
      return null;
    }
  }

  const trimmedApi = apiBaseUrl?.trim();
  if (!trimmedApi) return null;
  try {
    const parsedApi = new URL(trimmedApi);
    parsedApi.protocol = parsedApi.protocol === 'https:' ? 'wss:' : 'ws:';
    parsedApi.pathname = '/ws';
    parsedApi.search = '';
    return parsedApi.toString();
  } catch {
    return null;
  }
}

export class MessagingSocketClient {
  private readonly options: MessagingSocketClientOptions;
  private socket: WebSocketLike | null = null;
  private state: MessagingSocketConnectionState = 'disconnected';
  private shouldBeConnected = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private hasOpenedCurrentSocket = false;
  private connectInFlight = false;

  private readonly stateListeners = new Set<(state: MessagingSocketConnectionState) => void>();
  private readonly eventListeners = new Set<(event: MessagingServerEvent) => void>();

  private readonly roomSubscriptions = new Map<string, string | null>();
  private readonly spaceSubscriptions = new Set<string>();
  private readonly sessionSubscriptions = new Set<string>();
  private readonly dmSubscriptions = new Map<string, string | null>();

  constructor(options: MessagingSocketClientOptions) {
    this.options = options;
  }

  getConnectionState(): MessagingSocketConnectionState {
    return this.state;
  }

  onConnectionStateChange(
    listener: (state: MessagingSocketConnectionState) => void,
  ): () => void {
    this.stateListeners.add(listener);
    listener(this.state);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  onEvent(listener: (event: MessagingServerEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  connect(): void {
    this.shouldBeConnected = true;
    this.clearReconnectTimer();
    void this.openSocket();
  }

  disconnect(): void {
    this.shouldBeConnected = false;
    this.reconnectAttempts = 0;
    this.clearReconnectTimer();
    this.clearHeartbeat();
    this.connectInFlight = false;
    if (this.socket) {
      const s = this.socket;
      this.socket = null;
      s.onopen = null;
      s.onmessage = null;
      s.onerror = null;
      s.onclose = null;
      try {
        s.close(1000, 'client_disconnect');
      } catch {
        // Ignore close errors
      }
    }
    this.setState('disconnected');
  }

  reconnectNow(): void {
    if (!this.shouldBeConnected) return;
    if (this.state === 'connected') return;
    this.reconnectAttempts = 0;
    this.clearReconnectTimer();
    void this.openSocket();
  }

  subscribeRoom(roomId: string, after?: string | null): void {
    if (!roomId) return;
    const prev = this.roomSubscriptions.get(roomId) ?? null;
    const cursor = after !== undefined ? after : prev;
    this.roomSubscriptions.set(roomId, cursor);
    if (this.socket && this.socket.readyState === WS_OPEN_STATE) {
      this.sendFrame({
        type: 'room.subscribe',
        roomId,
        ...(cursor ? { after: cursor } : {}),
      });
    }
  }

  unsubscribeRoom(roomId: string): void {
    if (!this.roomSubscriptions.has(roomId)) return;
    this.roomSubscriptions.delete(roomId);
    if (this.socket && this.socket.readyState === WS_OPEN_STATE) {
      this.sendFrame({ type: 'room.unsubscribe', roomId });
    }
  }

  setRoomSyncCursor(roomId: string, cursor: string | null): void {
    if (!cursor) return;
    if (this.roomSubscriptions.has(roomId)) {
      this.roomSubscriptions.set(roomId, cursor);
    }
  }

  sendRoomTyping(roomId: string, isTyping: boolean): void {
    if (this.socket && this.socket.readyState === WS_OPEN_STATE) {
      this.sendFrame({ type: 'room.typing', roomId, isTyping });
    }
  }

  subscribeSpace(spaceId: string): void {
    if (!spaceId) return;
    if (this.spaceSubscriptions.has(spaceId)) return;
    this.spaceSubscriptions.add(spaceId);
    if (this.socket && this.socket.readyState === WS_OPEN_STATE) {
      this.sendFrame({ type: 'space.subscribe', spaceId });
    }
  }

  unsubscribeSpace(spaceId: string): void {
    if (!this.spaceSubscriptions.has(spaceId)) return;
    this.spaceSubscriptions.delete(spaceId);
    if (this.socket && this.socket.readyState === WS_OPEN_STATE) {
      this.sendFrame({ type: 'space.unsubscribe', spaceId });
    }
  }

  subscribeSession(sessionId: string): void {
    if (!sessionId) return;
    if (this.sessionSubscriptions.has(sessionId)) return;
    this.sessionSubscriptions.add(sessionId);
    if (this.socket && this.socket.readyState === WS_OPEN_STATE) {
      this.sendFrame({ type: 'session.subscribe', sessionId });
    }
  }

  unsubscribeSession(sessionId: string): void {
    if (!this.sessionSubscriptions.has(sessionId)) return;
    this.sessionSubscriptions.delete(sessionId);
    if (this.socket && this.socket.readyState === WS_OPEN_STATE) {
      this.sendFrame({ type: 'session.unsubscribe', sessionId });
    }
  }

  subscribeDm(threadId: string, after?: string | null): void {
    if (!threadId) return;
    const prev = this.dmSubscriptions.get(threadId) ?? null;
    const cursor = after !== undefined ? after : prev;
    this.dmSubscriptions.set(threadId, cursor);
    if (this.socket && this.socket.readyState === WS_OPEN_STATE) {
      this.sendFrame({
        type: 'dm.subscribe',
        threadId,
        ...(cursor ? { after: cursor } : {}),
      });
    }
  }

  unsubscribeDm(threadId: string): void {
    if (!this.dmSubscriptions.has(threadId)) return;
    this.dmSubscriptions.delete(threadId);
    if (this.socket && this.socket.readyState === WS_OPEN_STATE) {
      this.sendFrame({ type: 'dm.unsubscribe', threadId });
    }
  }

  setDmSyncCursor(threadId: string, cursor: string | null): void {
    if (!cursor) return;
    if (this.dmSubscriptions.has(threadId)) {
      this.dmSubscriptions.set(threadId, cursor);
    }
  }

  private setState(next: MessagingSocketConnectionState): void {
    if (this.state === next) return;
    this.state = next;
    for (const listener of this.stateListeners) {
      listener(next);
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private startHeartbeat(): void {
    this.clearHeartbeat();
    const intervalMs = this.options.heartbeatIntervalMs ?? 25_000;
    if (intervalMs <= 0) return;
    this.heartbeatTimer = setInterval(() => {
      if (this.socket?.readyState === WS_OPEN_STATE) {
        this.sendFrame({ type: 'ping' });
      }
    }, intervalMs);
  }

  private sendFrame(payload: Record<string, unknown>): void {
    if (!this.socket || this.socket.readyState !== WS_OPEN_STATE) return;
    try {
      this.socket.send(JSON.stringify(payload));
    } catch {
      // Ignore transient socket send failures; close handler will trigger reconnect
    }
  }

  private async openSocket(): Promise<void> {
    if (!this.shouldBeConnected || this.connectInFlight) return;
    if (this.socket && this.socket.readyState === WS_OPEN_STATE) return;

    this.connectInFlight = true;
    this.hasOpenedCurrentSocket = false;
    this.setState(this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting');

    try {
      let token = this.options.getAccessToken();
      if ((!token || isAccessTokenExpiringSoon(token, 60)) && this.options.refreshAccessToken) {
        token = await this.options.refreshAccessToken().catch(() => null);
      }

      const wsBase = this.options.getWsUrl ? this.options.getWsUrl() : deriveWebSocketUrl();
      if (!token || !wsBase || !this.shouldBeConnected) {
        this.connectInFlight = false;
        if (!this.shouldBeConnected) {
          this.setState('disconnected');
        } else {
          this.scheduleReconnect();
        }
        return;
      }

      const urlObj = new URL(wsBase);
      urlObj.searchParams.set('token', token);
      const factory =
        this.options.webSocketFactory ??
        ((targetUrl: string) => new WebSocket(targetUrl) as unknown as WebSocketLike);

      const ws = factory(urlObj.toString());
      this.socket = ws;

      ws.onopen = () => {
        if (this.socket !== ws || !this.shouldBeConnected) return;
        this.hasOpenedCurrentSocket = true;
        this.connectInFlight = false;
        this.reconnectAttempts = 0;
        this.setState('connected');
        this.startHeartbeat();

        for (const [roomId, cursor] of this.roomSubscriptions.entries()) {
          this.sendFrame({
            type: 'room.subscribe',
            roomId,
            ...(cursor ? { after: cursor } : {}),
          });
        }
        for (const spaceId of this.spaceSubscriptions.values()) {
          this.sendFrame({ type: 'space.subscribe', spaceId });
        }
        for (const sessionId of this.sessionSubscriptions.values()) {
          this.sendFrame({ type: 'session.subscribe', sessionId });
        }
        for (const [threadId, cursor] of this.dmSubscriptions.entries()) {
          this.sendFrame({
            type: 'dm.subscribe',
            threadId,
            ...(cursor ? { after: cursor } : {}),
          });
        }
      };

      ws.onmessage = (evt) => {
        if (typeof evt.data !== 'string') return;
        let parsed: MessagingServerEvent;
        try {
          const raw = JSON.parse(evt.data) as Record<string, unknown>;
          if (!raw.type && typeof raw.event === 'string' && typeof raw.eventId === 'string') {
            parsed = { ...(raw as unknown as Room2EventEnvelope), type: 'room2.event' };
          } else {
            parsed = raw as unknown as MessagingServerEvent;
          }
        } catch {
          return;
        }

        if (parsed.type === 'session.revoked') {
          this.shouldBeConnected = false;
          this.clearReconnectTimer();
          this.clearHeartbeat();
          this.setState('disconnected');
          this.options.onSessionRevoked?.(parsed.reason);
          for (const listener of this.eventListeners) {
            listener(parsed);
          }
          try {
            ws.close(4001, parsed.reason);
          } catch {
            // Ignore close errors on terminating socket
          }
          return;
        }

        if (parsed.type === 'room.subscribed' || parsed.type === 'room.sync') {
          if (parsed.syncCursor) {
            this.roomSubscriptions.set(parsed.roomId, parsed.syncCursor);
          }
        } else if (parsed.type === 'room.message.created') {
          this.roomSubscriptions.set(parsed.roomId, parsed.cursor);
        } else if (parsed.type === 'room.ended' || parsed.type === 'room.unsubscribed') {
          this.roomSubscriptions.delete(parsed.roomId);
        } else if (parsed.type === 'space.unsubscribed') {
          this.spaceSubscriptions.delete(parsed.spaceId);
        } else if (parsed.type === 'session.unsubscribed') {
          this.sessionSubscriptions.delete(parsed.sessionId);
        } else if (parsed.type === 'room2.event' && parsed.event === 'session.ended' && parsed.sessionId) {
          this.sessionSubscriptions.delete(parsed.sessionId);
        } else if (parsed.type === 'dm.subscribed') {
          if (parsed.syncCursor) {
            this.dmSubscriptions.set(parsed.threadId, parsed.syncCursor);
          }
        } else if (parsed.type === 'dm.sync') {
          if (parsed.syncCursor) {
            this.dmSubscriptions.set(parsed.thread.id, parsed.syncCursor);
          }
        } else if (parsed.type === 'dm.message.created') {
          this.dmSubscriptions.set(parsed.threadId, parsed.cursor);
        }

        for (const listener of this.eventListeners) {
          listener(parsed);
        }
      };

      ws.onerror = () => {
        // Error handler is followed by onclose in WebSocket implementations
      };

      ws.onclose = (evt) => {
        if (this.socket !== ws) return;
        this.socket = null;
        this.connectInFlight = false;
        this.clearHeartbeat();

        if (!this.shouldBeConnected) {
          this.setState('disconnected');
          return;
        }

        if (evt?.code === 4001 || evt?.code === 4401 || evt?.code === 4403) {
          this.shouldBeConnected = false;
          this.clearReconnectTimer();
          this.setState('disconnected');
          if (evt.code === 4001) {
            this.options.onSessionRevoked?.(evt.reason || 'session_revoked');
          }
          return;
        }

        const closedBeforeOpen = !this.hasOpenedCurrentSocket;
        const maxAttempts = this.options.maxReconnectAttempts ?? 12;
        if (this.reconnectAttempts >= maxAttempts) {
          this.setState('disconnected');
          return;
        }

        this.setState('reconnecting');

        if (closedBeforeOpen && this.options.refreshAccessToken) {
          void this.options
            .refreshAccessToken()
            .then((refreshedToken) => {
              if (!this.shouldBeConnected) return;
              if (!refreshedToken && !this.options.getAccessToken()) {
                this.setState('disconnected');
                return;
              }
              this.scheduleReconnect();
            })
            .catch(() => {
              if (this.shouldBeConnected) this.scheduleReconnect();
            });
          return;
        }

        this.scheduleReconnect();
      };
    } catch {
      this.connectInFlight = false;
      if (this.shouldBeConnected) {
        this.scheduleReconnect();
      } else {
        this.setState('disconnected');
      }
    }
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    const baseDelay = this.options.baseReconnectDelayMs ?? 1_000;
    const maxDelay = this.options.maxReconnectDelayMs ?? 15_000;
    const exp = Math.min(maxDelay, baseDelay * Math.pow(2, this.reconnectAttempts));
    const jitter = Math.round(exp * 0.2 * Math.random());
    this.reconnectAttempts += 1;
    this.setState('reconnecting');
    this.reconnectTimer = setTimeout(() => {
      void this.openSocket();
    }, exp + jitter);
  }
}
