import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  Share,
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
import { ArrowLeft, Heart, MessageSquare, Share2, UserMinus, UserPlus, Users } from 'lucide-react-native';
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
  fontWeights,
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

  const cleanSearch = filter.trim();
  const directorySearchQuery = useQuery({
    queryKey: ['friends', 'directory-search', cleanSearch],
    queryFn: () => api.searchUsers({ q: cleanSearch, limit: 12 }),
    enabled: cleanSearch.length >= 2,
    staleTime: 15_000,
  });

  const addFriendMutation = useMutation({
    mutationFn: (targetUserId: string) => api.sendFriendRequest(targetUserId),
    onSuccess: () => {
      setActionError(null);
      setActionSuccess('Friend request sent.');
      void queryClient.invalidateQueries({ queryKey: ['friends'] });
      void directorySearchQuery.refetch();
    },
    onError: (e) => setActionError(getErrorMessage(e)),
  });

  const followUserMutation = useMutation({
    mutationFn: (targetUserId: string) => api.followUser(targetUserId),
    onSuccess: () => {
      setActionError(null);
      setActionSuccess('Following user.');
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
    onError: (e) => setActionError(getErrorMessage(e)),
  });

  const handleShareInvite = async () => {
    try {
      const result = await Share.share({
        message: 'Join me on Tweo for live voice lounges, Close Friends, and multiplayer games!',
      });
      if (result.action !== Share.dismissedAction) {
        await api.recordShareAction({
          targetType: 'app',
          channel: 'system_share',
          idempotencyKey: `share-app-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        });
        void queryClient.invalidateQueries({ queryKey: ['tasks'] });
        setActionSuccess('Invite shared!');
      }
    } catch {
      // ignore cancel
    }
  };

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
            router.canGoBack() ? router.back() : router.replace('/(tabs)/chat')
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
          placeholder="Filter friends or type 2+ chars to find people..."
          onClear={() => setFilter('')}
        />
        <View style={styles.quickActionPills}>
          <Pressable
            onPress={() => router.push('/close-friends')}
            style={({ pressed }) => [styles.topChipBtn, pressed && styles.pressed]}
          >
            <Heart size={13} color={brandColors.primary} />
            <Text style={styles.topChipText}>Close Friends</Text>
          </Pressable>
          <Pressable
            onPress={() => void handleShareInvite()}
            style={({ pressed }) => [styles.topChipBtn, pressed && styles.pressed]}
          >
            <Share2 size={13} color={brandColors.primary} />
            <Text style={styles.topChipText}>Invite Friends</Text>
          </Pressable>
        </View>
      </View>

      {cleanSearch.length >= 2 && (directorySearchQuery.data?.users.length ?? 0) > 0 ? (
        <View style={styles.searchResultsPanel}>
          <Text style={styles.searchResultsLabel}>Find People on Tweo</Text>
          {directorySearchQuery.data!.users
            .filter((u) => u.relationship !== 'friends' && u.relationship !== 'self')
            .slice(0, 5)
            .map((u) => (
              <View key={u.id} style={styles.searchPersonRow}>
                <UserListItem
                  displayName={u.displayName}
                  username={u.username}
                  avatarId={u.avatarId}
                  onPress={() => router.push({ pathname: '/users/[id]', params: { id: u.id } })}
                  rightSlot={
                    <View style={styles.actions}>
                      <Pressable
                        onPress={() => followUserMutation.mutate(u.id)}
                        style={styles.followMiniBtn}
                      >
                        <Text style={styles.followMiniText}>Follow</Text>
                      </Pressable>
                      {u.relationship === 'none' ? (
                        <Pressable
                          onPress={() => addFriendMutation.mutate(u.id)}
                          style={styles.addMiniBtn}
                        >
                          <UserPlus size={14} color="#FFFFFF" />
                        </Pressable>
                      ) : null}
                    </View>
                  }
                />
              </View>
            ))}
        </View>
      ) : null}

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
  quickActionPills: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
  },
  topChipBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    borderRadius: radii.full,
    backgroundColor: brandColors.secondaryBg,
    borderWidth: 1,
    borderColor: brandColors.secondaryBorder,
  },
  topChipText: {
    fontSize: 12,
    fontWeight: fontWeights.bold,
    color: brandColors.secondaryText,
  },
  searchResultsPanel: {
    marginHorizontal: layoutTokens.mobile.screenGutter,
    marginTop: spacing.compact,
    backgroundColor: colors.bg.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: 10,
    gap: 4,
  },
  searchResultsLabel: {
    fontSize: 11,
    fontWeight: fontWeights.extrabold,
    color: brandColors.primary,
    paddingHorizontal: 4,
    marginBottom: 2,
  },
  searchPersonRow: {
    borderTopWidth: 1,
    borderTopColor: colors.border.subtle,
  },
  followMiniBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radii.full,
    backgroundColor: brandColors.secondaryBg,
  },
  followMiniText: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: brandColors.secondaryText,
  },
  addMiniBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: brandColors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
