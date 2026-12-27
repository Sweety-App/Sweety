import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, FlatList, RefreshControl, StyleSheet } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { useSession } from '@/context/session';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { SearchPersonCard, SearchRoomCard } from '@/screens/search-results/SearchResultCards';
import {
  SearchEmptyResults,
  SearchErrorCard,
  SearchPaginationFooter,
  SearchSkeletonList,
} from '@/screens/search-results/SearchResultStates';
import {
  SearchResultsHeader,
  type SearchResultsTab,
} from '@/screens/search-results/SearchResultsHeader';
import { api, getErrorMessage } from '@/services/api';
import { joinAndEnterLiveSession } from '@/services/directJoin';
import { colors, layoutTokens, spacing } from '@/theme';
import {
  SEARCH_DEBOUNCE_MS,
  SEARCH_PAGE_LIMIT,
  type RoomListItem,
  type UserSummary,
  validateSearchQuery,
} from '@/types/api';

type SearchListEntry =
  | { kind: 'room'; data: RoomListItem }
  | { kind: 'person'; data: UserSummary };

export default function SearchResultsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { q = '' } = useLocalSearchParams<{ q?: string }>();
  const { addRecentSearch, setActiveRoom } = useSession();

  const [searchText, setSearchText] = useState(q);
  const [activeTab, setActiveTab] = useState<SearchResultsTab>('rooms');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [addingUserId, setAddingUserId] = useState<string | null>(null);

  const quickAddMutation = useMutation({
    mutationFn: async (person: UserSummary) => {
      setAddingUserId(person.id);
      return api.sendFriendRequest(person.id);
    },
    onSuccess: (_res, person) => {
      setAddingUserId(null);
      void queryClient.invalidateQueries({ queryKey: ['search', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['friends'] });
      void queryClient.invalidateQueries({ queryKey: ['friends', 'requests'] });
      void queryClient.invalidateQueries({ queryKey: ['users', person.id] });
    },
    onError: () => {
      setAddingUserId(null);
    },
  });

  useEffect(() => {
    setSearchText(q);
  }, [q]);

  const debouncedText = useDebouncedValue(searchText, SEARCH_DEBOUNCE_MS);
  const rawForValidation = searchText.trim().length === 0 ? '' : debouncedText;
  const debouncedValidation = useMemo(
    () => validateSearchQuery(rawForValidation),
    [rawForValidation],
  );
  const immediateValidation = useMemo(() => validateSearchQuery(searchText), [searchText]);

  const activeQuery = debouncedValidation.ok ? debouncedValidation.query : '';
  const validationNotice =
    searchText.trim().length > 0 && !immediateValidation.ok ? immediateValidation.message : null;

  const roomsQuery = useInfiniteQuery({
    queryKey: ['search', 'rooms', activeQuery],
    initialPageParam: null as string | null,
    enabled: Boolean(activeQuery),
    queryFn: ({ pageParam }) =>
      api.searchRooms({
        q: activeQuery,
        cursor: pageParam,
        limit: SEARCH_PAGE_LIMIT,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const peopleQuery = useInfiniteQuery({
    queryKey: ['search', 'users', activeQuery],
    initialPageParam: null as string | null,
    enabled: Boolean(activeQuery),
    queryFn: ({ pageParam }) =>
      api.searchUsers({
        q: activeQuery,
        cursor: pageParam,
        limit: SEARCH_PAGE_LIMIT,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const rooms = useMemo(() => {
    const pages = roomsQuery.data?.pages ?? [];
    const seen = new Set<string>();
    const list: RoomListItem[] = [];
    for (const page of pages) {
      for (const room of page.rooms) {
        if (!seen.has(room.id)) {
          seen.add(room.id);
          list.push(room);
        }
      }
    }
    return list;
  }, [roomsQuery.data]);

  const people = useMemo(() => {
    const pages = peopleQuery.data?.pages ?? [];
    const seen = new Set<string>();
    const list: UserSummary[] = [];
    for (const page of pages) {
      for (const person of page.users) {
        if (!seen.has(person.id)) {
          seen.add(person.id);
          list.push(person);
        }
      }
    }
    return list;
  }, [peopleQuery.data]);

  const currentQueryState = activeTab === 'rooms' ? roomsQuery : peopleQuery;

  const entries: SearchListEntry[] = useMemo(() => {
    if (!activeQuery || currentQueryState.isPending || currentQueryState.isError) {
      return [];
    }
    return activeTab === 'rooms'
      ? rooms.map((item) => ({ kind: 'room', data: item }))
      : people.map((item) => ({ kind: 'person', data: item }));
  }, [activeQuery, activeTab, currentQueryState.isError, currentQueryState.isPending, people, rooms]);

  const handleSubmit = () => {
    const checked = validateSearchQuery(searchText);
    if (checked.ok) {
      void addRecentSearch(checked.query);
    }
  };

  const handleRefresh = useCallback(async () => {
    if (!activeQuery) return;
    setIsRefreshing(true);
    try {
      await Promise.all([roomsQuery.refetch(), peopleQuery.refetch()]);
    } finally {
      setIsRefreshing(false);
    }
  }, [activeQuery, peopleQuery, roomsQuery]);

  const renderEntry = useCallback(
    ({ item }: { item: SearchListEntry }) =>
      item.kind === 'room' ? (
        <SearchRoomCard
          room={item.data}
          onPress={() =>
            void joinAndEnterLiveSession({
              sessionId: item.data.id,
              router,
              queryClient,
              setActiveRoom,
              onError: (msg) => Alert.alert('Unable to join room', msg),
            })
          }
        />
      ) : (
        <SearchPersonCard
          person={item.data}
          quickAdding={addingUserId === item.data.id}
          onQuickAdd={(person) => quickAddMutation.mutate(person)}
          onPress={() =>
            router.push({ pathname: '/users/[id]', params: { id: item.data.id } })
          }
        />
      ),
    [addingUserId, queryClient, quickAddMutation, router, setActiveRoom],
  );

  return (
    <StudioBackdrop>
      <SearchResultsHeader
        query={searchText}
        activeTab={activeTab}
        roomsCount={rooms.length}
        peopleCount={people.length}
        roomsLoaded={Boolean(activeQuery) && !roomsQuery.isPending}
        peopleLoaded={Boolean(activeQuery) && !peopleQuery.isPending}
        validationMessage={validationNotice}
        onChangeQuery={setSearchText}
        onClearQuery={() => setSearchText('')}
        onSubmitQuery={handleSubmit}
        onSelectTab={setActiveTab}
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/search'))}
      />

      <FlatList
        data={entries}
        keyExtractor={(item) => `${item.kind}:${item.data.id}`}
        renderItem={renderEntry}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.listContent}
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (
            activeQuery &&
            currentQueryState.hasNextPage &&
            !currentQueryState.isFetchingNextPage
          ) {
            void currentQueryState.fetchNextPage();
          }
        }}
        refreshControl={
          activeQuery ? (
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => void handleRefresh()}
              tintColor={colors.brand.primary}
              colors={[colors.brand.primary, colors.brand.heroEnd]}
              progressBackgroundColor={colors.bg.surface}
            />
          ) : undefined
        }
        ListEmptyComponent={
          !activeQuery ? (
            <SearchEmptyResults
              tab={activeTab}
              query=""
              hasActiveQuery={false}
              onSwitchTab={setActiveTab}
              onCreateRoom={() => router.push('/party/create')}
            />
          ) : currentQueryState.isPending ? (
            <SearchSkeletonList tab={activeTab} />
          ) : currentQueryState.isError ? (
            <SearchErrorCard
              message={getErrorMessage(currentQueryState.error)}
              onRetry={() => void currentQueryState.refetch()}
            />
          ) : (
            <SearchEmptyResults
              tab={activeTab}
              query={activeQuery}
              hasActiveQuery
              onSwitchTab={setActiveTab}
              onCreateRoom={() => router.push('/party/create')}
            />
          )
        }
        ListFooterComponent={
          activeQuery ? (
            <SearchPaginationFooter
              tab={activeTab}
              isFetchingNextPage={currentQueryState.isFetchingNextPage}
              isFetchNextPageError={currentQueryState.isFetchNextPageError}
              hasNextPage={Boolean(currentQueryState.hasNextPage)}
              hasItems={entries.length > 0}
              errorMessage={
                currentQueryState.isFetchNextPageError
                  ? getErrorMessage(currentQueryState.error)
                  : undefined
              }
              onRetryNextPage={() => void currentQueryState.fetchNextPage()}
            />
          ) : undefined
        }
      />
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  listContent: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingBottom: spacing[6],
    gap: spacing.compact,
  },
});
