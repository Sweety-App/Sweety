import React from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Mail } from 'lucide-react-native';
import { colors, fontWeights, iconTokens, radii, spacing, typography } from '@/constants/theme';
import { type NotificationItem } from '@/types/api';
import { api, getErrorMessage } from '@/services/api';
import {
  AppButton,
  EmptyState,
  ErrorState,
  LoadingState,
  ScreenHeader,
  ScreenShell,
} from '@/components/ui';

export default function NotificationsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();

  const notificationsQuery = useQuery({
    queryKey: ['notifications'],
    queryFn: api.listNotifications,
  });

  const invitationsQuery = useQuery({
    queryKey: ['invitations'],
    queryFn: api.listInvitations,
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) => api.markNotificationRead(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  const markAllMutation = useMutation({
    mutationFn: api.markAllNotificationsRead,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  const notifications = notificationsQuery.data?.notifications ?? [];
  const unreadCount = notificationsQuery.data?.unreadCount ?? 0;
  const inviteCount = invitationsQuery.data?.invitations.length ?? 0;

  const handleOpenNotification = (item: NotificationItem) => {
    if (!item.readAt) {
      markReadMutation.mutate(item.id);
    }
    if (item.targetRoute) {
      router.push(item.targetRoute as Href);
    }
  };

  const renderNotification = ({ item }: { item: NotificationItem }) => {
    const unread = !item.readAt;
    return (
      <Pressable
        onPress={() => handleOpenNotification(item)}
        accessibilityRole="button"
        style={({ pressed }) => [
          styles.row,
          unread && styles.rowUnread,
          pressed && styles.rowPressed,
        ]}
      >
        <View style={styles.dotSlot}>{unread ? <View style={styles.unreadDot} /> : null}</View>
        <View style={styles.rowBody}>
          <Text style={styles.rowTitle}>{item.title}</Text>
          <Text style={styles.rowText}>{item.body}</Text>
          <Text style={styles.rowTime}>{new Date(item.createdAt).toLocaleString()}</Text>
        </View>
      </Pressable>
    );
  };

  return (
    <ScreenShell>
      <ScreenHeader
        title="Activity"
        showBack={false}
        right={
          <View style={styles.headerActions}>
            <AppButton
              label={inviteCount > 0 ? `Invites (${inviteCount})` : 'Invites'}
              variant="subtle"
              size="sm"
              icon={
                <Mail size={16} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
              }
              onPress={() => router.push('/activity/invitations')}
            />
            <AppButton
              label="Mark all read"
              variant="ghost"
              size="sm"
              disabled={unreadCount === 0}
              loading={markAllMutation.isPending}
              onPress={() => markAllMutation.mutate()}
            />
          </View>
        }
      />

      {notificationsQuery.isPending ? (
        <LoadingState rows={5} />
      ) : notificationsQuery.isError ? (
        <ErrorState
          title="Could not load activity"
          message={getErrorMessage(notificationsQuery.error)}
          onRetry={() => void notificationsQuery.refetch()}
        />
      ) : (
        <FlatList
          data={notifications}
          keyExtractor={(item) => item.id}
          renderItem={renderNotification}
          contentContainerStyle={
            notifications.length === 0 ? styles.emptyContainer : styles.listContent
          }
          refreshControl={
            <RefreshControl
              refreshing={notificationsQuery.isRefetching}
              onRefresh={() => void notificationsQuery.refetch()}
              tintColor={colors.accent.primary}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon={
                <Bell size={24} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
              }
              title="No recent activity"
              body="Friend requests, gifts received, speaker approvals, and room updates appear here."
              actionLabel="Check Room Invitations"
              onAction={() => router.push('/activity/invitations')}
            />
          }
        />
      )}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  listContent: {
    paddingBottom: spacing[8],
  },
  emptyContainer: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  row: {
    backgroundColor: colors.bg.surface,
    paddingVertical: spacing.compact,
    paddingHorizontal: spacing[2],
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[1],
  },
  rowUnread: {
    backgroundColor: colors.accent.subtle,
  },
  rowPressed: {
    backgroundColor: colors.bg.subtle,
  },
  dotSlot: {
    width: 12,
    paddingTop: 6,
    alignItems: 'center',
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: radii.full,
    backgroundColor: colors.accent.primary,
  },
  rowBody: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    fontSize: typography.label.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  rowText: {
    fontSize: typography.body.fontSize,
    lineHeight: typography.body.lineHeight,
    color: colors.text.secondary,
  },
  rowTime: {
    fontSize: typography.caption.fontSize,
    color: colors.text.muted,
    marginTop: 2,
  },
});
