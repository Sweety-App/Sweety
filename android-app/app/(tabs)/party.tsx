import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronRight,
  Flame,
  Gamepad2,
  Globe,
  Grid2x2,
  Lock,
  Mic,
  Plus,
  Radio,
  Search,
  Sparkles,
  Target,
  TrendingUp,
  Users,
  X,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { AvatarWithPresence, StateView } from '@/components/tweo';
import { RoomBackgroundVisual } from '@/constants/backgrounds';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
import { openSpaceVoiceSession } from '@/services/directJoin';
import {
  brandColors,
  colors,
  fontWeights,
  gradients,
  layoutTokens,
  radii,
  shadows,
  spacing,
  tabularNums,
  typography,
} from '@/theme';
import {
  SPACE_CATEGORIES,
  type GameCatalogItem,
  type GameCode,
  type GameSessionView,
  type SpaceCategory,
  type SpaceSummary,
} from '@/types/api';

type PartySection = 'spaces' | 'games';
type SpaceFeed = 'trending' | 'recommended' | 'spaces' | 'mine';

function gameGlyph(code: GameCode, size = 18) {
  switch (code) {
    case 'truth_or_dare':
      return <Flame size={size} color="#FFFFFF" />;
    case 'carrom':
      return <Target size={size} color="#FFFFFF" />;
    case 'dominoes':
      return <Grid2x2 size={size} color="#FFFFFF" />;
    case 'snakes_and_ladders':
      return <TrendingUp size={size} color="#FFFFFF" />;
    case 'ludo':
    default:
      return <Gamepad2 size={size} color="#FFFFFF" />;
  }
}

