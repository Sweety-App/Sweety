import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Svg, { Defs, LinearGradient as SvgLinearGradient, Rect, Stop } from 'react-native-svg';
import { ArrowLeft, MessageCircle, RadioTower, Search, Send, Users, X } from 'lucide-react-native';
import { AvatarWithPresence } from '@/components/tweo';
import { useMessaging } from '@/context/messaging';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
import { mergeDmMessages } from '@/services/realtime/messageOutbox';
import { brandColors, colors, fontWeights, radii, stageColors, tabularNums } from '@/theme';
import { DM_MESSAGE_MAX_LENGTH, type DmMessage, type DmThreadSummary } from '@/types/api';

const ROOM_INVITE_PREFIX = '[[TWEO_ROOM_INVITE_V1]]';

type RoomInvitationPayload = {
  type: 'TWEO_ROOM_INVITE';
  version: 1;
  sessionId: string;
  roomName: string;
  hostName: string;
};

function createRoomInvitationMessage(input: {
  sessionId: string;
  roomName: string;
  hostName: string;
}): string {
  const payload: RoomInvitationPayload = {
    type: 'TWEO_ROOM_INVITE',
    version: 1,
    sessionId: input.sessionId.trim(),
    roomName: input.roomName.trim().slice(0, 80) || 'Live room',
    hostName: input.hostName.trim().slice(0, 60) || 'Tweo host',
  };
  return `${ROOM_INVITE_PREFIX}${JSON.stringify(payload)}`;
}

function parseRoomInvitation(body: string): RoomInvitationPayload | null {
  if (!body.startsWith(ROOM_INVITE_PREFIX)) return null;
  try {
    const value = JSON.parse(body.slice(ROOM_INVITE_PREFIX.length)) as Partial<RoomInvitationPayload>;
    if (
      value.type !== 'TWEO_ROOM_INVITE' ||
      value.version !== 1 ||
      typeof value.sessionId !== 'string' ||
      !value.sessionId.trim() ||
      typeof value.roomName !== 'string' ||
      typeof value.hostName !== 'string'
    ) return null;
    return value as RoomInvitationPayload;
  } catch {
    return null;
  }
}

function RoomInvitationCard({
  body,
  onJoin,
}: {
  body: string;
  onJoin: (sessionId: string) => void;
}) {
  const invitation = parseRoomInvitation(body);
  if (!invitation) return null;

  return (
    <View style={styles.inviteCard}>
      <View style={styles.inviteHeader}>
        <View style={styles.inviteIcon}>
          <RadioTower size={18} color="#B80D48" />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.inviteEyebrow}>TWEO ROOM INVITATION</Text>
          <Text style={styles.inviteLive}>LIVE NOW</Text>
        </View>
      </View>
      <Text style={styles.inviteRoomName} numberOfLines={2}>{invitation.roomName}</Text>
      <View style={styles.inviteHostRow}>
        <Users size={14} color="#95717F" />
        <Text style={styles.inviteHost} numberOfLines={1}>Hosted by {invitation.hostName}</Text>
      </View>
      <Pressable
        onPress={() => onJoin(invitation.sessionId)}
        accessibilityRole="button"
        accessibilityLabel={`Join ${invitation.roomName}`}
        style={({ pressed }) => [styles.inviteJoinButton, pressed && styles.pressed]}
      >
        <Text style={styles.inviteJoinText}>Join Room</Text>
      </Pressable>
      <Text style={styles.inviteFooter}>Open Tweo and join the live conversation.</Text>
    </View>
  );
}

type DmCacheShape = {
  thread: DmThreadSummary;
  messages: DmMessage[];
  nextCursor?: string | null;
  syncCursor?: string | null;
};

export interface InRoomFriendsChatOverlayProps {
  /** Controlled by LiveRoomScreen when tapping a friend bubble or Friends Chat dock button. */
  sheetOpen: boolean;
  onOpenSheet: (threadId?: string) => void;
  onCloseSheet: () => void;
  selectedThreadId: string | null;
  onSelectThread: (threadId: string | null) => void;

