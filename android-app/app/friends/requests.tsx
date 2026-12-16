import React, { useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react-native';
import { colors, fontWeights, iconTokens, spacing, typography } from '@/constants/theme';
import { type FriendRequestItem } from '@/types/api';
import { api, getErrorMessage } from '@/services/api';
import {
  AppButton,
  Avatar,
  EmptyState,
  ErrorState,
  LoadingState,
  ScreenHeader,
  ScreenShell,
  StatusBanner,
} from '@/components/ui';

export default function FriendRequestsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'incoming' | 'outgoing'>('incoming');
  const [actionError, setActionError] = useState<string | null>(null);

  const requestsQuery = useQuery({
    queryKey: ['friends', 'requests'],
    queryFn: api.listFriendRequests,
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['friends', 'requests'] });
    void queryClient.invalidateQueries({ queryKey: ['friends'] });
  };

  const acceptMutation = useMutation({
    mutationFn: (id: string) => api.acceptFriendRequest(id),
    onSuccess: invalidate,
    onError: (e) => setActionError(getErrorMessage(e)),
  });

  const declineMutation = useMutation({
    mutationFn: (id: string) => api.declineFriendRequest(id),
    onSuccess: invalidate,
    onError: (e) => setActionError(getErrorMessage(e)),
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) => api.cancelFriendRequest(id),
    onSuccess: invalidate,
    onError: (e) => setActionError(getErrorMessage(e)),
  });

  const incoming = requestsQuery.data?.incoming ?? [];
  const outgoing = requestsQuery.data?.outgoing ?? [];
  const activeList = tab === 'incoming' ? incoming : outgoing;

  const renderItem = ({ item }: { item: FriendRequestItem }) => (
    <Pressable
      onPress={() => router.push({ pathname: '/users/[id]', params: { id: item.user.id } })}
      style={styles.row}
    >
      <Avatar name={item.user.displayName} avatarId={item.user.avatarId} size={40} />
      <View style={styles.info}>
        <Text style={styles.name}>{item.user.displayName}</Text>
        <Text style={styles.handle}>@{item.user.username}</Text>
      </View>
      {tab === 'incoming' ? (
        <View style={styles.actions}>
          <AppButton
            label="Decline"
            variant="secondary"
            size="sm"
            loading={declineMutation.isPending}
            onPress={() => declineMutation.mutate(item.id)}
          />
          <AppButton
            label="Accept"
            variant="primary"
            size="sm"
            loading={acceptMutation.isPending}
            onPress={() => acceptMutation.mutate(item.id)}
          />
        </View>
      ) : (
        <AppButton
          label="Cancel"
          variant="secondary"
          size="sm"
          loading={cancelMutation.isPending}
          onPress={() => cancelMutation.mutate(item.id)}
        />
      )}
    </Pressable>
  );

  return (
    <ScreenShell>
      <ScreenHeader title="Friend Requests" fallbackRoute="/friends" />

      <View style={styles.tabsBar}>
        <Pressable
          onPress={() => setTab('incoming')}
          style={[styles.tabBtn, tab === 'incoming' && styles.tabBtnActive]}
        >
          <Text style={[styles.tabText, tab === 'incoming' && styles.tabTextActive]}>
            Incoming ({incoming.length})
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setTab('outgoing')}
          style={[styles.tabBtn, tab === 'outgoing' && styles.tabBtnActive]}
        >
          <Text style={[styles.tabText, tab === 'outgoing' && styles.tabTextActive]}>
            Sent ({outgoing.length})
          </Text>
        </Pressable>
      </View>

      {actionError ? (
        <View style={styles.bannerWrap}>
          <StatusBanner tone="danger" message={actionError} />
        </View>
      ) : null}

      {requestsQuery.isPending ? (
        <LoadingState rows={4} />
      ) : requestsQuery.isError ? (
        <ErrorState
          title="Could not load friend requests"
          message={getErrorMessage(requestsQuery.error)}
          onRetry={() => void requestsQuery.refetch()}
        />
      ) : (
        <FlatList
          data={activeList}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={activeList.length === 0 ? styles.emptyGrow : undefined}
          refreshControl={
            <RefreshControl
              refreshing={requestsQuery.isRefetching}
              onRefresh={invalidate}
              tintColor={colors.accent.primary}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon={
                <UserPlus
                  size={24}
                  strokeWidth={iconTokens.strokeWidth}
                  color={colors.text.muted}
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
          }
        />
      )}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  tabsBar: {
    flexDirection: 'row',
    backgroundColor: colors.bg.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    paddingHorizontal: spacing[2],
    gap: spacing[2],
  },
  tabBtn: {
    paddingVertical: spacing.compact,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  tabBtnActive: {
    borderBottomColor: colors.accent.primary,
  },
  tabText: {
    fontSize: typography.label.fontSize,
    fontWeight: fontWeights.medium,
    color: colors.text.muted,
  },
  tabTextActive: {
    color: colors.accent.primary,
  },
  bannerWrap: {
    padding: spacing[2],
    paddingBottom: 0,
  },
  row: {
    backgroundColor: colors.bg.surface,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing.compact,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  info: {
    flex: 1,
  },
  name: {
    fontSize: typography.label.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  handle: {
    fontSize: typography.caption.fontSize,
    color: colors.text.muted,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing[1],
  },
  emptyGrow: {
    flexGrow: 1,
    justifyContent: 'center',
  },
});
