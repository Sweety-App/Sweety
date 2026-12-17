import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useSession } from '@/context/session';
import {
  ApiError,
  api,
  getCurrentAccessToken,
  getErrorMessage,
  refreshAuthTokenForRealtime,
} from '@/services/api';
import {
  type PendingDmMessageItem,
  type PendingOutboxSnapshot,
  type PendingRoomMessageItem,
  createMessageIdempotencyKey,
  loadOutboxSnapshot,
  removePendingDmItem,
  removePendingRoomItem,
  saveOutboxSnapshot,
  upsertPendingDmItem,
  upsertPendingRoomItem,
} from '@/services/realtime/messageOutbox';
import {
  type MessagingServerEvent,
  MessagingSocketClient,
  type MessagingSocketConnectionState,
} from '@/services/realtime/messagingSocket';
import type {
  DmMessage,
  DmThreadSummary,
  RoomChatMessage,
  RoomGiftDeliveredEvent,
  RoomGiftFeedItem,
} from '@/types/api';

type RoomMessagesCache = {
  messages: RoomChatMessage[];
  nextCursor?: string | null;
  syncCursor?: string | null;
};

type DmMessagesCache = {
  thread: DmThreadSummary;
  messages: DmMessage[];
  nextCursor?: string | null;
  syncCursor?: string | null;
};

type RoomGiftFeedCache = {
  gifts: RoomGiftFeedItem[];
  nextCursor?: string | null;
};

type DmInboxCache = {
  threads: DmThreadSummary[];
  nextCursor?: string | null;
};

interface MessagingContextValue {
  connectionState: MessagingSocketConnectionState;
  outbox: PendingOutboxSnapshot;
  confirmedKeys: ReadonlySet<string>;
  roomGiftAlerts: Record<string, RoomGiftDeliveredEvent[]>;
  dismissRoomGiftAlert: (roomId: string, giftTransactionId: string) => void;
  subscribeRoom: (roomId: string, syncCursor?: string | null) => void;
  unsubscribeRoom: (roomId: string) => void;
  updateRoomSyncCursor: (roomId: string, syncCursor?: string | null) => void;
  subscribeDm: (threadId: string, syncCursor?: string | null) => void;
  unsubscribeDm: (threadId: string) => void;
  updateDmSyncCursor: (threadId: string, syncCursor?: string | null) => void;
  sendRoomMessageOptimistic: (roomId: string, body: string) => Promise<boolean>;
  retryRoomMessage: (roomId: string, idempotencyKey: string) => Promise<boolean>;
  dismissFailedRoomMessage: (roomId: string, idempotencyKey: string) => void;
  sendDmMessageOptimistic: (threadId: string, body: string) => Promise<boolean>;
  retryDmMessage: (threadId: string, idempotencyKey: string) => Promise<boolean>;
  dismissFailedDmMessage: (threadId: string, idempotencyKey: string) => void;
  flushAutoRetryMessages: () => Promise<void>;
  reconnectRealtime: () => void;
}

const MessagingContext = createContext<MessagingContextValue | null>(null);

const EMPTY_OUTBOX: PendingOutboxSnapshot = { room: {}, dm: {} };

function sortThreadsByRecent(threads: DmThreadSummary[]): DmThreadSummary[] {
  return [...threads].sort((a, b) => {
    const tsA = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
    const tsB = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
    return tsB - tsA;
  });
}

function appendUniqueRoomMessages(
  existing: RoomChatMessage[],
  incoming: RoomChatMessage[],
): RoomChatMessage[] {
  if (incoming.length === 0) return existing;
  const seen = new Set(existing.map((m) => m.id));
  const additions = incoming.filter((m) => !seen.has(m.id));
  if (additions.length === 0) return existing;
  return [...existing, ...additions.map((m) => ({ ...m, clientStatus: 'sent' as const }))];
}

function appendUniqueDmMessages(existing: DmMessage[], incoming: DmMessage[]): DmMessage[] {
  if (incoming.length === 0) return existing;
  const seen = new Set(existing.map((m) => m.id));
  const additions = incoming.filter((m) => !seen.has(m.id));
  if (additions.length === 0) return existing;
  return [...existing, ...additions.map((m) => ({ ...m, clientStatus: 'sent' as const }))];
}