  roomSessionId: string;
  roomName: string;
  roomHostName: string;
  onJoinRoom: (sessionId: string) => void;
}

export const InRoomFriendsChatDock = React.memo(function InRoomFriendsChatDock({
  onOpenThread,
}: {
  onOpenThread: (threadId?: string) => void;
}) {
  const { user } = useSession();
  const threadsQuery = useQuery({
    queryKey: ['dm', 'threads'],
    queryFn: () => api.listDmThreads({ limit: 30 }),
    enabled: Boolean(user?.id),
    staleTime: 15_000,
    refetchInterval: 30_000,
  });

  const threads = threadsQuery.data?.threads ?? [];
  const totalUnread = useMemo(
    () => threads.reduce((acc, t) => acc + (t.unreadCount || 0), 0),
    [threads],
  );

  return (
    <View style={styles.dockWrap}>
      <Pressable
        onPress={() => onOpenThread(undefined)}
        accessibilityRole="button"
        accessibilityLabel="Open Friends Chat"
        style={({ pressed }) => [styles.dockHeaderPill, pressed && styles.pressed]}
      >
        <MessageCircle size={13} color="#FF9AB5" />
        <Text style={styles.dockLabel}>Friends</Text>
        {totalUnread > 0 ? (
          <View style={styles.dockUnreadPill}>
            <Text style={[styles.dockUnreadText, tabularNums]}>
              {totalUnread > 99 ? '99+' : totalUnread}
            </Text>
          </View>
        ) : null}
      </Pressable>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.dockScroll}
      >
        {threads.length === 0 ? (
          <Pressable onPress={() => onOpenThread(undefined)} style={styles.dockEmptyChip}>
            <Text style={styles.dockEmptyText}>Tap to chat with friends</Text>
          </Pressable>
        ) : (
          threads.map((thread) => {
            const name = thread.peer.displayName || thread.peer.username || 'Friend';
            return (
              <Pressable
                key={thread.id}
                onPress={() => onOpenThread(thread.id)}
                accessibilityRole="button"
                accessibilityLabel={`Open conversation with ${name}`}
                style={({ pressed }) => [styles.dockFriendChip, pressed && styles.pressed]}
              >
                <View style={styles.avatarBox}>
                  <AvatarWithPresence
                    name={name}
                    avatarId={thread.peer.avatarId}
                    size={28}
                    online={Boolean(thread.peer.isOnline)}
                    tone="stage"
                  />
                </View>
                <View style={styles.dockChipCopy}>
                  <Text style={styles.dockFriendName} numberOfLines={1}>
                    {name}
                  </Text>
                  <Text style={styles.dockFriendPreview} numberOfLines={1}>
                    {thread.lastMessageBody || (thread.peer.isOnline ? 'Online' : 'Say hi')}
                  </Text>
                </View>
                {thread.unreadCount > 0 ? (
                  <View style={styles.threadUnreadBadge}>
                    <Text style={[styles.threadUnreadText, tabularNums]}>
                      {thread.unreadCount > 99 ? '99+' : thread.unreadCount}
                    </Text>
                  </View>
                ) : null}
              </Pressable>
            );
          })
        )}
      </ScrollView>
    </View>
  );
});