export default function PartyTabScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { user, activeRoom, setActiveRoom } = useSession();

  const [section, setSection] = useState<PartySection>('spaces');
  const [feed, setFeed] = useState<SpaceFeed>('trending');
  const [category, setCategory] = useState<SpaceCategory | 'all'>('all');
  const [liveOnly, setLiveOnly] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [busySpaceId, setBusySpaceId] = useState<string | null>(null);
  const [busyGameId, setBusyGameId] = useState<string | null>(null);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const searchQ = searchInput.trim();

  const mySpacesQuery = useQuery({
    queryKey: ['spaces', 'mine', 'party-strip'],
    queryFn: () => api.listMySpaces({ limit: 15 }),
    staleTime: 20_000,
  });

  const spacesQuery = useInfiniteQuery({
    queryKey: ['spaces', 'party-tab', feed, category, liveOnly, searchQ],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      if (feed === 'mine') {
        return api.listMySpaces({ cursor: pageParam, limit: 20 });
      }
      return api.listDiscoverySpaces({
        feed,
        category,
        hasActiveSession: liveOnly || undefined,
        q: searchQ.length >= 2 ? searchQ : undefined,
        cursor: pageParam,
        limit: 20,
      });
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: section === 'spaces',
  });

  const gamesCatalogQuery = useQuery({
    queryKey: ['games', 'catalog'],
    queryFn: api.listGames,
    staleTime: 20_000,
  });

  const gameSessionsQuery = useQuery({
    queryKey: ['games', 'sessions', 'party'],
    queryFn: () => api.listGameSessions({ limit: 25 }),
    staleTime: 10_000,
    refetchInterval: section === 'games' ? 10_000 : false,
  });

  const gameInvitesQuery = useQuery({
    queryKey: ['games', 'invitations'],
    queryFn: api.listGameInvitations,
    staleTime: 15_000,
  });

  const handleEnterSpace = async (
    space: Pick<
      SpaceSummary,
      'id' | 'name' | 'visibility' | 'spaceType' | 'myRole' | 'hasActiveSession' | 'activeSessionId'
    >,
    options?: { requireSpaceMembershipFirst?: boolean },
  ) => {
    setActionError(null);
    await openSpaceVoiceSession({
      spaceId: space.id,
      space,
      title: space.name,
      requireSpaceMembershipFirst: options?.requireSpaceMembershipFirst,
      router,
      queryClient,
      setActiveRoom,
      onBusyChange: (busy) =>
        setBusySpaceId((curr) => (busy ? space.id : curr === space.id ? null : curr)),
      onError: (msg) => setActionError(msg),
    });
  };

  const joinGameMutation = useMutation({
    mutationFn: async (gameSession: GameSessionView) => {
      setBusyGameId(gameSession.id);
      return api.joinGameSession(gameSession.id);
    },
    onSuccess: ({ session }) => {
      setBusyGameId(null);
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['games'] });
      router.push({ pathname: '/games/[sessionId]', params: { sessionId: session.id } });
    },
    onError: (e) => {
      setBusyGameId(null);
      setActionError(getErrorMessage(e));
    },
  });

  const respondInviteMutation = useMutation({
    mutationFn: async ({ invitationId, accept }: { invitationId: string; accept: boolean }) => {
      if (accept) return api.acceptGameInvitation(invitationId);
      await api.declineGameInvitation(invitationId);
      return null;
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['games'] });
      if (res?.session?.id) {
        router.push({ pathname: '/games/[sessionId]', params: { sessionId: res.session.id } });
      }
    },
    onError: (e) => setActionError(getErrorMessage(e)),
  });

  const mySpaces = mySpacesQuery.data?.spaces ?? [];
  const hostableSpace = useMemo(
    () =>
      mySpaces.find(
        (s) => s.myRole === 'OWNER' || s.myRole === 'ADMIN' || s.myRole === 'MODERATOR',
      ) ?? null,
    [mySpaces],
  );

  const spaces = useMemo(() => {
    const pages = spacesQuery.data?.pages ?? [];
    const seen = new Set<string>();
    const list: SpaceSummary[] = [];
    for (const p of pages) {
      for (const s of p.spaces) {
        if (!seen.has(s.id)) {
          seen.add(s.id);
          list.push(s);
        }
      }
    }
    return list;
  }, [spacesQuery.data?.pages]);

  const gamesList = useMemo<GameCatalogItem[]>(
    () => gamesCatalogQuery.data?.games ?? [],
    [gamesCatalogQuery.data?.games],
  );

  const openGameSessions = useMemo<GameSessionView[]>(
    () => gameSessionsQuery.data?.sessions ?? [],
    [gameSessionsQuery.data?.sessions],
  );

  const pendingGameInvites = gameInvitesQuery.data?.invitations ?? [];

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([
        mySpacesQuery.refetch(),
        spacesQuery.refetch(),
        gamesCatalogQuery.refetch(),
        gameSessionsQuery.refetch(),
        gameInvitesQuery.refetch(),
      ]);
    } finally {
      setIsRefreshing(false);
    }
  }, [gameInvitesQuery, gameSessionsQuery, gamesCatalogQuery, mySpacesQuery, spacesQuery]);

  const renderSpaceCard = ({ item }: { item: SpaceSummary }) => {
    const isPrivate = item.visibility === 'PRIVATE';
    const isMember = Boolean(item.myRole && item.myRole !== 'GUEST');
    const isBusy = busySpaceId === item.id;


    return (
      <Pressable
        disabled={isBusy}
        onPress={() => void handleEnterSpace(item)}
        accessibilityRole="button"
        style={({ pressed }) => [styles.spaceCard, pressed && styles.btnPressed, isBusy && { opacity: 0.78 }]}
      >
        <View style={styles.spaceVisualBar}>
          <RoomBackgroundVisual code={item.backgroundCode} idSuffix={`party_${item.id}`} />
          <View style={styles.spaceVisualInner}>
            {item.hasActiveSession ? (
              <View style={styles.liveTag}>
                <Radio size={11} color="#FFFFFF" />
                <Text style={styles.liveTagText}>
                  LIVE · {item.activeSessionParticipantCount}
                </Text>
              </View>
            ) : (
              <View style={styles.permTag}>
                <Text style={styles.permTagText}>SPACE</Text>
              </View>
            )}
            <View style={styles.visPill}>
              {isPrivate ? (
                <Lock size={11} color="#FFF9FB" />
              ) : (
                <Globe size={11} color="#FFF9FB" />
              )}
              <Text style={styles.visPillText}>
                {isPrivate ? 'Private' : 'Public'} · #{item.category}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.spaceCardBody}>
          <View style={styles.spaceTitleRow}>
            <AvatarWithPresence
              name={item.owner.displayName}
              avatarId={item.owner.avatarId}
              size="md"
              online={item.hasActiveSession}
            />
            <View style={styles.spaceMetaCol}>
              <Text style={styles.spaceName} numberOfLines={1}>
                {item.name}
              </Text>
              <Text style={styles.spaceMetaText} numberOfLines={1}>
                Host @{item.owner.username || item.owner.displayName} · {item.memberCount} members
              </Text>
            </View>
          </View>

          {item.description ? (
            <Text style={styles.spaceDesc} numberOfLines={2}>
              {item.description}
            </Text>
          ) : null}

          <View style={styles.spaceFooter}>
            {item.hasActiveSession && item.activeSessionId ? (
              <Pressable
                disabled={isBusy}
                onPress={(e) => {
                  e.stopPropagation();
                  void handleEnterSpace(item);
                }}
                style={({ pressed }) => [styles.primaryAction, pressed && styles.btnPressed]}
              >
                {isBusy ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Radio size={14} color="#FFFFFF" />
                )}
                <Text style={styles.primaryActionText}>
                  {isBusy ? 'Entering...' : 'Join Voice'}
                </Text>
              </Pressable>
            ) : !isMember && !isPrivate ? (
              <Pressable
                disabled={isBusy}
                onPress={(e) => {
                  e.stopPropagation();
                  void handleEnterSpace(item, { requireSpaceMembershipFirst: true });
                }}
                style={({ pressed }) => [styles.secondaryAction, pressed && styles.btnPressed]}
              >
                {isBusy ? (
                  <ActivityIndicator size="small" color={brandColors.secondaryText} />
                ) : (
                  <Text style={styles.secondaryActionText}>Join & Enter</Text>
                )}
              </Pressable>
            ) : (
              <Pressable
                disabled={isBusy}
                onPress={(e) => {
                  e.stopPropagation();
                  void handleEnterSpace(item);
                }}
                style={({ pressed }) => [styles.secondaryAction, pressed && styles.btnPressed]}
              >
                {isBusy ? (
                  <ActivityIndicator size="small" color={brandColors.secondaryText} />
                ) : (
                  <Mic size={13} color={brandColors.secondaryText} />
                )}
                <Text style={styles.secondaryActionText}>
                  {isBusy
                    ? 'Opening...'
                    : item.myRole === 'OWNER' || item.myRole === 'ADMIN' || item.myRole === 'MODERATOR'
                      ? 'Start Voice'
                      : item.myRole ?? 'Enter Voice'}
                </Text>
              </Pressable>
            )}
          </View>
        </View>
      </Pressable>
    );
  };

  const renderGameSessionCard = ({ item }: { item: GameSessionView }) => {
    const alreadyIn = item.participants.some(
      (p) => p.userId === user?.id && p.status === 'JOINED',
    );
    const isBusy = busyGameId === item.id;

    return (
      <Pressable
        onPress={() => router.push({ pathname: '/games/[sessionId]', params: { sessionId: item.id } })}
        accessibilityRole="button"
        style={({ pressed }) => [styles.gameSessionCard, pressed && styles.btnPressed]}
      >
        <View style={styles.gameSessionTop}>
          <View style={styles.gameSessionBadge}>
            {gameGlyph(item.gameCode, 16)}
            <Text style={styles.gameSessionBadgeText}>{item.gameName}</Text>
          </View>
          <View style={styles.gameStatusChip}>
            <Text style={styles.gameStatusText}>{item.status}</Text>
          </View>
        </View>

        <Text style={styles.gameSessionTitle} numberOfLines={1}>
          {item.title || `${item.gameName} Match`}
        </Text>
        <Text style={styles.gameSessionMeta}>
          {item.participants.length}/{item.maxPlayers} players · Round {item.roundNumber}/{item.targetRounds}
        </Text>

        <View style={styles.gameFooterRow}>
          <View style={styles.avatarRow}>
            {item.participants.slice(0, 4).map((p) => (
              <AvatarWithPresence
                key={p.userId}
                name={p.displayName}
                avatarId={p.avatarId}
                size="xs"
                style={{ marginRight: -4 }}
              />
            ))}
          </View>

          <Pressable
            disabled={isBusy}
            onPress={() => {
              if (alreadyIn) {
                router.push({ pathname: '/games/[sessionId]', params: { sessionId: item.id } });
              } else {
                joinGameMutation.mutate(item);
              }
            }}
            style={({ pressed }) => [styles.primaryAction, pressed && styles.btnPressed]}
          >
            {isBusy ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.primaryActionText}>{alreadyIn ? 'Resume' : 'Join Match'}</Text>
            )}
          </Pressable>
        </View>
      </Pressable>
    );
  };

  const bottomPadding = activeRoom
    ? layoutTokens.mobile.tabScrollWithMiniBarClearance
    : layoutTokens.mobile.tabScrollBottomClearance;

  return (
    <StudioBackdrop edges={['left', 'right']}>
      <StatusBar style="dark" />

      <View style={[styles.header, { paddingTop: Math.max(insets.top, spacing[1]) + 6 }]}>
        <View style={styles.headerLeft}>
          <Text style={styles.headerTitle}>Party</Text>
          <Text style={styles.headerSub}>Permanent Spaces & multiplayer game lobbies</Text>
        </View>
        <Pressable
          onPress={() => setCreateMenuOpen(true)}
          accessibilityRole="button"
          accessibilityLabel="Create Party Space or Game"
          style={({ pressed }) => [pressed && styles.btnPressed]}
        >
          <SoftGradientSurface
            colors={gradients.heroBerry.colors}
            start={gradients.heroBerry.start}
            end={gradients.heroBerry.end}
            borderRadius={radii.lg}
            style={styles.createPill}
          >
            <Plus size={16} strokeWidth={2.4} color="#FFFFFF" />
            <Text style={styles.createPillText}>Create</Text>
          </SoftGradientSurface>
        </Pressable>
      </View>

      {/* Primary Section Tabs: My Spaces / Spaces vs Games */}
      <View style={styles.sectionSwitchRow}>
        <Pressable
          onPress={() => setSection('spaces')}
          accessibilityRole="tab"
          accessibilityState={{ selected: section === 'spaces' }}
          style={[styles.sectionTab, section === 'spaces' && styles.sectionTabActive]}
        >
          <Radio size={15} color={section === 'spaces' ? '#FFFFFF' : colors.text.secondary} />
          <Text
            style={[styles.sectionTabText, section === 'spaces' && styles.sectionTabTextActive]}
          >
            Spaces ({spaces.length || mySpaces.length})
          </Text>
        </Pressable>

        <Pressable
          onPress={() => setSection('games')}
          accessibilityRole="tab"
          accessibilityState={{ selected: section === 'games' }}
          style={[styles.sectionTab, section === 'games' && styles.sectionTabActive]}
        >
          <Gamepad2 size={15} color={section === 'games' ? '#FFFFFF' : colors.text.secondary} />
          <Text
            style={[styles.sectionTabText, section === 'games' && styles.sectionTabTextActive]}
          >
            Games ({openGameSessions.length})
          </Text>
          {pendingGameInvites.length > 0 ? (
            <View style={styles.inviteDotBadge}>
              <Text style={styles.inviteDotBadgeText}>{pendingGameInvites.length}</Text>
            </View>
          ) : null}
        </Pressable>
      </View>

      {actionError ? (
        <Pressable onPress={() => setActionError(null)} style={styles.errorBanner}>
          <Text style={styles.errorBannerText}>{actionError}</Text>
        </Pressable>
      ) : null}

      {section === 'spaces' ? (
        <>
          <View style={styles.searchBarRow}>
            <View style={styles.searchInputWrap}>
              <Search size={17} color={colors.text.muted} />
              <TextInput
                value={searchInput}
                onChangeText={setSearchInput}
                placeholder="Search Party Spaces..."
                placeholderTextColor={colors.text.muted}
                style={styles.searchInput}
                returnKeyType="search"
              />
              {searchInput.length > 0 ? (
                <Pressable onPress={() => setSearchInput('')} accessibilityLabel="Clear search">
                  <X size={16} color={colors.text.muted} />
                </Pressable>
              ) : null}
            </View>

            <Pressable
              onPress={() => router.push('/party')}
              style={({ pressed }) => [styles.directoryLinkBtn, pressed && styles.btnPressed]}
            >
              <Text style={styles.directoryLinkText}>Browse All</Text>
            </Pressable>
          </View>

          <View style={styles.filterGroup}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterScroll}
            >
              {(
                [
                  { key: 'trending', label: 'Trending' },
                  { key: 'recommended', label: 'Recommended' },
                  { key: 'spaces', label: 'All Spaces' },
                  { key: 'mine', label: 'My Spaces' },
                ] as const
              ).map((tab) => {
                const active = feed === tab.key;
                return (
                  <Pressable
                    key={tab.key}
                    onPress={() => setFeed(tab.key)}
                    style={[styles.feedPill, active && styles.feedPillActive]}
                  >
                    <Text style={[styles.feedPillText, active && styles.feedPillTextActive]}>
                      {tab.label}
                    </Text>
                  </Pressable>
                );
              })}

              <Pressable
                onPress={() => setLiveOnly((v) => !v)}
                style={[styles.feedPill, liveOnly && styles.liveFilterActive]}
              >
                <Text style={[styles.feedPillText, liveOnly && styles.liveFilterText]}>
                  Live Only
                </Text>
              </Pressable>
            </ScrollView>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.catScroll}
            >
              {(['all', ...SPACE_CATEGORIES] as const).map((cat) => {
                const active = category === cat;
                return (
                  <Pressable
                    key={cat}
                    onPress={() => setCategory(cat)}
                    style={[styles.catChip, active && styles.catChipActive]}
                  >
                    <Text style={[styles.catChipText, active && styles.catChipTextActive]}>
                      {cat === 'all' ? 'All Topics' : `#${cat}`}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          <FlatList
            data={spaces}
            keyExtractor={(item) => item.id}
            renderItem={renderSpaceCard}
            ListHeaderComponent={
              mySpaces.length > 0 && feed !== 'mine' ? (
                <View style={styles.mySpacesStripWrap}>
                  <View style={styles.stripHeading}>
                    <Text style={styles.stripTitle}>My Spaces</Text>
                    <Pressable onPress={() => setFeed('mine')}>
                      <Text style={styles.stripLink}>Manage</Text>
                    </Pressable>
                  </View>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.mySpacesScroll}
                  >
                    {mySpaces.slice(0, 8).map((s) => (
                      <Pressable
                        key={s.id}
                        disabled={busySpaceId === s.id}
                        onPress={() => void handleEnterSpace(s)}
                        style={({ pressed }) => [
                          styles.miniSpaceChip,
                          pressed && styles.btnPressed,
                          busySpaceId === s.id && { opacity: 0.72 },
                        ]}
                      >
                        <Text numberOfLines={1} style={styles.miniSpaceName}>
                          {s.name}
                        </Text>
                        <Text style={styles.miniSpaceRole}>
                          {busySpaceId === s.id
                            ? 'ENTERING...'
                            : s.hasActiveSession
                              ? 'LIVE NOW'
                              : s.myRole ?? 'MEMBER'}
                        </Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                </View>
              ) : undefined
            }
            contentContainerStyle={[styles.listContent, { paddingBottom: bottomPadding }]}
            showsVerticalScrollIndicator={false}
            onEndReachedThreshold={0.4}
            onEndReached={() => {
              if (spacesQuery.hasNextPage && !spacesQuery.isFetchingNextPage) {
                void spacesQuery.fetchNextPage();
              }
            }}
            refreshControl={
              <RefreshControl
                refreshing={isRefreshing}
                onRefresh={() => void handleRefresh()}
                tintColor={brandColors.primary}
              />
            }
            ListEmptyComponent={
              spacesQuery.isPending ? (
                <StateView kind="loading" rows={4} />
              ) : spacesQuery.isError ? (
                <StateView
                  kind="error"
                  title="Could not load Spaces"
                  body={getErrorMessage(spacesQuery.error)}
                  actionLabel="Retry"
                  onAction={() => void spacesQuery.refetch()}
                />
              ) : (
                <StateView
                  kind="empty"
                  title={
                    feed === 'mine' ? 'You have not joined any Spaces' : 'No Party Spaces found'
                  }
                  body="Create your own permanent Party Space to start hosting conversations."
                  actionLabel="Create Party Space"
                  onAction={() => router.push('/party/create')}
                />
              )
            }
            ListFooterComponent={
              spacesQuery.isFetchingNextPage ? (
                <View style={styles.footerLoader}>
                  <ActivityIndicator color={brandColors.primary} />
                </View>
              ) : undefined
            }
          />
        </>
      ) : (
        <FlatList
          data={openGameSessions}
          keyExtractor={(item) => item.id}
          renderItem={renderGameSessionCard}
          ListHeaderComponent={
            <View style={styles.gamesTabHeader}>
              {pendingGameInvites.length > 0 ? (
                <View style={styles.invitesBox}>
                  <Text style={styles.invitesTitle}>
                    Pending Game Invitations ({pendingGameInvites.length})
                  </Text>
                  {pendingGameInvites.map((inv) => (
                    <View key={inv.id} style={styles.inviteRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.inviteText}>
                          {inv.sender.displayName} invited you to {inv.gameName}
                        </Text>
                      </View>
                      <Pressable
                        onPress={() =>
                          respondInviteMutation.mutate({ invitationId: inv.id, accept: true })
                        }
                        style={styles.acceptSmallBtn}
                      >
                        <Text style={styles.acceptSmallText}>Accept</Text>
                      </Pressable>
                      <Pressable
                        onPress={() =>
                          respondInviteMutation.mutate({ invitationId: inv.id, accept: false })
                        }
                        style={styles.declineSmallBtn}
                      >
                        <Text style={styles.declineSmallText}>Decline</Text>
                      </Pressable>
                    </View>
                  ))}
                </View>
              ) : null}

              <View style={styles.stripHeading}>
                <Text style={styles.stripTitle}>Start a Multiplayer Game</Text>
                <Pressable onPress={() => router.push('/games')}>
                  <Text style={styles.stripLink}>Full Arcade</Text>
                </Pressable>
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.catalogScroll}
              >
                {gamesList.map((g) => (
                  <Pressable
                    key={g.code}
                    onPress={() =>
                      router.push({
                        pathname: '/games',
                        params: { game: g.code, create: '1' },
                      })
                    }
                    style={({ pressed }) => [styles.gamePickCard, pressed && styles.btnPressed]}
                  >
                    <View
                      style={[
                        styles.gamePickIcon,
                        { backgroundColor: g.accentColor || brandColors.primary },
                      ]}
                    >
                      {gameGlyph(g.code, 18)}
                    </View>
                    <Text numberOfLines={1} style={styles.gamePickTitle}>
                      {g.name}
                    </Text>
                    <Text style={[styles.gamePickMeta, tabularNums]}>
                      {g.activeSessionCount} active · Create +
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>

              <View style={styles.stripHeading}>
                <Text style={styles.stripTitle}>Open & Active Game Lobbies</Text>
                <Pressable onPress={() => router.push({ pathname: '/games', params: { create: '1' } })}>
                  <Text style={styles.stripLink}>+ New Session</Text>
                </Pressable>
              </View>
            </View>
          }
          contentContainerStyle={[styles.listContent, { paddingBottom: bottomPadding }]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => void handleRefresh()}
              tintColor={brandColors.primary}
            />
          }
          ListEmptyComponent={
            gameSessionsQuery.isPending ? (
              <StateView kind="loading" rows={3} />
            ) : (
              <StateView
                kind="empty"
                title="No open game sessions right now"
                body="Pick any game above to start a match and invite friends!"
                actionLabel="Create Game Session"
                onAction={() => router.push({ pathname: '/games', params: { create: '1' } })}
              />
            )
          }
        />
      )}

      <Modal
        visible={createMenuOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setCreateMenuOpen(false)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setCreateMenuOpen(false)}>
          <Pressable style={styles.modalCard} onPress={() => undefined}>
            <View style={styles.modalHeading}>
              <View>
                <Text style={styles.modalTitle}>Create on Tweo</Text>
                <Text style={styles.modalSub}>Voice communities, rooms & multiplayer matches</Text>
              </View>
              <Pressable onPress={() => setCreateMenuOpen(false)} style={styles.modalClose}>
                <X size={18} color={colors.text.primary} />
              </Pressable>
            </View>

            <Pressable
              onPress={() => {
                setCreateMenuOpen(false);
                router.push({ pathname: '/party/create', params: { type: 'PUBLIC_PARTY' } });
              }}
              style={styles.modalOption}
            >
              <View style={styles.optionIcon}>
                <Sparkles size={18} color={brandColors.primary} />
              </View>
              <View style={styles.optionCopy}>
                <Text style={styles.optionTitle}>Create Voice Space</Text>
                <Text style={styles.optionDesc}>Permanent audio club with custom background</Text>
              </View>
              <ChevronRight size={17} color={colors.text.muted} />
            </Pressable>

            <Pressable
              onPress={() => {
                setCreateMenuOpen(false);
                if (hostableSpace) {
                  void handleEnterSpace(hostableSpace);
                } else {
                  router.push('/party/create');
                }
              }}
              style={styles.modalOption}
            >
              <View style={styles.optionIcon}>
                <Mic size={18} color={brandColors.primary} />
              </View>
              <View style={styles.optionCopy}>
                <Text style={styles.optionTitle}>Start Voice Sessions</Text>
                <Text style={styles.optionDesc}>
                  {hostableSpace
                    ? `Go live inside "${hostableSpace.name}"`
                    : 'Launch a new live voice room'}
                </Text>
              </View>
              <ChevronRight size={17} color={colors.text.muted} />
            </Pressable>

            <Pressable
              onPress={() => {
                setCreateMenuOpen(false);
                router.push({ pathname: '/games', params: { create: '1' } });
              }}
              style={styles.modalOption}
            >
              <View style={styles.optionIcon}>
                <Gamepad2 size={18} color={brandColors.primary} />
              </View>
              <View style={styles.optionCopy}>
                <Text style={styles.optionTitle}>Create Game Session</Text>
                <Text style={styles.optionDesc}>Ludo, Carrom, Dominoes, Snakes & Truth or Dare</Text>
              </View>
              <ChevronRight size={17} color={colors.text.muted} />
            </Pressable>

            <Pressable
              onPress={() => {
                setCreateMenuOpen(false);
                router.push({ pathname: '/family', params: { create: '1' } });
              }}
              style={styles.modalOption}
            >
              <View style={styles.optionIcon}>
                <Users size={18} color={brandColors.primary} />
              </View>
              <View style={styles.optionCopy}>
                <Text style={styles.optionTitle}>Create Family</Text>
                <Text style={styles.optionDesc}>Build a permanent inner-circle squad</Text>
              </View>
              <ChevronRight size={17} color={colors.text.muted} />
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[2],
    paddingBottom: spacing[1],
    gap: spacing[2],
  },
  headerLeft: {
    flex: 1,
    gap: 2,
  },
  headerTitle: {
    ...typography.h1,
    color: colors.text.primary,
  },
  headerSub: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  createPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  createPillText: {
    ...typography.label,
    color: '#FFFFFF',
  },
  sectionSwitchRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: spacing[2],
    paddingTop: 4,
    paddingBottom: 8,
  },
  sectionTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  sectionTabActive: {
    backgroundColor: brandColors.primary,
    borderColor: brandColors.primary,
  },
  sectionTabText: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: colors.text.secondary,
  },
  sectionTabTextActive: {
    color: '#FFFFFF',
  },
  inviteDotBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  inviteDotBadgeText: {
    color: '#1A1116',
    fontSize: 10,
    fontWeight: fontWeights.extrabold,
  },
  searchBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
    paddingHorizontal: spacing[2],
    paddingBottom: spacing[1],
  },
  searchInputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.bg.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border.default,
    paddingHorizontal: 12,
    height: 44,
  },
  searchInput: {
    flex: 1,
    color: colors.text.primary,
    fontSize: 14,
  },
  directoryLinkBtn: {
    paddingHorizontal: 12,
    height: 44,
    borderRadius: radii.md,
    backgroundColor: brandColors.secondaryBg,
    borderWidth: 1,
    borderColor: brandColors.secondaryBorder,
    justifyContent: 'center',
  },
  directoryLinkText: {
    color: brandColors.secondaryText,
    fontSize: 12,
    fontWeight: fontWeights.bold,
  },
  filterGroup: {
    gap: 8,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  filterScroll: {
    paddingHorizontal: spacing[2],
    gap: 8,
  },
  feedPill: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: radii.full,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  feedPillActive: {
    backgroundColor: brandColors.primary,
    borderColor: brandColors.primary,
  },
  liveFilterActive: {
    backgroundColor: brandColors.secondaryBg,
    borderColor: brandColors.secondaryBorder,
  },
  feedPillText: {
    fontSize: 12,
    fontWeight: fontWeights.bold,
    color: colors.text.secondary,
  },
  feedPillTextActive: {
    color: '#FFFFFF',
  },
  liveFilterText: {
    color: brandColors.secondaryText,
  },
  catScroll: {
    paddingHorizontal: spacing[2],
    gap: 6,
  },
  catChip: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: radii.full,
    backgroundColor: colors.bg.subtle,
  },
  catChipActive: {
    backgroundColor: brandColors.secondary,
  },
  catChipText: {
    fontSize: 11,
    fontWeight: fontWeights.semibold,
    color: colors.text.secondary,
  },
  catChipTextActive: {
    color: '#FFFFFF',
  },
  errorBanner: {
    marginHorizontal: spacing[2],
    marginBottom: 8,
    padding: 10,
    borderRadius: radii.md,
    backgroundColor: colors.status.dangerBg,
  },
  errorBannerText: {
    color: colors.status.danger,
    fontSize: 12,
    fontWeight: fontWeights.semibold,
  },
  listContent: {
    padding: spacing[2],
    gap: 12,
  },
  mySpacesStripWrap: {
    gap: 8,
    marginBottom: 4,
  },
  stripHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  stripTitle: {
    fontSize: 15,
    fontWeight: fontWeights.extrabold,
    color: colors.text.primary,
  },
  stripLink: {
    fontSize: 12,
    fontWeight: fontWeights.bold,
    color: brandColors.primary,
  },
  mySpacesScroll: {
    gap: 8,
  },
  miniSpaceChip: {
    width: 150,
    backgroundColor: colors.bg.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: 11,
    gap: 4,
  },
  miniSpaceName: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  miniSpaceRole: {
    fontSize: 10,
    fontWeight: fontWeights.extrabold,
    color: brandColors.primary,
  },
  spaceCard: {
    backgroundColor: colors.bg.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    overflow: 'hidden',
    ...shadows.card,
  },
  spaceVisualBar: {
    height: 46,
    position: 'relative',
    justifyContent: 'center',
  },
  spaceVisualInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 13,
  },
  liveTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radii.full,
    backgroundColor: brandColors.primary,
  },
  liveTagText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: fontWeights.extrabold,
  },
  permTag: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radii.full,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  permTagText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: fontWeights.bold,
  },
  visPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.full,
    backgroundColor: 'rgba(15, 7, 13, 0.55)',
  },
  visPillText: {
    color: '#FFF9FB',
    fontSize: 10,
    fontWeight: fontWeights.semibold,
  },
  spaceCardBody: {
    padding: 13,
    gap: 10,
  },
  spaceTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  spaceMetaCol: {
    flex: 1,
    gap: 2,
  },
  spaceName: {
    fontSize: 16,
    fontWeight: fontWeights.extrabold,
    color: colors.text.primary,
  },
  spaceMetaText: {
    fontSize: 12,
    color: colors.text.secondary,
  },
  spaceDesc: {
    fontSize: 13,
    color: colors.text.secondary,
    lineHeight: 18,
  },
  spaceFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  ghostAction: {
    flex: 1,
    height: 38,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostActionText: {
    fontSize: 12,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  primaryAction: {
    flex: 1,
    height: 38,
    borderRadius: 12,
    backgroundColor: brandColors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
  },
  primaryActionText: {
    fontSize: 12,
    fontWeight: fontWeights.extrabold,
    color: '#FFFFFF',
  },
  secondaryAction: {
    flex: 1,
    height: 38,
    borderRadius: 12,
    backgroundColor: brandColors.secondaryBg,
    borderWidth: 1,
    borderColor: brandColors.secondaryBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  secondaryActionText: {
    fontSize: 12,
    fontWeight: fontWeights.bold,
    color: brandColors.secondaryText,
  },
  gamesTabHeader: {
    gap: 12,
    marginBottom: 4,
  },
  invitesBox: {
    backgroundColor: '#FFF1F5',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: brandColors.secondaryBorder,
    padding: 12,
    gap: 8,
  },
  invitesTitle: {
    fontSize: 13,
    fontWeight: fontWeights.extrabold,
    color: brandColors.secondaryText,
  },
  inviteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  inviteText: {
    fontSize: 12,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  acceptSmallBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: brandColors.primary,
  },
  acceptSmallText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: fontWeights.extrabold,
  },
  declineSmallBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  declineSmallText: {
    color: colors.text.secondary,
    fontSize: 11,
    fontWeight: fontWeights.bold,
  },
  catalogScroll: {
    gap: 10,
  },
  gamePickCard: {
    width: 140,
    backgroundColor: colors.bg.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: 12,
    gap: 6,
    ...shadows.card,
  },
  gamePickIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gamePickTitle: {
    fontSize: 13,
    fontWeight: fontWeights.extrabold,
    color: colors.text.primary,
  },
  gamePickMeta: {
    fontSize: 11,
    fontWeight: fontWeights.semibold,
    color: brandColors.primary,
  },
  gameSessionCard: {
    backgroundColor: colors.bg.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: 14,
    gap: 8,
    ...shadows.card,
  },
  gameSessionTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  gameSessionBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.full,
    backgroundColor: brandColors.secondary,
  },
  gameSessionBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: fontWeights.extrabold,
  },
  gameStatusChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.full,
    backgroundColor: colors.status.successBg,
  },
  gameStatusText: {
    color: colors.status.success,
    fontSize: 10,
    fontWeight: fontWeights.extrabold,
  },
  gameSessionTitle: {
    fontSize: 16,
    fontWeight: fontWeights.extrabold,
    color: colors.text.primary,
  },
  gameSessionMeta: {
    fontSize: 12,
    color: colors.text.secondary,
  },
  gameFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 2,
  },
  avatarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  footerLoader: {
    paddingVertical: 16,
    alignItems: 'center',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(18, 8, 15, 0.56)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: colors.bg.surface,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    padding: 20,
    gap: 10,
  },
  modalHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  modalTitle: {
    fontSize: 19,
    fontWeight: fontWeights.extrabold,
    color: colors.text.primary,
  },
  modalSub: {
    fontSize: 12,
    color: colors.text.secondary,
  },
  modalClose: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.bg.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 16,
    backgroundColor: colors.bg.canvas,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  optionIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: brandColors.secondaryBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionCopy: {
    flex: 1,
    gap: 1,
  },
  optionTitle: {
    fontSize: 14,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  optionDesc: {
    fontSize: 11,
    color: colors.text.secondary,
  },
  btnPressed: {
    opacity: 0.85,
  },
});
