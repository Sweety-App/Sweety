import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { useMessaging } from '@/context/messaging';
import { useSession } from '@/context/session';
import { DmThreadCard } from '@/screens/messages-inbox/DmThreadCard';
import { MessagesInboxHeader } from '@/screens/messages-inbox/MessagesInboxHeader';
import {
  InboxEmptyState,
  InboxErrorCard,
  InboxLoadingView,
  InboxRequestsBanner,
} from '@/screens/messages-inbox/MessagesInboxStates';
import { api, getErrorMessage } from '@/services/api';
import { colors, fontWeights, layoutTokens, motion, radii, spacing, typography } from '@/theme';
import type { DmThreadSummary } from '@/types/api';

export default function MessagesInboxScreen() {
  const router = useRouter();
  const { activeRoom, isAuthenticated } = useSession();
  const { connectionState, reconnectRealtime } = useMessaging();

  const [filter, setFilter] = useState('');
  const [extraThreads, setExtraThreads] = useState<DmThreadSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null | undefined>(undefined);
  const [loadingMore, setLoadingMore] = useState(false);

  const threadsQuery = useQuery({
    queryKey: ['dm', 'threads'],
    queryFn: () => api.listDmThreads(),
    enabled: isAuthenticated,
    refetchInterval: connectionState === 'connected' ? false : 15_000,
  });

  const requestsQuery = useQuery({
    queryKey: ['friends', 'requests'],
    queryFn: api.listFriendRequests,
    enabled: isAuthenticated,
    staleTime: 30_000,
  });

  const effectiveCursor =
    nextCursor !== undefined ? nextCursor : (threadsQuery.data?.nextCursor ?? null);

  const combinedThreads = useMemo(() => {
    const firstPage = threadsQuery.data?.threads ?? [];
    const seen = new Set<string>();
    const merged: DmThreadSummary[] = [];
    for (const t of [...firstPage, ...extraThreads]) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      merged.push(t);
    }
    return merged;
  }, [threadsQuery.data?.threads, extraThreads]);

  const totalUnread = useMemo(
    () => combinedThreads.reduce((sum, item) => sum + item.unreadCount, 0),
    [combinedThreads],
  );

  const filteredThreads = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return combinedThreads;
    return combinedThreads.filter(
      (t) =>
        t.peer.displayName.toLowerCase().includes(q) || t.peer.username.toLowerCase().includes(q),
    );
  }, [combinedThreads, filter]);

  const pendingIncomingCount = requestsQuery.data?.incoming.length ?? 0;

  const handleRefresh = useCallback(async () => {
    setExtraThreads([]);
    setNextCursor(undefined);
    await Promise.all([threadsQuery.refetch(), requestsQuery.refetch()]);
  }, [threadsQuery, requestsQuery]);

  const handleLoadMore = async () => {
    if (!effectiveCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await api.listDmThreads({ cursor: effectiveCursor });
      setExtraThreads((prev) => [...prev, ...page.threads]);
      setNextCursor(page.nextCursor ?? null);
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <MessagesInboxHeader
        totalUnread={totalUnread}
        pendingRequestsCount={pendingIncomingCount}
        connectionState={connectionState}
        filterValue={filter}
        onChangeFilter={setFilter}
        onOpenRequests={() => router.push('/friends/requests')}
        onOpenFriends={() => router.push('/friends')}
        onReconnect={reconnectRealtime}
      />

      {threadsQuery.isPending ? (
        <InboxLoadingView />
      ) : threadsQuery.isError ? (
        <InboxErrorCard
          message={getErrorMessage(threadsQuery.error)}
          onRetry={() => void threadsQuery.refetch()}
        />
      ) : (
        <FlatList
          data={filteredThreads}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={threadsQuery.isRefetching}
              onRefresh={() => void handleRefresh()}
              tintColor={colors.brand.primary}
              colors={[colors.brand.primary, colors.brand.accent]}
            />
          }
          contentContainerStyle={[
            styles.listContent,
            {
              paddingBottom: activeRoom
                ? layoutTokens.mobile.tabScrollWithMiniBarClearance
                : layoutTokens.mobile.tabScrollBottomClearance,
            },
            filteredThreads.length === 0 && styles.emptyGrow,
          ]}
          ListHeaderComponent={
            pendingIncomingCount > 0 ? (
              <InboxRequestsBanner
                count={pendingIncomingCount}
                onPress={() => router.push('/friends/requests')}
              />
            ) : undefined
          }
          renderItem={({ item }) => (
            <DmThreadCard
              thread={item}
              onPress={() =>
                router.push({ pathname: '/dm/[threadId]', params: { threadId: item.id } })
              }
            />
          )}
          ListFooterComponent={
            effectiveCursor ? (
              <View style={styles.footerWrap}>
                <Pressable
                  onPress={() => void handleLoadMore()}
                  disabled={loadingMore}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.loadMoreBtn, pressed && styles.pressed]}
                >
                  {loadingMore ? (
                    <ActivityIndicator size="small" color={colors.accent.primaryText} />
                  ) : (
                    <Text style={styles.loadMoreText}>Load older conversations</Text>
                  )}
                </Pressable>
              </View>
            ) : undefined
          }
          ListEmptyComponent={
            <InboxEmptyState
              hasFilter={Boolean(filter.trim())}
              onClearFilter={() => setFilter('')}
              onOpenFriends={() => router.push('/friends')}
            />
          }
        />
      )}
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  listContent: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing.compact,
    gap: spacing.compact,
  },
  emptyGrow: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  footerWrap: {
    alignItems: 'center',
    paddingVertical: spacing[1],
  },
  loadMoreBtn: {
    minHeight: 40,
    paddingHorizontal: spacing[3],
    borderRadius: radii.md,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.accent.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadMoreText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.accent.primaryText,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
