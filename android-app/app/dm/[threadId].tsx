import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronUp, MessageCircle, RefreshCw, ShieldAlert, WifiOff } from 'lucide-react-native';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { useMessaging } from '@/context/messaging';
import { useSession } from '@/context/session';
import { DmMessageActionSheet } from '@/screens/dm-thread/DmMessageActionSheet';
import { DmMessageBubble } from '@/screens/dm-thread/DmMessageBubble';
import { DmThreadComposer } from '@/screens/dm-thread/DmThreadComposer';
import { DmThreadHeader } from '@/screens/dm-thread/DmThreadHeader';
import { ApiError, api, getErrorMessage } from '@/services/api';
import { mergeDmMessages } from '@/services/realtime/messageOutbox';
import {
  colors,
  fontWeights,
  gradients,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  spacing,
  typography,
} from '@/theme';
import { type DmMessage, sendDmSchema } from '@/types/api';

export default function DirectConversationScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { threadId = '' } = useLocalSearchParams<{ threadId: string }>();
  const { user } = useSession();
  const {
    connectionState,
    outbox,
    confirmedKeys,
    subscribeDm,
    unsubscribeDm,
    updateDmSyncCursor,
    sendDmMessageOptimistic,
    retryDmMessage,
    dismissFailedDmMessage,
    reconnectRealtime,
  } = useMessaging();

  const [draft, setDraft] = useState('');
  const [olderMessages, setOlderMessages] = useState<DmMessage[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null | undefined>(undefined);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadEarlierError, setLoadEarlierError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const [selectedMessage, setSelectedMessage] = useState<DmMessage | null>(null);
  const [confirmingBlock, setConfirmingBlock] = useState(false);

  const listRef = useRef<FlatList<DmMessage> | null>(null);
  const lastMarkedMsgIdRef = useRef<string | null>(null);



  const threadQuery = useQuery({
    queryKey: ['dm', 'thread', threadId],
    queryFn: () => api.listDmMessages(threadId),
    enabled: Boolean(threadId),
    refetchInterval: connectionState === 'connected' ? false : 8000,
  });

  useEffect(() => {
    if (!threadId) return;
    subscribeDm(threadId, threadQuery.data?.syncCursor ?? null);
    return () => {
      unsubscribeDm(threadId);
    };
  }, [threadId, subscribeDm, unsubscribeDm]);

  useEffect(() => {
    if (threadId && threadQuery.data?.syncCursor) {
      updateDmSyncCursor(threadId, threadQuery.data.syncCursor);
    }
  }, [threadId, threadQuery.data?.syncCursor, updateDmSyncCursor]);

  const markReadMutation = useMutation({
    mutationFn: () => api.markDmRead(threadId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['dm', 'threads'] });
    },
  });

  const serverMessages = threadQuery.data?.messages ?? [];
  const latestPeerMessage = useMemo(() => {
    for (let i = serverMessages.length - 1; i >= 0; i -= 1) {
      const m = serverMessages[i];
      if (m && m.senderId !== user?.id) return m;
    }
    return null;
  }, [serverMessages, user?.id]);

  useEffect(() => {
    if (!threadId || !threadQuery.data?.thread) return;
    const latestId = latestPeerMessage?.id ?? '__initial__';
    if (lastMarkedMsgIdRef.current === latestId) return;
    if (latestPeerMessage || threadQuery.data.thread.unreadCount > 0) {
      lastMarkedMsgIdRef.current = latestId;
      markReadMutation.mutate();
    } else {
      lastMarkedMsgIdRef.current = latestId;
    }
  }, [threadId, threadQuery.data?.thread, latestPeerMessage]);

  const effectiveCursor =
    nextCursor !== undefined ? nextCursor : (threadQuery.data?.nextCursor ?? null);

  const handleLoadEarlier = async () => {
    if (!effectiveCursor || loadingOlder) return;
    setLoadingOlder(true);
    setLoadEarlierError(null);
    try {
      const page = await api.listDmMessages(threadId, { cursor: effectiveCursor });
      setOlderMessages((prev) => [...page.messages, ...prev]);
      setNextCursor(page.nextCursor ?? null);
    } catch (error) {
      setLoadEarlierError(getErrorMessage(error));
    } finally {
      setLoadingOlder(false);
    }
  };

  const blockMutation = useMutation({
    mutationFn: (targetUserId: string) => api.blockUser(targetUserId),
    onSuccess: () => {
      setMenuOpen(false);
      setSelectedMessage(null);
      setConfirmingBlock(false);
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['dm', 'thread', threadId] });
      void queryClient.invalidateQueries({ queryKey: ['dm', 'threads'] });
      void queryClient.invalidateQueries({ queryKey: ['blocks'] });
    },
    onError: (err) => {
      setMenuOpen(false);
      setConfirmingBlock(false);
      setActionError(getErrorMessage(err));
    },
  });

  const handleSend = () => {
    const clean = draft.trim();
    const check = sendDmSchema.safeParse({ body: clean });
    if (!check.success || thread?.isBlocked) return;
    setDraft('');
    setActionError(null);
    void sendDmMessageOptimistic(threadId, clean).then(() => {
      listRef.current?.scrollToEnd({ animated: true });
    });
  };

  const parsed = sendDmSchema.safeParse({ body: draft.trim() });
  const thread = threadQuery.data?.thread;

  const messages = useMemo(
    () =>
      mergeDmMessages(
        olderMessages,
        serverMessages,
        outbox.dm[threadId] ?? [],
        confirmedKeys,
      ),
    [olderMessages, serverMessages, outbox.dm, threadId, confirmedKeys],
  );

  const isUnauthorizedOrMissing =
    threadQuery.isError &&
    threadQuery.error instanceof ApiError &&
    (threadQuery.error.status === 403 || threadQuery.error.status === 404);

  const combinedError = actionError ?? loadEarlierError;

  const closeSheet = () => {
    setMenuOpen(false);
    setSelectedMessage(null);
    setConfirmingBlock(false);
  };

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <DmThreadHeader
        thread={thread}
        connectionState={connectionState}
        onBack={() =>
          router.canGoBack() ? router.back() : router.replace('/(tabs)/chat')
        }
        onOpenProfile={() =>
          thread?.peer.id
            ? router.push({ pathname: '/users/[id]', params: { id: thread.peer.id } })
            : undefined
        }
        onOpenMenu={() => {
          setSelectedMessage(null);
          setConfirmingBlock(false);
          setMenuOpen(true);
        }}
        onReconnect={reconnectRealtime}
      />

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flex}
      >
        {threadQuery.isPending ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color={colors.accent.primaryText} />
            <Text style={styles.loadingText}>Loading conversation...</Text>
          </View>
        ) : threadQuery.isError ? (
          <View style={styles.statePad}>
            <View style={styles.errorCard}>
              {isUnauthorizedOrMissing ? (
                <ShieldAlert size={26} color={colors.accent.highlight} />
              ) : (
                <WifiOff size={26} color={colors.status.danger} />
              )}
              <Text style={styles.stateTitle}>
                {isUnauthorizedOrMissing
                  ? 'Conversation unavailable'
                  : 'Could not load conversation'}
              </Text>
              <Text style={styles.stateBody}>{getErrorMessage(threadQuery.error)}</Text>
              <Pressable
                onPress={() =>
                  isUnauthorizedOrMissing
                    ? router.replace('/(tabs)/chat')
                    : void threadQuery.refetch()
                }
                accessibilityRole="button"
                style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
              >
                <RefreshCw size={15} color={colors.brand.onPrimary} />
                <Text style={styles.retryText}>
                  {isUnauthorizedOrMissing ? 'Back to Messages' : 'Retry'}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <FlatList
            ref={listRef}
            data={messages}
            keyExtractor={(item) => item.id}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[
              styles.listContent,
              messages.length === 0 && styles.emptyGrow,
            ]}
            renderItem={({ item }) => (
              <DmMessageBubble
                item={item}
                isSelf={item.senderId === user?.id}
                peer={thread?.peer}
                onPressJoinRoom={(sessionId) => {
                  router.push({
                    pathname: '/room/[sessionId]',
                    params: { sessionId },
                  });
                }}
                onPressAvatar={() =>
                  thread?.peer.id
                    ? router.push({ pathname: '/users/[id]', params: { id: thread.peer.id } })
                    : undefined
                }
                onPressMessageMenu={(msg) => {
                  setSelectedMessage(msg);
                  setConfirmingBlock(false);
                  setMenuOpen(true);
                }}
                onPressRetry={(msg) =>
                  msg.idempotencyKey
                    ? void retryDmMessage(threadId, msg.idempotencyKey)
                    : undefined
                }
                onPressDismiss={(msg) =>
                  msg.idempotencyKey
                    ? dismissFailedDmMessage(threadId, msg.idempotencyKey)
                    : undefined
                }
              />
            )}
            ListHeaderComponent={
              effectiveCursor ? (
                <View style={styles.loadEarlierWrap}>
                  <Pressable
                    onPress={() => void handleLoadEarlier()}
                    disabled={loadingOlder}
                    accessibilityRole="button"
                    accessibilityLabel="Load earlier direct messages"
                    style={({ pressed }) => [styles.earlierBtn, pressed && styles.pressed]}
                  >
                    {loadingOlder ? (
                      <ActivityIndicator size="small" color={colors.accent.primaryText} />
                    ) : (
                      <>
                        <ChevronUp size={15} color={colors.accent.primaryText} />
                        <Text style={styles.earlierText}>Load earlier messages</Text>
                      </>
                    )}
                  </Pressable>
                </View>
              ) : undefined
            }
            ListEmptyComponent={
              <SoftGradientSurface
                colors={gradients.studioSurface.colors}
                start={gradients.studioSurface.start}
                end={gradients.studioSurface.end}
                borderRadius={radii.xl}
                style={styles.emptyCard}
              >
                <View style={styles.emptyOrb}>
                  <MessageCircle
                    size={26}
                    strokeWidth={iconTokens.strokeWidth}
                    color={colors.accent.primaryText}
                  />
                </View>
                <Text style={styles.stateTitle}>
                  Say hello to {thread?.peer.displayName ?? 'your peer'}
                </Text>
                <Text style={styles.stateBody}>
                  Messages are private to the two of you and deliver live when connected.
                </Text>
              </SoftGradientSurface>
            }
          />
        )}

        <DmThreadComposer
          draft={draft}
          canSend={parsed.success && !isUnauthorizedOrMissing}
          isBlocked={Boolean(thread?.isBlocked)}
          sending={false}
          errorText={combinedError}
          onChangeDraft={(text) => {
            setDraft(text);
            if (actionError) setActionError(null);
            if (loadEarlierError) setLoadEarlierError(null);
          }}
          onSend={handleSend}
        />
      </KeyboardAvoidingView>

      <DmMessageActionSheet
        visible={menuOpen}
        peer={thread?.peer}
        targetMessage={selectedMessage}
        isBlocked={Boolean(thread?.isBlocked)}
        confirmingBlock={confirmingBlock}
        blocking={blockMutation.isPending}
        onClose={closeSheet}
        onViewProfile={() => {
          closeSheet();
          if (thread?.peer.id) {
            router.push({ pathname: '/users/[id]', params: { id: thread.peer.id } });
          }
        }}
        onReportMessage={(msg) => {
          closeSheet();
          router.push({
            pathname: '/settings/report',
            params: {
              targetType: 'dm_message',
              targetId: msg.id,
              targetLabel: `${thread?.peer.displayName ?? 'Direct message'}: ${msg.body.slice(0, 40)}`,
            },
          });
        }}
        onReportUser={() => {
          closeSheet();
          if (thread?.peer) {
            router.push({
              pathname: '/settings/report',
              params: {
                targetType: 'user',
                targetId: thread.peer.id,
                targetLabel: `@${thread.peer.username}`,
              },
            });
          }
        }}
        onRequestBlockConfirm={() => setConfirmingBlock(true)}
        onConfirmBlock={() => {
          if (thread?.peer.id) blockMutation.mutate(thread.peer.id);
        }}
        onCancelBlockConfirm={() => setConfirmingBlock(false)}
        onManageBlocks={() => {
          closeSheet();
          router.push('/settings/blocked');
        }}
      />
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.compact,
  },
  loadingText: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  statePad: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[3],
  },
  listContent: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingVertical: spacing.compact,
    gap: spacing.compact,
  },
  emptyGrow: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  loadEarlierWrap: {
    alignItems: 'center',
    paddingBottom: spacing[1],
  },
  earlierBtn: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing[2],
    borderRadius: radii.md,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.accent.border,
  },
  earlierText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.accent.primaryText,
  },
  emptyCard: {
    borderWidth: 1,
    borderColor: colors.border.glass,
    padding: spacing[3],
    alignItems: 'center',
    gap: spacing.compact,
  },
  emptyOrb: {
    width: 56,
    height: 56,
    borderRadius: radii.md,
    backgroundColor: colors.accent.subtle,
    borderWidth: 1,
    borderColor: colors.accent.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorCard: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
    borderRadius: radii.xl,
    padding: spacing[3],
    alignItems: 'center',
    gap: spacing.compact,
  },
  stateTitle: {
    ...typography.h3,
    color: colors.text.primary,
    textAlign: 'center',
  },
  stateBody: {
    ...typography.body,
    color: colors.text.secondary,
    textAlign: 'center',
  },
  retryBtn: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: spacing[2],
    borderRadius: radii.md,
    backgroundColor: colors.brand.primary,
  },
  retryText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.brand.onPrimary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
