import React, { useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquare, UserMinus, Users } from 'lucide-react-native';
import { colors, fontWeights, iconTokens, spacing, typography } from '@/constants/theme';
import { type FriendItem } from '@/types/api';
import { api, getErrorMessage } from '@/services/api';
import {
  AppButton,
  AppInput,
  Avatar,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  ScreenHeader,
  ScreenShell,
  StatusBanner,
} from '@/components/ui';

export default function FriendsListScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState('');
  const [removeTarget, setRemoveTarget] = useState<FriendItem | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const friendsQuery = useQuery({
    queryKey: ['friends'],
    queryFn: api.listFriends,
  });

  const openThreadMutation = useMutation({
    mutationFn: (recipientId: string) => api.openDmThread(recipientId),
    onSuccess: ({ thread }) => {
      router.push({ pathname: '/dm/[threadId]', params: { threadId: thread.id } });
    },
    onError: (e) => setActionError(getErrorMessage(e)),
  });

  const removeFriendMutation = useMutation({
    mutationFn: (userId: string) => api.removeFriend(userId),
    onSuccess: () => {
      setRemoveTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['friends'] });
    },
    onError: (e) => {
      setRemoveTarget(null);
      setActionError(getErrorMessage(e));
    },
  });

  const friends = useMemo(() => {
    const items = friendsQuery.data?.friends ?? [];
    const q = filter.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (f) => f.displayName.toLowerCase().includes(q) || f.username.toLowerCase().includes(q),
    );
  }, [friendsQuery.data?.friends, filter]);

  const renderFriend = ({ item }: { item: FriendItem }) => (
    <Pressable
      onPress={() => router.push({ pathname: '/users/[id]', params: { id: item.id } })}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
    >
      <Avatar name={item.displayName} avatarId={item.avatarId} size={44} />
      <View style={styles.copy}>
        <Text style={styles.name}>{item.displayName}</Text>
        <Text style={styles.handle}>
          @{item.username} {item.isOnline ? '· Online' : ''}
        </Text>
      </View>
      <View style={styles.actions}>
        <Pressable
          onPress={() => openThreadMutation.mutate(item.id)}
          accessibilityRole="button"
          accessibilityLabel={`Message ${item.displayName}`}
          style={styles.iconBtn}
        >
          <MessageSquare
            size={18}
            strokeWidth={iconTokens.strokeWidth}
            color={colors.accent.primary}
          />
        </Pressable>
        <Pressable
          onPress={() => setRemoveTarget(item)}
          accessibilityRole="button"
          accessibilityLabel={`Remove ${item.displayName} from friends`}
          style={styles.iconBtn}
        >
          <UserMinus size={18} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
        </Pressable>
      </View>
    </Pressable>
  );

  return (
    <ScreenShell>
      <ScreenHeader
        title="Friends"
        fallbackRoute="/(tabs)/messages"
        right={
          <AppButton
            label="Requests"
            variant="subtle"
            size="sm"
            onPress={() => router.push('/friends/requests')}
          />
        }
      />

      <View style={styles.searchWrap}>
        <AppInput
          value={filter}
          onChangeText={setFilter}
          placeholder="Filter friends..."
          isSearch
          onClear={() => setFilter('')}
        />
      </View>

      {actionError ? (
        <View style={styles.bannerWrap}>
          <StatusBanner tone="danger" message={actionError} />
        </View>
      ) : null}

      {friendsQuery.isPending ? (
        <LoadingState rows={5} />
      ) : friendsQuery.isError ? (
        <ErrorState
          title="Could not load friends"
          message={getErrorMessage(friendsQuery.error)}
          onRetry={() => void friendsQuery.refetch()}
        />
      ) : (
        <FlatList
          data={friends}
          keyExtractor={(item) => item.id}
          renderItem={renderFriend}
          contentContainerStyle={friends.length === 0 ? styles.emptyGrow : undefined}
          refreshControl={
            <RefreshControl
              refreshing={friendsQuery.isRefetching}
              onRefresh={() => void friendsQuery.refetch()}
              tintColor={colors.accent.primary}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon={
                <Users size={24} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
              }
              title={filter.trim() ? 'No matching friends' : 'No friends added yet'}
              body="Search for community members or send requests inside live voice rooms."
              actionLabel={filter.trim() ? 'Clear Filter' : 'Find People'}
              onAction={() => {
                if (filter.trim()) setFilter('');
                else router.push('/search');
              }}
            />
          }
        />
      )}

      <ConfirmDialog
        visible={Boolean(removeTarget)}
        title={`Remove @${removeTarget?.username ?? ''} from friends?`}
        body="You can send a new friend request later if you decide to reconnect."
        confirmLabel="Remove Friend"
        loading={removeFriendMutation.isPending}
        onConfirm={() => {
          if (removeTarget) removeFriendMutation.mutate(removeTarget.id);
        }}
        onCancel={() => setRemoveTarget(null)}
      />
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  searchWrap: {
    backgroundColor: colors.bg.surface,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing.compact,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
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
  rowPressed: {
    backgroundColor: colors.bg.subtle,
  },
  copy: {
    flex: 1,
    gap: 2,
  },
  name: {
    fontSize: typography.label.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  handle: {
    fontSize: typography.caption.fontSize,
    color: colors.text.secondary,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyGrow: {
    flexGrow: 1,
    justifyContent: 'center',
  },
});
