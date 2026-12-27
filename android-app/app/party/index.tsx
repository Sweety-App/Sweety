import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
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
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Globe, Lock, Plus, Radio, Search, Users, X } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AudioWaveform } from '@/components/foundation/AudioWaveform';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { AvatarWithPresence, StateView } from '@/components/tweo';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
import { openSpaceVoiceSession } from '@/services/directJoin';
import {
  brandColors,
  colors,
  fontWeights,
  gradients,
  iconTokens,
  radii,
  shadows,
  spacing,
  tabularNums,
  typography,
} from '@/theme';
import { SPACE_CATEGORIES, type SpaceCategory, type SpaceSummary } from '@/types/api';

type FeedKind = 'recommended' | 'trending' | 'popular_live' | 'all';

export default function PartyDirectoryScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { setActiveRoom } = useSession();

  const [feed, setFeed] = useState<FeedKind>('recommended');
  const [category, setCategory] = useState<SpaceCategory | 'all'>('all');
  const [queryText, setQueryText] = useState('');
  const [joiningId, setJoiningId] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const debouncedQuery = useDebouncedValue(queryText.trim(), 280);

  const spacesQuery = useInfiniteQuery({
    queryKey: ['spaces', 'directory', feed, category, debouncedQuery],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.listDiscoverySpaces({
        feed:
          feed === 'recommended'
            ? 'recommended'
            : feed === 'trending' || feed === 'popular_live'
              ? 'trending'
              : 'spaces',
        category,
        q: debouncedQuery || undefined,
        hasActiveSession: feed === 'popular_live' ? true : undefined,
        cursor: pageParam,
        limit: 15,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const handleOpenSpace = async (space: SpaceSummary, requireSpaceMembershipFirst = false) => {
    setErrorText(null);
    await openSpaceVoiceSession({
      spaceId: space.id,
      space,
      title: space.name,
      requireSpaceMembershipFirst,
      router,
      queryClient,
      setActiveRoom,
      onBusyChange: (busy) =>
        setJoiningId((curr) => (busy ? space.id : curr === space.id ? null : curr)),
      onError: (msg) => setErrorText(msg),
    });
  };

  const spaces = useMemo(() => {
    const pages = spacesQuery.data?.pages ?? [];
    const seen = new Set<string>();
    const out: SpaceSummary[] = [];
    for (const p of pages) {
      for (const s of p.spaces) {
        if (!seen.has(s.id)) {
          seen.add(s.id);
          out.push(s);
        }
      }
    }
    return out;
  }, [spacesQuery.data]);

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await spacesQuery.refetch();
    } finally {
      setIsRefreshing(false);
    }
  }, [spacesQuery]);

  const renderSpaceCard = ({ item }: { item: SpaceSummary }) => {
    const isPrivate = item.visibility !== 'PUBLIC';
    const isBusy = joiningId === item.id;
    return (
      <Pressable
        disabled={joiningId === item.id}
        onPress={() => void handleOpenSpace(item)}
        accessibilityRole="button"
        style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
      >
        <View style={styles.cardTop}>
          <AvatarWithPresence
            name={item.owner.displayName || item.owner.username || item.name}
            avatarId={item.owner.avatarId}
            size={48}
            online={item.hasActiveSession}
            ringColor={item.hasActiveSession ? colors.status.live : brandColors.secondaryBorder}
          />
          <View style={styles.cardInfo}>
            <View style={styles.badges}>
              {item.hasActiveSession ? (
                <View style={styles.livePill}>
                  <AudioWaveform
                    active
                    barCount={3}
                    height={10}
                    barWidth={2}
                    gap={1.5}
                    activeColor="#FFFFFF"
                  />
                  <Text style={styles.liveText}>
                    LIVE · {item.activeSessionParticipantCount}
                  </Text>
                </View>
              ) : (
                <View style={styles.spacePill}>
                  <Text style={styles.spacePillText}>PERMANENT</Text>
                </View>
              )}
              <View style={styles.visPill}>
                {isPrivate ? (
                  <Lock size={11} color={brandColors.secondaryText} />
                ) : (
                  <Globe size={11} color={brandColors.secondaryText} />
                )}
                <Text style={styles.visPillText}>{isPrivate ? 'Private' : 'Public'}</Text>
              </View>
              <Text style={styles.catTag}>#{item.category}</Text>
            </View>
            <Text style={styles.cardTitle} numberOfLines={1}>
              {item.name}
            </Text>
            <Text style={styles.cardOwner} numberOfLines={1}>
              By @{item.owner.username || item.owner.displayName} · {item.memberCount} members
            </Text>
          </View>
        </View>

        {item.description ? (
          <Text style={styles.cardDesc} numberOfLines={2}>
            {item.description}
          </Text>
        ) : null}

        <View style={styles.cardActions}>
          {item.hasActiveSession && item.activeSessionId ? (
            <Pressable
              disabled={isBusy}
              onPress={(e) => {
                e.stopPropagation();
                void handleOpenSpace(item);
              }}
              style={({ pressed }) => [styles.primaryBtn, pressed && styles.btnPressed, isBusy && { opacity: 0.72 }]}
            >
              {isBusy ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Radio size={14} color="#FFFFFF" />
              )}
              <Text style={styles.primaryBtnText}>{isBusy ? 'Entering...' : 'Join Live'}</Text>
            </Pressable>
          ) : !item.myRole && !isPrivate ? (
            <Pressable
              disabled={isBusy}
              onPress={(e) => {
                e.stopPropagation();
                void handleOpenSpace(item, true);
              }}
              style={({ pressed }) => [styles.secondaryBtn, pressed && styles.btnPressed, isBusy && { opacity: 0.72 }]}
            >
              {isBusy ? (
                <ActivityIndicator size="small" color={brandColors.secondaryText} />
              ) : (
                <>
                  <Users size={13} color={brandColors.secondaryText} />
                  <Text style={styles.secondaryBtnText}>Join & Enter</Text>
                </>
              )}
            </Pressable>
          ) : (
            <Pressable
              disabled={isBusy}
              onPress={(e) => {
                e.stopPropagation();
                void handleOpenSpace(item);
              }}
              style={({ pressed }) => [styles.ghostBtn, pressed && styles.btnPressed, isBusy && { opacity: 0.72 }]}
            >
              {isBusy ? (
                <ActivityIndicator size="small" color={colors.text.primary} />
              ) : (
                <Text style={styles.ghostBtnText}>Enter Voice</Text>
              )}
            </Pressable>
          )}
        </View>
      </Pressable>
    );
  };

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <View style={[styles.header, { paddingTop: Math.max(insets.top, spacing[1]) + 6 }]}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/party'))}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={styles.backBtn}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
        </Pressable>
        <View style={styles.headerText}>
          <Text style={styles.headerTitle}>Discover Party Spaces</Text>
          <Text style={styles.headerSub}>Recommended, Trending & Live Communities</Text>
        </View>
        <Pressable onPress={() => router.push('/party/create')}>
          <SoftGradientSurface
            colors={gradients.heroBerry.colors}
            start={gradients.heroBerry.start}
            end={gradients.heroBerry.end}
            borderRadius={radii.md}
            style={styles.createBtnGrad}
          >
            <Plus size={16} color="#FFFFFF" strokeWidth={2.5} />
          </SoftGradientSurface>
        </Pressable>
      </View>

      <View style={styles.searchWrap}>
        <Search size={17} color={colors.text.muted} />
        <TextInput
          value={queryText}
          onChangeText={setQueryText}
          placeholder="Search Space names, topics or languages..."
          placeholderTextColor={colors.text.muted}
          style={styles.searchInput}
        />
        {queryText ? (
          <Pressable onPress={() => setQueryText('')}>
            <X size={16} color={colors.text.muted} />
          </Pressable>
        ) : null}
      </View>

      <View style={styles.filtersBlock}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.scrollRow}>
          {(
            [
              { key: 'recommended', label: 'Recommended' },
              { key: 'trending', label: 'Trending' },
              { key: 'popular_live', label: 'Popular Live' },
              { key: 'all', label: 'All Spaces' },
            ] as const
          ).map((f) => {
            const active = feed === f.key;
            return (
              <Pressable
                key={f.key}
                onPress={() => setFeed(f.key)}
                style={[styles.filterPill, active && styles.filterPillActive]}
              >
                <Text style={[styles.filterPillText, active && styles.filterPillTextActive]}>
                  {f.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.scrollRow}>
          {(['all', ...SPACE_CATEGORIES] as const).map((cat) => {
            const active = category === cat;
            return (
              <Pressable
                key={cat}
                onPress={() => setCategory(cat)}
                style={[styles.catChip, active && styles.catChipActive]}
              >
                <Text style={[styles.catChipText, active && styles.catChipTextActive]}>
                  {cat === 'all' ? 'All' : `#${cat}`}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {errorText ? (
        <Pressable onPress={() => setErrorText(null)} style={styles.errorBox}>
          <Text style={styles.errorText}>{errorText}</Text>
        </Pressable>
      ) : null}

      <FlatList
        data={spaces}
        keyExtractor={(item) => item.id}
        renderItem={renderSpaceCard}
        contentContainerStyle={styles.listContent}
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
              title="Unable to load directory"
              body={getErrorMessage(spacesQuery.error)}
              actionLabel="Retry"
              onAction={() => void spacesQuery.refetch()}
            />
          ) : (
            <StateView
              kind="empty"
              title="No matching Spaces"
              body="Create a permanent Space for this topic."
              actionLabel="Create Space"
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
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    paddingHorizontal: spacing[2],
    paddingBottom: spacing[1],
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerText: {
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
  createBtnGrad: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: spacing[2],
    marginBottom: spacing[1],
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    height: 44,
  },
  searchInput: {
    flex: 1,
    ...typography.body,
    color: colors.text.primary,
  },
  filtersBlock: {
    gap: 6,
    paddingBottom: spacing[1],
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  scrollRow: {
    paddingHorizontal: spacing[2],
    gap: 8,
  },
  filterPill: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: radii.lg,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  filterPillActive: {
    backgroundColor: brandColors.primary,
    borderColor: brandColors.primary,
  },
  filterPillText: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.text.secondary,
  },
  filterPillTextActive: {
    color: '#FFFFFF',
  },
  catChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.sm,
    backgroundColor: colors.bg.subtle,
  },
  catChipActive: {
    backgroundColor: brandColors.secondaryBg,
    borderWidth: 1,
    borderColor: brandColors.secondaryBorder,
  },
  catChipText: {
    ...typography.micro,
    color: colors.text.secondary,
  },
  catChipTextActive: {
    color: brandColors.secondaryText,
  },
  errorBox: {
    margin: spacing[2],
    marginBottom: 0,
    backgroundColor: colors.status.dangerBg,
    padding: spacing.compact,
    borderRadius: radii.sm,
  },
  errorText: {
    ...typography.caption,
    color: colors.status.danger,
  },
  listContent: {
    padding: spacing[2],
    gap: spacing.compact,
    paddingBottom: spacing[4],
  },
  card: {
    backgroundColor: colors.bg.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: spacing[2],
    gap: spacing.compact,
    shadowColor: shadows.card.shadowColor,
    shadowOffset: shadows.card.shadowOffset,
    shadowOpacity: shadows.card.shadowOpacity,
    shadowRadius: shadows.card.shadowRadius,
    elevation: shadows.card.androidElevation,
  },
  cardPressed: {
    borderColor: brandColors.primary,
    opacity: 0.94,
  },
  btnPressed: {
    opacity: 0.85,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  cardInfo: {
    flex: 1,
    gap: 3,
  },
  badges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.status.live,
    borderRadius: radii.sm,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  liveText: {
    ...typography.micro,
    color: '#FFFFFF',
    ...tabularNums,
  },
  spacePill: {
    backgroundColor: brandColors.secondaryBg,
    borderRadius: radii.sm,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  spacePillText: {
    ...typography.micro,
    color: brandColors.secondaryText,
  },
  visPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: colors.bg.subtle,
    borderRadius: radii.sm,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  visPillText: {
    ...typography.micro,
    color: colors.text.secondary,
  },
  catTag: {
    ...typography.micro,
    color: colors.text.muted,
  },
  cardTitle: {
    ...typography.h3,
    color: colors.text.primary,
  },
  cardOwner: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  cardDesc: {
    ...typography.body,
    color: colors.text.secondary,
  },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: spacing[1],
  },
  ghostBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  ghostBtnText: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radii.md,
    backgroundColor: brandColors.secondaryBg,
    borderWidth: 1,
    borderColor: brandColors.secondaryBorder,
  },
  secondaryBtnText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: brandColors.secondaryText,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 15,
    paddingVertical: 8,
    borderRadius: radii.md,
    backgroundColor: brandColors.primary,
  },
  primaryBtnText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: '#FFFFFF',
  },
  footerLoader: {
    paddingVertical: spacing[2],
    alignItems: 'center',
  },
});
