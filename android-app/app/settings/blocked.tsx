import React, { useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Ban } from 'lucide-react-native';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import {
  AvatarWithPresence,
  ConfirmSheet,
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
import { type BlockedUserItem } from '@/types/api';

export default function BlockedUsersScreen() {
  const router = useRouter();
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
      <AvatarWithPresence name={item.displayName} avatarId={item.avatarId} size="md" />
      <View style={styles.copy}>
        <Text numberOfLines={1} style={styles.name}>
          {item.displayName}
        </Text>
        <Text numberOfLines={1} style={styles.handle}>
          @{item.username} · Blocked {new Date(item.blockedAt).toLocaleDateString()}
        </Text>
      </View>
      <SecondaryButton label="Unblock" size="sm" onPress={() => setTarget(item)} />
    </View>
  );

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/settings'))}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle}>Blocked Users</Text>
          <Text style={styles.headerSub}>Manage restricted accounts</Text>
        </View>
      </View>

      {actionError ? (
        <View style={styles.bannerWrap}>
          <Toast tone="error" message={actionError} onDismiss={() => setActionError(null)} />
        </View>
      ) : null}

      {blocksQuery.isPending ? (
        <View style={styles.statePad}>
          <StateView kind="loading" rows={4} />
        </View>
      ) : blocksQuery.isError ? (
        <View style={styles.statePad}>
          <StateView
            kind="error"
            title="Could not load blocked users"
            body={getErrorMessage(blocksQuery.error)}
            actionLabel="Retry"
            onAction={() => void blocksQuery.refetch()}
          />
        </View>
      ) : (
        <FlatList
          data={blocked}
          keyExtractor={(item) => item.id}
          renderItem={renderBlocked}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={blocked.length === 0 ? styles.emptyGrow : styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={blocksQuery.isRefetching}
              onRefresh={() => void blocksQuery.refetch()}
              tintColor={brandColors.primary}
              colors={[brandColors.primary, brandColors.accent]}
              progressBackgroundColor={colors.bg.surface}
            />
          }
          ListEmptyComponent={
            <View style={styles.statePad}>
              <StateView
                kind="empty"
                icon={<Ban size={26} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />}
                title="No blocked users"
                body="Accounts you block are prevented from messaging you, sending friend requests, or seeing rooms you host."
              />
            </View>
          }
        />
      )}

      <ConfirmSheet
        visible={Boolean(target)}
        title={`Unblock @${target?.username ?? ''}?`}
        body="They will be able to find your profile, send friend requests, and message you again."
        confirmLabel="Unblock"
        destructive={false}
        loading={unblockMutation.isPending}
        onConfirm={() => {
          if (target) unblockMutation.mutate(target.id);
        }}
        onCancel={() => setTarget(null)}
      />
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
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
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
  copy: {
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
  emptyGrow: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
