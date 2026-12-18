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
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { ArrowLeft, MessageSquare, UserMinus, Users } from 'lucide-react-native';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import {
  ConfirmSheet,
  PrimaryButton,
  SearchBar,
  SecondaryButton,
  StateView,
  Toast,
  UserListItem,
} from '@/components/tweo';
import { api, getErrorMessage } from '@/services/api';
import {
  brandColors,
  colors,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  shadows,
  spacing,
  typography,
} from '@/theme';
import { type FriendItem } from '@/types/api';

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
      <View style={styles.card}>
        <UserListItem
          displayName={item.displayName}
          username={item.username}
          avatarId={item.avatarId}
          online={item.isOnline}
          badgeLabel={item.isOnline ? 'Online' : null}
          onPress={() => router.push({ pathname: '/users/[id]', params: { id: item.id } })}
          rightSlot={
            <View style={styles.actions}>
              <Pressable
                onPress={() => {
                  if (!isBusy) openThreadMutation.mutate(item.id);
                }}
                disabled={isBusy}
                accessibilityRole="button"
                accessibilityLabel={`Message ${item.displayName}`}
                style={({ pressed }) => [
                  styles.actionOrb,
                  styles.dmOrb,
                  isBusy && styles.iconBtnDisabled,
                  pressed && !isBusy && styles.pressed,
                ]}
              >
                {isOpeningDm ? (
                  <ActivityIndicator size="small" color={brandColors.primary} />
                ) : (
                  <MessageSquare
                    size={17}
                    strokeWidth={iconTokens.strokeWidth}
                    color={brandColors.primary}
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
                style={({ pressed }) => [
                  styles.actionOrb,
                  styles.removeOrb,
                  isBusy && styles.iconBtnDisabled,
                  pressed && !isBusy && styles.pressed,
                ]}
              >
                <UserMinus size={17} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
              </Pressable>
            </View>
          }
        />
      </View>
    );
  };

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <Pressable
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace('/(tabs)/messages')
          }
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle}>
            Friends{allFriends.length > 0 ? ` (${allFriends.length})` : ''}
          </Text>
          <Text style={styles.headerSub}>Your circle on Tweo</Text>
        </View>
        {incomingCount > 0 ? (
          <PrimaryButton
            label={`Requests (${incomingCount})`}
            size="sm"
            onPress={() => router.push('/friends/requests')}
          />
        ) : (
          <SecondaryButton
            label="Requests"
            size="sm"
            onPress={() => router.push('/friends/requests')}
          />
        )}
      </View>

      <View style={styles.searchWrap}>
        <SearchBar
          value={filter}
          onChangeText={setFilter}
          placeholder="Filter friends..."
          onClear={() => setFilter('')}
        />
      </View>

      {actionError ? (
        <View style={styles.bannerWrap}>
          <Toast tone="error" message={actionError} onDismiss={() => setActionError(null)} />
        </View>
      ) : null}
      {actionSuccess ? (
        <View style={styles.bannerWrap}>
          <Toast tone="success" message={actionSuccess} onDismiss={() => setActionSuccess(null)} />
        </View>
      ) : null}

      {friendsQuery.isPending ? (
        <View style={styles.statePad}>
          <StateView kind="loading" rows={5} />
        </View>
      ) : friendsQuery.isError ? (
        <View style={styles.statePad}>
          <StateView
            kind="error"
            title="Could not load friends"
            body={getErrorMessage(friendsQuery.error)}
            actionLabel="Retry"
            onAction={() => void friendsQuery.refetch()}
          />
        </View>
      ) : (
        <FlatList
          data={friends}
          keyExtractor={(item) => item.id}
          renderItem={renderFriend}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={friends.length === 0 ? styles.emptyGrow : styles.listContent}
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
              tintColor={brandColors.primary}
              colors={[brandColors.primary, brandColors.accent]}
              progressBackgroundColor={colors.bg.surface}
            />
          }
          ListFooterComponent={
            friendsQuery.isFetchingNextPage ? (
              <View style={styles.footerLoader}>
                <ActivityIndicator size="small" color={brandColors.primary} />
              </View>
            ) : friendsQuery.hasNextPage && allFriends.length > 0 ? (
              <View style={styles.footerLoader}>
                <SecondaryButton
                  label="Load more friends"
                  size="sm"
                  onPress={() => void friendsQuery.fetchNextPage()}
                />
              </View>
            ) : undefined
          }
          ListEmptyComponent={
            <View style={styles.statePad}>
              <StateView
                kind="empty"
                icon={
                  <Users size={26} strokeWidth={iconTokens.strokeWidth} color={brandColors.primary} />
                }
                title={filter.trim() ? 'No matching friends' : 'No friends added yet'}
                body="Search for community members or send requests inside live voice rooms."
                actionLabel={filter.trim() ? 'Clear Filter' : 'Find People'}
                onAction={() => {
                  if (filter.trim()) setFilter('');
                  else router.push('/search');
                }}
              />
            </View>
          }
        />
      )}

      <ConfirmSheet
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
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[1],
    paddingBottom: spacing.compact,
    backgroundColor: colors.bg.canvas,
  },
  backBtn: {
    width: layoutTokens.mobile.minTouchTarget,
    height: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.md,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.card,
  },
  headerCopy: {
    flex: 1,
    gap: 1,
  },
  headerTitle: {
    ...typography.h2,
    color: colors.text.primary,
  },
  headerSub: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  searchWrap: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingBottom: spacing.compact,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    backgroundColor: colors.bg.canvas,
  },
  bannerWrap: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing.compact,
  },
  statePad: {
    padding: layoutTokens.mobile.screenGutter,
  },
  listContent: {
    padding: layoutTokens.mobile.screenGutter,
    gap: spacing.compact,
  },
  card: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.xl,
    paddingHorizontal: spacing.compact,
    paddingVertical: 4,
    ...shadows.card,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  actionOrb: {
    width: 38,
    height: 38,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  dmOrb: {
    backgroundColor: brandColors.secondaryBg,
    borderColor: brandColors.secondaryBorder,
  },
  removeOrb: {
    backgroundColor: colors.bg.subtle,
    borderColor: colors.border.subtle,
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
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
