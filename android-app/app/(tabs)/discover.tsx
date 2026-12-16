import React, { useCallback, useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { useSession } from '@/context/session';
import {
  CategoryFilterRail,
  type DiscoverSortOption,
} from '@/screens/discover/CategoryFilterRail';
import { DiscoverHeader } from '@/screens/discover/DiscoverHeader';
import { DiscoverRoomCard } from '@/screens/discover/DiscoverRoomCard';
import {
  DiscoverEmptyState,
  DiscoverErrorState,
  DiscoverLoadingSkeletons,
  DiscoverPaginationFooter,
} from '@/screens/discover/DiscoverStates';
import { FeaturedRoomCard } from '@/screens/discover/FeaturedRoomCard';
import { api, getErrorMessage } from '@/services/api';
import { colors, layoutTokens, spacing, typography } from '@/theme';
import { DISCOVER_PAGE_LIMIT, type RoomCategory, type RoomListItem } from '@/types/api';

export default function DiscoverHomeScreen() {
  const router = useRouter();
  const { user, activeRoom } = useSession();
  const [selectedCategory, setSelectedCategory] = useState<RoomCategory | 'all'>('all');
  const [sortBy, setSortBy] = useState<DiscoverSortOption>('popular');
  const [friendsActiveOnly, setFriendsActiveOnly] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const categoriesQuery = useQuery({
    queryKey: ['rooms', 'categories'],
    queryFn: () => api.listRoomCategories(),
    staleTime: 30_000,
  });

  const roomsQuery = useInfiniteQuery({
    queryKey: [
      'rooms',
      'discover',
      selectedCategory,
      sortBy,
      friendsActiveOnly ? 'friends' : 'all',
    ],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.listRooms({
        category: selectedCategory,
        sort: sortBy,
        friendsActive: friendsActiveOnly ? true : undefined,
        cursor: pageParam,
        limit: DISCOVER_PAGE_LIMIT,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const allRooms = useMemo(() => {
    const pages = roomsQuery.data?.pages ?? [];
    const seen = new Set<string>();
    const deduped: RoomListItem[] = [];
    for (const page of pages) {
      for (const room of page.rooms) {
        if (!seen.has(room.id)) {
          seen.add(room.id);
          deduped.push(room);
        }
      }
    }
    return deduped;
  }, [roomsQuery.data]);

  const totalLiveFromStats = useMemo(
    () =>
      categoriesQuery.data?.categories.reduce((sum, item) => sum + item.activeRoomCount, 0),
    [categoriesQuery.data],
  );

  const featuredRoom = !roomsQuery.isPending && !roomsQuery.isError ? allRooms[0] : undefined;
  const feedRooms = featuredRoom ? allRooms.slice(1) : [];

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([roomsQuery.refetch(), categoriesQuery.refetch()]);
    } finally {
      setIsRefreshing(false);
    }
  }, [categoriesQuery, roomsQuery]);

  const handleOpenRoom = useCallback(
    (roomId: string) => {
      router.push({ pathname: '/room/[id]/preview', params: { id: roomId } });
    },
    [router],
  );

  const renderRoomItem = useCallback(
    ({ item }: { item: RoomListItem }) => (
      <View style={styles.cardGutter}>
        <DiscoverRoomCard room={item} onPress={() => handleOpenRoom(item.id)} />
      </View>
    ),
    [handleOpenRoom],
  );

  const bottomPadding = activeRoom
    ? layoutTokens.mobile.tabScrollWithMiniBarClearance
    : layoutTokens.mobile.tabScrollBottomClearance;

  return (
    <StudioBackdrop>
      <FlatList
        data={feedRooms}
        keyExtractor={(item) => item.id}
        renderItem={renderRoomItem}
        contentContainerStyle={[styles.listContent, { paddingBottom: bottomPadding }]}
        showsVerticalScrollIndicator={false}
        removeClippedSubviews
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (roomsQuery.hasNextPage && !roomsQuery.isFetchingNextPage) {
            void roomsQuery.fetchNextPage();
          }
        }}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => void handleRefresh()}
            tintColor={colors.accent.primaryText}
            colors={[colors.accent.primary, colors.accent.secondary]}
            progressBackgroundColor={colors.bg.elevated}
          />
        }
        ListHeaderComponent={
          <View>
            <DiscoverHeader
              displayName={user?.displayName}
              coinBalance={user?.coinBalance ?? 0}
              liveRoomCount={totalLiveFromStats}
              onPressWallet={() => router.push('/wallet')}
              onPressSearch={() => router.push('/search')}
            />
            <CategoryFilterRail
              selectedCategory={selectedCategory}
              onSelectCategory={setSelectedCategory}
              sortBy={sortBy}
              onChangeSort={setSortBy}
              friendsActiveOnly={friendsActiveOnly}
              onToggleFriendsActive={() => setFriendsActiveOnly((prev) => !prev)}
              categoryStats={categoriesQuery.data?.categories}
            />
            {featuredRoom ? (
              <FeaturedRoomCard
                room={featuredRoom}
                onPress={() => handleOpenRoom(featuredRoom.id)}
              />
            ) : null}
            {feedRooms.length > 0 ? (
              <View style={styles.feedHeadingRow}>
                <Text style={styles.feedHeading}>LIVE ROOMS AROUND YOU</Text>
              </View>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          roomsQuery.isPending ? (
            <DiscoverLoadingSkeletons />
          ) : roomsQuery.isError ? (
            <DiscoverErrorState
              message={getErrorMessage(roomsQuery.error)}
              onRetry={() => void roomsQuery.refetch()}
            />
          ) : allRooms.length === 0 ? (
            <DiscoverEmptyState
              selectedCategory={selectedCategory}
              friendsActiveOnly={friendsActiveOnly}
              onClearFriends={() => setFriendsActiveOnly(false)}
              onClearCategory={() => setSelectedCategory('all')}
              onCreateRoom={() => router.push('/(tabs)/create-room')}
            />
          ) : undefined
        }
        ListFooterComponent={
          <View style={styles.cardGutter}>
            <DiscoverPaginationFooter
              isFetchingNextPage={roomsQuery.isFetchingNextPage}
              isFetchNextPageError={roomsQuery.isFetchNextPageError}
              hasNextPage={Boolean(roomsQuery.hasNextPage)}
              hasItems={allRooms.length > 0}
              errorMessage={
                roomsQuery.isFetchNextPageError ? getErrorMessage(roomsQuery.error) : undefined
              }
              onRetryNextPage={() => void roomsQuery.fetchNextPage()}
            />
          </View>
        }
      />
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  listContent: {
    gap: layoutTokens.mobile.cardGap,
  },
  cardGutter: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
  },
  feedHeadingRow: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[1],
    paddingBottom: 2,
  },
  feedHeading: {
    ...typography.overline,
    color: colors.text.secondary,
  },
});
