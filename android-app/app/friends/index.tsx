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
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { MessageSquare, UserMinus, Users } from 'lucide-react-native';
import { colors, fontWeights, iconTokens, radii, spacing, typography } from '@/constants/theme';
import { type FriendItem } from '@/types/api';
import { api, getErrorMessage } from '@/services/api';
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

const FRIENDS_PAGE_LIMIT = 25;

export default function FriendsListScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState('');
  const [removeTarget, setRemoveTarget] = useState<FriendItem | null>(null);
  const [openingDmId, setOpeningDmId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const friendsQuery = useInfiniteQuery({
    queryKey: ['friends', 'paginated'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.listFriends({ cursor: pageParam, limit: FRIENDS_PAGE_LIMIT }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const requestsQuery = useQuery({
    queryKey: ['friends', 'requests', 'incoming', 'count'],
    queryFn: () => api.listIncomingFriendRequests({ limit: 50 }),
    staleTime: 20_000,
  });

  const openThreadMutation = useMutation({
    mutationFn: async (recipientId: string) => {
      setOpeningDmId(recipientId);
      return api.openDmThread(recipientId);
    },
    onSuccess: ({ thread }) => {
      setOpeningDmId(null);
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['dm', 'threads'] });
      router.push({ pathname: '/dm/[threadId]', params: { threadId: thread.id } });
    },
    onError: (e) => {
      setOpeningDmId(null);
      setActionError(getErrorMessage(e));
    },
  });

  const removeFriendMutation = useMutation({
    mutationFn: (userId: string) => api.removeFriend(userId),
    onSuccess: (_res, removedUserId) => {
      const removedName = removeTarget?.displayName;
      setRemoveTarget(null);
      setActionError(null);
      setActionSuccess(
        removedName ? `Removed ${removedName} from your friends.` : 'Friend removed.',
      );
      void queryClient.invalidateQueries({ queryKey: ['friends'] });
      void queryClient.invalidateQueries({ queryKey: ['users', removedUserId] });
      void queryClient.invalidateQueries({ queryKey: ['search', 'users'] });
    },
    onError: (e) => {
      setRemoveTarget(null);
      setActionSuccess(null);
      setActionError(getErrorMessage(e));
    },
  });

  const allFriends = useMemo(() => {
    const pages = friendsQuery.data?.pages ?? [];
    const seen = new Set<string>();
    const list: FriendItem[] = [];
    for (const page of pages) {
      for (const friend of page.friends) {
        if (!seen.has(friend.id)) {
          seen.add(friend.id);
          list.push(friend);
        }
      }
    }
    return list;
  }, [friendsQuery.data?.pages]);

  const friends = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return allFriends;
    return allFriends.filter(
      (f) => f.displayName.toLowerCase().includes(q) || f.username.toLowerCase().includes(q),
    );
  }, [allFriends, filter]);

  const incomingCount = requestsQuery.data?.requests.length ?? 0;

  const handleRefresh = useCallback(async () => {
    setActionError(null);
    await Promise.all([friendsQuery.refetch(), requestsQuery.refetch()]);
  }, [friendsQuery, requestsQuery]);

  const renderFriend = ({ item }: { item: FriendItem }) => {
    const isOpeningDm = openingDmId === item.id;
    const isBusy = isOpeningDm || removeFriendMutation.isPending;

    return (
      <Pressable
        onPress={() => router.push({ pathname: '/users/[id]', params: { id: item.id } })}
        accessibilityRole="button"
        accessibilityLabel={`Open profile for ${item.displayName}`}
        style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      >
        <Avatar name={item.displayName} avatarId={item.avatarId} size={44} />
        <View style={styles.copy}>
          <View style={styles.nameRow}>
            <Text numberOfLines={1} style={styles.name}>
              {item.displayName}
            </Text>
            {item.isOnline ? (
              <View style={styles.onlineBadge}>
                <View style={styles.onlineDot} />
                <Text style={styles.onlineText}>Online</Text>
              </View>
            ) : null}
          </View>
          <Text numberOfLines={1} style={styles.handle}>
            @{item.username}
          </Text>
        </View>
        <View style={styles.actions}>
          <Pressable
            onPress={() => {
              if (!isBusy) openThreadMutation.mutate(item.id);
            }}
            disabled={isBusy}
            accessibilityRole="button"
            accessibilityLabel={`Message ${item.displayName}`}
            style={[styles.iconBtn, isBusy && styles.iconBtnDisabled]}
          >
            {isOpeningDm ? (
              <ActivityIndicator size="small" color={colors.accent.primary} />
            ) : (
              <MessageSquare
                size={18}
                strokeWidth={iconTokens.strokeWidth}
                color={colors.accent.primary}
              />
            )}
          </Pressable>
          <Pressable
            onPress={() => {
              if (!isBusy) setRemoveTarget(item);
            }}
            disabled={isBusy}
            accessibilityRole="button"
            accessibilityLabel={`Remove ${item.displayName} from friends`}
            style={[styles.iconBtn, isBusy && styles.iconBtnDisabled]}
          >
            <UserMinus size={18} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
          </Pressable>
        </View>
      </Pressable>
    );
  };

  return (
    <ScreenShell>
      <ScreenHeader
        title={`Friends${allFriends.length > 0 ? ` (${allFriends.length})` : ''}`}
        fallbackRoute="/(tabs)/messages"
        right={
          <AppButton
            label={incomingCount > 0 ? `Requests (${incomingCount})` : 'Requests'}
            variant={incomingCount > 0 ? 'primary' : 'subtle'}
            size="sm"
            onPress={() => router.push('/friends/requests')}
          />
        }
      />

      <View style={styles.searchWrap}>
        <AppInput
          value={filter}
          onChangeText={setFilter}
          placeholder="Filter friends..."
          isSearch
          onClear={() => setFilter('')}
        />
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

      {friendsQuery.isPending ? (
        <LoadingState rows={5} />
      ) : friendsQuery.isError ? (
        <ErrorState
          title="Could not load friends"
          message={getErrorMessage(friendsQuery.error)}
          onRetry={() => void friendsQuery.refetch()}
        />
      ) : (
        <FlatList
          data={friends}
          keyExtractor={(item) => item.id}
          renderItem={renderFriend}
          contentContainerStyle={friends.length === 0 ? styles.emptyGrow : undefined}
          onEndReachedThreshold={0.35}
          onEndReached={() => {
            if (friendsQuery.hasNextPage && !friendsQuery.isFetchingNextPage) {
              void friendsQuery.fetchNextPage();
            }
          }}
          refreshControl={
            <RefreshControl
              refreshing={friendsQuery.isRefetching}
              onRefresh={() => void handleRefresh()}
              tintColor={colors.accent.primary}
            />
          }
          ListFooterComponent={
            friendsQuery.isFetchingNextPage ? (
              <View style={styles.footerLoader}>
                <ActivityIndicator size="small" color={colors.accent.primary} />
              </View>
            ) : friendsQuery.hasNextPage && allFriends.length > 0 ? (
              <View style={styles.footerLoader}>
                <AppButton
                  label="Load more friends"
                  variant="subtle"
                  size="sm"
                  onPress={() => void friendsQuery.fetchNextPage()}
                />
              </View>
            ) : undefined
          }
          ListEmptyComponent={
            <EmptyState
              icon={
                <Users size={24} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
              }
              title={filter.trim() ? 'No matching friends' : 'No friends added yet'}
              body="Search for community members or send requests inside live voice rooms."
              actionLabel={filter.trim() ? 'Clear Filter' : 'Find People'}
              onAction={() => {
                if (filter.trim()) setFilter('');
                else router.push('/search');
              }}
            />
          }
        />
      )}

      <ConfirmDialog
        visible={Boolean(removeTarget)}
        title={`Remove @${removeTarget?.username ?? ''} from friends?`}
        body="You can send a new friend request later if you decide to reconnect."
        confirmLabel="Remove Friend"
        loading={removeFriendMutation.isPending}
        onConfirm={() => {
          if (removeTarget && !removeFriendMutation.isPending) {
            removeFriendMutation.mutate(removeTarget.id);
          }
        }}
        onCancel={() => {
          if (!removeFriendMutation.isPending) setRemoveTarget(null);
        }}
      />
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  searchWrap: {
    backgroundColor: colors.bg.surface,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing.compact,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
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
  rowPressed: {
    backgroundColor: colors.bg.subtle,
  },
  copy: {
    flex: 1,
    gap: 2,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  name: {
    fontSize: typography.label.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
    flexShrink: 1,
  },
  onlineBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(36, 214, 181, 0.14)',
    borderRadius: radii.full,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  onlineDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.status.live,
  },
  onlineText: {
    fontSize: 10,
    fontWeight: fontWeights.bold,
    color: colors.status.live,
  },
  handle: {
    fontSize: typography.caption.fontSize,
    color: colors.text.secondary,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtnDisabled: {
    opacity: 0.45,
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
