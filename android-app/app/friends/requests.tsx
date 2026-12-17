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
import { useRouter } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react-native';
import { colors, fontWeights, iconTokens, spacing, typography } from '@/constants/theme';
import { type FriendRequestItem } from '@/types/api';
import { api, getErrorMessage } from '@/services/api';
import {
  AppButton,
  Avatar,
  EmptyState,
  ErrorState,
  LoadingState,
  ScreenHeader,
  ScreenShell,
  StatusBanner,
} from '@/components/ui';

const REQUESTS_PAGE_LIMIT = 25;

function formatRequestTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / 60_000);
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString();
}

export default function FriendRequestsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'incoming' | 'outgoing'>('incoming');
  const [activeAction, setActiveAction] = useState<{
    requestId: string;
    kind: 'accept' | 'reject' | 'cancel';
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const incomingQuery = useInfiniteQuery({
    queryKey: ['friends', 'requests', 'incoming'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.listIncomingFriendRequests({ cursor: pageParam, limit: REQUESTS_PAGE_LIMIT }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const outgoingQuery = useInfiniteQuery({
    queryKey: ['friends', 'requests', 'outgoing'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.listOutgoingFriendRequests({ cursor: pageParam, limit: REQUESTS_PAGE_LIMIT }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const invalidateAll = useCallback(
    (peerUserId?: string) => {
      void queryClient.invalidateQueries({ queryKey: ['friends'] });
      void queryClient.invalidateQueries({ queryKey: ['friends', 'requests'] });
      void queryClient.invalidateQueries({ queryKey: ['search', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      if (peerUserId) {
        void queryClient.invalidateQueries({ queryKey: ['users', peerUserId] });
      }
    },
    [queryClient],
  );

  const acceptMutation = useMutation({
    mutationFn: async (item: FriendRequestItem) => {
      setActiveAction({ requestId: item.id, kind: 'accept' });
      await api.acceptFriendRequest(item.id);
      return item;
    },
    onSuccess: (item) => {
      setActiveAction(null);
      setActionError(null);
      setActionSuccess(`You are now friends with ${item.user.displayName}.`);
      invalidateAll(item.user.id);
    },
    onError: (e) => {
      setActiveAction(null);
      setActionSuccess(null);
      setActionError(getErrorMessage(e));
    },
  });

  const rejectMutation = useMutation({
    mutationFn: async (item: FriendRequestItem) => {
      setActiveAction({ requestId: item.id, kind: 'reject' });
      await api.rejectFriendRequest(item.id);
      return item;
    },
    onSuccess: (item) => {
      setActiveAction(null);
      setActionError(null);
      setActionSuccess(`Rejected request from ${item.user.displayName}.`);
      invalidateAll(item.user.id);
    },
    onError: (e) => {
      setActiveAction(null);
      setActionSuccess(null);
      setActionError(getErrorMessage(e));
    },
  });

  const cancelMutation = useMutation({
    mutationFn: async (item: FriendRequestItem) => {
      setActiveAction({ requestId: item.id, kind: 'cancel' });
      await api.cancelFriendRequest(item.id);
      return item;
    },
    onSuccess: (item) => {
      setActiveAction(null);
      setActionError(null);
      setActionSuccess(`Cancelled request to ${item.user.displayName}.`);
      invalidateAll(item.user.id);
    },
    onError: (e) => {
      setActiveAction(null);
      setActionSuccess(null);
      setActionError(getErrorMessage(e));
    },
  });

  const incoming = useMemo(() => {
    const pages = incomingQuery.data?.pages ?? [];
    const seen = new Set<string>();
    const items: FriendRequestItem[] = [];
    for (const page of pages) {
      for (const req of page.requests) {
        if (!seen.has(req.id)) {
          seen.add(req.id);
          items.push(req);
        }
      }
    }
    return items;
  }, [incomingQuery.data?.pages]);

  const outgoing = useMemo(() => {
    const pages = outgoingQuery.data?.pages ?? [];
    const seen = new Set<string>();
    const items: FriendRequestItem[] = [];
    for (const page of pages) {
      for (const req of page.requests) {
        if (!seen.has(req.id)) {
          seen.add(req.id);
          items.push(req);
        }
      }
    }
    return items;
  }, [outgoingQuery.data?.pages]);

  const activeQuery = tab === 'incoming' ? incomingQuery : outgoingQuery;
  const activeList = tab === 'incoming' ? incoming : outgoing;

  const handleRefresh = useCallback(async () => {
    setActionError(null);
    await Promise.all([incomingQuery.refetch(), outgoingQuery.refetch()]);
  }, [incomingQuery, outgoingQuery]);

  const renderItem = ({ item }: { item: FriendRequestItem }) => {
    const isRowBusy = activeAction?.requestId === item.id;
    const isAccepting = isRowBusy && activeAction?.kind === 'accept';
    const isRejecting = isRowBusy && activeAction?.kind === 'reject';
    const isCancelling = isRowBusy && activeAction?.kind === 'cancel';

    return (
      <Pressable
        onPress={() => router.push({ pathname: '/users/[id]', params: { id: item.user.id } })}
        accessibilityRole="button"
        accessibilityLabel={`Open profile for ${item.user.displayName}`}
        style={styles.row}
      >
        <Avatar name={item.user.displayName} avatarId={item.user.avatarId} size={42} />
        <View style={styles.info}>
          <Text numberOfLines={1} style={styles.name}>
            {item.user.displayName}
          </Text>
          <Text numberOfLines={1} style={styles.handle}>
            @{item.user.username} · {formatRequestTime(item.createdAt)}
          </Text>
        </View>
        {tab === 'incoming' ? (
          <View style={styles.actions}>
            <AppButton
              label="Reject"
              variant="secondary"
              size="sm"
              disabled={isRowBusy}
              loading={isRejecting}
              onPress={() => {
                if (!isRowBusy) rejectMutation.mutate(item);
              }}
            />
            <AppButton
              label="Accept"
              variant="primary"
              size="sm"
              disabled={isRowBusy}
              loading={isAccepting}
              onPress={() => {
                if (!isRowBusy) acceptMutation.mutate(item);
              }}
            />
          </View>
        ) : (
          <AppButton
            label="Cancel"
            variant="secondary"
            size="sm"
            disabled={isRowBusy}
            loading={isCancelling}
            onPress={() => {
              if (!isRowBusy) cancelMutation.mutate(item);
            }}
          />
        )}
      </Pressable>
    );
  };

  return (
    <ScreenShell>
      <ScreenHeader title="Friend Requests" fallbackRoute="/friends" />

      <View style={styles.tabsBar}>
        <Pressable
          onPress={() => {
            setTab('incoming');
            setActionError(null);
          }}
          accessibilityRole="tab"
          accessibilityState={{ selected: tab === 'incoming' }}
          style={[styles.tabBtn, tab === 'incoming' && styles.tabBtnActive]}
        >
          <Text style={[styles.tabText, tab === 'incoming' && styles.tabTextActive]}>
            Incoming ({incoming.length})
          </Text>
        </Pressable>
        <Pressable
          onPress={() => {
            setTab('outgoing');
            setActionError(null);
          }}
          accessibilityRole="tab"
          accessibilityState={{ selected: tab === 'outgoing' }}
          style={[styles.tabBtn, tab === 'outgoing' && styles.tabBtnActive]}
        >
          <Text style={[styles.tabText, tab === 'outgoing' && styles.tabTextActive]}>
            Sent ({outgoing.length})
          </Text>
        </Pressable>
      </View>

      {actionError ? (
        <View style={styles.bannerWrap}>
          <StatusBanner tone="danger" message={actionError} />
        </View>
      ) : null}
      {actionSuccess ? (
        <View style={styles.bannerWrap}>
          <StatusBanner tone="live" message={actionSuccess} />
        </View>
      ) : null}

      {activeQuery.isPending ? (
        <LoadingState rows={4} />
      ) : activeQuery.isError ? (
        <ErrorState
          title="Could not load friend requests"
          message={getErrorMessage(activeQuery.error)}
          onRetry={() => void activeQuery.refetch()}
        />
      ) : (
        <FlatList
          data={activeList}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={activeList.length === 0 ? styles.emptyGrow : undefined}
          onEndReachedThreshold={0.35}
          onEndReached={() => {
            if (activeQuery.hasNextPage && !activeQuery.isFetchingNextPage) {
              void activeQuery.fetchNextPage();
            }
          }}
          refreshControl={
            <RefreshControl
              refreshing={activeQuery.isRefetching}
              onRefresh={() => void handleRefresh()}
              tintColor={colors.accent.primary}
            />
          }
          ListFooterComponent={
            activeQuery.isFetchingNextPage ? (
              <View style={styles.footerLoader}>
                <ActivityIndicator size="small" color={colors.accent.primary} />
              </View>
            ) : activeQuery.hasNextPage && activeList.length > 0 ? (
              <View style={styles.footerLoader}>
                <AppButton
                  label="Load more requests"
                  variant="subtle"
                  size="sm"
                  onPress={() => void activeQuery.fetchNextPage()}
                />
              </View>
            ) : undefined
          }
          ListEmptyComponent={
            <EmptyState
              icon={
                <UserPlus
                  size={24}
                  strokeWidth={iconTokens.strokeWidth}
                  color={colors.text.muted}
                />
              }
              title={tab === 'incoming' ? 'No incoming requests' : 'No sent requests'}
              body={
                tab === 'incoming'
                  ? 'Friend requests from other members appear here.'
                  : 'People you invite to connect appear here until they respond.'
              }
              actionLabel="Search People"
              onAction={() => router.push('/search')}
            />
          }
        />
      )}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  tabsBar: {
    flexDirection: 'row',
    backgroundColor: colors.bg.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    paddingHorizontal: spacing[2],
    gap: spacing[2],
  },
  tabBtn: {
    paddingVertical: spacing.compact,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  tabBtnActive: {
    borderBottomColor: colors.accent.primary,
  },
  tabText: {
    fontSize: typography.label.fontSize,
    fontWeight: fontWeights.medium,
    color: colors.text.muted,
  },
  tabTextActive: {
    color: colors.accent.primary,
  },
  bannerWrap: {
    padding: spacing[2],
    paddingBottom: 0,
  },
  row: {
    backgroundColor: colors.bg.surface,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing.compact,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  info: {
    flex: 1,
    gap: 2,
  },
  name: {
    fontSize: typography.label.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  handle: {
    fontSize: typography.caption.fontSize,
    color: colors.text.muted,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing[1],
  },
  footerLoader: {
    paddingVertical: spacing[2],
    alignItems: 'center',
  },
  emptyGrow: {
    flexGrow: 1,
    justifyContent: 'center',
  },
});
