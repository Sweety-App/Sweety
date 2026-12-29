import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Svg, { Defs, LinearGradient as SvgLinearGradient, Rect, Stop } from 'react-native-svg';
import { ArrowLeft, Globe2, MessageCircle, RadioTower, Send, Users, X } from 'lucide-react-native';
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
  /** Optional permanent space ID used by the Room Followers tab. */
  roomSpaceId?: string;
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
  roomSpaceId,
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
  const [inviteTab, setInviteTab] = useState<'recent' | 'friends' | 'followers' | 'roomFollowers'>('recent');
  const [sharingUserId, setSharingUserId] = useState<string | null>(null);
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

  const friendsQuery = useQuery({
    queryKey: ['friends', 'invite-sheet'],
    queryFn: () => api.listFriends({ limit: 50 }),
    enabled: Boolean(user?.id && sheetOpen && !activeThreadId && inviteTab === 'friends'),
    staleTime: 20_000,
  });

  const followersQuery = useQuery({
    queryKey: ['follows', 'followers', 'invite-sheet'],
    queryFn: () => api.listFollowers({ limit: 50 }),
    enabled: Boolean(user?.id && sheetOpen && !activeThreadId && inviteTab === 'followers'),
    staleTime: 20_000,
  });

  const roomSessionQuery = useQuery({
    queryKey: ['sessions', roomSessionId, 'invite-sheet-space'],
    queryFn: () => api.getSession(roomSessionId),
    enabled: Boolean(user?.id && sheetOpen && !activeThreadId && inviteTab === 'roomFollowers' && !roomSpaceId && roomSessionId),
    staleTime: 60_000,
  });
  const resolvedSpaceId = roomSpaceId ?? roomSessionQuery.data?.session?.spaceId;

  const roomFollowersQuery = useQuery({
    queryKey: ['spaces', resolvedSpaceId, 'followers', 'invite-sheet'],
    queryFn: () => api.listSpaceFollowers(resolvedSpaceId!, { limit: 50 }),
    enabled: Boolean(user?.id && sheetOpen && !activeThreadId && inviteTab === 'roomFollowers' && resolvedSpaceId),
    staleTime: 20_000,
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

  const recentThreads = useMemo(() => {
    const list = threadsQuery.data?.threads ?? [];
    const q = searchTerm.trim().toLowerCase();
    return q ? list.filter((t) => {
      const name = (t.peer.displayName ?? '').toLowerCase();
      const uname = (t.peer.username ?? '').toLowerCase();
      const pid = (t.peer.publicProfileId ?? '').toLowerCase();
      return name.includes(q) || uname.includes(q) || pid.includes(q);
    }) : list;
  }, [searchTerm, threadsQuery.data?.threads]);

  type InvitePerson = {
    id: string;
    name: string;
    username?: string;
    avatarId?: string;
    diamonds?: number;
    online?: boolean;
  };

  const normalizeInvitePerson = (value: unknown): InvitePerson => {
    const raw = (value ?? {}) as Record<string, any>;
    const nested = (raw.user ?? raw.peer ?? raw.friend ?? raw.follower ?? raw.profile ?? raw) as Record<string, any>;
    return {
      id: String(nested.id ?? nested.userId ?? nested.targetUserId ?? raw.userId ?? raw.id ?? ''),
      name: String(nested.displayName ?? nested.name ?? nested.fullName ?? nested.username ?? raw.displayName ?? 'Tweo user'),
      username: nested.username ? String(nested.username) : undefined,
      avatarId: nested.avatarId ? String(nested.avatarId) : undefined,
      diamonds: Number(nested.diamonds ?? nested.diamondBalance ?? nested.walletDiamonds ?? nested.balance ?? 0),
      online: Boolean(nested.isOnline ?? nested.online),
    };
  };

  const invitePeople = useMemo<InvitePerson[]>(() => {
    if (inviteTab === 'recent') {
      return recentThreads.map((thread) => ({
        id: thread.peer.id,
        name: thread.peer.displayName || thread.peer.username || 'Friend',
        username: thread.peer.username,
        avatarId: thread.peer.avatarId,
        online: Boolean(thread.peer.isOnline),
        diamonds: Number((thread.peer as any).diamonds ?? (thread.peer as any).diamondBalance ?? 0),
      }));
    }
    const source = inviteTab === 'friends'
      ? (friendsQuery.data?.friends ?? [])
      : inviteTab === 'followers'
        ? (followersQuery.data?.users ?? [])
        : (roomFollowersQuery.data?.followers ?? []);
    return (source as unknown[]).map(normalizeInvitePerson).filter((person) => person.id);
  }, [inviteTab, recentThreads, friendsQuery.data?.friends, followersQuery.data?.users, roomFollowersQuery.data?.followers]);

  const inviteLoading = inviteTab === 'recent'
    ? threadsQuery.isPending
    : inviteTab === 'friends'
      ? friendsQuery.isPending
      : inviteTab === 'followers'
        ? followersQuery.isPending
        : (!resolvedSpaceId || roomFollowersQuery.isPending) && roomSessionQuery.isPending;

  const handleSharePerson = async (person: InvitePerson) => {
    if (!person.id || sharingUserId) return;
    setSharingUserId(person.id);
    try {
      const result = await api.openDmThread(person.id);
      const invitation = createRoomInvitationMessage({ sessionId: roomSessionId, roomName, hostName: roomHostName });
      const sent = await sendDmMessageOptimistic(result.thread.id, invitation);
      if (sent) {
        queryClient.invalidateQueries({ queryKey: ['dm', 'threads'] });
      }
    } catch (err) {
      setSendError(getErrorMessage(err));
    } finally {
      setSharingUserId(null);
    }
  };

  const handleExternalShare = async (channel: string) => {
    const message = `Join me in ${roomName || 'my live room'} on Tweo!`;
    try {
      await Share.share({ message });
      if (roomSessionId) {
        await api.recordShareAction({
          targetType: 'session',
          targetId: roomSessionId,
          channel,
          idempotencyKey: `room-share-${roomSessionId}-${Date.now()}`,
        }).catch(() => undefined);
      }
    } catch (err) {
      setSendError(getErrorMessage(err));
    }
  };

  const handleShareMoment = async () => {
    try {
      await api.createMoment({
        body: `Join me live in ${roomName || 'my room'} on Tweo!`,
        visibility: 'FRIENDS',
      });
      queryClient.invalidateQueries({ queryKey: ['moments'] });
    } catch (err) {
      setSendError(getErrorMessage(err));
    }
  };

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
      onRequestClose={onCloseSheet}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.backdrop}
      >
        <Pressable style={styles.flex} onPress={onCloseSheet} />
        <View style={styles.sheet}>
          {activeThreadId ? (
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
                  <Stop offset="0%" stopColor="#24131F" stopOpacity="1" />
                  <Stop offset="100%" stopColor="#160D14" stopOpacity="1" />
                </SvgLinearGradient>
              </Defs>
              <Rect x="0" y="0" width="100" height="100" fill="url(#friendsDmSheetGrad)" />
            </Svg>
          ) : null}

          {!activeThreadId ? (
            <>
              <View style={styles.inviteSheetHeader}>
                <View style={styles.sheetHandle} />
                <Text style={styles.inviteSheetTitle}>Invite your friends</Text>
                <Pressable onPress={onCloseSheet} style={styles.inviteClose} accessibilityLabel="Close invite friends">
                  <X size={16} color="#8B8790" />
                </Pressable>
              </View>

              <View style={styles.socialShareRow}>
                <Pressable style={styles.socialItem} onPress={() => void handleShareMoment()}>
                  <View style={[styles.socialCircle, { backgroundColor: '#7652D8' }]}><Globe2 size={23} color="#FFFFFF" /></View>
                  <Text style={styles.socialLabel}>Moment</Text>
                </Pressable>
                <Pressable style={styles.socialItem} onPress={() => void handleExternalShare('facebook')}>
                  <View style={[styles.socialCircle, { backgroundColor: '#3977D9' }]}><Text style={styles.facebookGlyph}>f</Text></View>
                  <Text style={styles.socialLabel}>Facebook</Text>
                </Pressable>
                <Pressable style={styles.socialItem} onPress={() => void handleExternalShare('whatsapp')}>
                  <View style={[styles.socialCircle, { backgroundColor: '#20BD62' }]}><MessageCircle size={22} color="#FFFFFF" /></View>
                  <Text style={styles.socialLabel}>WhatsApp</Text>
                </Pressable>
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.inviteTabs}>
                {([
                  ['recent', 'Recently'],
                  ['friends', 'Friends'],
                  ['followers', 'Followers'],
                  ['roomFollowers', 'Room Followers'],
                ] as const).map(([key, label]) => (
                  <Pressable key={key} onPress={() => setInviteTab(key)} style={styles.inviteTab}>
                    <Text style={[styles.inviteTabText, inviteTab === key && styles.inviteTabTextActive]}>{label}</Text>
                    {inviteTab === key ? <View style={styles.inviteTabUnderline} /> : null}
                  </Pressable>
                ))}
              </ScrollView>

              {sendError ? <Text style={styles.inviteError}>{sendError}</Text> : null}
              {inviteLoading ? (
                <View style={styles.inviteListLoading}><ActivityIndicator size="small" color="#7042E8" /></View>
              ) : inviteTab === 'roomFollowers' && !resolvedSpaceId && !roomSessionQuery.isPending ? (
                <View style={styles.inviteListEmpty}><Text style={styles.inviteEmptyText}>Room followers are unavailable.</Text></View>
              ) : invitePeople.length === 0 ? (
                <View style={styles.inviteListEmpty}><Text style={styles.inviteEmptyText}>No people to show yet.</Text></View>
              ) : (
                <FlatList
                  data={invitePeople}
                  keyExtractor={(item) => item.id}
                  style={styles.invitePeopleList}
                  contentContainerStyle={styles.invitePeopleContent}
                  keyboardShouldPersistTaps="handled"
                  renderItem={({ item }) => (
                    <View style={styles.invitePersonRow}>
                      <AvatarWithPresence name={item.name} avatarId={item.avatarId as any} size={38} online={Boolean(item.online)} tone="stage" />
                      <View style={styles.invitePersonInfo}>
                        <Text style={styles.invitePersonName} numberOfLines={1}>{item.name}</Text>
                        <View style={styles.inviteDiamondBadge}>
                          <Text style={styles.inviteDiamondIcon}>◆</Text>
                          <Text style={styles.inviteDiamondText}>{Math.max(0, item.diamonds ?? 0)}</Text>
                        </View>
                      </View>
                      <Pressable
                        onPress={() => void handleSharePerson(item)}
                        disabled={sharingUserId === item.id}
                        style={({ pressed }) => [styles.inviteShareButton, pressed && styles.pressed, sharingUserId === item.id && styles.disabledBtn]}
                      >
                        {sharingUserId === item.id ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Text style={styles.inviteShareText}>Share</Text>}
                      </Pressable>
                    </View>
                  )}
                />
              )}

              <Pressable onPress={onCloseSheet} style={({ pressed }) => [styles.inviteCancelButton, pressed && styles.pressed]}>
                <Text style={styles.inviteCancelText}>Cancel</Text>
              </Pressable>
            </>
          ) : (
            <>
              <View style={styles.sheetHeader}>
                <Pressable
                  onPress={() => onSelectThread(null)}
                  accessibilityRole="button"
                  accessibilityLabel="Back to invite friends"
                  style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
                >
                  <ArrowLeft size={18} color="#FFFFFF" />
                </Pressable>
                <View style={{ flex: 1 }}>
                  <Text style={styles.sheetTitle} numberOfLines={1}>
                    {selectedThread?.peer.displayName || selectedThread?.peer.username || 'Friend'}
                  </Text>
                  <Text style={styles.sheetSub} numberOfLines={1}>
                    {selectedThread?.peer.isOnline ? 'Online now' : 'Offline'}
                  </Text>
                </View>
                <Pressable onPress={onCloseSheet} accessibilityLabel="Close Friends Chat" style={styles.iconBtn}>
                  <X size={18} color="#FFFFFF" />
                </Pressable>
              </View>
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
    backgroundColor: 'rgba(8, 5, 15, 0.62)',
    justifyContent: 'flex-end',
  },
  flex: { flex: 1 },
  sheet: {
    overflow: 'hidden',
    maxHeight: '92%',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: Platform.OS === 'ios' ? 40 : 44,
    gap: 6,
    elevation: 12,
    zIndex: 2,
  },
  invitePeopleList: {
    flexGrow: 0,
    flexShrink: 1,
    maxHeight: 260,
    zIndex: 1,
  },
  inviteListLoading: {
    flex: 1,
    minHeight: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },

  inviteListEmpty: {
    flex: 1,
    minHeight: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inviteSheetHeader: { alignItems: 'center', justifyContent: 'center', minHeight: 42 },
  sheetHandle: { width: 38, height: 4, borderRadius: 2, backgroundColor: '#B8BEC7', marginBottom: 8 },
  inviteSheetTitle: { color: '#17151A', fontSize: 15, fontWeight: '700' },
  inviteClose: { position: 'absolute', right: 0, top: 4, width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  socialShareRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 2, paddingTop: 4, paddingBottom: 8 },
  socialItem: { width: '23%', alignItems: 'center', gap: 4 },
  socialCircle: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  facebookGlyph: { color: '#FFFFFF', fontSize: 29, lineHeight: 34, fontWeight: '800' },
  socialLabel: { color: '#29262D', fontSize: 9.5, fontWeight: '500' },
  inviteTabs: { minWidth: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 4, borderBottomWidth: 1, borderBottomColor: '#F0EEF2' },
  inviteTab: { minHeight: 38, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 5 },
  inviteTabText: { color: '#55515A', fontSize: 11.5 },
  inviteTabTextActive: { color: '#17151A', fontWeight: '700' },
  inviteTabUnderline: { position: 'absolute', bottom: -1, width: 18, height: 2, borderRadius: 2, backgroundColor: '#7042E8' },
  invitePeopleContent: { paddingBottom: 4 },
  invitePersonRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#EDEBF0', paddingHorizontal: 2 },
  invitePersonInfo: { flex: 1, minWidth: 0, gap: 3 },
  invitePersonName: { color: '#19171C', fontSize: 12, fontWeight: '600' },
  inviteDiamondBadge: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 3, borderRadius: 8, backgroundColor: '#27A9E8', paddingHorizontal: 6, paddingVertical: 2 },
  inviteDiamondIcon: { color: '#FFFFFF', fontSize: 8 },
  inviteDiamondText: { color: '#FFFFFF', fontSize: 9, fontWeight: '700' },
  inviteShareButton: { minWidth: 49, height: 25, borderRadius: 14, backgroundColor: '#7042E8', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  inviteShareText: { color: '#FFFFFF', fontSize: 10, fontWeight: '700' },
  inviteEmptyText: { color: '#8B8790', fontSize: 12 },
  inviteError: { color: '#B42318', fontSize: 10, paddingHorizontal: 2 },
  inviteCancelButton: { minHeight: 40, flexShrink: 0, borderRadius: 22, backgroundColor: '#F3F4F6', alignItems: 'center', justifyContent: 'center', marginTop: 4, marginBottom: 2, zIndex: 3, elevation: 3 },
  inviteCancelText: { color: '#34313A', fontSize: 11, fontWeight: '500' },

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
    color: '#8B8790',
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
