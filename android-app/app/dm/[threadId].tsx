import React, { useEffect, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Flag, MessageSquare } from 'lucide-react-native';
import { colors, iconTokens, radii, spacing, typography } from '@/constants/theme';
import { type DmMessage, sendDmSchema } from '@/types/api';
import { api, getErrorMessage } from '@/services/api';
import { useSession } from '@/context/session';
import {
  AppButton,
  AppInput,
  Avatar,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  ScreenHeader,
  ScreenShell,
  StatusBanner,
} from '@/components/ui';

export default function DirectConversationScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { threadId = '' } = useLocalSearchParams<{ threadId: string }>();
  const { user } = useSession();

  const [draft, setDraft] = useState('');
  const [blockConfirmOpen, setBlockConfirmOpen] = useState(false);

  const threadQuery = useQuery({
    queryKey: ['dm', 'thread', threadId],
    queryFn: () => api.listDmMessages(threadId),
    enabled: Boolean(threadId),
    refetchInterval: 4000,
  });

  const markReadMutation = useMutation({
    mutationFn: () => api.markDmRead(threadId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['dm', 'threads'] });
    },
  });

  useEffect(() => {
    if (threadQuery.data && threadQuery.data.thread.unreadCount > 0) {
      markReadMutation.mutate();
    }
  }, [threadQuery.data?.thread.unreadCount]);

  const sendMutation = useMutation({
    mutationFn: () => api.sendDmMessage(threadId, draft.trim()),
    onSuccess: () => {
      setDraft('');
      void queryClient.invalidateQueries({ queryKey: ['dm', 'thread', threadId] });
      void queryClient.invalidateQueries({ queryKey: ['dm', 'threads'] });
    },
  });

  const blockMutation = useMutation({
    mutationFn: (peerId: string) => api.blockUser(peerId),
    onSuccess: () => {
      setBlockConfirmOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['dm', 'thread', threadId] });
      void queryClient.invalidateQueries({ queryKey: ['dm', 'threads'] });
      void queryClient.invalidateQueries({ queryKey: ['blocks'] });
    },
  });

  const thread = threadQuery.data?.thread;
  const messages = threadQuery.data?.messages ?? [];
  const parsed = sendDmSchema.safeParse({ body: draft.trim() });

  const renderMessage = ({ item }: { item: DmMessage }) => {
    const isMine = item.senderId === user?.id;
    return (
      <Pressable
        onPress={() => {
          if (!isMine) {
            router.push({
              pathname: '/settings/report',
              params: {
                targetType: 'dm_message',
                targetId: item.id,
                targetLabel: `Message from @${thread?.peer.username ?? 'user'}`,
              },
            });
          }
        }}
        style={[styles.bubbleWrap, isMine ? styles.bubbleRight : styles.bubbleLeft]}
      >
        <View style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubblePeer]}>
          <Text style={[styles.bubbleText, isMine && styles.bubbleTextMine]}>{item.body}</Text>
          <Text style={[styles.bubbleTime, isMine && styles.bubbleTimeMine]}>
            {new Date(item.createdAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </Text>
        </View>
      </Pressable>
    );
  };

  return (
    <ScreenShell>
      <ScreenHeader
        title={thread?.peer.displayName ?? 'Conversation'}
        subtitle={thread ? `@${thread.peer.username}` : undefined}
        fallbackRoute="/(tabs)/messages"
        leading={
          thread ? (
            <Avatar name={thread.peer.displayName} avatarId={thread.peer.avatarId} size={32} />
          ) : undefined
        }
        right={
          thread ? (
            <View style={styles.headerActions}>
              <Pressable
                onPress={() =>
                  router.push({
                    pathname: '/settings/report',
                    params: {
                      targetType: 'user',
                      targetId: thread.peer.id,
                      targetLabel: `@${thread.peer.username}`,
                    },
                  })
                }
                accessibilityRole="button"
                accessibilityLabel="Report user"
                style={styles.iconBtn}
              >
                <Flag
                  size={18}
                  strokeWidth={iconTokens.strokeWidth}
                  color={colors.text.secondary}
                />
              </Pressable>
              {!thread.isBlocked ? (
                <Pressable
                  onPress={() => setBlockConfirmOpen(true)}
                  accessibilityRole="button"
                  accessibilityLabel="Block user"
                  style={styles.iconBtn}
                >
                  <Ban
                    size={18}
                    strokeWidth={iconTokens.strokeWidth}
                    color={colors.status.danger}
                  />
                </Pressable>
              ) : null}
            </View>
          ) : null
        }
      />

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}
      >
        {threadQuery.isPending ? (
          <LoadingState rows={5} />
        ) : threadQuery.isError ? (
          <ErrorState
            title="Could not load conversation"
            message={getErrorMessage(threadQuery.error)}
            onRetry={() => void threadQuery.refetch()}
          />
        ) : (
          <>
            {thread?.isBlocked ? (
              <View style={styles.bannerWrap}>
                <StatusBanner
                  tone="warning"
                  message="Direct messaging is unavailable because a block is active between you and this user."
                />
              </View>
            ) : null}

            <FlatList
              data={messages}
              keyExtractor={(item) => item.id}
              renderItem={renderMessage}
              contentContainerStyle={messages.length === 0 ? styles.emptyGrow : styles.listContent}
              ListEmptyComponent={
                <EmptyState
                  icon={
                    <MessageSquare
                      size={24}
                      strokeWidth={iconTokens.strokeWidth}
                      color={colors.text.muted}
                    />
                  }
                  title="No messages yet"
                  body="Send a message below to start your conversation."
                />
              }
            />

            {sendMutation.isError ? (
              <View style={styles.bannerWrap}>
                <StatusBanner tone="danger" message={getErrorMessage(sendMutation.error)} />
              </View>
            ) : null}

            <View style={styles.composer}>
              <View style={styles.inputWrap}>
                <AppInput
                  value={draft}
                  onChangeText={(text) => {
                    setDraft(text);
                    if (sendMutation.isError) sendMutation.reset();
                  }}
                  placeholder={
                    thread?.isBlocked ? 'Messaging disabled' : 'Write a direct message...'
                  }
                  editable={!thread?.isBlocked}
                  maxLength={1000}
                />
              </View>
              <AppButton
                label="Send"
                size="md"
                disabled={!parsed.success || Boolean(thread?.isBlocked)}
                loading={sendMutation.isPending}
                onPress={() => sendMutation.mutate()}
              />
            </View>
          </>
        )}
      </KeyboardAvoidingView>

      <ConfirmDialog
        visible={blockConfirmOpen}
        title={`Block @${thread?.peer.username ?? ''}?`}
        body="They will no longer be able to send you messages, friend requests, or see rooms you host."
        confirmLabel="Block User"
        loading={blockMutation.isPending}
        onConfirm={() => {
          if (thread?.peer.id) blockMutation.mutate(thread.peer.id);
        }}
        onCancel={() => setBlockConfirmOpen(false)}
      />
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerWrap: {
    padding: spacing[2],
    paddingBottom: 0,
  },
  listContent: {
    padding: spacing[2],
    gap: spacing[1],
  },
  emptyGrow: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  bubbleWrap: {
    flexDirection: 'row',
  },
  bubbleLeft: {
    justifyContent: 'flex-start',
  },
  bubbleRight: {
    justifyContent: 'flex-end',
  },
  bubble: {
    maxWidth: '80%',
    borderRadius: radii.md,
    paddingHorizontal: spacing.compact,
    paddingVertical: spacing[1],
    gap: 2,
  },
  bubblePeer: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  bubbleMine: {
    backgroundColor: colors.accent.primary,
  },
  bubbleText: {
    fontSize: typography.body.fontSize,
    lineHeight: typography.body.lineHeight,
    color: colors.text.primary,
  },
  bubbleTextMine: {
    color: colors.text.inverse,
  },
  bubbleTime: {
    fontSize: 11,
    color: colors.text.muted,
    alignSelf: 'flex-end',
    fontVariant: ['tabular-nums'],
  },
  bubbleTimeMine: {
    color: colors.accent.subtle,
  },
  composer: {
    backgroundColor: colors.bg.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border.subtle,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing.compact,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[1],
  },
  inputWrap: {
    flex: 1,
  },
});