function isRetryableNetworkFailure(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  return error.isNetworkError || error.isTimeout || error.status === 0 || error.status >= 500;
}

export function MessagingProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const { isHydrated, isAuthenticated, user } = useSession();

  const [connectionState, setConnectionState] =
    useState<MessagingSocketConnectionState>('disconnected');
  const [outbox, setOutbox] = useState<PendingOutboxSnapshot>(EMPTY_OUTBOX);
  const [confirmedKeys, setConfirmedKeys] = useState<Set<string>>(() => new Set());
  const [roomGiftAlerts, setRoomGiftAlerts] = useState<Record<string, RoomGiftDeliveredEvent[]>>(
    {},
  );

  const outboxRef = useRef<PendingOutboxSnapshot>(EMPTY_OUTBOX);
  const userRef = useRef(user);
  userRef.current = user;
  const inflightKeysRef = useRef<Set<string>>(new Set());
  const seenGiftIdsRef = useRef<Set<string>>(new Set());

  const socketRef = useRef<MessagingSocketClient | null>(null);
  if (!socketRef.current) {
    socketRef.current = new MessagingSocketClient({
      getAccessToken: getCurrentAccessToken,
      refreshAccessToken: refreshAuthTokenForRealtime,
    });
  }

  const updateOutboxState = useCallback(
    (updater: (prev: PendingOutboxSnapshot) => PendingOutboxSnapshot) => {
      setOutbox((prev) => {
        const next = updater(prev);
        outboxRef.current = next;
        const uid = userRef.current?.id;
        if (uid) {
          void saveOutboxSnapshot(uid, next);
        }
        return next;
      });
    },
    [],
  );

  const markKeyConfirmed = useCallback((key: string) => {
    setConfirmedKeys((prev) => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  }, []);

  const dismissRoomGiftAlert = useCallback((roomId: string, giftTransactionId: string) => {
    setRoomGiftAlerts((prev) => {
      const current = prev[roomId];
      if (!current) return prev;
      const next = current.filter((item) => item.giftTransactionId !== giftTransactionId);
      if (next.length === 0) {
        const clone = { ...prev };
        delete clone[roomId];
        return clone;
      }
      return { ...prev, [roomId]: next };
    });
  }, []);

  const handleServerEvent = useCallback(
    (event: MessagingServerEvent) => {
      if (event.type === 'room.message.created') {
        queryClient.setQueryData<RoomMessagesCache>(
          ['room', event.roomId, 'messages'],
          (old) => {
            const base: RoomMessagesCache = old ?? {
              messages: [],
              nextCursor: null,
              syncCursor: null,
            };
            return {
              ...base,
              messages: appendUniqueRoomMessages(base.messages, [event.message]),
              syncCursor: event.cursor,
            };
          },
        );
        return;
      }

      if (event.type === 'room.sync') {
        queryClient.setQueryData<RoomMessagesCache>(
          ['room', event.roomId, 'messages'],
          (old) => {
            const base: RoomMessagesCache = old ?? {
              messages: [],
              nextCursor: null,
              syncCursor: null,
            };
            return {
              ...base,
              messages: appendUniqueRoomMessages(base.messages, event.messages),
              syncCursor: event.syncCursor ?? base.syncCursor ?? null,
            };
          },
        );
        return;
      }

      if (event.type === 'room.ended') {
        void queryClient.invalidateQueries({ queryKey: ['room', event.roomId] });
        return;
      }

      if (event.type === 'dm.message.created') {
        queryClient.setQueryData<DmMessagesCache>(
          ['dm', 'thread', event.threadId],
          (old) => {
            if (!old) return old;
            return {
              ...old,
              messages: appendUniqueDmMessages(old.messages, [event.message]),
              syncCursor: event.cursor,
            };
          },
        );
        return;
      }

      if (event.type === 'dm.sync') {
        queryClient.setQueryData<DmMessagesCache>(
          ['dm', 'thread', event.thread.id],
          (old) => ({
            thread: event.thread,
            messages: appendUniqueDmMessages(old?.messages ?? [], event.messages),
            nextCursor: old?.nextCursor ?? null,
            syncCursor: event.syncCursor ?? old?.syncCursor ?? null,
          }),
        );
        return;
      }

      if (event.type === 'dm.inbox.updated') {
        queryClient.setQueryData<DmInboxCache>(['dm', 'threads'], (old) => {
          const list = old?.threads ?? [];
          const nextList = sortThreadsByRecent([
            event.thread,
            ...list.filter((t) => t.id !== event.thread.id),
          ]);
          return { ...old, threads: nextList };
        });
        queryClient.setQueryData<DmMessagesCache>(
          ['dm', 'thread', event.thread.id],
          (old) => (old ? { ...old, thread: event.thread } : old),
        );
        return;
      }

      if (event.type === 'dm.thread.read') {
        queryClient.setQueryData<DmInboxCache>(['dm', 'threads'], (old) => {
          if (!old) return old;
          return {
            ...old,
            threads: old.threads.map((t) =>
              t.id === event.threadId ? { ...t, unreadCount: event.unreadCount } : t,
            ),
          };
        });
        return;
      }

      if (event.type === 'room.gift.delivered') {
        const g = event.gift;
        if (seenGiftIdsRef.current.has(g.giftTransactionId)) return;
        seenGiftIdsRef.current.add(g.giftTransactionId);

        queryClient.setQueryData<RoomGiftFeedCache>(['room', event.roomId, 'gifts'], (old) => {
          const prevList = old?.gifts ?? [];
          if (prevList.some((item) => item.id === g.giftTransactionId)) return old;
          const nextItem: RoomGiftFeedItem = {
            id: g.giftTransactionId,
            roomId: g.roomId,
            giftId: g.giftId,
            giftName: g.giftName,
            iconKey: g.iconKey,
            category: g.category,
            quantity: g.quantity,
            unitCoinCost: g.unitCoinCost,
            totalCoinCost: g.totalCoinCost,
            deliveryStatus: 'delivered',
            sender: g.sender,
            recipient: g.recipient,
            createdAt: g.deliveredAt,
          };
          return {
            gifts: [nextItem, ...prevList],
            nextCursor: old?.nextCursor ?? null,
          };
        });

        setRoomGiftAlerts((prev) => {
          const queue = prev[event.roomId] ?? [];
          if (queue.some((q) => q.giftTransactionId === g.giftTransactionId)) return prev;
          return {
            ...prev,
            [event.roomId]: [...queue, g].slice(-5),
          };
        });

        const uid = userRef.current?.id;
        if (uid && (g.sender.id === uid || g.recipient.id === uid)) {
          void queryClient.invalidateQueries({ queryKey: ['wallet'] });
          void queryClient.invalidateQueries({ queryKey: ['gifts', 'history'] });
          void queryClient.invalidateQueries({ queryKey: ['notifications'] });
        }
        return;
      }

      if (event.type === 'social.relationship.updated') {
        void queryClient.invalidateQueries({ queryKey: ['friends'] });
        void queryClient.invalidateQueries({ queryKey: ['friends', 'requests'] });
        void queryClient.invalidateQueries({ queryKey: ['users', event.peerUserId] });
        void queryClient.invalidateQueries({ queryKey: ['search', 'users'] });
        void queryClient.invalidateQueries({ queryKey: ['notifications'] });
        void queryClient.invalidateQueries({ queryKey: ['blocks'] });
      }
    },
    [queryClient],
  );

  const deliverRoomPendingItem = useCallback(
    async (item: PendingRoomMessageItem): Promise<boolean> => {
      if (inflightKeysRef.current.has(item.idempotencyKey)) return false;
      inflightKeysRef.current.add(item.idempotencyKey);

      updateOutboxState((prev) =>
        upsertPendingRoomItem(prev, {
          ...item,
          status: 'sending',
          errorMessage: undefined,
        }),
      );

      try {
        const res = await api.sendRoomMessage(item.roomId, item.body, item.idempotencyKey);
        markKeyConfirmed(item.idempotencyKey);
        updateOutboxState((prev) => removePendingRoomItem(prev, item.roomId, item.idempotencyKey));
        queryClient.setQueryData<RoomMessagesCache>(
          ['room', item.roomId, 'messages'],
          (old) => {
            const base: RoomMessagesCache = old ?? {
              messages: [],
              nextCursor: null,
              syncCursor: null,
            };
            return {
              ...base,
              messages: appendUniqueRoomMessages(base.messages, [
                { ...res.message, idempotencyKey: item.idempotencyKey },
              ]),
            };
          },
        );
        return true;
      } catch (error) {
        updateOutboxState((prev) =>
          upsertPendingRoomItem(prev, {
            ...item,
            status: 'failed',
            errorMessage: getErrorMessage(error),
            autoRetry: isRetryableNetworkFailure(error),
          }),
        );
        return false;
      } finally {
        inflightKeysRef.current.delete(item.idempotencyKey);
      }
    },
    [markKeyConfirmed, queryClient, updateOutboxState],
  );

  const deliverDmPendingItem = useCallback(
    async (item: PendingDmMessageItem): Promise<boolean> => {
      if (inflightKeysRef.current.has(item.idempotencyKey)) return false;
      inflightKeysRef.current.add(item.idempotencyKey);

      updateOutboxState((prev) =>
        upsertPendingDmItem(prev, {
          ...item,
          status: 'sending',
          errorMessage: undefined,
        }),
      );

      try {
        const res = await api.sendDmMessage(item.threadId, item.body, item.idempotencyKey);
        markKeyConfirmed(item.idempotencyKey);
        updateOutboxState((prev) => removePendingDmItem(prev, item.threadId, item.idempotencyKey));

        queryClient.setQueryData<DmMessagesCache>(['dm', 'thread', item.threadId], (old) => {
          if (!old) return old;
          return {
            ...old,
            messages: appendUniqueDmMessages(old.messages, [
              { ...res.message, idempotencyKey: item.idempotencyKey },
            ]),
          };
        });
        queryClient.setQueryData<DmInboxCache>(['dm', 'threads'], (old) => {
          if (!old) return old;
          const nextThreads = sortThreadsByRecent(
            old.threads.map((t) =>
              t.id === item.threadId
                ? {
                    ...t,
                    lastMessageBody: res.message.body,
                    lastMessageAt: res.message.createdAt,
                  }
                : t,
            ),
          );
          return { ...old, threads: nextThreads };
        });
        return true;
      } catch (error) {
        updateOutboxState((prev) =>
          upsertPendingDmItem(prev, {
            ...item,
            status: 'failed',
            errorMessage: getErrorMessage(error),
            autoRetry: isRetryableNetworkFailure(error),
          }),
        );
        return false;
      } finally {
        inflightKeysRef.current.delete(item.idempotencyKey);
      }
    },
    [markKeyConfirmed, queryClient, updateOutboxState],
  );

  const flushAutoRetryMessages = useCallback(async () => {
    const snap = outboxRef.current;
    const roomItems = Object.values(snap.room)
      .flat()
      .filter((item) => item.status === 'sending' || (item.status === 'failed' && item.autoRetry));
    const dmItems = Object.values(snap.dm)
      .flat()
      .filter((item) => item.status === 'sending' || (item.status === 'failed' && item.autoRetry));

    for (const item of roomItems) {
      await deliverRoomPendingItem(item);
    }
    for (const item of dmItems) {
      await deliverDmPendingItem(item);
    }
  }, [deliverDmPendingItem, deliverRoomPendingItem]);

  useEffect(() => {
    const socket = socketRef.current!;
    const unsubState = socket.onConnectionStateChange(setConnectionState);
    const unsubEvents = socket.onEvent(handleServerEvent);

    return () => {
      unsubState();
      unsubEvents();
      socket.disconnect();
    };
  }, [handleServerEvent]);

  useEffect(() => {
    const socket = socketRef.current!;
    if (!isHydrated) return;

    if (!isAuthenticated || !user?.id) {
      socket.disconnect();
      outboxRef.current = EMPTY_OUTBOX;
      setOutbox(EMPTY_OUTBOX);
      setConfirmedKeys(new Set());
      setRoomGiftAlerts({});
      seenGiftIdsRef.current.clear();
      return;
    }

    let cancelled = false;
    void loadOutboxSnapshot(user.id).then((loaded) => {
      if (cancelled) return;
      outboxRef.current = loaded;
      setOutbox(loaded);
    });
    socket.connect();

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, isHydrated, user?.id]);

  useEffect(() => {
    if (connectionState === 'connected' && isAuthenticated) {
      void flushAutoRetryMessages();
    }
  }, [connectionState, flushAutoRetryMessages, isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        socketRef.current?.reconnectNow();
      }
    });
    return () => sub.remove();
  }, [isAuthenticated]);

  const sendRoomMessageOptimistic = useCallback(
    async (roomId: string, rawBody: string): Promise<boolean> => {
      const currentUser = userRef.current;
      const body = rawBody.trim();
      if (!currentUser || !body) return false;
      const pendingItem: PendingRoomMessageItem = {
        idempotencyKey: createMessageIdempotencyKey(),
        roomId,
        body,
        sender: {
          id: currentUser.id,
          username: currentUser.username,
          displayName: currentUser.displayName,
          avatarId: currentUser.avatarId,
        },
        createdAt: new Date().toISOString(),
        status: 'sending',
      };
      return deliverRoomPendingItem(pendingItem);
    },
    [deliverRoomPendingItem],
  );

  const retryRoomMessage = useCallback(
    async (roomId: string, idempotencyKey: string): Promise<boolean> => {
      const target = outboxRef.current.room[roomId]?.find(
        (m) => m.idempotencyKey === idempotencyKey,
      );
      if (!target) return false;
      return deliverRoomPendingItem(target);
    },
    [deliverRoomPendingItem],
  );

  const dismissFailedRoomMessage = useCallback(
    (roomId: string, idempotencyKey: string) => {
      updateOutboxState((prev) => removePendingRoomItem(prev, roomId, idempotencyKey));
    },
    [updateOutboxState],
  );

  const sendDmMessageOptimistic = useCallback(
    async (threadId: string, rawBody: string): Promise<boolean> => {
      const currentUser = userRef.current;
      const body = rawBody.trim();
      if (!currentUser || !body) return false;
      const pendingItem: PendingDmMessageItem = {
        idempotencyKey: createMessageIdempotencyKey(),
        threadId,
        senderId: currentUser.id,
        body,
        createdAt: new Date().toISOString(),
        status: 'sending',
      };
      return deliverDmPendingItem(pendingItem);
    },
    [deliverDmPendingItem],
  );

  const retryDmMessage = useCallback(
    async (threadId: string, idempotencyKey: string): Promise<boolean> => {
      const target = outboxRef.current.dm[threadId]?.find(
        (m) => m.idempotencyKey === idempotencyKey,
      );
      if (!target) return false;
      return deliverDmPendingItem(target);
    },
    [deliverDmPendingItem],
  );

  const dismissFailedDmMessage = useCallback(
    (threadId: string, idempotencyKey: string) => {
      updateOutboxState((prev) => removePendingDmItem(prev, threadId, idempotencyKey));
    },
    [updateOutboxState],
  );

  const value: MessagingContextValue = {
    connectionState,
    outbox,
    confirmedKeys,
    roomGiftAlerts,
    dismissRoomGiftAlert,
    subscribeRoom: (roomId, syncCursor) => socketRef.current?.subscribeRoom(roomId, syncCursor),
    unsubscribeRoom: (roomId) => socketRef.current?.unsubscribeRoom(roomId),
    updateRoomSyncCursor: (roomId, syncCursor) =>
      socketRef.current?.setRoomSyncCursor(roomId, syncCursor ?? null),
    subscribeDm: (threadId, syncCursor) => socketRef.current?.subscribeDm(threadId, syncCursor),
    unsubscribeDm: (threadId) => socketRef.current?.unsubscribeDm(threadId),
    updateDmSyncCursor: (threadId, syncCursor) =>
      socketRef.current?.setDmSyncCursor(threadId, syncCursor ?? null),
    sendRoomMessageOptimistic,
    retryRoomMessage,
    dismissFailedRoomMessage,
    sendDmMessageOptimistic,
    retryDmMessage,
    dismissFailedDmMessage,
    flushAutoRetryMessages,
    reconnectRealtime: () => socketRef.current?.reconnectNow(),
  };

  return <MessagingContext.Provider value={value}>{children}</MessagingContext.Provider>;
}

export function useMessaging(): MessagingContextValue {
  const ctx = useContext(MessagingContext);
  if (!ctx) {
    throw new Error('useMessaging must be used inside MessagingProvider');
  }
  return ctx;
}
