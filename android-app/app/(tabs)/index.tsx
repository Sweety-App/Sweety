import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  ChevronRight,
  Crown,
  Flame,
  Gamepad2,
  Globe,
  Grid2x2,
  Headphones,
  Heart,
  Lock,
  Radio,
  Search,
  Sparkles,
  Target,
  TrendingUp,
  Trophy,
  UserPlus,
  Users,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AudioWaveform } from '@/components/foundation/AudioWaveform';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { AvatarWithPresence, StateView } from '@/components/tweo';
import { RoomBackgroundVisual } from '@/constants/backgrounds';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
import { openSpaceVoiceSession } from '@/services/directJoin';
import {
  brandColors,
  fontWeights,
  gradients,
  layoutTokens,
  radii,
  stageColors,
  tabularNums,
} from '@/theme';
import type {
  FriendsActiveRoomItem,
  GameCatalogItem,
  GameCode,
  SpaceSummary,
} from '@/types/api';
import DiamondBalance from '@/components/icons/DiamondBalance';

type RoomCategoryTab = 'recommended' | 'popular' | 'trending' | 'friends' | 'recent';

const ROOM_CATEGORY_TABS: Array<{ key: RoomCategoryTab; label: string }> = [
  { key: 'recommended', label: 'Recommended' },
  { key: 'popular', label: 'Popular' },
  { key: 'trending', label: 'Trending' },
  { key: 'friends', label: "Friends' Active" },
  { key: 'recent', label: 'Recent' },
];

const QUICK_ACTIONS = [
  {
    key: 'friends',
    title: 'Find Friends',
    subtitle: 'Connect now',
    route: '/friends' as const,
    colors: ['#4A1942', '#B80D48'] as const,
    Icon: UserPlus,
  },
  {
    key: 'ranking',
    title: 'Ranking',
    subtitle: 'Top hosts & rooms',
    route: '/rankings' as const,
    colors: ['#7C2D12', '#E86A4A'] as const,
    Icon: Trophy,
  },
  {
    key: 'close_friends',
    title: 'Close Friends',
    subtitle: 'Inner circle',
    route: '/close-friends' as const,
    colors: ['#831843', '#D9385A'] as const,
    Icon: Heart,
  },
  {
    key: 'games',
    title: 'Games',
    subtitle: '5 live arcade',
    route: '/games' as const,
    colors: ['#311042', '#7E22CE'] as const,
    Icon: Gamepad2,
  },
] as const;

const FALLBACK_GAMES: Array<{
  code: GameCode;
  name: string;
  description: string;
  accentColor: string;
}> = [
    {
      code: 'truth_or_dare',
      name: 'Truth or Dare',
      description: 'Icebreakers & bold dares',
      accentColor: '#E11D48',
    },
    {
      code: 'ludo',
      name: 'Ludo',
      description: 'Race 2 tokens home',
      accentColor: '#D97706',
    },
    {
      code: 'dominoes',
      name: 'Dominoes',
      description: 'Classic tile strategy',
      accentColor: '#2563EB',
    },
    {
      code: 'carrom',
      name: 'Carrom',
      description: 'Pocket strike showdown',
      accentColor: '#16A34A',
    },
    {
      code: 'snakes_and_ladders',
      name: 'Snakes & Ladders',
      description: 'Climb fast to 36',
      accentColor: '#7C3AED',
    },
  ];

function renderGameGlyph(code: GameCode) {
  switch (code) {
    case 'truth_or_dare':
      return <Flame size={20} color="#FFFFFF" />;
    case 'carrom':
      return <Target size={20} color="#FFFFFF" />;
    case 'dominoes':
      return <Grid2x2 size={20} color="#FFFFFF" />;
    case 'snakes_and_ladders':
      return <TrendingUp size={20} color="#FFFFFF" />;
    case 'ludo':
    default:
      return <Gamepad2 size={20} color="#FFFFFF" />;
  }
}

