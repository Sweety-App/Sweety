import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StatusBar as NativeStatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  Check,
  ChevronRight,
  Headphones,
  Mic,
  Plus,
  Radio,
  Search,
  Sparkles,
  UserPlus,
  Users,
  X,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AudioWaveform } from '@/components/foundation/AudioWaveform';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { AvatarWithPresence, CoinBalancePill, StateView } from '@/components/tweo';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
import { gradients } from '@/theme';
import type {
  DiscoveryPeopleTab,
  DiscoveryPersonItem,
  FamilySummary,
  SpaceSummary,
} from '@/types/api';
import GradientBackground from '@/components/tweo/GradientBackground';

/**
 * Discover home — dark voice-stage redesign.
 * Data fetching, mutations, navigation and room actions are intentionally
 * preserved; this file changes the presentation layer only.
 */

type DiscoverTabKey = 'for_you' | 'online' | 'following' | 'new' | 'family';

const C = {
  canvas: '#140B12',
  surface: '#22131E',
  chip: '#2E1A29',
  text: '#FFF9FB',
  secondary: '#C9B6C3',
  muted: '#8F7A89',
  border: '#3A2334',
  rose: '#D93878',
  roseDeep: '#B80D48',
  online: '#70DDB0',
  danger: '#FF879D',
};

const DISCOVER_TABS: ReadonlyArray<{ key: DiscoverTabKey; label: string }> = [
  { key: 'for_you', label: 'For You' },
  { key: 'online', label: 'Online' },
  { key: 'following', label: 'Following' },
  { key: 'new', label: 'New' },
  { key: 'family', label: 'Family' },
];