export const InRoomFriendsChatOverlay = React.memo(function InRoomFriendsChatOverlay({
  sheetOpen,
  onCloseSheet,
  selectedThreadId,
  onSelectThread,
  roomSessionId,
  roomName,
  roomHostName,
  onJoinRoom,
}: InRoomFriendsChatOverlayProps) {
  const queryClient = useQueryClient();
  const { user } = useSession();
  const {
    outbox,
    confirmedKeys,
    subscribeDm,
    unsubscribeDm,
    updateDmSyncCursor,
    sendDmMessageOptimistic,
    retryDmMessage,
    dismissFailedDmMessage,
  } = useMessaging();

  const [searchTerm, setSearchTerm] = useState('');
  const [dmDraft, setDmDraft] = useState('');
  const [olderMessages, setOlderMessages] = useState<DmMessage[]>([]);
  const [olderCursor, setOlderCursor] = useState<string | null | undefined>(undefined);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const listRef = useRef<FlatList<DmMessage> | null>(null);

  const threadsQuery = useQuery({
    queryKey: ['dm', 'threads'],
    queryFn: () => api.listDmThreads({ limit: 30 }),
    enabled: Boolean(user?.id && sheetOpen),
    staleTime: 10_000,
  });

  const activeThreadId = selectedThreadId ?? '';

  const messagesQuery = useQuery({
    queryKey: ['dm', 'thread', activeThreadId],
    queryFn: () => api.listDmMessages(activeThreadId, { limit: 30 }),
    enabled: Boolean(user?.id && sheetOpen && activeThreadId),
    staleTime: 8_000,
  });

  // Reset pagination whenever selected thread changes
  useEffect(() => {
    setOlderMessages([]);
    setOlderCursor(undefined);
    setSendError(null);
  }, [activeThreadId]);

  // Subscribe to realtime DM events while an in-room conversation is open
  useEffect(() => {
    if (!sheetOpen || !activeThreadId) return;
    subscribeDm(activeThreadId, messagesQuery.data?.syncCursor ?? null);
    return () => unsubscribeDm(activeThreadId);
  }, [activeThreadId, sheetOpen, subscribeDm, unsubscribeDm]);

  useEffect(() => {
    if (!sheetOpen || !activeThreadId) return;
    const syncCursor = messagesQuery.data?.syncCursor ?? null;
    if (syncCursor) {
      updateDmSyncCursor(activeThreadId, syncCursor);
    }
  }, [activeThreadId, messagesQuery.data?.syncCursor, sheetOpen, updateDmSyncCursor]);

  // Mark DM thread read when opened with messages
  useEffect(() => {
    if (!sheetOpen || !activeThreadId || !messagesQuery.data?.thread) return;
    void api.markDmRead(activeThreadId).then(() => {
      queryClient.setQueryData<{ threads: DmThreadSummary[]; nextCursor?: string | null }>(
        ['dm', 'threads'],
        (old) =>
          old
            ? {
              ...old,
              threads: old.threads.map((t) =>
                t.id === activeThreadId ? { ...t, unreadCount: 0 } : t,
              ),
            }
            : old,
      );
    }).catch(() => undefined);
  }, [activeThreadId, messagesQuery.data?.messages?.length, queryClient, sheetOpen]);

  const filteredThreads = useMemo(() => {
    const list = threadsQuery.data?.threads ?? [];
    const q = searchTerm.trim().toLowerCase();
    if (!q) return list;
    return list.filter((t) => {
      const name = (t.peer.displayName ?? '').toLowerCase();
      const uname = (t.peer.username ?? '').toLowerCase();
      const pid = (t.peer.publicProfileId ?? '').toLowerCase();
      return name.includes(q) || uname.includes(q) || pid.includes(q);
    });
  }, [searchTerm, threadsQuery.data?.threads]);

  const selectedThread = useMemo(() => {
    if (!activeThreadId) return null;
    return (
      messagesQuery.data?.thread ??
      (threadsQuery.data?.threads ?? []).find((t) => t.id === activeThreadId) ??
      null
    );
  }, [activeThreadId, messagesQuery.data?.thread, threadsQuery.data?.threads]);

  const mergedMessages = useMemo(() => {
    const latest = messagesQuery.data?.messages ?? [];
    const pending = activeThreadId ? (outbox.dm[activeThreadId] ?? []) : [];
    return mergeDmMessages(olderMessages, latest, pending, confirmedKeys);
  }, [activeThreadId, confirmedKeys, messagesQuery.data?.messages, olderMessages, outbox.dm]);

  const effectiveCursor =
    olderCursor !== undefined ? olderCursor : (messagesQuery.data?.nextCursor ?? null);

  const handleLoadEarlier = async () => {
    if (!activeThreadId || !effectiveCursor || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await api.listDmMessages(activeThreadId, {
        cursor: effectiveCursor,
        limit: 30,
      });
      setOlderMessages((prev) => mergeDmMessages(page.messages, prev, []));
      setOlderCursor(page.nextCursor ?? null);
    } catch (err) {
      setSendError(getErrorMessage(err));
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleSendDm = async () => {
    if (!activeThreadId) return;
    const trimmed = dmDraft.trim().slice(0, DM_MESSAGE_MAX_LENGTH);
    if (!trimmed) return;
    setDmDraft('');
    setSendError(null);
    const ok = await sendDmMessageOptimistic(activeThreadId, trimmed);
    if (!ok) {
      setSendError('Could not deliver direct message. Tap Retry to send again.');
    }
  };

  const handleSendRoomInvitation = async () => {
    if (!activeThreadId || !roomSessionId || selectedThread?.isBlocked) return;
    const invitation = createRoomInvitationMessage({
      sessionId: roomSessionId,
      roomName,
      hostName: roomHostName,
    });
    if (invitation.length > DM_MESSAGE_MAX_LENGTH) {
      setSendError('Room invitation is too long to send.');
      return;
    }
    setSendError(null);
    const ok = await sendDmMessageOptimistic(activeThreadId, invitation);
    if (!ok) setSendError('Could not send room invitation. Please retry.');
  };

  if (!sheetOpen) return null;

  return (
    <Modal
      visible={sheetOpen}
      transparent
      animationType="slide"
      statusBarTranslucent={Platform.OS === 'android'}
      navigationBarTranslucent={Platform.OS === 'android'}
      onRequestClose={onCloseSheet}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.backdrop}
      >
        <Pressable style={styles.flex} onPress={onCloseSheet} />
        <View style={styles.sheet}>
          <Svg
            pointerEvents="none"
            width="100%"
            height="100%"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            style={StyleSheet.absoluteFill}
          >
            <Defs>
              <SvgLinearGradient id="friendsDmSheetGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                <Stop offset="0%" stopColor="#f6b7d7ff" stopOpacity="0.98" />
                <Stop offset="100%" stopColor="#f8b5e9ff" stopOpacity="0.99" />
              </SvgLinearGradient>
            </Defs>
            <Rect x="0" y="0" width="100" height="100" fill="url(#friendsDmSheetGrad)" />
          </Svg>

          {/* Header */}
          <View style={styles.sheetHeader}>
            {selectedThread ? (
              <Pressable
                onPress={() => onSelectThread(null)}
                accessibilityRole="button"
                accessibilityLabel="Back to friends conversations"
                style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
              >
                <ArrowLeft size={18} color="#FFFFFF" />
              </Pressable>
            ) : (
              <View style={styles.iconBtn}>
                <MessageCircle size={17} color="#FF9AB5" />
              </View>
            )}

            <View style={{ flex: 1 }}>
              <Text style={styles.sheetTitle} numberOfLines={1}>
                {selectedThread
                  ? selectedThread.peer.displayName || selectedThread.peer.username
                  : 'Friends Chat'}
              </Text>
              <Text style={styles.sheetSub} numberOfLines={1}>
                {selectedThread
                  ? `${selectedThread.peer.isOnline ? 'Online now' : 'Offline'}${selectedThread.peer.publicProfileId
                    ? ` · ID ${selectedThread.peer.publicProfileId}`
                    : ''
                  }`
                  : 'Private 1:1 messages · Voice stays connected'}
              </Text>
            </View>

            <Pressable
              onPress={onCloseSheet}
              accessibilityRole="button"
              accessibilityLabel="Close Friends Chat"
              style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
            >
              <X size={18} color={stageColors.textSecondary} />
            </Pressable>
          </View>

          {!activeThreadId ? (
            <>
              <View style={styles.searchBox}>
                <Search size={12} color={stageColors.textMuted} />
                <TextInput
                  value={searchTerm}
                  onChangeText={setSearchTerm}
                  placeholder="Search friends by name or ID..."
                  placeholderTextColor={stageColors.textMuted}
                  style={styles.searchInput}
                />
              </View>

              {threadsQuery.isPending ? (
                <View style={styles.centerBox}>
                  <ActivityIndicator size="small" color={brandColors.primary} />
                </View>
              ) : filteredThreads.length === 0 ? (
                <View style={styles.centerBox}>
                  <Text style={styles.emptyInboxText}>
                    No friend conversations yet.
                  </Text>
                </View>
              ) : (
                <FlatList
                  data={filteredThreads}
                  keyExtractor={(t) => t.id}
                  style={{ maxHeight: 320 }}
                  contentContainerStyle={{ gap: 8 }}
                  renderItem={({ item }) => (
                    <Pressable
                      onPress={() => onSelectThread(item.id)}
                      style={({ pressed }) => [styles.threadRow, pressed && styles.pressed]}
                    >
                      <AvatarWithPresence
                        name={item.peer.displayName}
                        avatarId={item.peer.avatarId}
                        size={40}
                        online={Boolean(item.peer.isOnline)}
                        tone="stage"
                      />
                      <View style={{ flex: 1, gap: 2 }}>
                        <View style={styles.threadTopRow}>
                          <Text style={styles.threadName} numberOfLines={1}>
                            {item.peer.displayName}
                          </Text>
                          {item.lastMessageAt ? (
                            <Text style={styles.threadTime}>
                              {new Date(item.lastMessageAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </Text>
                          ) : null}
                        </View>
                        <Text style={styles.threadPreview} numberOfLines={1}>
                          {item.lastMessageBody || `@${item.peer.username}`}
                        </Text>
                      </View>
                      {item.unreadCount > 0 ? (
                        <View style={styles.threadUnreadBadge}>
                          <Text style={[styles.threadUnreadText, tabularNums]}>
                            {item.unreadCount}
                          </Text>
                        </View>
                      ) : null}
                    </Pressable>
                  )}
                />
              )}
            </>
          ) : (
            <>
              {sendError ? <Text style={styles.errorText}>{sendError}</Text> : null}

              {!selectedThread?.isBlocked ? (
                <Pressable
                  onPress={() => void handleSendRoomInvitation()}
                  disabled={!roomSessionId}
                  accessibilityRole="button"
                  accessibilityLabel="Invite friend to this live room"
                  style={({ pressed }) => [
                    styles.roomInviteButton,
                    !roomSessionId && styles.disabledBtn,
                    pressed && styles.pressed,
                  ]}
                >
                  <RadioTower size={16} color="#FFFFFF" />
                  <Text style={styles.roomInviteButtonText}>Invite to this room</Text>
                </Pressable>
              ) : null}

              {messagesQuery.isPending ? (
                <View style={styles.centerBox}>
                  <ActivityIndicator size="small" color={brandColors.primary} />
                </View>
              ) : (
                <FlatList
                  ref={listRef}
                  data={mergedMessages}
                  keyExtractor={(m) => m.idempotencyKey || m.id}
                  style={{ maxHeight: 280 }}
                  contentContainerStyle={{ gap: 8, paddingVertical: 4 }}
                  keyboardShouldPersistTaps="handled"
                  onContentSizeChange={() => {
                    if (mergedMessages.length > 0 && !loadingOlder) {
                      listRef.current?.scrollToEnd({ animated: false });
                    }
                  }}
                  ListHeaderComponent={
                    effectiveCursor ? (
                      <Pressable
                        onPress={() => void handleLoadEarlier()}
                        disabled={loadingOlder}
                        style={styles.loadEarlierBtn}
                      >
                        {loadingOlder ? (
                          <ActivityIndicator size="small" color={stageColors.textSecondary} />
                        ) : (
                          <Text style={styles.loadEarlierText}>Load earlier messages</Text>
                        )}
                      </Pressable>
                    ) : undefined
                  }
                  ListEmptyComponent={
                    <View style={styles.centerBox}>
                      <Text style={styles.emptyInboxText}>
                        Send a private message while staying in the voice room.
                      </Text>
                    </View>
                  }
                  renderItem={({ item }) => {
                    const isMine = item.senderId === user?.id;
                    return (
                      <View
                        style={[
                          styles.dmBubble,
                          isMine ? styles.dmBubbleMine : styles.dmBubblePeer,
                        ]}
                      >
                        {parseRoomInvitation(item.body) ? (
                          <RoomInvitationCard body={item.body} onJoin={onJoinRoom} />
                        ) : (
                          <Text style={styles.dmBody}>{item.body}</Text>
                        )}
                        <View style={styles.dmMeta}>
                          <Text style={styles.dmTime}>
                            {item.clientStatus === 'sending'
                              ? 'Sending...'
                              : item.clientStatus === 'failed'
                                ? 'Failed'
                                : new Date(item.createdAt).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                          </Text>
                          {item.clientStatus === 'failed' && item.idempotencyKey ? (
                            <View style={styles.retryRow}>
                              <Pressable
                                onPress={() =>
                                  void retryDmMessage(activeThreadId, item.idempotencyKey!)
                                }
                              >
                                <Text style={styles.retryText}>Retry</Text>
                              </Pressable>
                              <Pressable
                                onPress={() =>
                                  dismissFailedDmMessage(activeThreadId, item.idempotencyKey!)
                                }
                              >
                                <Text style={styles.dismissText}>Dismiss</Text>
                              </Pressable>
                            </View>
                          ) : null}
                        </View>
                      </View>
                    );
                  }}
                />
              )}

              {selectedThread?.isBlocked ? (
                <Text style={styles.blockedHint}>
                  You cannot send direct messages in a blocked conversation.
                </Text>
              ) : (
                <View style={styles.composerRow}>
                  <TextInput
                    value={dmDraft}
                    onChangeText={setDmDraft}
                    maxLength={DM_MESSAGE_MAX_LENGTH}
                    placeholder="Private message to friend..."
                    placeholderTextColor="rgba(223, 199, 210, 0.54)"
                    style={styles.composerInput}
                    returnKeyType="send"
                    onSubmitEditing={() => void handleSendDm()}
                  />
                  <Pressable
                    onPress={() => void handleSendDm()}
                    disabled={!dmDraft.trim()}
                    accessibilityRole="button"
                    accessibilityLabel="Send direct message"
                    style={({ pressed }) => [
                      styles.sendBtn,
                      !dmDraft.trim() && styles.disabledBtn,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Send size={16} color="#FFFFFF" />
                  </Pressable>
                </View>
              )}
            </>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
});

export type { DmCacheShape };

const styles = StyleSheet.create({
  dockWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: 'rgba(228, 215, 225, 0.88)',
    borderTopWidth: 1,
    borderTopColor: 'rgba(232, 106, 138, 0.2)',
  },
  dockHeaderPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 1)',
    borderWidth: 1,
    borderColor: 'rgba(232, 106, 138, 0.45)',
  },
  dockLabel: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: '#FFE4EC',
  },
  dockUnreadPill: {
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 4,
    backgroundColor: brandColors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dockUnreadText: {
    fontSize: 9,
    fontWeight: fontWeights.extrabold,
    color: '#FFFFFF',
  },
  dockScroll: {
    gap: 7,
    alignItems: 'center',
  },
  dockEmptyChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  dockEmptyText: {
    fontSize: 11,
    color: '#B8A0AC',
  },
  dockFriendChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    maxWidth: 148,
  },
  avatarBox: { position: 'relative' },
  dockChipCopy: { flex: 1, minWidth: 0 },
  dockFriendName: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: '#FFFFFF',
  },
  dockFriendPreview: {
    fontSize: 10,
    color: '#C7AEB9',
  },
  threadUnreadBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    backgroundColor: brandColors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  threadUnreadText: {
    fontSize: 10,
    fontWeight: fontWeights.bold,
    color: '#FFFFFF',
  },
  pressed: { opacity: 0.78 },
  disabledBtn: { opacity: 0.45 },
  backdrop: {
    flex: 1,
    backgroundColor: 'transparent',
    justifyContent: 'flex-end',
  },
  flex: { flex: 1 },
  sheet: {
    overflow: 'hidden',
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    borderTopWidth: 1,
    borderColor: '#f0b4caff',
    padding: 16,
    gap: 12,
  },

  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F7E6EC',
    alignItems: 'center',
    justifyContent: 'center',
  },

  sheetTitle: {
    fontSize: 16,
    fontWeight: fontWeights.bold,
    color: '#2A1720',
  },

  sheetSub: {
    fontSize: 11.5,
    color: '#f8b7d5ff',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  searchBox: {
    width: "95%",
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    borderRadius: radii.md,
    backgroundColor: 'rgba(255, 255, 255, 0.81)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  searchInput: {
    flex: 1,
    paddingVertical: 9,
    color: '#FFFFFF',
    fontSize: 13,
  },
  centerBox: {
    paddingVertical: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyInboxText: {
    fontSize: 12.5,
    color: '#393638ff',
    textAlign: 'center',
    lineHeight: 18,
  },
  threadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  threadTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  threadName: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: fontWeights.bold,
    color: '#FFFFFF',
  },
  threadTime: {
    fontSize: 10.5,
    color: '#B8A0AC',
  },
  threadPreview: {
    fontSize: 12,
    color: '#DFC7D2',
  },
  loadEarlierBtn: {
    alignItems: 'center',
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
  },
  loadEarlierText: {
    fontSize: 11.5,
    fontWeight: fontWeights.semibold,
    color: '#DFC7D2',
  },
  dmBubble: {
    maxWidth: '82%',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    gap: 3,
  },
  dmBubbleMine: {
    alignSelf: 'flex-end',
    backgroundColor: brandColors.primary,
  },
  dmBubblePeer: {
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(255, 255, 255, 0.11)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  dmBody: {
    fontSize: 13.5,
    color: '#FFFFFF',
    lineHeight: 19,
  },
  roomInviteButton: {
    minHeight: 42,
    borderRadius: 12,
    backgroundColor: '#B80D48',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 12,
  },
  roomInviteButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: fontWeights.bold,
  },
  inviteCard: {
    width: 248,
    padding: 13,
    borderRadius: 16,
    backgroundColor: '#F8EAF0',
    borderWidth: 1,
    borderColor: '#E8C2D0',
    gap: 10,
  },
  inviteHeader: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  inviteIcon: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: '#F2D5E0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  inviteEyebrow: { color: '#795A68', fontSize: 9, fontWeight: fontWeights.extrabold, letterSpacing: 0.6 },
  inviteLive: { color: '#B80D48', fontSize: 10, fontWeight: fontWeights.extrabold },
  inviteRoomName: { color: '#29131D', fontSize: 16, fontWeight: fontWeights.extrabold },
  inviteHostRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  inviteHost: { color: '#795A68', fontSize: 11, flex: 1 },
  inviteJoinButton: {
    minHeight: 42,
    borderRadius: 11,
    backgroundColor: '#B80D48',
    alignItems: 'center',
    justifyContent: 'center',
  },
  inviteJoinText: { color: '#FFFFFF', fontSize: 13, fontWeight: fontWeights.extrabold },
  inviteFooter: { color: '#95717F', fontSize: 9.5, textAlign: 'center' },
  dmMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  dmTime: {
    fontSize: 10,
    color: 'rgba(255, 255, 255, 0.72)',
  },
  retryRow: {
    flexDirection: 'row',
    gap: 10,
  },
  retryText: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: '#FDE047',
  },
  dismissText: {
    fontSize: 11,
    color: '#FCA5A5',
  },
  errorText: {
    fontSize: 11.5,
    color: colors.status.danger,
  },
  blockedHint: {
    fontSize: 12,
    color: '#FCA5A5',
    textAlign: 'center',
    paddingVertical: 8,
  },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
  },
  composerInput: {
    flex: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.09)',
    borderWidth: 1,
    borderColor: 'rgba(232, 106, 138, 0.28)',
    borderRadius: radii.lg,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: '#FFFFFF',
    fontSize: 13.5,
  },
  sendBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: brandColors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
