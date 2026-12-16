import React, { useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { MessageSquare, UserCheck, Users } from 'lucide-react-native';
import { colors, fontWeights, iconTokens, radii, spacing, typography } from '@/constants/theme';
import { type DmThreadSummary } from '@/types/api';
import { api, getErrorMessage } from '@/services/api';
import {
  AppButton,
  AppInput,
  Avatar,
  EmptyState,
  ErrorState,
  LoadingState,
  ScreenHeader,
  ScreenShell,
} from '@/components/ui';

export default function MessagesInboxScreen() {
  const router = useRouter();
  const [filter, setFilter] = useState('');

  const threadsQuery = useQuery({
    queryKey: ['dm', 'threads'],
    queryFn: api.listDmThreads,
  });

  const requestsQuery = useQuery({
    queryKey: ['friends', 'requests'],
    queryFn: api.listFriendRequests,
  });

  const filteredThreads = useMemo(() => {
    const items = threadsQuery.data?.threads ?? [];
    const q = filter.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (t) =>
        t.peer.displayName.toLowerCase().includes(q) || t.peer.username.toLowerCase().includes(q),
    );
  }, [threadsQuery.data?.threads, filter]);

  const incomingCount = requestsQuery.data?.incoming.length ?? 0;

  const renderThread = ({ item }: { item: DmThreadSummary }) => (
    <Pressable
      onPress={() => router.push({ pathname: '/dm/[threadId]', params: { threadId: item.id } })}
      accessibilityRole="button"
      accessibilityLabel={`Open conversation with ${item.peer.displayName}`}
      style={({ pressed }) => [styles.threadRow, pressed && styles.threadRowPressed]}
    >
      <Avatar name={item.peer.displayName} avatarId={item.peer.avatarId} size={44} />
      <View style={styles.threadBody}>
        <View style={styles.threadTop}>
          <Text numberOfLines={1} style={styles.peerName}>
            {item.peer.displayName}
          </Text>
          {item.lastMessageAt ? (
            <Text style={styles.timeText}>
              {new Date(item.lastMessageAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </Text>
          ) : null}
        </View>
        <View style={styles.threadBottom}>
          <Text numberOfLines={1} style={styles.previewText}>
            {item.isBlocked
              ? 'Messaging disabled due to block'
              : (item.lastMessageBody ?? 'No messages yet')}
          </Text>
          {item.unreadCount > 0 ? (
            <View style={styles.unreadPill}>
              <Text style={styles.unreadText}>{item.unreadCount}</Text>
            </View>
          ) : null}
        </View>
      </View>
    </Pressable>
  );

  return (
    <ScreenShell>
      <ScreenHeader
        title="Messages"
        showBack={false}
        right={
          <View style={styles.headerActions}>
            <AppButton
              label={incomingCount > 0 ? `Requests (${incomingCount})` : 'Requests'}
              variant="subtle"
              size="sm"
              icon={
                <UserCheck
                  size={16}
                  strokeWidth={iconTokens.strokeWidth}
                  color={colors.text.primary}
                />
              }
              onPress={() => router.push('/friends/requests')}
            />
            <AppButton
              label="Friends"
              variant="secondary"
              size="sm"
              icon={
                <Users size={16} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
              }
              onPress={() => router.push('/friends')}
            />
          </View>
        }
      />

      <View style={styles.searchBarWrap}>
        <AppInput
          value={filter}
          onChangeText={setFilter}
          placeholder="Filter conversations..."
          isSearch
          onClear={() => setFilter('')}
        />
      </View>

      {threadsQuery.isPending ? (
        <LoadingState rows={5} />
      ) : threadsQuery.isError ? (
        <ErrorState
          title="Could not load messages"
          message={getErrorMessage(threadsQuery.error)}
          onRetry={() => void threadsQuery.refetch()}
        />
      ) : (
        <FlatList
          data={filteredThreads}
          keyExtractor={(item) => item.id}
          renderItem={renderThread}
          contentContainerStyle={
            filteredThreads.length === 0 ? styles.emptyContainer : styles.listContent
          }
          refreshControl={
            <RefreshControl
              refreshing={threadsQuery.isRefetching}
              onRefresh={() => void threadsQuery.refetch()}
              tintColor={colors.accent.primary}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon={
                <MessageSquare
                  size={24}
                  strokeWidth={iconTokens.strokeWidth}
                  color={colors.text.muted}
                />
              }
              title={filter.trim() ? 'No matching conversations' : 'No direct messages yet'}
              body={
                filter.trim()
                  ? 'Try clearing your filter to view all message threads.'
                  : 'Connect with friends or message someone from a voice room to start a conversation.'
              }
              actionLabel={filter.trim() ? 'Clear Filter' : 'View Friends'}
              onAction={() => {
                if (filter.trim()) setFilter('');
                else router.push('/friends');
              }}
            />
          }
        />
      )}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  searchBarWrap: {
    backgroundColor: colors.bg.surface,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing.compact,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  listContent: {
    paddingBottom: spacing[8],
  },
  emptyContainer: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  threadRow: {
    backgroundColor: colors.bg.surface,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing.compact,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  threadRowPressed: {
    backgroundColor: colors.bg.subtle,
  },
  threadBody: {
    flex: 1,
    gap: 4,
  },
  threadTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[1],
  },
  peerName: {
    flex: 1,
    fontSize: typography.label.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  timeText: {
    fontSize: typography.caption.fontSize,
    color: colors.text.muted,
    fontVariant: ['tabular-nums'],
  },
  threadBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[1],
  },
  previewText: {
    flex: 1,
    fontSize: typography.body.fontSize,
    color: colors.text.secondary,
  },
  unreadPill: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 6,
    borderRadius: radii.full,
    backgroundColor: colors.accent.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadText: {
    fontSize: 11,
    fontWeight: fontWeights.semibold,
    color: colors.text.inverse,
    fontVariant: ['tabular-nums'],
  },
});
