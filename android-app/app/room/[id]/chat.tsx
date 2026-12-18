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
import { ChevronUp, MessageSquare, RefreshCw, ShieldAlert, WifiOff } from 'lucide-react-native';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { useMessaging } from '@/context/messaging';
import { useSession } from '@/context/session';
import { RoomChatBubble } from '@/screens/room-chat/RoomChatBubble';
import { RoomChatComposer } from '@/screens/room-chat/RoomChatComposer';
import { RoomChatHeader } from '@/screens/room-chat/RoomChatHeader';
import { RoomMessageActionSheet } from '@/screens/room-chat/RoomMessageActionSheet';
import { ApiError, api, getErrorMessage } from '@/services/api';
import { mergeRoomMessages } from '@/services/realtime/messageOutbox';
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
import { type RoomChatMessage, sendMessageSchema } from '@/types/api';

export default function RoomChatScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const { user } = useSession();
  const {
    connectionState,
    outbox,
    confirmedKeys,
    subscribeRoom,
    unsubscribeRoom,
    updateRoomSyncCursor,
    sendRoomMessageOptimistic,
    retryRoomMessage,
    dismissFailedRoomMessage,
    reconnectRealtime,
  } = useMessaging();

  const [draft, setDraft] = useState('');
  const [olderMessages, setOlderMessages] = useState<RoomChatMessage[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null | undefined>(undefined);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadEarlierError, setLoadEarlierError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<RoomChatMessage | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const listRef = useRef<FlatList<RoomChatMessage> | null>(null);

  const messagesQuery = useQuery({
    queryKey: ['room', id, 'messages'],
    queryFn: () => api.listRoomMessages(id),
    enabled: Boolean(id),
    refetchInterval: connectionState === 'connected' ? false : 6000,
  });

  useEffect(() => {
    if (!id) return;
    subscribeRoom(id, messagesQuery.data?.syncCursor ?? null);
    return () => {
      unsubscribeRoom(id);
    };
  }, [id, subscribeRoom, unsubscribeRoom]);

  useEffect(() => {
    if (id && messagesQuery.data?.syncCursor) {
      updateRoomSyncCursor(id, messagesQuery.data.syncCursor);
    }
  }, [id, messagesQuery.data?.syncCursor, updateRoomSyncCursor]);

  const effectiveCursor =
    nextCursor !== undefined ? nextCursor : (messagesQuery.data?.nextCursor ?? null);

  const handleLoadEarlier = async () => {
    if (!effectiveCursor || loadingOlder) return;
    setLoadingOlder(true);
    setLoadEarlierError(null);
    try {
      const page = await api.listRoomMessages(id, { cursor: effectiveCursor });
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
      setActionMessage(null);
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['room', id, 'messages'] });
      void queryClient.invalidateQueries({ queryKey: ['dm', 'threads'] });
      void queryClient.invalidateQueries({ queryKey: ['blocks'] });
    },
    onError: (err) => {
      setActionMessage(null);
      setActionError(getErrorMessage(err));
    },
  });

  const handleSend = () => {
    const clean = draft.trim();
    const check = sendMessageSchema.safeParse({ body: clean });
    if (!check.success) return;
    setDraft('');
    setActionError(null);
    void sendRoomMessageOptimistic(id, clean).then(() => {
      listRef.current?.scrollToEnd({ animated: true });
    });
  };

  const parsed = sendMessageSchema.safeParse({ body: draft.trim() });

  const messages = useMemo(
    () =>
      mergeRoomMessages(
        olderMessages,
        messagesQuery.data?.messages ?? [],
        outbox.room[id] ?? [],
        confirmedKeys,
      ),
    [olderMessages, messagesQuery.data?.messages, outbox.room, id, confirmedKeys],
  );

  const isForbidden =
    messagesQuery.isError &&
    messagesQuery.error instanceof ApiError &&
    (messagesQuery.error.status === 403 || messagesQuery.error.status === 404);

  const combinedErrorText = actionError ?? loadEarlierError;

  return (
    <StudioBackdrop variant="stage">
      <StatusBar style="light" />
      <RoomChatHeader
        messageCount={messages.length}
        connectionState={connectionState}
        onReconnect={reconnectRealtime}
        onBack={() =>
          router.canGoBack()
            ? router.back()
            : router.replace({ pathname: '/room/[id]', params: { id } })
        }
      />

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flex}
      >
        {messagesQuery.isPending ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color={colors.brand.accent} />
            <Text style={styles.loadingText}>Loading room chat...</Text>
          </View>
        ) : messagesQuery.isError ? (
          <View style={styles.statePad}>
            <View style={styles.errorCard}>
              {isForbidden ? (
                <ShieldAlert size={24} color="#FCD34D" />
              ) : (
                <WifiOff size={24} color="#FCA5A5" />
              )}
              <Text style={styles.stateTitle}>
                {isForbidden ? 'Room chat unavailable' : 'Could not load room chat'}
              </Text>
              <Text style={styles.stateBody}>{getErrorMessage(messagesQuery.error)}</Text>
              <Pressable
                onPress={() =>
                  isForbidden
                    ? router.replace({ pathname: '/room/[id]/preview', params: { id } })
                    : void messagesQuery.refetch()
                }
                accessibilityRole="button"
                style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
              >
                <RefreshCw size={15} color={colors.brand.onPrimary} />
                <Text style={styles.retryText}>{isForbidden ? 'View Room' : 'Retry'}</Text>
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
              <RoomChatBubble
                item={item}
                isSelf={item.sender.id === user?.id}
                onPressAvatar={(uid) =>
                  router.push({ pathname: '/users/[id]', params: { id: uid } })
                }
                onPressReport={(msg) => setActionMessage(msg)}
                onPressRetry={(msg) =>
                  msg.idempotencyKey ? void retryRoomMessage(id, msg.idempotencyKey) : undefined
                }
                onPressDismiss={(msg) =>
                  msg.idempotencyKey ? dismissFailedRoomMessage(id, msg.idempotencyKey) : undefined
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
                    accessibilityLabel="Load earlier messages"
                    style={({ pressed }) => [
                      styles.earlierBtn,
                      pressed && styles.pressed,
                    ]}
                  >
                    {loadingOlder ? (
                      <ActivityIndicator size="small" color={colors.brand.accent} />
                    ) : (
                      <>
                        <ChevronUp size={15} color={colors.brand.accent} />
                        <Text style={styles.earlierText}>Load earlier messages</Text>
                      </>
                    )}
                  </Pressable>
                </View>
              ) : undefined
            }
            ListEmptyComponent={
              <SoftGradientSurface
                colors={gradients.stagePlum.colors}
                start={gradients.stagePlum.start}
                end={gradients.stagePlum.end}
                borderRadius={radii.xl}
                style={styles.emptyCard}
              >
                <View style={styles.emptyOrb}>
                  <MessageSquare
                    size={24}
                    strokeWidth={iconTokens.strokeWidth}
                    color={colors.brand.accent}
                  />
                </View>
                <Text style={styles.stateTitle}>No chat messages yet</Text>
                <Text style={styles.stateBody}>
                  Drop a message below to say hello to the stage or start a side thread.
                </Text>
              </SoftGradientSurface>
            }
          />
        )}

        <RoomChatComposer
          draft={draft}
          canSend={parsed.success && !isForbidden}
          sending={false}
          errorText={combinedErrorText}
          onChangeDraft={(text) => {
            setDraft(text);
            if (actionError) setActionError(null);
            if (loadEarlierError) setLoadEarlierError(null);
          }}
          onSend={handleSend}
        />
      </KeyboardAvoidingView>

      <RoomMessageActionSheet
        message={actionMessage}
        blocking={blockMutation.isPending}
        onClose={() => setActionMessage(null)}
        onViewProfile={(uid) => {
          setActionMessage(null);
          router.push({ pathname: '/users/[id]', params: { id: uid } });
        }}
        onReportMessage={(msg) => {
          setActionMessage(null);
          router.push({
            pathname: '/settings/report',
            params: {
              targetType: 'room_message',
              targetId: msg.id,
              targetLabel: `${msg.sender.displayName}: ${msg.body.slice(0, 40)}`,
            },
          });
        }}
        onBlockSender={(msg) => blockMutation.mutate(msg.sender.id)}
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
    color: colors.stage.textSecondary,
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
    backgroundColor: colors.stage.elevated,
    borderWidth: 1,
    borderColor: colors.stage.border,
  },
  earlierText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.stage.textPrimary,
  },
  emptyCard: {
    borderWidth: 1,
    borderColor: colors.stage.border,
    padding: spacing[3],
    alignItems: 'center',
    gap: spacing.compact,
  },
  emptyOrb: {
    width: 56,
    height: 56,
    borderRadius: radii.md,
    backgroundColor: 'rgba(184, 13, 72, 0.24)',
    borderWidth: 1,
    borderColor: 'rgba(232, 106, 74, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorCard: {
    backgroundColor: colors.stage.elevated,
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.38)',
    borderRadius: radii.xl,
    padding: spacing[3],
    alignItems: 'center',
    gap: spacing.compact,
  },
  stateTitle: {
    ...typography.h3,
    color: colors.stage.textPrimary,
  },
  stateBody: {
    ...typography.body,
    color: colors.stage.textSecondary,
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
