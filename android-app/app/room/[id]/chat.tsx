import React, { useMemo, useState } from 'react';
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
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronUp, MessageSquare, RefreshCw, WifiOff } from 'lucide-react-native';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { useSession } from '@/context/session';
import { RoomChatBubble } from '@/screens/room-chat/RoomChatBubble';
import { RoomChatComposer } from '@/screens/room-chat/RoomChatComposer';
import { RoomChatHeader } from '@/screens/room-chat/RoomChatHeader';
import { api, getErrorMessage } from '@/services/api';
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

  const [draft, setDraft] = useState('');
  const [olderMessages, setOlderMessages] = useState<RoomChatMessage[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null | undefined>(undefined);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadEarlierError, setLoadEarlierError] = useState<string | null>(null);

  const messagesQuery = useQuery({
    queryKey: ['room', id, 'messages'],
    queryFn: () => api.listRoomMessages(id),
    enabled: Boolean(id),
    refetchInterval: 4000,
  });

  const effectiveCursor =
    nextCursor !== undefined ? nextCursor : (messagesQuery.data?.nextCursor ?? null);

  const handleLoadEarlier = async () => {
    if (!effectiveCursor || loadingOlder) return;
    setLoadingOlder(true);
    setLoadEarlierError(null);
    try {
      const page = await api.listRoomMessages(id, effectiveCursor);
      setOlderMessages((prev) => [...page.messages, ...prev]);
      setNextCursor(page.nextCursor ?? null);
    } catch (error) {
      setLoadEarlierError(getErrorMessage(error));
    } finally {
      setLoadingOlder(false);
    }
  };

  const sendMutation = useMutation({
    mutationFn: () => api.sendRoomMessage(id, draft.trim()),
    onSuccess: () => {
      setDraft('');
      void queryClient.invalidateQueries({ queryKey: ['room', id, 'messages'] });
    },
  });

  const parsed = sendMessageSchema.safeParse({ body: draft.trim() });

  const messages = useMemo(() => {
    const latest = messagesQuery.data?.messages ?? [];
    const seen = new Set<string>();
    const combined: RoomChatMessage[] = [];
    for (const msg of [...olderMessages, ...latest]) {
      if (seen.has(msg.id)) continue;
      seen.add(msg.id);
      combined.push(msg);
    }
    return combined;
  }, [olderMessages, messagesQuery.data?.messages]);

  const combinedErrorText = sendMutation.isError
    ? getErrorMessage(sendMutation.error)
    : loadEarlierError;

  return (
    <StudioBackdrop>
      <RoomChatHeader
        messageCount={messages.length}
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
            <ActivityIndicator size="large" color={colors.accent.primaryText} />
            <Text style={styles.loadingText}>Loading room chat...</Text>
          </View>
        ) : messagesQuery.isError ? (
          <View style={styles.statePad}>
            <View style={styles.errorCard}>
              <WifiOff size={24} color={colors.status.danger} />
              <Text style={styles.stateTitle}>Could not load room chat</Text>
              <Text style={styles.stateBody}>{getErrorMessage(messagesQuery.error)}</Text>
              <Pressable
                onPress={() => void messagesQuery.refetch()}
                accessibilityRole="button"
                style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
              >
                <RefreshCw size={15} color={colors.text.primary} />
                <Text style={styles.retryText}>Retry</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <FlatList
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
                onPressReport={(msg) =>
                  router.push({
                    pathname: '/settings/report',
                    params: {
                      targetType: 'room_message',
                      targetId: msg.id,
                      targetLabel: `${msg.sender.displayName}: ${msg.body.slice(0, 40)}`,
                    },
                  })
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
                  <MessageSquare
                    size={24}
                    strokeWidth={iconTokens.strokeWidth}
                    color={colors.accent.primaryText}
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
          canSend={parsed.success}
          sending={sendMutation.isPending}
          errorText={combinedErrorText}
          onChangeDraft={(text) => {
            setDraft(text);
            if (sendMutation.isError) sendMutation.reset();
            if (loadEarlierError) setLoadEarlierError(null);
          }}
          onSend={() => sendMutation.mutate()}
        />
      </KeyboardAvoidingView>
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
    borderRadius: radii.full,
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
    borderRadius: radii.full,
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
    borderRadius: radii.full,
    backgroundColor: colors.accent.primary,
  },
  retryText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