interface HomeRoomCardModel {
  id: string;
  spaceId: string;
  name: string;
  category: string;
  language: string | null;
  backgroundCode: string | null;
  visibility: string;
  ownerDisplayName: string;
  ownerUsername: string;
  ownerAvatarId: string;
  memberCount: number;
  hasActiveSession: boolean;
  activeSessionId: string | null;
  activeParticipantCount: number;
  activeFriendName: string | null;
}

function mapSpaceToCardModel(space: SpaceSummary): HomeRoomCardModel {
  return {
    id: space.id,
    spaceId: space.id,
    name: space.name,
    category: space.category,
    language: space.language,
    backgroundCode: space.backgroundCode ?? null,
    visibility: space.visibility,
    ownerDisplayName: space.owner.displayName,
    ownerUsername: space.owner.username,
    ownerAvatarId: space.owner.avatarId,
    memberCount: space.memberCount,
    hasActiveSession: space.hasActiveSession,
    activeSessionId: space.activeSessionId,
    activeParticipantCount: space.activeSessionParticipantCount,
    activeFriendName: null,
  };
}

function mapFriendsRoomToCardModel(room: FriendsActiveRoomItem): HomeRoomCardModel {
  return {
    id: `${room.spaceId}:${room.sessionId}`,
    spaceId: room.spaceId,
    name: room.name,
    category: room.category,
    language: room.language,
    backgroundCode: room.backgroundCode ?? null,
    visibility: room.visibility,
    ownerDisplayName: room.owner.displayName,
    ownerUsername: room.owner.username,
    ownerAvatarId: room.owner.avatarId,
    memberCount: room.memberCount,
    hasActiveSession: true,
    activeSessionId: room.sessionId,
    activeParticipantCount: room.participantCount,
    activeFriendName: room.activeFriendName,
  };
}