export default function DiscoverHomeScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { user, activeRoom } = useSession();

  const [selectedTab, setSelectedTab] = useState<DiscoverTabKey>('for_you');
  const [followingBusyId, setFollowingBusyId] = useState<string | null>(null);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const notificationsQuery = useQuery({
    queryKey: ['notifications'],
    queryFn: api.listNotifications,
    staleTime: 20_000,
  });

  const liveSpacesQuery = useQuery({
    queryKey: ['spaces', 'discover', 'live-strip'],
    queryFn: () => api.listDiscoverySpaces({ feed: 'trending', hasActiveSession: true, limit: 10 }),
    staleTime: 20_000,
  });

  const peopleQuery = useInfiniteQuery({
    queryKey: ['discovery', 'people', selectedTab],
    enabled: selectedTab !== 'family',
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api.listDiscoveryPeople({
      tab: selectedTab as DiscoveryPeopleTab,
      cursor: pageParam,
      limit: 15,
    }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const familyQuery = useInfiniteQuery({
    queryKey: ['families', 'discover'],
    enabled: selectedTab === 'family',
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api.listFamilies({ cursor: pageParam, limit: 15 }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const mySpacesQuery = useQuery({
    queryKey: ['spaces', 'mine'],
    queryFn: () => api.listMySpaces({ limit: 20 }),
    enabled: createMenuOpen,
    staleTime: 20_000,
  });

  const followMutation = useMutation({
    mutationFn: async (person: DiscoveryPersonItem) => {
      setFollowingBusyId(person.id);
      if (person.relationship === 'incoming_pending' && person.friendRequestId) {
        await api.acceptFriendRequest(person.friendRequestId);
        return { action: 'accepted' as const };
      }
      await api.sendFriendRequest(person.id);
      return { action: 'requested' as const };
    },
    onSuccess: () => {
      setFeedbackError(null);
      void queryClient.invalidateQueries({ queryKey: ['discovery', 'people'] });
      void queryClient.invalidateQueries({ queryKey: ['friends'] });
    },
    onError: (err) => setFeedbackError(getErrorMessage(err)),
    onSettled: () => setFollowingBusyId(null),
  });

  const startSessionMutation = useMutation({
    mutationFn: async (space: SpaceSummary) => {
      if (space.activeSessionId) return { sessionId: space.activeSessionId, spaceId: space.id };
      const res = await api.startSpaceSession(space.id, { title: space.name });
      return { sessionId: res.session.id, spaceId: res.session.spaceId };
    },
    onSuccess: ({ sessionId, spaceId }) => {
      setCreateMenuOpen(false);
      router.push({ pathname: '/room/[sessionId]', params: { sessionId, spaceId } });
    },
    onError: (err) => setFeedbackError(getErrorMessage(err)),
  });

  const peopleList = useMemo(() => {
    const seen = new Set<string>();
    const merged: DiscoveryPersonItem[] = [];
    for (const page of peopleQuery.data?.pages ?? []) {
      for (const person of page.people) {
        if (!seen.has(person.id)) {
          seen.add(person.id);
          merged.push(person);
        }
      }
    }
    return merged;
  }, [peopleQuery.data]);

  const familyList = useMemo(() => {
    const seen = new Set<string>();
    const merged: FamilySummary[] = [];
    for (const page of familyQuery.data?.pages ?? []) {
      for (const family of page.families) {
        if (!seen.has(family.id)) {
          seen.add(family.id);
          merged.push(family);
        }
      }
    }
    return merged;
  }, [familyQuery.data]);

  const unreadCount = notificationsQuery.data?.unreadCount ?? 0;
  const liveSpaces = liveSpacesQuery.data?.spaces ?? [];
  const hostableSpaces = (mySpacesQuery.data?.spaces ?? []).filter((space) =>
    space.status === 'ACTIVE' &&
    (space.myRole === 'OWNER' || space.myRole === 'ADMIN' || space.myRole === 'MODERATOR'),
  );

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([
        liveSpacesQuery.refetch(),
        selectedTab === 'family' ? familyQuery.refetch() : peopleQuery.refetch(),
      ]);
    } finally {
      setIsRefreshing(false);
    }
  }, [familyQuery, liveSpacesQuery, peopleQuery, selectedTab]);

  const openSessionPreview = useCallback((sessionId: string, spaceId?: string | null) => {
    router.push({ pathname: '/room/preview', params: { sessionId, ...(spaceId ? { spaceId } : {}) } });
  }, [router]);

  const renderPersonCard = ({ item }: { item: DiscoveryPersonItem }) => {
    const isFollowing = item.relationship === 'friends';
    const isRequested = item.relationship === 'outgoing_pending';
    const isBusy = followingBusyId === item.id;

    return (
      <Pressable
        onPress={() => router.push({ pathname: '/users/[id]', params: { id: item.id } })}
        accessibilityRole="button"
        style={({ pressed }) => [styles.personCard, pressed && styles.pressed]}
      >
        <View style={styles.personTopRow}>
          <AvatarWithPresence
            name={item.displayName || item.username}
            avatarId={item.avatarId}
            size={54}
            online={item.isOnline}
            ringColor={item.isOnline ? C.online : C.border}
          />
          <View style={styles.identityCol}>
            <View style={styles.nameRow}>
              <Text style={styles.personName} numberOfLines={1}>{item.displayName || item.username}</Text>
              {item.isOnline ? <View style={styles.onlinePill}><View style={styles.onlineDot} /><Text style={styles.onlineText}>Online</Text></View> : null}
            </View>
            <Text style={styles.username} numberOfLines={1}>@{item.username}</Text>
          </View>
          <Pressable
            disabled={isFollowing || isRequested || isBusy}
            onPress={(event) => {
              event.stopPropagation();
              followMutation.mutate(item);
            }}
            accessibilityRole="button"
            accessibilityLabel={isFollowing ? `Following ${item.displayName}` : isRequested ? 'Follow request pending' : `Follow ${item.displayName}`}
            style={({ pressed }) => [
              styles.followButton,
              isFollowing ? styles.followingButton : isRequested ? styles.requestedButton : styles.primaryButton,
              pressed && styles.pressed,
            ]}
          >
            {isBusy ? <ActivityIndicator size="small" color={C.text} /> : isFollowing ? (
              <><Check size={13} color={C.online} strokeWidth={2.5} /><Text style={styles.followingText}>Following</Text></>
            ) : isRequested ? <Text style={styles.requestedText}>Requested</Text> : (
              <><UserPlus size={13} color={C.text} strokeWidth={2.2} /><Text style={styles.followText}>{item.relationship === 'incoming_pending' ? 'Follow back' : 'Follow'}</Text></>
            )}
          </Pressable>
        </View>

        {item.bio ? <Text style={styles.bio} numberOfLines={2}>{item.bio}</Text> : null}

        <View style={styles.personFooter}>
          <View style={styles.interestsRow}>
            {(item.interests.length > 0 ? item.interests : ['social']).slice(0, 3).map((tag) => (
              <View key={tag} style={styles.interestChip}><Text style={styles.interestText}>#{tag}</Text></View>
            ))}
          </View>
          {item.activeSessionId ? (
            <Pressable
              onPress={(event) => {
                event.stopPropagation();
                openSessionPreview(item.activeSessionId!, item.activeSpaceId);
              }}
              style={({ pressed }) => [styles.livePill, pressed && styles.pressed]}
            >
              <AudioWaveform active barCount={3} height={12} barWidth={2.5} gap={2} activeColor={C.text} />
              <Text style={styles.livePillText} numberOfLines={1}>{item.activeSpaceName ? `Live · ${item.activeSpaceName}` : 'Live voice'}</Text>
            </Pressable>
          ) : null}
        </View>
      </Pressable>
    );
  };

  const renderFamilyCard = ({ item }: { item: FamilySummary }) => (
    <Pressable
      onPress={() => router.push({ pathname: '/family/[familyId]', params: { familyId: item.id } })}
      accessibilityRole="button"
      style={({ pressed }) => [styles.familyCard, pressed && styles.pressed]}
    >
      <View style={styles.personTopRow}>
        <SoftGradientSurface colors={gradients.heroBerry.colors} start={gradients.heroBerry.start} end={gradients.heroBerry.end} borderRadius={18} style={styles.familyOrb}>
          <Text style={styles.familyInitial}>{item.tag?.slice(0, 2).toUpperCase() || 'FM'}</Text>
        </SoftGradientSurface>
        <View style={styles.identityCol}>
          <View style={styles.nameRow}>
            <Text style={styles.personName} numberOfLines={1}>{item.name}</Text>
            {item.tag ? <View style={styles.familyTag}><Text style={styles.familyTagText}>{item.tag}</Text></View> : null}
          </View>
          <Text style={styles.username} numberOfLines={1}>Owner @{item.owner.username || item.owner.displayName} · {item.memberCount} members</Text>
        </View>
        {item.hasActiveSession && item.activeSessionId ? (
          <Pressable onPress={(event) => { event.stopPropagation(); openSessionPreview(item.activeSessionId!, item.spaceId); }} style={styles.livePill}>
            <Radio size={13} color={C.text} /><Text style={styles.livePillText}>Join live</Text>
          </Pressable>
        ) : <View style={styles.openFamily}><Text style={styles.openFamilyText}>Open</Text><ChevronRight size={14} color={C.secondary} /></View>}
      </View>
      {item.description ? <Text style={styles.bio}>{item.description}</Text> : null}
    </Pressable>
  );

  const bottomPadding = activeRoom ? 156 : 100;
  const listHeader = selectedTab === 'family' ? (
    <Pressable onPress={() => router.push('/family')} style={({ pressed }) => [styles.familyBanner, pressed && styles.pressed]}>
      <View style={styles.bannerIcon}><Users size={19} color={C.text} /></View>
      <View style={styles.bannerCopy}>
        <Text style={styles.bannerTitle}>Your people, your space</Text>
        <Text style={styles.bannerSubtitle}>Create a Family or discover communities.</Text>
      </View>
      <ChevronRight size={18} color={C.secondary} />
    </Pressable>
  ) : (
    <View>
      {selectedTab === 'for_you' ? (
        <View style={styles.welcomeCard}>
          <View style={styles.welcomeCopy}>
            <Text style={styles.eyebrow}>YOUR SOCIAL STAGE</Text>
            <Text style={styles.welcomeTitle}>Find your people.</Text>
            <Text style={styles.welcomeSubtitle}>Meet new voices and join conversations happening now.</Text>
            <Pressable onPress={() => router.push('/search')} style={({ pressed }) => [styles.discoverButton, pressed && styles.pressed]}>
              <Search size={14} color={C.text} /><Text style={styles.discoverButtonText}>Find friends</Text>
            </Pressable>
          </View>
          <View style={styles.welcomeOrb}><Headphones size={31} color={C.text} strokeWidth={1.7} /></View>
        </View>
      ) : null}

      {liveSpaces.length > 0 ? (
        <View style={styles.liveSection}>
          <View style={styles.sectionHeading}>
            <View><Text style={styles.sectionTitle}>Live right now</Text><Text style={styles.sectionSubtitle}>Drop into a conversation</Text></View>
            <Pressable onPress={() => router.push('/(tabs)/party')} style={styles.seeAll}><Text style={styles.seeAllText}>See all</Text><ChevronRight size={14} color={C.rose} /></Pressable>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.liveScroll}>
            {liveSpaces.map((space) => (
              <Pressable
                key={space.id}
                onPress={() => space.activeSessionId ? openSessionPreview(space.activeSessionId, space.id) : router.push({ pathname: '/party/[spaceId]', params: { spaceId: space.id } })}
                style={({ pressed }) => [styles.liveCard, pressed && styles.pressed]}
              >
                <View style={styles.liveCardTop}>
                  <View style={styles.liveNow}><View style={styles.liveDot} /><Text style={styles.liveNowText}>LIVE</Text></View>
                  <Text style={styles.liveCount}>{space.activeSessionParticipantCount} listening</Text>
                </View>
                <Text style={styles.liveCategory}>{space.category}</Text>
                <Text style={styles.liveName} numberOfLines={2}>{space.name}</Text>
                <Text style={styles.liveHost} numberOfLines={1}>Hosted by @{space.owner.username || space.owner.displayName}</Text>
                <View style={styles.joinHint}><Headphones size={12} color={C.text} /><Text style={styles.joinHintText}>Join room</Text><ChevronRight size={13} color={C.text} /></View>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}
      <View style={styles.feedSectionHeading}>
        <View><Text style={styles.sectionTitle}>{selectedTab === 'online' ? 'People online' : selectedTab === 'following' ? 'Your circle' : selectedTab === 'new' ? 'New voices' : 'Suggested for you'}</Text><Text style={styles.sectionSubtitle}>Connect with people in the Tweo community</Text></View>
      </View>
    </View>
  );

  return (
    <GradientBackground style={{ flex: 1 }}>

      <NativeStatusBar barStyle="light-content" />

      <View style={[styles.header, { paddingTop: Math.max(insets.top, 8) + 5 }]}>
        <View style={styles.brandBlock}>
          <Text style={styles.brandName}>Tweo</Text>
          <Text style={styles.brandCaption}>A place for every voice</Text>
        </View>
        <View style={styles.headerActions}>
          <CoinBalancePill balance={user?.coinBalance ?? 0} compact onPress={() => router.push('/wallet')} />
          <Pressable onPress={() => router.push('/search')} accessibilityRole="button" accessibilityLabel="Search rooms and users" style={styles.headerIcon}>
            <Search size={19} color={C.text} />
          </Pressable>
          <Pressable onPress={() => router.push('/activity/invitations')} accessibilityRole="button" accessibilityLabel="Notifications and invitations" style={styles.headerIcon}>
            <Bell size={19} color={C.text} />
            {unreadCount > 0 ? <View style={styles.notificationDot} /> : null}
          </Pressable>
        </View>
      </View>

      <View style={styles.tabsWrap}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabsContent}>
          {DISCOVER_TABS.map((tab) => {
            const active = selectedTab === tab.key;
            return (
              <Pressable key={tab.key} onPress={() => setSelectedTab(tab.key)} accessibilityRole="tab" accessibilityState={{ selected: active }} style={[styles.tab, active ? styles.tabActive : styles.tabInactive]}>
                <Text style={[styles.tabText, active && styles.tabTextActive]}>{tab.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {feedbackError ? <Pressable onPress={() => setFeedbackError(null)} style={styles.errorStrip}><Text style={styles.errorText}>{feedbackError}</Text><X size={14} color={C.danger} /></Pressable> : null}

      {selectedTab === 'family' ? (
        <FlatList
          data={familyList}
          keyExtractor={(item) => item.id}
          renderItem={renderFamilyCard}
          ListHeaderComponent={listHeader}
          contentContainerStyle={[styles.feedContent, { paddingBottom: bottomPadding }]}
          showsVerticalScrollIndicator={false}
          onEndReachedThreshold={0.4}
          onEndReached={() => { if (familyQuery.hasNextPage && !familyQuery.isFetchingNextPage) void familyQuery.fetchNextPage(); }}
          refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={() => void handleRefresh()} tintColor={C.rose} />}
          ListEmptyComponent={familyQuery.isPending ? <StateView kind="loading" rows={4} /> : familyQuery.isError ? (
            <StateView kind="error" title="Could not load Families" body={getErrorMessage(familyQuery.error)} actionLabel="Retry" onAction={() => void familyQuery.refetch()} />
          ) : <StateView kind="empty" title="No Families yet" body="Start the first Family Space and invite friends into your permanent squad." actionLabel="Create Family" onAction={() => router.push({ pathname: '/family', params: { create: '1' } })} />}
        />
      ) : (
        <FlatList
          data={peopleList}
          keyExtractor={(item) => item.id}
          renderItem={renderPersonCard}
          ListHeaderComponent={listHeader}
          contentContainerStyle={[styles.feedContent, { paddingBottom: bottomPadding }]}
          showsVerticalScrollIndicator={false}
          onEndReachedThreshold={0.4}
          onEndReached={() => { if (peopleQuery.hasNextPage && !peopleQuery.isFetchingNextPage) void peopleQuery.fetchNextPage(); }}
          refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={() => void handleRefresh()} tintColor={C.rose} />}
          ListEmptyComponent={peopleQuery.isPending ? <StateView kind="loading" rows={4} /> : peopleQuery.isError ? (
            <StateView kind="error" title="Unable to load profiles" body={getErrorMessage(peopleQuery.error)} actionLabel="Retry" onAction={() => void peopleQuery.refetch()} />
          ) : <StateView kind="empty" title={selectedTab === 'online' ? 'Nobody live right now' : selectedTab === 'following' ? 'Your circle is waiting' : 'No members discovered yet'} body={selectedTab === 'online' ? 'Start a live voice session in one of your Party Spaces.' : 'Explore Party Spaces and connect with speakers you enjoy.'} actionLabel="Browse Party Spaces" onAction={() => router.push('/(tabs)/party')} />}
          ListFooterComponent={peopleQuery.isFetchingNextPage ? <View style={styles.footerLoader}><ActivityIndicator color={C.rose} /></View> : undefined}
        />
      )}

      <Modal visible={createMenuOpen} transparent animationType="fade" onRequestClose={() => setCreateMenuOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setCreateMenuOpen(false)}>
          <Pressable style={styles.modalCard} onPress={() => undefined}>
            <View style={styles.modalHeading}>
              <View><Text style={styles.modalTitle}>Create something</Text><Text style={styles.modalSubtitle}>Bring your community together</Text></View>
              <Pressable onPress={() => setCreateMenuOpen(false)} style={styles.modalClose}><X size={18} color={C.text} /></Pressable>
            </View>
            <Pressable onPress={() => { setCreateMenuOpen(false); router.push({ pathname: '/party/create', params: { type: 'PUBLIC_PARTY' } }); }} style={styles.modalOption}>
              <View style={styles.optionIcon}><Sparkles size={19} color={C.rose} /></View>
              <View style={styles.optionCopy}><Text style={styles.optionTitle}>Create Party Space</Text><Text style={styles.optionDescription}>A permanent community with hosts and members</Text></View>
              <ChevronRight size={17} color={C.muted} />
            </Pressable>
            <Pressable onPress={() => { setCreateMenuOpen(false); if (hostableSpaces[0]) startSessionMutation.mutate(hostableSpaces[0]); else router.push({ pathname: '/party/create', params: { instant: '1' } }); }} style={styles.modalOption}>
              <View style={styles.optionIcon}><Mic size={19} color={C.rose} /></View>
              <View style={styles.optionCopy}><Text style={styles.optionTitle}>Start Voice Session</Text><Text style={styles.optionDescription}>{hostableSpaces[0] ? `Go live in “${hostableSpaces[0].name}”` : 'Create a Space and start live audio'}</Text></View>
              <ChevronRight size={17} color={C.muted} />
            </Pressable>
            <Pressable onPress={() => { setCreateMenuOpen(false); router.push({ pathname: '/family', params: { create: '1' } }); }} style={styles.modalOption}>
              <View style={styles.optionIcon}><Users size={19} color={C.rose} /></View>
              <View style={styles.optionCopy}><Text style={styles.optionTitle}>Create Family Space</Text><Text style={styles.optionDescription}>A private or public social squad</Text></View>
              <ChevronRight size={17} color={C.muted} />
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </GradientBackground>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.canvas },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, paddingBottom: 13 },
  brandBlock: { gap: 1 },
  brandName: { color: C.text, fontSize: 27, lineHeight: 31, fontWeight: '800', letterSpacing: -0.8 },
  brandCaption: { color: C.muted, fontSize: 11, fontWeight: '500', letterSpacing: 0.2 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headerIcon: { width: 38, height: 38, borderRadius: 19, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, alignItems: 'center', justifyContent: 'center', position: 'relative' },
  notificationDot: { position: 'absolute', top: 7, right: 7, width: 7, height: 7, borderRadius: 4, backgroundColor: C.rose },
  tabsWrap: { borderBottomWidth: 1, borderBottomColor: C.border, paddingBottom: 10 },
  tabsContent: { paddingHorizontal: 16, gap: 8 },
  tab: { borderRadius: 18, paddingHorizontal: 15, paddingVertical: 8, borderWidth: 1 },
  tabActive: { backgroundColor: C.chip, borderColor: C.rose },
  tabInactive: { backgroundColor: C.surface, borderColor: C.border },
  tabText: { color: C.secondary, fontSize: 12, fontWeight: '600' },
  tabTextActive: { color: C.text },
  feedContent: { paddingHorizontal: 14, paddingTop: 14, gap: 11 },
  welcomeCard: {
    backgroundColor: '#FFF1F5',
    borderColor: '#F3D5DF',
    borderWidth: 1,
    borderRadius: 22,
    padding: 18, overflow: 'hidden', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'
  },
  welcomeCopy: {
    flex: 1,
  },
  eyebrow: {
    color: '#B80D48',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.5,
  },
  welcomeTitle: {
    color: '#321522',
    fontSize: 25,
    fontWeight: '800',
  },
  welcomeSubtitle: {
    color: '#98717F',
    fontSize: 13,
    lineHeight: 19,
  },
  discoverButton: {
    backgroundColor: '#B80D48',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 7,
  },
  discoverButtonText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  welcomeOrb: {
    backgroundColor: '#F8C8D9',
    borderColor: '#F3D5DF',
    borderWidth: 1,
    borderRadius: 50, alignItems: 'center', justifyContent: 'center', marginRight: 2, height: 76, width: 76
  },
  liveSection: {
    marginTop: 24,
  },
  sectionHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  sectionTitle: {
    color: '#321522',
    fontSize: 18,
    fontWeight: '800',
  },
  sectionSubtitle: {
    color: '#98717F',
    fontSize: 12,
    marginTop: 4,
  },
  seeAll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  seeAllText: {
    color: '#B80D48',
    fontSize: 12,
    fontWeight: '700',
  },
  liveScroll: {
    gap: 12,
    paddingRight: 16,
  },
  liveCard: {
    width: 230,
    backgroundColor: '#FFF1F5',
    borderColor: '#F3D5DF',
    borderWidth: 1,
    borderRadius: 20,
    padding: 15,
  },
  liveCardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  liveNow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FCE4EC',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 20,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#E53965',
  },
  liveNowText: {
    color: '#B80D48',
    fontSize: 9,
    fontWeight: '900',
  },
  liveCount: {
    color: '#98717F',
    fontSize: 10,
  },
  liveCategory: {
    color: '#B80D48',
    fontSize: 10,
    fontWeight: '700',
    marginTop: 16,
  },
  liveName: {
    color: '#321522',
    fontSize: 17,
    fontWeight: '800',
    marginTop: 5,
  },
  liveHost: {
    color: '#98717F',
    fontSize: 11,
    marginTop: 6,
  },
  joinHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#F8C8D9',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginTop: 14,
    alignSelf: 'flex-start',
  },
  joinHintText: {
    color: '#B80D48',
    fontSize: 11,
    fontWeight: '700',
  },
  feedSectionHeading: {
    marginTop: 24,
    marginBottom: 14,
  },
  personCard: {
    backgroundColor: '#FFF1F5',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#F3D5DF',
    padding: 15,
    gap: 12,
  },

  familyCard: {
    backgroundColor: '#FFF1F5',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#F3D5DF',
    padding: 15,
    gap: 12,
  },
  personTopRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  identityCol: { flex: 1, gap: 4, minWidth: 0 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  personName: { color: '#321522', fontSize: 14, fontWeight: '800', flexShrink: 1 },
  username: { color: '#98717F', fontSize: 11 },
  onlinePill: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#18352C', paddingHorizontal: 7, paddingVertical: 3, borderRadius: 10 },
  onlineDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: C.online },
  onlineText: { color: '#16834A', fontSize: 9, fontWeight: '700' },
  followButton: { minHeight: 33, paddingHorizontal: 11, borderRadius: 12, borderWidth: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 },
  primaryButton: {
    backgroundColor: '#B80D48',
    borderColor: '#B80D48',
  },

  followingButton: {
    backgroundColor: '#E1F5EA',
    borderColor: '#BCE8CC',
  },

  requestedButton: {
    backgroundColor: '#FCE4EC',
    borderColor: '#F3C5D5',
  },

  followText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
  },

  followingText: {
    color: '#16834A',
    fontSize: 10,
    fontWeight: '800',
  },

  requestedText: {
    color: '#B80D48',
    fontSize: 10,
    fontWeight: '700',
  },
  bio: { color: '#76515F', fontSize: 11, lineHeight: 16 },
  personFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  interestsRow: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  interestChip: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#F3D5DF',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 9,
  },

  interestText: {
    color: '#B80D48',
    fontSize: 9,
    fontWeight: '600',
  },

  livePill: {
    maxWidth: 155,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FCE4EC',
    paddingHorizontal: 9,
    paddingVertical: 7,
    borderRadius: 11,
  },

  livePillText: {
    color: '#B80D48',
    fontSize: 9,
    fontWeight: '800',
    flexShrink: 1,
  },
  familyOrb: { width: 52, height: 52, alignItems: 'center', justifyContent: 'center' },
  familyInitial: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '900',
  },

  familyTag: {
    backgroundColor: '#FCE4EC',
    borderRadius: 7,
    paddingHorizontal: 6,
    paddingVertical: 3,
  },

  familyTagText: {
    color: '#B80D48',
    fontSize: 9,
    fontWeight: '700',
  },

  openFamily: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 1,
    paddingHorizontal: 9,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#FCE4EC',
  },

  openFamilyText: {
    color: '#B80D48',
    fontSize: 10,
    fontWeight: '700',
  },
  familyBanner: { flexDirection: 'row', alignItems: 'center', gap: 11, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: 18, padding: 13, marginBottom: 15 },
  bannerIcon: { width: 40, height: 40, borderRadius: 13, backgroundColor: C.chip, alignItems: 'center', justifyContent: 'center' },
  bannerCopy: { flex: 1, gap: 3 },
  bannerTitle: { color: C.text, fontSize: 13, fontWeight: '800' },
  bannerSubtitle: { color: C.muted, fontSize: 10 },
  errorStrip: { marginHorizontal: 14, marginTop: 8, paddingHorizontal: 11, paddingVertical: 9, backgroundColor: '#351923', borderRadius: 11, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  errorText: { color: C.danger, fontSize: 11, flex: 1, marginRight: 8 },
  footerLoader: { paddingVertical: 18, alignItems: 'center' },
  floatingCreate: { position: 'absolute', right: 17, zIndex: 20 },
  createGradient: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 17, paddingVertical: 12, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)' },
  createLabel: { color: C.text, fontSize: 12, fontWeight: '800' },
  pressed: { opacity: 0.84 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(8,3,8,0.76)', justifyContent: 'center', padding: 20 },
  modalCard: { backgroundColor: C.surface, borderRadius: 23, padding: 15, borderWidth: 1, borderColor: C.border, gap: 9 },
  modalHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 2, paddingBottom: 7 },
  modalTitle: { color: C.text, fontSize: 19, fontWeight: '900' },
  modalSubtitle: { color: C.muted, fontSize: 10, marginTop: 3 },
  modalClose: { width: 33, height: 33, borderRadius: 17, backgroundColor: C.chip, alignItems: 'center', justifyContent: 'center' },
  modalOption: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 11, borderRadius: 15, backgroundColor: C.canvas, borderWidth: 1, borderColor: C.border },
  optionIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: C.chip, alignItems: 'center', justifyContent: 'center' },
  optionCopy: { flex: 1, gap: 3 },
  optionTitle: { color: C.text, fontSize: 12, fontWeight: '800' },
  optionDescription: { color: C.muted, fontSize: 10, lineHeight: 14 },
});
