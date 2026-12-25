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
import { useMutation, useQuery } from '@tanstack/react-query';
import { Bell, Heart, MessageCircle, Search, UserPlus, Users, WifiOff, X } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { AvatarWithPresence, StateView } from '@/components/tweo';
import { useMessaging } from '@/context/messaging';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
import {
  brandColors,
  colors,
  fontWeights,
  iconTokens,
  layoutTokens,
  radii,
  shadows,
  spacing,
  tabularNums,
  typography,
} from '@/theme';
import type { DmThreadSummary } from '@/types/api';

function formatRelativeTime(iso: string | null): string {
  if (!iso) return '';
  const diffMin = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (diffMin < 1) return 'now';
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  return new Date(iso).toLocaleDateString();
}

export default function ChatInboxTabScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { activeRoom, isAuthenticated } = useSession();
  const { connectionState, reconnectRealtime } = useMessaging();

  const [filter, setFilter] = useState('');
  const [extraThreads, setExtraThreads] = useState<DmThreadSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null | undefined>(undefined);
  const [loadingMore, setLoadingMore] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const closeFriendsQuery = useQuery({
    queryKey: ['close-friends', 'chat-strip'],
    queryFn: () => api.listCloseFriends({ limit: 25 }),
    enabled: isAuthenticated,
    staleTime: 30_000,
  });

  const openCloseFriendDmMutation = useMutation({
    mutationFn: (userId: string) => api.openDmThread(userId),
    onSuccess: ({ thread }) => {
      router.push({ pathname: '/dm/[threadId]', params: { threadId: thread.id } });
    },
  });

  const threadsQuery = useQuery({
    queryKey: ['dm', 'threads'],
    queryFn: () => api.listDmThreads(),
    enabled: isAuthenticated,
    refetchInterval: connectionState === 'connected' ? false : 15_000,
  });

  const requestsQuery = useQuery({
    queryKey: ['friends', 'requests'],
    queryFn: api.listFriendRequests,
    enabled: isAuthenticated,
    staleTime: 30_000,
  });

  const effectiveCursor =
    nextCursor !== undefined ? nextCursor : (threadsQuery.data?.nextCursor ?? null);

  const combinedThreads = useMemo(() => {
    const firstPage = threadsQuery.data?.threads ?? [];
    const seen = new Set<string>();
    const merged: DmThreadSummary[] = [];
    for (const t of [...firstPage, ...extraThreads]) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      merged.push(t);
    }
    return merged;
  }, [threadsQuery.data?.threads, extraThreads]);

  const totalUnread = useMemo(
    () => combinedThreads.reduce((sum, item) => sum + item.unreadCount, 0),
    [combinedThreads],
  );

  const filteredThreads = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return combinedThreads;
    return combinedThreads.filter(
      (t) =>
        t.peer.displayName.toLowerCase().includes(q) || t.peer.username.toLowerCase().includes(q),
    );
  }, [combinedThreads, filter]);

  const pendingIncomingCount = requestsQuery.data?.incoming.length ?? 0;

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    setExtraThreads([]);
    setNextCursor(undefined);
    try {
      await Promise.all([threadsQuery.refetch(), requestsQuery.refetch()]);
    } finally {
      setIsRefreshing(false);
    }
  }, [threadsQuery, requestsQuery]);

  const handleLoadMore = async () => {
    if (!effectiveCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await api.listDmThreads({ cursor: effectiveCursor });
      setExtraThreads((prev) => [...prev, ...page.threads]);
      setNextCursor(page.nextCursor ?? null);
    } finally {
      setLoadingMore(false);
    }
  };

  const bottomPadding = activeRoom
    ? layoutTokens.mobile.tabScrollWithMiniBarClearance
    : layoutTokens.mobile.tabScrollBottomClearance;

  const renderThread = ({ item }: { item: DmThreadSummary }) => (
    <Pressable
      onPress={() => router.push({ pathname: '/dm/[threadId]', params: { threadId: item.id } })}
      accessibilityRole="button"
      style={({ pressed }) => [styles.threadCard, pressed && styles.cardPressed]}
    >
      <AvatarWithPresence
        name={item.peer.displayName || item.peer.username}
        avatarId={item.peer.avatarId}
        size={50}
      />
      <View style={styles.threadBody}>
        <View style={styles.threadTopRow}>
          <Text style={styles.peerName} numberOfLines={1}>
            {item.peer.displayName || item.peer.username}
          </Text>
          <Text style={[styles.threadTime, tabularNums]}>
            {formatRelativeTime(item.lastMessageAt)}
          </Text>
        </View>
        <View style={styles.threadBottomRow}>
          <Text
            style={[styles.lastMessage, item.unreadCount > 0 && styles.lastMessageUnread]}
            numberOfLines={1}
          >
            {item.isBlocked
              ? 'Conversation blocked'
              : item.lastMessageBody || `@${item.peer.username} · Say hi!`}
          </Text>
          {item.unreadCount > 0 ? (
            <View style={styles.unreadPill}>
              <Text style={[styles.unreadText, tabularNums]}>
                {item.unreadCount > 99 ? '99+' : String(item.unreadCount)}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    </Pressable>
  );

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />

      <View style={[styles.header, { paddingTop: Math.max(insets.top, spacing[1]) + 6 }]}>
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle}>Chat</Text>
          <Text style={styles.headerSub}>
            {totalUnread > 0 ? `${totalUnread} unread messages` : 'Direct messages & friend requests'}
          </Text>
        </View>
        <View style={styles.headerActions}>
          <Pressable
            onPress={() => router.push('/friends/requests')}
            accessibilityRole="button"
            accessibilityLabel="Friend requests"
            style={({ pressed }) => [styles.headerIconBtn, pressed && styles.btnPressed]}
          >
            <UserPlus size={18} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
            {pendingIncomingCount > 0 ? (
              <View style={styles.smallBadge}>
                <Text style={styles.smallBadgeText}>{pendingIncomingCount}</Text>
              </View>
            ) : null}
          </Pressable>

          <Pressable
            onPress={() => router.push('/close-friends')}
            accessibilityRole="button"
            accessibilityLabel="Close Friends"
            style={({ pressed }) => [styles.headerIconBtn, pressed && styles.btnPressed]}
          >
            <Heart size={18} strokeWidth={iconTokens.strokeWidth} color={brandColors.primary} />
          </Pressable>

          <Pressable
            onPress={() => router.push('/friends')}
            accessibilityRole="button"
            accessibilityLabel="Friends list"
            style={({ pressed }) => [styles.headerIconBtn, pressed && styles.btnPressed]}
          >
            <Users size={18} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
          </Pressable>

          <Pressable
            onPress={() => router.push('/activity/invitations')}
            accessibilityRole="button"
            accessibilityLabel="Notifications and invitations"
            style={({ pressed }) => [styles.headerIconBtn, pressed && styles.btnPressed]}
          >
            <Bell size={18} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
          </Pressable>
        </View>
      </View>

      <View style={styles.searchWrap}>
        <Search size={17} color={colors.text.muted} />
        <TextInput
          value={filter}
          onChangeText={setFilter}
          placeholder="Search conversations..."
          placeholderTextColor={colors.text.muted}
          style={styles.searchInput}
        />
        {filter.length > 0 ? (
          <Pressable onPress={() => setFilter('')}>
            <X size={16} color={colors.text.muted} />
          </Pressable>
        ) : null}
      </View>

      {connectionState !== 'connected' ? (
        <Pressable onPress={reconnectRealtime} style={styles.connNotice}>
          <WifiOff size={15} color={colors.status.warning} />
          <Text style={styles.connNoticeText}>
            Realtime {connectionState} · Tap to reconnect WebSocket
          </Text>
        </Pressable>
      ) : null}

      <FlatList
        data={filteredThreads}
        keyExtractor={(item) => item.id}
        renderItem={renderThread}
        contentContainerStyle={[styles.listContent, { paddingBottom: bottomPadding }]}
        showsVerticalScrollIndicator={false}
        onEndReachedThreshold={0.4}
        onEndReached={() => void handleLoadMore()}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => void handleRefresh()}
            tintColor={brandColors.primary}
          />
        }
        ListHeaderComponent={
          <View style={styles.chatHeaderStack}>
            {(closeFriendsQuery.data?.closeFriends.length ?? 0) > 0 ? (
              <View style={styles.cfStripBox}>
                <View style={styles.cfStripHead}>
                  <View style={styles.cfStripTitleRow}>
                    <Heart size={13} color={brandColors.primary} />
                    <Text style={styles.cfStripTitle}>Close Friends</Text>
                  </View>
                  <Pressable onPress={() => router.push('/close-friends')}>
                    <Text style={styles.cfStripMore}>See Tiers</Text>
                  </Pressable>
                </View>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.cfScroll}
                >
                  {closeFriendsQuery.data!.closeFriends.slice(0, 12).map((cf) => (
                    <Pressable
                      key={cf.userId}
                      onPress={() => openCloseFriendDmMutation.mutate(cf.userId)}
                      style={({ pressed }) => [styles.cfChip, pressed && styles.btnPressed]}
                    >
                      <AvatarWithPresence
                        name={cf.displayName}
                        avatarId={cf.avatarId}
                        size="sm"
                        online={cf.isOnline}
                      />
                      <Text numberOfLines={1} style={styles.cfName}>
                        {cf.displayName}
                      </Text>
                      <View
                        style={[
                          styles.cfLevelBadge,
                          { backgroundColor: `${cf.badgeColor || '#EC4899'}22` },
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[styles.cfLevelText, { color: cf.badgeColor || '#BE185D' }]}
                        >
                          {cf.levelName}
                        </Text>
                      </View>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            ) : null}

            {pendingIncomingCount > 0 ? (
              <Pressable
                onPress={() => router.push('/friends/requests')}
                style={({ pressed }) => [styles.reqBanner, pressed && styles.cardPressed]}
              >
                <Text style={styles.reqBannerTitle}>
                  {pendingIncomingCount} pending friend request{pendingIncomingCount > 1 ? 's' : ''}
                </Text>
                <Text style={styles.reqBannerAction}>Review</Text>
              </Pressable>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          threadsQuery.isPending ? (
            <StateView kind="loading" rows={4} />
          ) : threadsQuery.isError ? (
            <StateView
              kind="error"
              title="Could not load conversations"
              body={getErrorMessage(threadsQuery.error)}
              actionLabel="Retry"
              onAction={() => void threadsQuery.refetch()}
            />
          ) : (
            <StateView
              kind="empty"
              icon={<MessageCircle size={24} color={brandColors.primary} />}
              title={filter ? 'No matching chats' : 'No direct conversations yet'}
              body="Follow people in Discover or Friends to start 1-on-1 conversations."
              actionLabel="Open Friends"
              onAction={() => router.push('/friends')}
            />
          )
        }
        ListFooterComponent={
          loadingMore ? (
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
    justifyContent: 'space-between',
    paddingHorizontal: spacing[2],
    paddingBottom: spacing[1],
  },
  headerCopy: {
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
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerIconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  btnPressed: {
    opacity: 0.85,
  },
  smallBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: brandColors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  smallBadgeText: {
    fontSize: 10,
    fontWeight: fontWeights.bold,
    color: '#FFFFFF',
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
  connNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: spacing[2],
    marginBottom: spacing[1],
    backgroundColor: colors.status.warningBg,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.compact,
    paddingVertical: 8,
  },
  connNoticeText: {
    ...typography.caption,
    color: colors.status.warning,
  },
  listContent: {
    paddingHorizontal: spacing[2],
    paddingTop: spacing[1],
    gap: spacing[1],
  },
  reqBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: brandColors.secondaryBg,
    borderColor: brandColors.secondaryBorder,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing[2],
    paddingVertical: 10,
    marginBottom: spacing[1],
  },
  reqBannerTitle: {
    ...typography.label,
    color: brandColors.secondaryText,
  },
  reqBannerAction: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: brandColors.primary,
  },
  threadCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    backgroundColor: colors.bg.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: spacing.compact,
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
  threadBody: {
    flex: 1,
    gap: 3,
  },
  threadTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  peerName: {
    ...typography.h3,
    color: colors.text.primary,
    flex: 1,
  },
  threadTime: {
    ...typography.micro,
    color: colors.text.muted,
  },
  threadBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  lastMessage: {
    ...typography.caption,
    color: colors.text.secondary,
    flex: 1,
  },
  lastMessageUnread: {
    color: colors.text.primary,
    fontWeight: fontWeights.semibold,
  },
  unreadPill: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: brandColors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  unreadText: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: '#FFFFFF',
  },
  footerLoader: {
    paddingVertical: spacing[2],
    alignItems: 'center',
  },
  chatHeaderStack: {
    gap: 10,
    marginBottom: 4,
  },
  cfStripBox: {
    backgroundColor: colors.bg.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    paddingVertical: 10,
    paddingHorizontal: 12,
    gap: 8,
  },
  cfStripHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cfStripTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  cfStripTitle: {
    fontSize: 13,
    fontWeight: fontWeights.extrabold,
    color: colors.text.primary,
  },
  cfStripMore: {
    fontSize: 12,
    fontWeight: fontWeights.bold,
    color: brandColors.primary,
  },
  cfScroll: {
    gap: 10,
  },
  cfChip: {
    width: 82,
    alignItems: 'center',
    gap: 4,
  },
  cfName: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  cfLevelBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radii.full,
  },
  cfLevelText: {
    fontSize: 9,
    fontWeight: fontWeights.extrabold,
  },
});