export default function HomeScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { user, activeRoom, setActiveRoom } = useSession();

  const [roomCategory, setRoomCategory] = useState<RoomCategoryTab>('recommended');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [busySpaceId, setBusySpaceId] = useState<string | null>(null);

  const homeQuery = useQuery({
    queryKey: ['home', 'feed'],
    queryFn: api.getHomeFeed,
    staleTime: 25_000,
  });

  const notificationsQuery = useQuery({
    queryKey: ['notifications', 'header'],
    queryFn: () => api.listNotifications(),
    staleTime: 30_000,
  });

  const tasksQuery = useQuery({
    queryKey: ['tasks', 'overview'],
    queryFn: api.listTasks,
    staleTime: 60_000,
  });

  const recommendedQuery = useInfiniteQuery({
    queryKey: ['home', 'discovery', 'recommended'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.listDiscoverySpaces({
        feed: 'recommended',
        hasActiveSession: true,
        cursor: pageParam,
        limit: 16,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: roomCategory === 'recommended',
  });

  const popularQuery = useInfiniteQuery({
    queryKey: ['home', 'discovery', 'popular'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.listPopularDiscovery({
        hasActiveSession: true,
        cursor: pageParam,
        limit: 16,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: roomCategory === 'popular',
  });

  const trendingQuery = useInfiniteQuery({
    queryKey: ['home', 'discovery', 'trending'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.listDiscoverySpaces({
        feed: 'trending',
        hasActiveSession: true,
        cursor: pageParam,
        limit: 16,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: roomCategory === 'trending',
  });

  const friendsRoomsQuery = useInfiniteQuery({
    queryKey: ['home', 'discovery', 'friends'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.listFriendsActiveRooms({
        cursor: pageParam,
        limit: 16,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: roomCategory === 'friends',
  });

  const recentRoomsQuery = useInfiniteQuery({
    queryKey: ['home', 'discovery', 'recent'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.listRecentActiveRooms({
        cursor: pageParam,
        limit: 16,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: roomCategory === 'recent',
  });

  const unreadCount = useMemo(
    () => (notificationsQuery.data?.notifications ?? []).filter((n) => !n.readAt).length,
    [notificationsQuery.data?.notifications],
  );

  const claimableTasksCount = tasksQuery.data?.summary.claimableCount ?? 0;

  const gamesShelf = useMemo<GameCatalogItem[]>(() => {
    const serverGames = homeQuery.data?.games ?? [];
    if (serverGames.length > 0) return serverGames;
    return FALLBACK_GAMES.map((g) => ({
      code: g.code,
      name: g.name,
      description: g.description,
      category: 'party',
      minPlayers: 2,
      maxPlayers: 4,
      defaultRounds: 5,
      iconKey: g.code,
      accentColor: g.accentColor,
      activeSessionCount: 0,
      activePlayerCount: 0,
    }));
  }, [homeQuery.data?.games]);

  const activeQuery =
    roomCategory === 'recommended'
      ? recommendedQuery
      : roomCategory === 'popular'
        ? popularQuery
        : roomCategory === 'trending'
          ? trendingQuery
          : roomCategory === 'friends'
            ? friendsRoomsQuery
            : recentRoomsQuery;

  const roomItems = useMemo<HomeRoomCardModel[]>(() => {
    const seen = new Set<string>();
    const list: HomeRoomCardModel[] = [];

    if (roomCategory === 'recommended') {
      for (const page of recommendedQuery.data?.pages ?? []) {
        for (const space of page.spaces) {
          if (seen.has(space.id)) continue;
          seen.add(space.id);
          list.push(mapSpaceToCardModel(space));
        }
      }
      if (list.length === 0 && homeQuery.data?.recommended) {
        for (const space of homeQuery.data.recommended) {
          if (seen.has(space.id)) continue;
          seen.add(space.id);
          list.push(mapSpaceToCardModel(space));
        }
      }
      return list;
    }

    if (roomCategory === 'popular') {
      for (const page of popularQuery.data?.pages ?? []) {
        for (const space of page.spaces) {
          if (seen.has(space.id)) continue;
          seen.add(space.id);
          list.push(mapSpaceToCardModel(space));
        }
      }
      return list;
    }

    if (roomCategory === 'trending') {
      for (const page of trendingQuery.data?.pages ?? []) {
        for (const space of page.spaces) {
          if (seen.has(space.id)) continue;
          seen.add(space.id);
          list.push(mapSpaceToCardModel(space));
        }
      }
      return list;
    }

    if (roomCategory === 'friends') {
      for (const page of friendsRoomsQuery.data?.pages ?? []) {
        for (const room of page.rooms) {
          const key = `${room.spaceId}:${room.sessionId}`;
          if (seen.has(key)) continue;
          seen.add(key);
          list.push(mapFriendsRoomToCardModel(room));
        }
      }
      return list;
    }

    for (const page of recentRoomsQuery.data?.pages ?? []) {
      for (const space of page.spaces) {
        if (seen.has(space.id)) continue;
        seen.add(space.id);
        list.push(mapSpaceToCardModel(space));
      }
    }
    return list;
  }, [
    friendsRoomsQuery.data?.pages,
    homeQuery.data?.recommended,
    popularQuery.data?.pages,
    recentRoomsQuery.data?.pages,
    recommendedQuery.data?.pages,
    roomCategory,
    trendingQuery.data?.pages,
  ])

  const openRoom = useCallback(
    async (item: HomeRoomCardModel) => {
      await openSpaceVoiceSession({
        spaceId: item.spaceId,
        activeSessionId: item.activeSessionId,
        hasActiveSession: item.hasActiveSession,
        title: item.name,
        hostLeavePolicy: 'end',
        router,
        queryClient,
        setActiveRoom,
        onBusyChange: (busy) =>
          setBusySpaceId((curr) => (busy ? item.spaceId : curr === item.spaceId ? null : curr)),
        onError: (msg) => Alert.alert('Unable to enter room', msg),
      });
    },
    [queryClient, router, setActiveRoom],
  );

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([
        homeQuery.refetch(),
        activeQuery.refetch(),
        notificationsQuery.refetch(),
        tasksQuery.refetch(),
      ]);
    } finally {
      setIsRefreshing(false);
    }
  }, [activeQuery, homeQuery, notificationsQuery, tasksQuery]);

  const renderRoomCard = ({ item }: { item: HomeRoomCardModel }) => {
    const isPrivate = item.visibility === 'PRIVATE';

    return (
      <Pressable
        disabled={busySpaceId === item.spaceId}
        onPress={() => openRoom(item)}
        accessibilityRole="button"
        accessibilityLabel={`Open ${item.name}`}
        style={({ pressed }) => [
          styles.roomCard,
          pressed && styles.pressed,
          busySpaceId === item.spaceId && { opacity: 0.78 },
        ]}
      >
        <View style={styles.roomBanner}>
          <RoomBackgroundVisual code={item.backgroundCode} idSuffix={`home_${item.spaceId}`} />
          <View style={styles.roomBannerOverlay}>
            <View style={styles.roomTagRow}>
              {item.hasActiveSession ? (
                <View style={styles.liveBadge}>
                  <AudioWaveform
                    active
                    barCount={3}
                    height={11}
                    barWidth={2.5}
                    gap={2}
                    activeColor="#FFFFFF"
                    inactiveColor="#FFD1DF"
                  />
                  <Text style={styles.liveBadgeText}>
                    LIVE · {item.activeParticipantCount}
                  </Text>
                </View>
              ) : (
                <View style={styles.idleBadge}>
                  <Radio size={11} color="#E2D3DC" />
                  <Text style={styles.idleBadgeText}>SPACE</Text>
                </View>
              )}

              <View style={styles.metaPillsRow}>
                {item.language ? (
                  <View style={styles.langPill}>
                    <Text style={styles.langPillText}>{item.language}</Text>
                  </View>
                ) : null}
                <View style={styles.catPill}>
                  {isPrivate ? (
                    <Lock size={10} color="#FDE7EF" />
                  ) : (
                    <Globe size={10} color="#FDE7EF" />
                  )}
                  <Text style={styles.catPillText}>#{item.category}</Text>
                </View>
              </View>
            </View>

            <View style={styles.roomBannerBottom}>
              <Text numberOfLines={2} style={styles.roomTitle}>
                {item.name}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.roomCardFooter}>
          <View style={styles.hostCluster}>
            <AvatarWithPresence
              name={item.ownerDisplayName}
              avatarId={item.ownerAvatarId}
              size="sm"
              tone="stage"
              online={item.hasActiveSession}
            />
            <View style={styles.hostTextCol}>
              <View style={styles.hostNameRow}>
                <Crown size={12} color="#FBBF24" />
                <Text numberOfLines={1} style={styles.hostName}>
                  {item.ownerDisplayName}
                </Text>
              </View>
              <Text numberOfLines={1} style={styles.hostSub}>
                {item.activeFriendName
                  ? `${item.activeFriendName} is inside · @${item.ownerUsername}`
                  : `@${item.ownerUsername} · ${item.memberCount} members`}
              </Text>
            </View>
          </View>

          <SoftGradientSurface
            colors={gradients.heroBerry.colors}
            start={gradients.heroBerry.start}
            end={gradients.heroBerry.end}
            borderRadius={radii.md}
            style={styles.joinRoomBtn}
          >
            {busySpaceId === item.spaceId ? (
              <ActivityIndicator
                size="small"
                color="#FFFFFF"
              />
            ) : (
              <>
                <Headphones size={13} color="#FFFFFF" />
                <Text style={styles.joinRoomText}>
                  {item.hasActiveSession ? 'Join' : 'Open'}
                </Text>
              </>
            )}
          </SoftGradientSurface>
        </View>
      </Pressable>
    );
  };

  const closeFriendCount = homeQuery.data?.closeFriends.length ?? 0;

  const listHeader = (
    <View style={styles.listHeaderWrap}>
      {/* 4 Quick Action Cards */}
      <View style={styles.quickGrid}>
        {QUICK_ACTIONS.map((action) => {
          const ActionIcon = action.Icon;
          const badge =
            action.key === 'close_friends' && closeFriendCount > 0
              ? `${closeFriendCount}`
              : action.key === 'games'
                ? '5'
                : null;

          return (
            <Pressable
              key={action.key}
              onPress={() => router.push(action.route)}
              accessibilityRole="button"
              accessibilityLabel={action.title}
              style={({ pressed }) => [styles.quickCardWrap, pressed && styles.pressed]}
            >
              <SoftGradientSurface
                colors={action.colors}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                borderRadius={18}
                style={styles.quickCard}
              >
                <View style={styles.quickTopRow}>
                  <View style={styles.quickIconCircle}>
                    <ActionIcon size={18} color="#FFFFFF" strokeWidth={2} />
                  </View>
                  {badge ? (
                    <View style={styles.quickBadge}>
                      <Text style={[styles.quickBadgeText, tabularNums]}>{badge}</Text>
                    </View>
                  ) : null}
                </View>
                <Text numberOfLines={1} style={styles.quickTitle}>
                  {action.title}
                </Text>
                <Text numberOfLines={1} style={styles.quickSub}>
                  {action.subtitle}
                </Text>
              </SoftGradientSurface>
            </Pressable>
          );
        })}
      </View>

      {/* Daily Tasks Compact Reward Shortcut */}
      <Pressable
        onPress={() => router.push('/tasks')}
        accessibilityRole="button"
        accessibilityLabel="Open Task Center"
        style={({ pressed }) => [styles.tasksStrip, pressed && styles.pressed]}
      >
        <View style={styles.tasksStripIcon}>
          <Sparkles size={16} color="#FDE047" />
        </View>
        <View style={styles.tasksStripCopy}>
          <Text style={styles.tasksStripTitle}>Daily Tasks & Milestones</Text>
          <Text style={styles.tasksStripSub}>
            {claimableTasksCount > 0
              ? `${claimableTasksCount} reward${claimableTasksCount === 1 ? '' : 's'} ready to claim`
              : 'Earn 13 diamonds & gifts across verified activities'}
          </Text>
        </View>
        <View style={[styles.tasksStripCta, claimableTasksCount > 0 && styles.tasksStripCtaHot]}>
          <Text style={styles.tasksStripCtaText}>
            {claimableTasksCount > 0 ? 'Claim' : 'Go'}
          </Text>
        </View>
      </Pressable>

      {/* Horizontally Scrollable Recommended Games Shelf */}
      <View style={styles.sectionBlock}>
        <View style={styles.sectionHeader}>
          <View>
            <Text style={styles.sectionTitle}>Recommended Games</Text>
            <Text style={styles.sectionSub}>Real multiplayer sessions with friends</Text>
          </View>
          <Pressable
            onPress={() => router.push('/games')}
            accessibilityRole="button"
            style={({ pressed }) => [styles.seeAllBtn, pressed && styles.pressed]}
          >
            <Text style={styles.seeAllText}>All Games</Text>
            <ChevronRight size={14} color="#F472B6" />
          </Pressable>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.gamesScroll}
        >
          {gamesShelf.map((game) => (
            <Pressable
              key={game.code}
              onPress={() =>
                router.push({
                  pathname: '/games',
                  params: { game: game.code },
                })
              }
              accessibilityRole="button"
              accessibilityLabel={`Play ${game.name}`}
              style={({ pressed }) => [styles.gameCard, pressed && styles.pressed]}
            >
              <View style={[styles.gameIconBox, { backgroundColor: game.accentColor || brandColors.primary }]}>
                {renderGameGlyph(game.code)}
              </View>
              <Text numberOfLines={1} style={styles.gameName}>
                {game.name}
              </Text>
              <Text numberOfLines={1} style={styles.gameDesc}>
                {game.description}
              </Text>
              <View style={styles.gameFooter}>
                <View style={styles.gamePlayersPill}>
                  <Users size={11} color="#E2D3DC" />
                  <Text style={[styles.gamePlayersText, tabularNums]}>
                    {game.activeSessionCount > 0
                      ? `${game.activeSessionCount} live`
                      : `${game.minPlayers}-${game.maxPlayers}P`}
                  </Text>
                </View>
                <Text style={styles.playTag}>Play</Text>
              </View>
            </Pressable>
          ))}
        </ScrollView>
      </View>

      {/* Main Room Discovery Header + 5 Category Filter Pills */}
      <View style={styles.discoveryHeaderBlock}>
        <View style={styles.sectionHeader}>
          <View>
            <Text style={styles.sectionTitle}>Discover Voice Rooms</Text>
            <Text style={styles.sectionSub}>Jump into live lounges & party clubs</Text>
          </View>
          <Pressable
            onPress={() => router.push('/(tabs)/party')}
            accessibilityRole="button"
            style={({ pressed }) => [styles.seeAllBtn, pressed && styles.pressed]}
          >
            <Text style={styles.seeAllText}>Party Hub</Text>
            <ChevronRight size={14} color="#F472B6" />
          </Pressable>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.categoryScroll}
        >
          {ROOM_CATEGORY_TABS.map((tab) => {
            const active = roomCategory === tab.key;
            return (
              <Pressable
                key={tab.key}
                onPress={() => setRoomCategory(tab.key)}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                style={[styles.categoryChip, active && styles.categoryChipActive]}
              >
                <Text
                  style={[styles.categoryChipText, active && styles.categoryChipTextActive]}
                >
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    </View>
  );

  const bottomPadding = activeRoom
    ? layoutTokens.mobile.tabScrollWithMiniBarClearance
    : layoutTokens.mobile.tabScrollBottomClearance;

  return (
    <StudioBackdrop variant="stage" edges={['left', 'right']}>
      <StatusBar style="light" />

      {/* Compact Top Header */}
      <View style={[styles.header, { paddingTop: Math.max(insets.top, 8) + 6 }]}>
        <View style={styles.brandBlock}>
          <Text style={styles.brandName}>Tweo</Text>
          <Text style={styles.brandTag}>Voice · Games · Social</Text>
        </View>

        <View style={styles.headerActions}>
          <Pressable
            onPress={() => router.push('/friends')}
            accessibilityRole="button"
            accessibilityLabel="Find Friends"
            style={({ pressed }) => [styles.headerIconBtn, pressed && styles.pressed]}
          >
            <UserPlus size={18} color="#FFF9FB" />
          </Pressable>

          <Pressable
            onPress={() => router.push('/search')}
            accessibilityRole="button"
            accessibilityLabel="Search rooms and users"
            style={({ pressed }) => [styles.headerIconBtn, pressed && styles.pressed]}
          >
            <Search size={18} color="#FFF9FB" />
          </Pressable>

          <DiamondBalance
            balance={user?.coinBalance ?? 0}
            tone="stage"
            compact
            onPress={() => router.push('/wallet')}
          />

          <Pressable
            onPress={() => router.push('/activity/invitations')}
            accessibilityRole="button"
            accessibilityLabel="Notifications"
            style={({ pressed }) => [styles.headerIconBtn, pressed && styles.pressed]}
          >
            <Bell size={18} color="#FFF9FB" />
            {unreadCount > 0 ? <View style={styles.notifDot} /> : null}
          </Pressable>

          <Pressable
            onPress={() => router.push('/(tabs)/profile')}
            accessibilityRole="button"
            accessibilityLabel="Open Profile"
            style={({ pressed }) => [pressed && styles.pressed]}
          >
            <AvatarWithPresence
              name={user?.displayName ?? 'You'}
              avatarId={user?.avatarId}
              size={36}
              tone="stage"
              online
            />
          </Pressable>
        </View>
      </View>

      <FlatList
        data={roomItems}
        keyExtractor={(item) => item.id}
        renderItem={renderRoomCard}
        ListHeaderComponent={listHeader}
        contentContainerStyle={[styles.feedContent, { paddingBottom: bottomPadding }]}
        showsVerticalScrollIndicator={false}
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (activeQuery.hasNextPage && !activeQuery.isFetchingNextPage) {
            void activeQuery.fetchNextPage();
          }
        }}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => void handleRefresh()}
            tintColor="#D9385A"
          />
        }
        ListEmptyComponent={
          activeQuery.isPending ? (
            <View style={styles.emptyPad}>
              <StateView kind="loading" rows={4} />
            </View>
          ) : activeQuery.isError ? (
            <View style={styles.emptyPad}>
              <StateView
                kind="error"
                title="Could not load rooms"
                body={getErrorMessage(activeQuery.error)}
                actionLabel="Retry"
                onAction={() => void activeQuery.refetch()}
              />
            </View>
          ) : (
            <View style={styles.emptyPad}>
              <StateView
                kind="empty"
                title={
                  roomCategory === 'friends'
                    ? 'No friends live right now'
                    : 'No voice rooms in this category yet'
                }
                body={
                  roomCategory === 'friends'
                    ? 'Explore Popular rooms or start a session in Party to invite friends.'
                    : 'Be the first to start a live Party Space!'
                }
                actionLabel="Open Party"
                onAction={() => router.push('/(tabs)/party')}
              />
            </View>
          )
        }
        ListFooterComponent={
          activeQuery.isFetchingNextPage ? (
            <View style={styles.footerLoader}>
              <ActivityIndicator color="#D9385A" />
            </View>
          ) : undefined
        }
      />
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: stageColors.border,
  },
  brandBlock: {
    gap: 1,
  },
  brandName: {
    color: stageColors.textPrimary,
    fontSize: 25,
    fontWeight: fontWeights.extrabold,
    letterSpacing: -0.6,
  },
  brandTag: {
    color: stageColors.textMuted,
    fontSize: 10,
    fontWeight: fontWeights.semibold,
    letterSpacing: 0.4,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  headerIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: stageColors.elevated,
    borderWidth: 1,
    borderColor: stageColors.border,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  notifDot: {
    position: 'absolute',
    top: 7,
    right: 7,
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: brandColors.heroEnd,
  },
  feedContent: {
    paddingHorizontal: 14,
    paddingTop: 14,
    gap: 12,
  },
  listHeaderWrap: {
    gap: 16,
    marginBottom: 4,
  },
  quickGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  quickCardWrap: {
    width: '48.4%',
  },
  quickCard: {
    padding: 13,
    gap: 5,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  quickTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  quickIconCircle: {
    width: 34,
    height: 34,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radii.full,
    backgroundColor: 'rgba(255,255,255,0.22)',
  },
  quickBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: fontWeights.extrabold,
  },
  quickTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: fontWeights.extrabold,
  },
  quickSub: {
    color: 'rgba(255,255,255,0.82)',
    fontSize: 11,
    fontWeight: fontWeights.medium,
  },
  tasksStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: stageColors.elevated,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: stageColors.border,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  tasksStripIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: 'rgba(250, 204, 21, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tasksStripCopy: {
    flex: 1,
    gap: 1,
  },
  tasksStripTitle: {
    color: stageColors.textPrimary,
    fontSize: 13,
    fontWeight: fontWeights.bold,
  },
  tasksStripSub: {
    color: stageColors.textSecondary,
    fontSize: 11,
  },
  tasksStripCta: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radii.full,
    backgroundColor: stageColors.chip,
    borderWidth: 1,
    borderColor: stageColors.border,
  },
  tasksStripCtaHot: {
    backgroundColor: brandColors.primary,
    borderColor: brandColors.heroEnd,
  },
  tasksStripCtaText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: fontWeights.extrabold,
  },
  sectionBlock: {
    gap: 10,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionTitle: {
    color: stageColors.textPrimary,
    fontSize: 17,
    fontWeight: fontWeights.extrabold,
  },
  sectionSub: {
    color: stageColors.textSecondary,
    fontSize: 12,
  },
  seeAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingVertical: 4,
  },
  seeAllText: {
    color: '#F472B6',
    fontSize: 12,
    fontWeight: fontWeights.bold,
  },
  gamesScroll: {
    gap: 10,
    paddingRight: 8,
  },
  gameCard: {
    width: 146,
    backgroundColor: stageColors.elevated,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: stageColors.border,
    padding: 12,
    gap: 7,
  },
  gameIconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gameName: {
    color: stageColors.textPrimary,
    fontSize: 13,
    fontWeight: fontWeights.extrabold,
  },
  gameDesc: {
    color: stageColors.textSecondary,
    fontSize: 11,
  },
  gameFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  gamePlayersPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radii.full,
    backgroundColor: stageColors.chip,
  },
  gamePlayersText: {
    color: stageColors.textSecondary,
    fontSize: 10,
    fontWeight: fontWeights.bold,
  },
  playTag: {
    color: '#F9A8D4',
    fontSize: 11,
    fontWeight: fontWeights.extrabold,
  },
  discoveryHeaderBlock: {
    gap: 10,
  },
  categoryScroll: {
    gap: 8,
    paddingRight: 8,
  },
  categoryChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radii.full,
    backgroundColor: stageColors.elevated,
    borderWidth: 1,
    borderColor: stageColors.border,
  },
  categoryChipActive: {
    backgroundColor: brandColors.primary,
    borderColor: brandColors.heroEnd,
  },
  categoryChipText: {
    color: stageColors.textSecondary,
    fontSize: 12,
    fontWeight: fontWeights.bold,
  },
  categoryChipTextActive: {
    color: '#FFFFFF',
  },
  roomCard: {
    backgroundColor: stageColors.elevated,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: stageColors.border,
    overflow: 'hidden',
  },
  roomBanner: {
    height: 112,
    position: 'relative',
    justifyContent: 'space-between',
  },
  roomBannerOverlay: {
    flex: 1,
    padding: 13,
    justifyContent: 'space-between',
    backgroundColor: 'rgba(12, 6, 10, 0.24)',
  },
  roomTagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radii.full,
    backgroundColor: 'rgba(184, 13, 72, 0.90)',
  },
  liveBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: fontWeights.extrabold,
    letterSpacing: 0.4,
  },
  idleBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radii.full,
    backgroundColor: 'rgba(20, 11, 18, 0.7)',
  },
  idleBadgeText: {
    color: '#E2D3DC',
    fontSize: 10,
    fontWeight: fontWeights.bold,
  },
  metaPillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  langPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.full,
    backgroundColor: 'rgba(20, 11, 18, 0.65)',
  },
  langPillText: {
    color: '#FDE7EF',
    fontSize: 10,
    fontWeight: fontWeights.bold,
  },
  catPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.full,
    backgroundColor: 'rgba(20, 11, 18, 0.65)',
  },
  catPillText: {
    color: '#FDE7EF',
    fontSize: 10,
    fontWeight: fontWeights.bold,
  },
  roomBannerBottom: {
    paddingTop: 4,
  },
  roomTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: fontWeights.extrabold,
    lineHeight: 22,
  },
  roomCardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  hostCluster: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    minWidth: 0,
  },
  hostTextCol: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  hostNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  hostName: {
    color: stageColors.textPrimary,
    fontSize: 13,
    fontWeight: fontWeights.bold,
    flexShrink: 1,
  },
  hostSub: {
    color: stageColors.textSecondary,
    fontSize: 11,
  },
  joinRoomBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  joinRoomText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: fontWeights.extrabold,
  },
  emptyPad: {
    backgroundColor: '#FFFFFF',
    borderRadius: radii.xl,
    padding: 8,
  },
  footerLoader: {
    paddingVertical: 18,
    alignItems: 'center',
  },
  pressed: {
    opacity: 0.86,
  },
});
