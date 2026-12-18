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
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, UserPlus } from 'lucide-react-native';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import {
  AvatarWithPresence,
  PrimaryButton,
  SecondaryButton,
  StateView,
  Toast,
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
import { type FriendRequestItem } from '@/types/api';

const REQUESTS_PAGE_LIMIT = 25;

function formatRequestTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / 60_000);
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString();
}

export default function FriendRequestsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'incoming' | 'outgoing'>('incoming');
  const [activeAction, setActiveAction] = useState<{
    requestId: string;
    kind: 'accept' | 'reject' | 'cancel';
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const incomingQuery = useInfiniteQuery({
    queryKey: ['friends', 'requests', 'incoming'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.listIncomingFriendRequests({ cursor: pageParam, limit: REQUESTS_PAGE_LIMIT }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const outgoingQuery = useInfiniteQuery({
    queryKey: ['friends', 'requests', 'outgoing'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.listOutgoingFriendRequests({ cursor: pageParam, limit: REQUESTS_PAGE_LIMIT }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const invalidateAll = useCallback(
    (peerUserId?: string) => {
      void queryClient.invalidateQueries({ queryKey: ['friends'] });
      void queryClient.invalidateQueries({ queryKey: ['friends', 'requests'] });
      void queryClient.invalidateQueries({ queryKey: ['search', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      if (peerUserId) {
        void queryClient.invalidateQueries({ queryKey: ['users', peerUserId] });
      }
    },
    [queryClient],
  );

  const acceptMutation = useMutation({
    mutationFn: async (item: FriendRequestItem) => {
      setActiveAction({ requestId: item.id, kind: 'accept' });
      await api.acceptFriendRequest(item.id);
      return item;
    },
    onSuccess: (item) => {
      setActiveAction(null);
      setActionError(null);
      setActionSuccess(`You are now friends with ${item.user.displayName}.`);
      invalidateAll(item.user.id);
    },
    onError: (e) => {
      setActiveAction(null);
      setActionSuccess(null);
      setActionError(getErrorMessage(e));
    },
  });

  const rejectMutation = useMutation({
    mutationFn: async (item: FriendRequestItem) => {
      setActiveAction({ requestId: item.id, kind: 'reject' });
      await api.rejectFriendRequest(item.id);
      return item;
    },
    onSuccess: (item) => {
      setActiveAction(null);
      setActionError(null);
      setActionSuccess(`Rejected request from ${item.user.displayName}.`);
      invalidateAll(item.user.id);
    },
    onError: (e) => {
      setActiveAction(null);
      setActionSuccess(null);
      setActionError(getErrorMessage(e));
    },
  });

  const cancelMutation = useMutation({
    mutationFn: async (item: FriendRequestItem) => {
      setActiveAction({ requestId: item.id, kind: 'cancel' });
      await api.cancelFriendRequest(item.id);
      return item;
    },
    onSuccess: (item) => {
      setActiveAction(null);
      setActionError(null);
      setActionSuccess(`Cancelled request to ${item.user.displayName}.`);
      invalidateAll(item.user.id);
    },
    onError: (e) => {
      setActiveAction(null);
      setActionSuccess(null);
      setActionError(getErrorMessage(e));
    },
  });

  const incoming = useMemo(() => {
    const pages = incomingQuery.data?.pages ?? [];
    const seen = new Set<string>();
    const items: FriendRequestItem[] = [];
    for (const page of pages) {
      for (const req of page.requests) {
        if (!seen.has(req.id)) {
          seen.add(req.id);
          items.push(req);
        }
      }
    }
    return items;
  }, [incomingQuery.data?.pages]);

  const outgoing = useMemo(() => {
    const pages = outgoingQuery.data?.pages ?? [];
    const seen = new Set<string>();
    const items: FriendRequestItem[] = [];
    for (const page of pages) {
      for (const req of page.requests) {
        if (!seen.has(req.id)) {
          seen.add(req.id);
          items.push(req);
        }
      }
    }
    return items;
  }, [outgoingQuery.data?.pages]);

  const activeQuery = tab === 'incoming' ? incomingQuery : outgoingQuery;
  const activeList = tab === 'incoming' ? incoming : outgoing;

  const handleRefresh = useCallback(async () => {
    setActionError(null);
    await Promise.all([incomingQuery.refetch(), outgoingQuery.refetch()]);
  }, [incomingQuery, outgoingQuery]);

  const renderItem = ({ item }: { item: FriendRequestItem }) => {
    const isRowBusy = activeAction?.requestId === item.id;
    const isAccepting = isRowBusy && activeAction?.kind === 'accept';
    const isRejecting = isRowBusy && activeAction?.kind === 'reject';
    const isCancelling = isRowBusy && activeAction?.kind === 'cancel';

    return (
      <Pressable
        onPress={() => router.push({ pathname: '/users/[id]', params: { id: item.user.id } })}
        accessibilityRole="button"
        accessibilityLabel={`Open profile for ${item.user.displayName}`}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      >
        <AvatarWithPresence name={item.user.displayName} avatarId={item.user.avatarId} size="md" />
        <View style={styles.info}>
          <Text numberOfLines={1} style={styles.name}>
            {item.user.displayName}
          </Text>
          <Text numberOfLines={1} style={styles.handle}>
            @{item.user.username} · {formatRequestTime(item.createdAt)}
          </Text>
        </View>
        {tab === 'incoming' ? (
          <View style={styles.actions}>
            <SecondaryButton
              label="Reject"
              size="sm"
              disabled={isRowBusy}
              loading={isRejecting}
              onPress={() => {
                if (!isRowBusy) rejectMutation.mutate(item);
              }}
            />
            <PrimaryButton
              label="Accept"
              size="sm"
              disabled={isRowBusy}
              loading={isAccepting}
              onPress={() => {
                if (!isRowBusy) acceptMutation.mutate(item);
              }}
            />
          </View>
        ) : (
          <SecondaryButton
            label="Cancel"
            size="sm"
            disabled={isRowBusy}
            loading={isCancelling}
            onPress={() => {
              if (!isRowBusy) cancelMutation.mutate(item);
            }}
          />
        )}
      </Pressable>
    );
  };

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/friends'))}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle}>Friend Requests</Text>
          <Text style={styles.headerSub}>Accept, decline, or manage sent invites</Text>
        </View>
      </View>

      <View style={styles.segmentWrap}>
        <View style={styles.segmentBar}>
          <Pressable
            onPress={() => {
              setTab('incoming');
              setActionError(null);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === 'incoming' }}
            style={[styles.tabBtn, tab === 'incoming' && styles.tabBtnActive]}
          >
            <Text style={[styles.tabText, tab === 'incoming' && styles.tabTextActive]}>
              Incoming ({incoming.length})
            </Text>
          </Pressable>
          <Pressable
            onPress={() => {
              setTab('outgoing');
              setActionError(null);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === 'outgoing' }}
            style={[styles.tabBtn, tab === 'outgoing' && styles.tabBtnActive]}
          >
            <Text style={[styles.tabText, tab === 'outgoing' && styles.tabTextActive]}>
              Sent ({outgoing.length})
            </Text>
          </Pressable>
        </View>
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

      {activeQuery.isPending ? (
        <View style={styles.statePad}>
          <StateView kind="loading" rows={4} />
        </View>
      ) : activeQuery.isError ? (
        <View style={styles.statePad}>
          <StateView
            kind="error"
            title="Could not load friend requests"
            body={getErrorMessage(activeQuery.error)}
            actionLabel="Retry"
            onAction={() => void activeQuery.refetch()}
          />
        </View>
      ) : (
        <FlatList
          data={activeList}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={activeList.length === 0 ? styles.emptyGrow : styles.listContent}
          onEndReachedThreshold={0.35}
          onEndReached={() => {
            if (activeQuery.hasNextPage && !activeQuery.isFetchingNextPage) {
              void activeQuery.fetchNextPage();
            }
          }}
          refreshControl={
            <RefreshControl
              refreshing={activeQuery.isRefetching}
              onRefresh={() => void handleRefresh()}
              tintColor={brandColors.primary}
              colors={[brandColors.primary, brandColors.accent]}
              progressBackgroundColor={colors.bg.surface}
            />
          }
          ListFooterComponent={
            activeQuery.isFetchingNextPage ? (
              <View style={styles.footerLoader}>
                <ActivityIndicator size="small" color={brandColors.primary} />
              </View>
            ) : activeQuery.hasNextPage && activeList.length > 0 ? (
              <View style={styles.footerLoader}>
                <SecondaryButton
                  label="Load more requests"
                  size="sm"
                  onPress={() => void activeQuery.fetchNextPage()}
                />
              </View>
            ) : undefined
          }
          ListEmptyComponent={
            <View style={styles.statePad}>
              <StateView
                kind="empty"
                icon={
                  <UserPlus
                    size={26}
                    strokeWidth={iconTokens.strokeWidth}
                    color={brandColors.primary}
                  />
                }
                title={tab === 'incoming' ? 'No incoming requests' : 'No sent requests'}
                body={
                  tab === 'incoming'
                    ? 'Friend requests from other members appear here.'
                    : 'People you invite to connect appear here until they respond.'
                }
                actionLabel="Search People"
                onAction={() => router.push('/search')}
              />
            </View>
          }
        />
      )}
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
  segmentWrap: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingBottom: spacing.compact,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    backgroundColor: colors.bg.canvas,
  },
  segmentBar: {
    flexDirection: 'row',
    backgroundColor: colors.bg.subtle,
    borderRadius: radii.md,
    padding: 4,
    gap: 4,
  },
  tabBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBtnActive: {
    backgroundColor: brandColors.primary,
  },
  tabText: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.text.secondary,
  },
  tabTextActive: {
    color: brandColors.onPrimary,
    fontWeight: fontWeights.bold,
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
  row: {
    backgroundColor: colors.bg.surface,
    padding: spacing.compact,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    ...shadows.card,
  },
  info: {
    flex: 1,
    gap: 2,
  },
  name: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  handle: {
    ...typography.caption,
    color: colors.text.muted,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing[1],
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
