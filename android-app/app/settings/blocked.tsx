import React, { useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban } from 'lucide-react-native';
import { colors, fontWeights, iconTokens, spacing, typography } from '@/constants/theme';
import { type BlockedUserItem } from '@/types/api';
import { api, getErrorMessage } from '@/services/api';
import {
  AppButton,
  Avatar,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  ScreenHeader,
  ScreenShell,
  StatusBanner,
} from '@/components/ui';

export default function BlockedUsersScreen() {
  const queryClient = useQueryClient();
  const [target, setTarget] = useState<BlockedUserItem | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const blocksQuery = useQuery({
    queryKey: ['blocks'],
    queryFn: api.listBlocks,
  });

  const unblockMutation = useMutation({
    mutationFn: (userId: string) => api.unblockUser(userId),
    onSuccess: (_res, userId) => {
      setTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['blocks'] });
      void queryClient.invalidateQueries({ queryKey: ['users', userId] });
      void queryClient.invalidateQueries({ queryKey: ['search', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['friends'] });
      void queryClient.invalidateQueries({ queryKey: ['friends', 'requests'] });
    },
    onError: (e) => {
      setTarget(null);
      setActionError(getErrorMessage(e));
    },
  });

  const blocked = blocksQuery.data?.blockedUsers ?? [];

  const renderBlocked = ({ item }: { item: BlockedUserItem }) => (
    <View style={styles.row}>
      <Avatar name={item.displayName} avatarId={item.avatarId} size={40} />
      <View style={styles.copy}>
        <Text style={styles.name}>{item.displayName}</Text>
        <Text style={styles.handle}>
          @{item.username} · Blocked {new Date(item.blockedAt).toLocaleDateString()}
        </Text>
      </View>
      <AppButton label="Unblock" variant="secondary" size="sm" onPress={() => setTarget(item)} />
    </View>
  );

  return (
    <ScreenShell>
      <ScreenHeader title="Blocked Users" fallbackRoute="/settings" />

      {actionError ? (
        <View style={styles.bannerWrap}>
          <StatusBanner tone="danger" message={actionError} />
        </View>
      ) : null}

      {blocksQuery.isPending ? (
        <LoadingState rows={4} />
      ) : blocksQuery.isError ? (
        <ErrorState
          title="Could not load blocked users"
          message={getErrorMessage(blocksQuery.error)}
          onRetry={() => void blocksQuery.refetch()}
        />
      ) : (
        <FlatList
          data={blocked}
          keyExtractor={(item) => item.id}
          renderItem={renderBlocked}
          contentContainerStyle={blocked.length === 0 ? styles.emptyGrow : undefined}
          refreshControl={
            <RefreshControl
              refreshing={blocksQuery.isRefetching}
              onRefresh={() => void blocksQuery.refetch()}
              tintColor={colors.accent.primary}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon={
                <Ban size={24} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
              }
              title="No blocked users"
              body="Accounts you block are prevented from messaging you, sending friend requests, or seeing rooms you host."
            />
          }
        />
      )}

      <ConfirmDialog
        visible={Boolean(target)}
        title={`Unblock @${target?.username ?? ''}?`}
        body="They will be able to find your profile, send friend requests, and message you again."
        confirmLabel="Unblock"
        confirmVariant="primary"
        loading={unblockMutation.isPending}
        onConfirm={() => {
          if (target) unblockMutation.mutate(target.id);
        }}
        onCancel={() => setTarget(null)}
      />
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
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
    color: colors.text.muted,
  },
  emptyGrow: {
    flexGrow: 1,
    justifyContent: 'center',
  },
});
