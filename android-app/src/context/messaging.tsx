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
  clearPendingRoomItems,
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
  Room2EventEnvelope,
  RoomChatMessage,
  RoomGiftDeliveredEvent,
  RoomGiftFeedItem,
  SessionSeatItem,
  SessionSeatsSnapshotResponse,
  VoiceSessionDetail,
} from '@/types/api';

type RoomMessagesCache = {
  messages: RoomChatMessage[];
  nextCursor?: string | null;
  syncCursor?: string | null;
  chatClearVersion?: number;
  chatClearedAt?: string | null;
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
  subscribedSessionIds: ReadonlySet<string>;
  outbox: PendingOutboxSnapshot;
  confirmedKeys: ReadonlySet<string>;
  roomGiftAlerts: Record<string, RoomGiftDeliveredEvent[]>;
  dismissRoomGiftAlert: (roomId: string, giftTransactionId: string) => void;
  subscribeRoom: (roomId: string, syncCursor?: string | null) => void;
  unsubscribeRoom: (roomId: string) => void;
  updateRoomSyncCursor: (roomId: string, syncCursor?: string | null) => void;
  subscribeSpace: (spaceId: string) => void;
  unsubscribeSpace: (spaceId: string) => void;
  subscribeSession: (sessionId: string) => void;
  unsubscribeSession: (sessionId: string) => void;
  recentRoom2Events: Room2EventEnvelope[];
  roomChatClearVersions: Record<string, number>;
  clearRoomChatState: (sessionId: string, clearVersion: number, clearedAtIso?: string) => void;
  sendSessionMessageOptimistic: (sessionId: string, body: string) => Promise<boolean>;
  retrySessionMessage: (sessionId: string, idempotencyKey: string) => Promise<boolean>;
  dismissFailedSessionMessage: (sessionId: string, idempotencyKey: string) => void;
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
  const { isHydrated, isAuthenticated, user, invalidateSessionFromRealtime } = useSession();
  const invalidateRef = useRef(invalidateSessionFromRealtime);
  invalidateRef.current = invalidateSessionFromRealtime;

  const [connectionState, setConnectionState] =
    useState<MessagingSocketConnectionState>('disconnected');
  const [subscribedSessionIds, setSubscribedSessionIds] = useState<Set<string>>(() => new Set());
  const [outbox, setOutbox] = useState<PendingOutboxSnapshot>(EMPTY_OUTBOX);
  const [confirmedKeys, setConfirmedKeys] = useState<Set<string>>(() => new Set());
  const [roomGiftAlerts, setRoomGiftAlerts] = useState<Record<string, RoomGiftDeliveredEvent[]>>(
    {},
  );
  const [recentRoom2Events, setRecentRoom2Events] = useState<Room2EventEnvelope[]>([]);
  const [roomChatClearVersions, setRoomChatClearVersions] = useState<Record<string, number>>({});
  const deliverSessionPendingItemRef = useRef<(item: PendingRoomMessageItem) => Promise<boolean>>(
    async () => false,
  );

  const outboxRef = useRef<PendingOutboxSnapshot>(EMPTY_OUTBOX);
  const userRef = useRef(user);
  userRef.current = user;
  const inflightKeysRef = useRef<Set<string>>(new Set());
  const seenGiftIdsRef = useRef<Set<string>>(new Set());
  const seenRoomEventIdsRef = useRef<Set<string>>(new Set());
  const lastRoomVersionRef = useRef<Map<string, number>>(new Map());
  const lastSessionSeatVersionRef = useRef<Map<string, number>>(new Map());

  const socketRef = useRef<MessagingSocketClient | null>(null);
  if (!socketRef.current) {
    socketRef.current = new MessagingSocketClient({
      getAccessToken: getCurrentAccessToken,
      refreshAccessToken: refreshAuthTokenForRealtime,
      onSessionRevoked: () => {
        void invalidateRef.current();
      },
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

  const clearRoomChatState = useCallback(
    (sessionId: string, clearVersion: number, clearedAtIso?: string) => {
      updateOutboxState((prev) => clearPendingRoomItems(prev, sessionId, clearedAtIso));
      const clearTs = clearedAtIso ? new Date(clearedAtIso).getTime() : NaN;
      queryClient.setQueryData<RoomMessagesCache>(['session', sessionId, 'messages'], (old) => {
        const preserved = Number.isFinite(clearTs)
          ? (old?.messages ?? []).filter((m) => {
              const mts = new Date(m.createdAt).getTime();
              return Number.isFinite(mts) && mts > clearTs;
            })
          : [];
        return {
          messages: preserved,
          nextCursor: null,
          syncCursor: null,
          chatClearVersion: clearVersion,
          chatClearedAt: clearedAtIso ?? new Date().toISOString(),
        };
      });
      queryClient.setQueryData<{ session: VoiceSessionDetail }>(['session', sessionId], (old) =>
        old?.session
          ? {
              session: {
                ...old.session,
                chatClearVersion: clearVersion,
                chatClearedAt: clearedAtIso ?? old.session.chatClearedAt ?? null,
              },
            }
          : old,
      );
      setRoomChatClearVersions((prev) => ({
        ...prev,
        [sessionId]: Math.max(prev[sessionId] ?? 0, clearVersion),
      }));
    },
    [queryClient, updateOutboxState],
  );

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

      if (event.type === 'room.subscribed') {
        void queryClient.invalidateQueries({ queryKey: ['room', event.roomId, 'snapshot'] });
        void queryClient.invalidateQueries({ queryKey: ['room', event.roomId] });
        void queryClient.invalidateQueries({ queryKey: ['room', event.roomId, 'participants'] });
        return;
      }

      if (event.type === 'room.unsubscribed') {
        if (event.reason === 'kick' || event.reason === 'room_ban' || event.reason === 'left') {
          void queryClient.invalidateQueries({ queryKey: ['room', event.roomId] });
          void queryClient.invalidateQueries({ queryKey: ['room', event.roomId, 'snapshot'] });
        }
        return;
      }

      if (event.type === 'room.event') {
        const roomEvt = event.event;
        if (seenRoomEventIdsRef.current.has(roomEvt.eventId)) return;
        seenRoomEventIdsRef.current.add(roomEvt.eventId);
        if (seenRoomEventIdsRef.current.size > 1000) {
          seenRoomEventIdsRef.current.clear();
          seenRoomEventIdsRef.current.add(roomEvt.eventId);
        }

        const prevVersion = lastRoomVersionRef.current.get(roomEvt.roomId) ?? 0;
        if (roomEvt.version < prevVersion) {
          // Ignore stale out-of-order room events
          return;
        }
        lastRoomVersionRef.current.set(roomEvt.roomId, roomEvt.version);

        if (roomEvt.type === 'room.ended') {
          void queryClient.invalidateQueries({ queryKey: ['room', roomEvt.roomId] });
          void queryClient.invalidateQueries({ queryKey: ['room', roomEvt.roomId, 'snapshot'] });
          void queryClient.invalidateQueries({ queryKey: ['rooms'] });
          return;
        }

        if (roomEvt.type.startsWith('speaker_request.')) {
          void queryClient.invalidateQueries({ queryKey: ['room', roomEvt.roomId, 'speaker-requests'] });
        }

        void queryClient.invalidateQueries({ queryKey: ['room', roomEvt.roomId, 'snapshot'] });
        void queryClient.invalidateQueries({ queryKey: ['room', roomEvt.roomId] });
        void queryClient.invalidateQueries({ queryKey: ['room', roomEvt.roomId, 'participants'] });
        return;
      }

      if (event.type === 'room.ended') {
        void queryClient.invalidateQueries({ queryKey: ['room', event.roomId] });
        void queryClient.invalidateQueries({ queryKey: ['room', event.roomId, 'snapshot'] });
        void queryClient.invalidateQueries({ queryKey: ['rooms'] });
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
        void queryClient.invalidateQueries({ queryKey: ['discovery', 'people'] });
        void queryClient.invalidateQueries({ queryKey: ['notifications'] });
        void queryClient.invalidateQueries({ queryKey: ['blocks'] });
        return;
      }

      if (event.type === 'space.subscribed') {
        void queryClient.invalidateQueries({ queryKey: ['space', event.spaceId] });
        return;
      }

      if (event.type === 'session.subscribed' && event.sessionId) {
        setSubscribedSessionIds((prev) => new Set(prev).add(event.sessionId));
        void queryClient.invalidateQueries({ queryKey: ['session', event.sessionId] });
        return;
      }

      if (event.type === 'session.unsubscribed' && event.sessionId) {
        setSubscribedSessionIds((prev) => {
          const next = new Set(prev);
          next.delete(event.sessionId!);
          return next;
        });
        return;
      }

      if (event.type === 'room2.event') {
        const envEvt: Room2EventEnvelope = event;
        if (seenRoomEventIdsRef.current.has(envEvt.eventId)) return;
        seenRoomEventIdsRef.current.add(envEvt.eventId);
        if (seenRoomEventIdsRef.current.size > 1000) {
          seenRoomEventIdsRef.current.clear();
          seenRoomEventIdsRef.current.add(envEvt.eventId);
        }

        setRecentRoom2Events((prev) => [...prev.slice(-29), envEvt]);

        if (envEvt.event === 'session.chat.message_created' && envEvt.sessionId) {
          const msg = envEvt.payload.message as RoomChatMessage | undefined;
          if (msg) {
            queryClient.setQueryData<{ messages: RoomChatMessage[]; nextCursor?: string | null }>(
              ['session', envEvt.sessionId, 'messages'],
              (old) => ({
                messages: appendUniqueRoomMessages(old?.messages ?? [], [msg]),
                nextCursor: old?.nextCursor ?? null,
              }),
            );
          }
          return;
        }

        if (envEvt.event === 'session.chat.message_deleted' && envEvt.sessionId) {
          const deletedId = String(envEvt.payload.messageId ?? '');
          if (deletedId) {
            queryClient.setQueryData<{ messages: RoomChatMessage[]; nextCursor?: string | null }>(
              ['session', envEvt.sessionId, 'messages'],
              (old) =>
                old
                  ? { ...old, messages: old.messages.filter((m) => m.id !== deletedId) }
                  : old,
            );
          }
          return;
        }

        if (
          (envEvt.event === 'session.chat.cleared' || envEvt.payload.type === 'ROOM_CHAT_CLEARED') &&
          envEvt.sessionId
        ) {
          const clearVer =
            typeof envEvt.payload.clearVersion === 'number' ? envEvt.payload.clearVersion : Date.now();
          const clearedAtIso =
            typeof envEvt.payload.clearedAt === 'string' ? envEvt.payload.clearedAt : undefined;
          clearRoomChatState(envEvt.sessionId, clearVer, clearedAtIso);
          return;
        }

        if (envEvt.event === 'session.gift.delivered' && envEvt.sessionId) {
          const g = envEvt.payload.deliveryEvent as RoomGiftDeliveredEvent | undefined;
          const giftChatMsg = envEvt.payload.chatMessage as RoomChatMessage | undefined;
          const sessId = envEvt.sessionId;
          if (giftChatMsg) {
            queryClient.setQueryData<{ messages: RoomChatMessage[]; nextCursor?: string | null }>(
              ['session', sessId, 'messages'],
              (old) => ({
                messages: appendUniqueRoomMessages(old?.messages ?? [], [giftChatMsg]),
                nextCursor: old?.nextCursor ?? null,
              }),
            );
          }
          if (g && !seenGiftIdsRef.current.has(g.giftTransactionId)) {
            seenGiftIdsRef.current.add(g.giftTransactionId);
            queryClient.setQueryData<RoomGiftFeedCache>(['session', sessId, 'gifts'], (old) => {
              const prevList = old?.gifts ?? [];
              if (prevList.some((item) => item.id === g.giftTransactionId)) return old;
              const nextItem: RoomGiftFeedItem = {
                id: g.giftTransactionId,
                roomId: sessId,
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
              return { gifts: [nextItem, ...prevList], nextCursor: old?.nextCursor ?? null };
            });

            setRoomGiftAlerts((prev) => {
              const queue = prev[sessId] ?? [];
              if (queue.some((q) => q.giftTransactionId === g.giftTransactionId)) return prev;
              return { ...prev, [sessId]: [...queue, g].slice(-5) };
            });

            const uid = userRef.current?.id;
            if (uid && (g.sender.id === uid || g.recipient.id === uid)) {
              void queryClient.invalidateQueries({ queryKey: ['wallet'] });
              void queryClient.invalidateQueries({ queryKey: ['gifts', 'history'] });
              void queryClient.invalidateQueries({ queryKey: ['notifications'] });
            }
          }
          return;
        }

        if (envEvt.spaceId) {
          if (envEvt.event === 'space.follow.updated') {
            const myUid = userRef.current?.id;
            const targetFollowUid = typeof envEvt.payload.userId === 'string' ? envEvt.payload.userId : null;
            const isMine = Boolean(myUid && targetFollowUid === myUid);
            const nextFollowerCount =
              typeof envEvt.payload.followerCount === 'number'
                ? (envEvt.payload.followerCount as number)
                : undefined;
            const nextIsFollowing =
              isMine && typeof envEvt.payload.isFollowing === 'boolean'
                ? (envEvt.payload.isFollowing as boolean)
                : undefined;

            if (nextFollowerCount !== undefined || nextIsFollowing !== undefined) {
              queryClient.setQueryData<{ space?: { followerCount?: number; isFollowing?: boolean } }>(
                ['space', envEvt.spaceId],
                (old) =>
                  old?.space
                    ? {
                        ...old,
                        space: {
                          ...old.space,
                          ...(nextFollowerCount !== undefined ? { followerCount: nextFollowerCount } : {}),
                          ...(nextIsFollowing !== undefined ? { isFollowing: nextIsFollowing } : {}),
                        },
                      }
                    : old,
              );
              queryClient.setQueriesData<{ session?: VoiceSessionDetail }>(
                { queryKey: ['session'] },
                (old) => {
                  if (!old?.session || old.session.spaceId !== envEvt.spaceId) return old;
                  return {
                    ...old,
                    session: {
                      ...old.session,
                      ...(nextFollowerCount !== undefined ? { spaceFollowerCount: nextFollowerCount } : {}),
                      ...(nextIsFollowing !== undefined ? { myIsFollowingSpace: nextIsFollowing } : {}),
                    },
                  };
                },
              );
            }
            void queryClient.invalidateQueries({ queryKey: ['space', envEvt.spaceId] });
            void queryClient.invalidateQueries({ queryKey: ['space', envEvt.spaceId, 'followers'] });
            void queryClient.invalidateQueries({ queryKey: ['spaces'] });
          } else if (envEvt.event.startsWith('space.')) {
            void queryClient.invalidateQueries({ queryKey: ['space', envEvt.spaceId] });
            void queryClient.invalidateQueries({ queryKey: ['space', envEvt.spaceId, 'level'] });
            void queryClient.invalidateQueries({ queryKey: ['space', envEvt.spaceId, 'xp-history'] });
            void queryClient.invalidateQueries({ queryKey: ['spaces'] });
            void queryClient.invalidateQueries({ queryKey: ['space', envEvt.spaceId, 'members'] });
            void queryClient.invalidateQueries({ queryKey: ['space', envEvt.spaceId, 'bans'] });
            void queryClient.invalidateQueries({ queryKey: ['space', envEvt.spaceId, 'join-requests'] });
            if (
              envEvt.event === 'space.member.role_changed' ||
              envEvt.event === 'space.member.removed' ||
              envEvt.event === 'space.member.unbanned'
            ) {
              void queryClient.invalidateQueries({ queryKey: ['session'] });
            }
          }
          if (envEvt.event.startsWith('family.')) {
            void queryClient.invalidateQueries({ queryKey: ['family'] });
          }
        }
        if (envEvt.event === 'profile.xp.updated') {
          void queryClient.invalidateQueries({ queryKey: ['users', 'me', 'xp'] });
          void queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
        }
        if (envEvt.sessionId) {
          if (
            envEvt.event === 'space.xp.updated' ||
            envEvt.event === 'space.level.up' ||
            envEvt.event === 'space.seats.unlocked' ||
            envEvt.event === 'session.listener_milestone.awarded'
          ) {
            void queryClient.invalidateQueries({ queryKey: ['session', envEvt.sessionId] });
            if (envEvt.spaceId) {
              void queryClient.invalidateQueries({ queryKey: ['space', envEvt.spaceId, 'level'] });
              void queryClient.invalidateQueries({ queryKey: ['space', envEvt.spaceId, 'xp-history'] });
            }
          }
          if (envEvt.event === 'seats.snapshot') {
            const sessId = envEvt.sessionId;
            const incomingVer = typeof envEvt.version === 'number' ? envEvt.version : undefined;
            if (typeof incomingVer === 'number') {
              const prevVer = lastSessionSeatVersionRef.current.get(sessId) ?? -1;
              if (incomingVer < prevVer) return;
              lastSessionSeatVersionRef.current.set(sessId, incomingVer);
            }
            const incomingSeats = Array.isArray(envEvt.payload.seats)
              ? (envEvt.payload.seats as SessionSeatItem[])
              : null;
            if (incomingSeats) {
              const myUid = userRef.current?.id;
              const seatNumByUser = new Map<string, number>();
              for (const s of incomingSeats) {
                if (s.occupantUserId) seatNumByUser.set(s.occupantUserId, s.seatNumber);
              }
              queryClient.setQueryData<{ session: VoiceSessionDetail }>(
                ['session', sessId],
                (old) => {
                  if (!old?.session) return old;
                  return {
                    session: {
                      ...old.session,
                      seats: incomingSeats,
                      ...(myUid ? { mySeatNumber: seatNumByUser.get(myUid) ?? null } : {}),
                      participants: old.session.participants.map((p) => ({
                        ...p,
                        seatNumber: seatNumByUser.get(p.userId) ?? null,
                      })),
                    },
                  };
                },
              );
              queryClient.setQueryData<SessionSeatsSnapshotResponse>(
                ['session', sessId, 'seats'],
                (old) => ({
                  seats: incomingSeats,
                  maxSpeakers:
                    typeof envEvt.payload.maxSpeakers === 'number'
                      ? envEvt.payload.maxSpeakers
                      : (old?.maxSpeakers ?? 10),
                  speakerCount:
                    typeof envEvt.payload.speakerCount === 'number'
                      ? envEvt.payload.speakerCount
                      : (old?.speakerCount ?? 0),
                  occupiedSeatCount:
                    typeof envEvt.payload.occupiedSeatCount === 'number'
                      ? envEvt.payload.occupiedSeatCount
                      : incomingSeats.filter((s) => s.occupantUserId !== null).length,
                  ...(typeof incomingVer === 'number' ? { version: incomingVer } : {}),
                }),
              );
            }
            return;
          }

          if (
            envEvt.event === 'seat.occupied' ||
            envEvt.event === 'seat.changed' ||
            envEvt.event === 'seat.released' ||
            envEvt.event === 'seat.removed'
          ) {
            const sessId = envEvt.sessionId;
            const incomingVer = typeof envEvt.version === 'number' ? envEvt.version : undefined;
            if (typeof incomingVer === 'number') {
              const prevVer = lastSessionSeatVersionRef.current.get(sessId) ?? -1;
              if (incomingVer <= prevVer) return;
              lastSessionSeatVersionRef.current.set(sessId, incomingVer);
            }

            const p = envEvt.payload;
            const seatId = typeof p.seatId === 'string' ? p.seatId : null;
            const seatNumber = typeof p.seatNumber === 'number' ? p.seatNumber : null;
            const targetUserId = typeof p.userId === 'string' ? p.userId : null;
            const occupied =
              envEvt.event === 'seat.occupied' || envEvt.event === 'seat.changed'
                ? true
                : false;
            const occupant =
              occupied && p.occupant && typeof p.occupant === 'object'
                ? (p.occupant as NonNullable<SessionSeatItem['occupant']>)
                : undefined;
            const assignedAt =
              occupied && typeof p.timestamp === 'string'
                ? p.timestamp
                : new Date().toISOString();
            const myUid = userRef.current?.id;

            const patchSeats = (prevSeats: SessionSeatItem[]): SessionSeatItem[] =>
              prevSeats.map((s) => {
                const isTarget =
                  (seatId !== null && s.id === seatId) ||
                  (seatNumber !== null && s.seatNumber === seatNumber);
                if (occupied && isTarget && targetUserId) {
                  return {
                    ...s,
                    occupantUserId: targetUserId,
                    assignedAt,
                    ...(occupant ? { occupant } : {}),
                  };
                }
                const wasPrevOfUser =
                  (targetUserId !== null && s.occupantUserId === targetUserId) ||
                  (!occupied && isTarget && (!targetUserId || s.occupantUserId === targetUserId));
                if (wasPrevOfUser) {
                  return {
                    ...s,
                    occupantUserId: null,
                    occupantParticipantId: null,
                    assignedAt: null,
                    occupant: undefined,
                  };
                }
                return s;
              });

            let matchedSessionCache = false;
            queryClient.setQueryData<{ session: VoiceSessionDetail }>(
              ['session', sessId],
              (old) => {
                if (!old?.session) return old;
                matchedSessionCache = true;
                const nextSeats = patchSeats(old.session.seats);
                return {
                  session: {
                    ...old.session,
                    seats: nextSeats,
                    ...(myUid && targetUserId === myUid
                      ? { mySeatNumber: occupied ? seatNumber : null }
                      : {}),
                    participants: old.session.participants.map((part) => {
                      if (targetUserId && part.userId === targetUserId) {
                        return { ...part, seatNumber: occupied ? seatNumber : null };
                      }
                      return part;
                    }),
                  },
                };
              },
            );
            queryClient.setQueryData<SessionSeatsSnapshotResponse>(
              ['session', sessId, 'seats'],
              (old) => {
                if (!old) return old;
                const nextSeats = patchSeats(old.seats);
                return {
                  ...old,
                  seats: nextSeats,
                  occupiedSeatCount: nextSeats.filter((s) => s.occupantUserId !== null).length,
                  ...(typeof incomingVer === 'number' ? { version: incomingVer } : {}),
                };
              },
            );
            if (!matchedSessionCache || (occupied && !occupant)) {
              void queryClient.invalidateQueries({ queryKey: ['session', sessId] });
            }
            return;
          }

          if (envEvt.event === 'session.background_changed') {
            const nextBg = typeof envEvt.payload.backgroundCode === 'string' ? envEvt.payload.backgroundCode : undefined;
            if (nextBg) {
              queryClient.setQueryData<{ session: VoiceSessionDetail }>(
                ['session', envEvt.sessionId],
                (old) =>
                  old?.session
                    ? { session: { ...old.session, backgroundCode: nextBg } }
                    : old,
              );
            }
            void queryClient.invalidateQueries({ queryKey: ['session', envEvt.sessionId] });
            if (envEvt.spaceId) {
              void queryClient.invalidateQueries({ queryKey: ['space', envEvt.spaceId] });
              void queryClient.invalidateQueries({ queryKey: ['spaces'] });
            }
            return;
          }
          if (
            (envEvt.event === 'session.participant.muted' ||
              envEvt.event === 'session.participant.unmuted') &&
            typeof envEvt.payload.userId === 'string'
          ) {
            const targetUid = envEvt.payload.userId;
            const nextMuted =
              typeof envEvt.payload.isMuted === 'boolean'
                ? envEvt.payload.isMuted
                : envEvt.event === 'session.participant.muted';
            const myUid = userRef.current?.id;
            queryClient.setQueryData<{ session: VoiceSessionDetail }>(
              ['session', envEvt.sessionId],
              (old) => {
                if (!old?.session) return old;
                return {
                  session: {
                    ...old.session,
                    ...(myUid && targetUid === myUid ? { myMuted: nextMuted } : {}),
                    participants: old.session.participants.map((p) =>
                      p.userId === targetUid ? { ...p, isMuted: nextMuted } : p,
                    ),
                    seats: old.session.seats.map((s) =>
                      s.occupant && s.occupant.id === targetUid
                        ? { ...s, occupant: { ...s.occupant, isMuted: nextMuted } }
                        : s,
                    ),
                  },
                };
              },
            );
            return;
          }

          const sessionStateChanged = [
            'session.ended',
            'session.host.changed',
            'session.host.transferred',
            'session.host.co_host_added',
            'session.host.co_host_removed',
            'session.participant.joined',
            'session.participant.left',
            'session.participant.reconnected',
            'session.participant.removed',
            'session.participant.backgrounded',
            'session.participant.role_changed',
            'session.speaker.promoted',
            'session.speaker.demoted',
            'session.speaker.seat_assigned',
            'session.speaker.seat_released',
            'session.speaker.approved',
            'session.speaker.rejected',
          ].includes(envEvt.event);
          if (sessionStateChanged) {
            void queryClient.invalidateQueries({ queryKey: ['session', envEvt.sessionId] });
          }
          if (envEvt.event.startsWith('session.speaker.')) {
            void queryClient.invalidateQueries({ queryKey: ['session', envEvt.sessionId, 'speaker-requests'] });
          }
        }
      }
    },
    [clearRoomChatState, queryClient],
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
      if (item.mode === 'session') {
        await deliverSessionPendingItemRef.current(item);
      } else {
        await deliverRoomPendingItem(item);
      }
    }
    for (const item of dmItems) {
      await deliverDmPendingItem(item);
    }
  }, [deliverDmPendingItem, deliverRoomPendingItem]);

  useEffect(() => {
    const socket = socketRef.current!;
    const unsubState = socket.onConnectionStateChange((next) => {
      setConnectionState(next);
      if (next !== 'connected') setSubscribedSessionIds(new Set());
    });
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
      seenRoomEventIdsRef.current.clear();
      lastRoomVersionRef.current.clear();
      lastSessionSeatVersionRef.current.clear();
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

  const deliverSessionPendingItem = useCallback(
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
        const res = await api.sendSessionMessage(item.roomId, item.body, item.idempotencyKey);
        markKeyConfirmed(item.idempotencyKey);
        updateOutboxState((prev) => removePendingRoomItem(prev, item.roomId, item.idempotencyKey));
        queryClient.setQueryData<{ messages: RoomChatMessage[]; nextCursor?: string | null }>(
          ['session', item.roomId, 'messages'],
          (old) => ({
            messages: appendUniqueRoomMessages(old?.messages ?? [], [
              { ...res.message, idempotencyKey: item.idempotencyKey },
            ]),
            nextCursor: old?.nextCursor ?? null,
          }),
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

  const sendSessionMessageOptimistic = useCallback(
    async (sessionId: string, rawBody: string): Promise<boolean> => {
      const currentUser = userRef.current;
      const body = rawBody.trim();
      if (!currentUser || !body) return false;
      const pendingItem: PendingRoomMessageItem = {
        idempotencyKey: createMessageIdempotencyKey(),
        roomId: sessionId,
        mode: 'session',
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
      return deliverSessionPendingItem(pendingItem);
    },
    [deliverSessionPendingItem],
  );

  deliverSessionPendingItemRef.current = deliverSessionPendingItem;

  const retrySessionMessage = useCallback(
    async (sessionId: string, idempotencyKey: string): Promise<boolean> => {
      const target = outboxRef.current.room[sessionId]?.find(
        (m) => m.idempotencyKey === idempotencyKey,
      );
      if (!target) return false;
      return deliverSessionPendingItem(target);
    },
    [deliverSessionPendingItem],
  );

  const dismissFailedSessionMessage = useCallback(
    (sessionId: string, idempotencyKey: string) => {
      updateOutboxState((prev) => removePendingRoomItem(prev, sessionId, idempotencyKey));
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
    subscribedSessionIds,
    outbox,
    confirmedKeys,
    roomGiftAlerts,
    dismissRoomGiftAlert,
    subscribeRoom: (roomId, syncCursor) => socketRef.current?.subscribeRoom(roomId, syncCursor),
    unsubscribeRoom: (roomId) => socketRef.current?.unsubscribeRoom(roomId),
    updateRoomSyncCursor: (roomId, syncCursor) =>
      socketRef.current?.setRoomSyncCursor(roomId, syncCursor ?? null),
    subscribeSpace: (spaceId) => socketRef.current?.subscribeSpace(spaceId),
    unsubscribeSpace: (spaceId) => socketRef.current?.unsubscribeSpace(spaceId),
    subscribeSession: (sessionId) => socketRef.current?.subscribeSession(sessionId),
    unsubscribeSession: (sessionId) => socketRef.current?.unsubscribeSession(sessionId),
    recentRoom2Events,
    roomChatClearVersions,
    clearRoomChatState,
    sendSessionMessageOptimistic,
    retrySessionMessage,
    dismissFailedSessionMessage,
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
