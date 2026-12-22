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
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Globe, Lock, Plus, Radio, Search, Users, X } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AudioWaveform } from '@/components/foundation/AudioWaveform';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { AvatarWithPresence, StateView } from '@/components/tweo';
import { useSession } from '@/context/session';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { api, getErrorMessage } from '@/services/api';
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
import { SPACE_CATEGORIES, type SpaceCategory, type SpaceSummary } from '@/types/api';
import GradientBackground from '@/components/tweo/GradientBackground';

type PartyFeedFilter = 'trending' | 'recommended' | 'spaces' | 'mine';

export default function PartyTabScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { activeRoom } = useSession();

  const [feed, setFeed] = useState<PartyFeedFilter>('trending');
  const [category, setCategory] = useState<SpaceCategory | 'all'>('all');
  const [searchInput, setSearchInput] = useState('');
  const [liveOnly, setLiveOnly] = useState(false);
  const [joiningSpaceId, setJoiningSpaceId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const debouncedQuery = useDebouncedValue(searchInput.trim(), 280);

  const spacesQuery = useInfiniteQuery({
    queryKey: ['spaces', 'party-tab', feed, category, debouncedQuery, liveOnly],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      if (feed === 'mine') {
        return api.listMySpaces({ cursor: pageParam, limit: 15 });
      }
      return api.listDiscoverySpaces({
        feed,
        category,
        q: debouncedQuery || undefined,
        hasActiveSession: liveOnly || undefined,
        cursor: pageParam,
        limit: 15,
      });
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const featuredLiveQuery = useQuery({
    queryKey: ['spaces', 'popular-live-top'],
    queryFn: () =>
      api.listDiscoverySpaces({
        feed: 'trending',
        hasActiveSession: true,
        limit: 6,
      }),
    staleTime: 20_000,
  });

  const joinSpaceMutation = useMutation({
    mutationFn: (space: SpaceSummary) => {
      setJoiningSpaceId(space.id);
      return api.joinSpace(space.id);
    },
    onSuccess: (res) => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['spaces'] });
      router.push({ pathname: '/party/[spaceId]', params: { spaceId: res.space.id } });
    },
    onError: (err) => {
      setActionError(getErrorMessage(err));
    },
    onSettled: () => {
      setJoiningSpaceId(null);
    },
  });

  const spaces = useMemo(() => {
    const pages = spacesQuery.data?.pages ?? [];
    const seen = new Set<string>();
    const merged: SpaceSummary[] = [];
    for (const page of pages) {
      for (const s of page.spaces) {
        if (!seen.has(s.id)) {
          seen.add(s.id);
          merged.push(s);
        }
      }
    }
    return merged;
  }, [spacesQuery.data]);

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([spacesQuery.refetch(), featuredLiveQuery.refetch()]);
    } finally {
      setIsRefreshing(false);
    }
  }, [featuredLiveQuery, spacesQuery]);

  const renderSpaceCard = ({ item }: { item: SpaceSummary }) => {
    const isPrivate = item.visibility !== 'PUBLIC';
    const isMember = Boolean(item.myRole);
    const isBusy = joiningSpaceId === item.id;

    return (
      <Pressable
        onPress={() => router.push({ pathname: '/party/[spaceId]', params: { spaceId: item.id } })}
        accessibilityRole="button"
        style={({ pressed }) => [styles.spaceCard, pressed && styles.cardPressed]}
      >
        <View style={styles.spaceTopRow}>
          <AvatarWithPresence
            name={item.owner.displayName || item.owner.username || item.name}
            avatarId={item.owner.avatarId}
            size={48}
            online={item.hasActiveSession}
            ringColor={item.hasActiveSession ? colors.status.live : brandColors.secondaryBorder}
          />
          <View style={styles.spaceTitleCol}>
            <View style={styles.badgeRow}>
              {item.hasActiveSession ? (
                <View style={styles.liveTag}>
                  <AudioWaveform
                    active
                    barCount={3}
                    height={10}
                    barWidth={2}
                    gap={1.5}
                    activeColor="#FFFFFF"
                  />
                  <Text style={styles.liveTagText}>LIVE AUDIO</Text>
                </View>
              ) : (
                <View style={styles.permTag}>
                  <Text style={styles.permTagText}>SPACE</Text>
                </View>
              )}

              <View style={styles.visTag}>
                {isPrivate ? (
                  <Lock size={11} color={brandColors.secondaryText} />
                ) : (
                  <Globe size={11} color={brandColors.secondaryText} />
                )}
                <Text style={styles.visTagText}>{isPrivate ? 'Private' : 'Public'}</Text>
              </View>

              <Text style={styles.catLabel}>#{item.category}</Text>
            </View>

            <Text style={styles.spaceName} numberOfLines={1}>
              {item.name}
            </Text>
            <Text style={styles.spaceMetaText} numberOfLines={1}>
              Host @{item.owner.username || item.owner.displayName} · {item.memberCount} members
              {item.hasActiveSession
                ? ` · ${item.activeSessionParticipantCount} listening`
                : ''}
            </Text>
          </View>
        </View>

        {item.description ? (
          <Text style={styles.spaceDesc} numberOfLines={2}>
            {item.description}
          </Text>
        ) : null}

        <View style={styles.spaceFooter}>
          <Pressable
            onPress={(e) => {
              e.stopPropagation();
              router.push({ pathname: '/party/[spaceId]', params: { spaceId: item.id } });
            }}
            style={({ pressed }) => [styles.ghostAction, pressed && styles.btnPressed]}
          >
            <Text style={styles.ghostActionText}>View Space</Text>
          </Pressable>

          {item.hasActiveSession && item.activeSessionId ? (
            <Pressable
              onPress={(e) => {
                e.stopPropagation();
                router.push({
                  pathname: '/room/preview',
                  params: { sessionId: item.activeSessionId!, spaceId: item.id },
                });
              }}
              style={({ pressed }) => [styles.primaryAction, pressed && styles.btnPressed]}
            >
              <Radio size={14} color="#FFFFFF" />
              <Text style={styles.primaryActionText}>Join Voice</Text>
            </Pressable>
          ) : !isMember && !isPrivate ? (
            <Pressable
              disabled={isBusy}
              onPress={(e) => {
                e.stopPropagation();
                joinSpaceMutation.mutate(item);
              }}
              style={({ pressed }) => [styles.secondaryAction, pressed && styles.btnPressed]}
            >
              {isBusy ? (
                <ActivityIndicator size="small" color={brandColors.secondaryText} />
              ) : (
                <Text style={styles.secondaryActionText}>Join Space</Text>
              )}
            </Pressable>
          ) : (
            <Pressable
              onPress={(e) => {
                e.stopPropagation();
                router.push({ pathname: '/party/[spaceId]', params: { spaceId: item.id } });
              }}
              style={({ pressed }) => [styles.secondaryAction, pressed && styles.btnPressed]}
            >
              <Users size={13} color={brandColors.secondaryText} />
              <Text style={styles.secondaryActionText}>{item.myRole ?? 'Member'}</Text>
            </Pressable>
          )}
        </View>
      </Pressable>
    );
  };

  const bottomPadding = activeRoom
    ? layoutTokens.mobile.tabScrollWithMiniBarClearance
    : layoutTokens.mobile.tabScrollBottomClearance;

  return (
    <GradientBackground
      style={{ flex: 1 }}>
      <StatusBar style="dark" />

      <View style={[styles.header, { paddingTop: Math.max(insets.top, spacing[1]) + 6 }]}>
        <View style={styles.headerLeft}>
          <Text style={styles.headerTitle}>Party Spaces</Text>
          <Text style={styles.headerSub}>Permanent social audio clubs & live stages</Text>
        </View>
        <Pressable
          onPress={() => router.push('/party/create')}
          accessibilityRole="button"
          accessibilityLabel="Create Party Space"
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

      <View style={styles.searchBarRow}>
        <View style={styles.searchInputWrap}>
          <Search size={17} color={colors.text.muted} />
          <TextInput
            value={searchInput}
            onChangeText={setSearchInput}
            placeholder="Search permanent Party Spaces..."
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
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterScroll}>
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
            <Text style={[styles.feedPillText, liveOnly && styles.liveFilterText]}>Live Only</Text>
          </Pressable>
        </ScrollView>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.catScroll}>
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

      {actionError ? (
        <Pressable onPress={() => setActionError(null)} style={styles.errorBanner}>
          <Text style={styles.errorBannerText}>{actionError}</Text>
        </Pressable>
      ) : null}

      <FlatList
        data={spaces}
        keyExtractor={(item) => item.id}
        renderItem={renderSpaceCard}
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
              title={feed === 'mine' ? 'You have not joined any Spaces' : 'No Party Spaces found'}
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
    </GradientBackground>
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
  searchBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1],
  },
  searchInputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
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
  directoryLinkBtn: {
    height: 44,
    paddingHorizontal: 12,
    borderRadius: radii.md,
    backgroundColor: brandColors.secondaryBg,
    borderWidth: 1,
    borderColor: brandColors.secondaryBorder,
    justifyContent: 'center',
  },
  directoryLinkText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: brandColors.secondaryText,
  },
  filterGroup: {
    gap: 6,
    paddingBottom: spacing[1],
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  filterScroll: {
    paddingHorizontal: spacing[2],
    gap: 8,
  },
  feedPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: radii.lg,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  feedPillActive: {
    backgroundColor: brandColors.primary,
    borderColor: brandColors.primary,
  },
  feedPillText: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.text.secondary,
  },
  feedPillTextActive: {
    color: '#FFFFFF',
  },
  liveFilterActive: {
    backgroundColor: colors.status.live,
    borderColor: colors.status.live,
  },
  liveFilterText: {
    color: '#FFFFFF',
  },
  catScroll: {
    paddingHorizontal: spacing[2],
    gap: 6,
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
  errorBanner: {
    margin: spacing[2],
    marginBottom: 0,
    padding: spacing.compact,
    backgroundColor: colors.status.dangerBg,
    borderRadius: radii.sm,
  },
  errorBannerText: {
    ...typography.caption,
    color: colors.status.danger,
  },
  listContent: {
    padding: spacing[2],
    gap: spacing.compact,
  },
  spaceCard: {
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
    opacity: 0.84,
  },
  spaceTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  spaceTitleCol: {
    flex: 1,
    gap: 3,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  liveTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.status.live,
    borderRadius: radii.sm,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  liveTagText: {
    ...typography.micro,
    color: '#FFFFFF',
  },
  permTag: {
    backgroundColor: brandColors.secondaryBg,
    borderRadius: radii.sm,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  permTagText: {
    ...typography.micro,
    color: brandColors.secondaryText,
  },
  visTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: colors.bg.subtle,
    borderRadius: radii.sm,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  visTagText: {
    ...typography.micro,
    color: colors.text.secondary,
  },
  catLabel: {
    ...typography.micro,
    color: colors.text.muted,
  },
  spaceName: {
    ...typography.h3,
    color: colors.text.primary,
  },
  spaceMetaText: {
    ...typography.caption,
    color: colors.text.secondary,
    ...tabularNums,
  },
  spaceDesc: {
    ...typography.body,
    color: colors.text.secondary,
  },
  spaceFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: spacing[1],
  },
  ghostAction: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  ghostActionText: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  secondaryAction: {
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
  secondaryActionText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: brandColors.secondaryText,
  },
  primaryAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 15,
    paddingVertical: 8,
    borderRadius: radii.md,
    backgroundColor: brandColors.primary,
  },
  primaryActionText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: '#FFFFFF',
  },
  footerLoader: {
    paddingVertical: spacing[2],
    alignItems: 'center',
  },
});
