import React from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useRouter, type Href } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Mail } from 'lucide-react-native';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { GhostButton, SecondaryButton, StateView } from '@/components/tweo';
import { useSession } from '@/context/session';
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
import { type NotificationItem } from '@/types/api';

export default function NotificationsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { activeRoom } = useSession();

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
        <View style={styles.dotSlot}>
          {unread ? <View style={styles.unreadDot} /> : <View style={styles.readDot} />}
        </View>
        <View style={styles.rowBody}>
          <Text style={styles.rowTitle}>{item.title}</Text>
          <Text style={styles.rowText}>{item.body}</Text>
          <Text style={styles.rowTime}>{new Date(item.createdAt).toLocaleString()}</Text>
        </View>
      </Pressable>
    );
  };

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle}>Activity</Text>
          <Text style={styles.headerSub}>
            {unreadCount > 0 ? `${unreadCount} unread updates` : 'Friends, gifts, and room alerts'}
          </Text>
        </View>
        <View style={styles.headerActions}>
          <SecondaryButton
            label={inviteCount > 0 ? `Invites (${inviteCount})` : 'Invites'}
            size="sm"
            icon={
              <Mail
                size={15}
                strokeWidth={iconTokens.strokeWidth}
                color={brandColors.secondaryText}
              />
            }
            onPress={() => router.push('/activity/invitations')}
          />
          <GhostButton
            label="Mark all read"
            size="sm"
            disabled={unreadCount === 0}
            loading={markAllMutation.isPending}
            onPress={() => markAllMutation.mutate()}
          />
        </View>
      </View>

      {notificationsQuery.isPending ? (
        <View style={styles.statePad}>
          <StateView kind="loading" rows={5} />
        </View>
      ) : notificationsQuery.isError ? (
        <View style={styles.statePad}>
          <StateView
            kind="error"
            title="Could not load activity"
            body={getErrorMessage(notificationsQuery.error)}
            actionLabel="Retry"
            onAction={() => void notificationsQuery.refetch()}
          />
        </View>
      ) : (
        <FlatList
          data={notifications}
          keyExtractor={(item) => item.id}
          renderItem={renderNotification}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            notifications.length === 0 ? styles.emptyContainer : styles.listContent,
            {
              paddingBottom: activeRoom
                ? layoutTokens.mobile.tabScrollWithMiniBarClearance
                : layoutTokens.mobile.tabScrollBottomClearance,
            },
          ]}
          refreshControl={
            <RefreshControl
              refreshing={notificationsQuery.isRefetching}
              onRefresh={() => void notificationsQuery.refetch()}
              tintColor={brandColors.primary}
              colors={[brandColors.primary, brandColors.accent]}
              progressBackgroundColor={colors.bg.surface}
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <StateView
                kind="empty"
                icon={
                  <Bell size={26} strokeWidth={iconTokens.strokeWidth} color={brandColors.primary} />
                }
                title="No recent activity"
                body="Friend requests, gifts received, speaker approvals, and room updates appear here."
                actionLabel="Check Room Invitations"
                onAction={() => router.push('/activity/invitations')}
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
    justifyContent: 'space-between',
    gap: spacing.compact,
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[1],
    paddingBottom: spacing.compact,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    backgroundColor: colors.bg.canvas,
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
    gap: spacing[1],
  },
  statePad: {
    padding: layoutTokens.mobile.screenGutter,
  },
  emptyWrap: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
  },
  listContent: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing.compact,
    gap: spacing[1],
  },
  emptyContainer: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  row: {
    backgroundColor: colors.bg.surface,
    padding: spacing[2],
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.compact,
    ...shadows.card,
  },
  rowUnread: {
    backgroundColor: '#FDF4F7',
    borderColor: colors.accent.border,
  },
  rowPressed: {
    opacity: motion.pressFeedback.opacity,
  },
  dotSlot: {
    width: 12,
    paddingTop: 6,
    alignItems: 'center',
  },
  unreadDot: {
    width: 9,
    height: 9,
    borderRadius: radii.md,
    backgroundColor: brandColors.primary,
  },
  readDot: {
    width: 8,
    height: 8,
    borderRadius: radii.md,
    backgroundColor: colors.border.default,
  },
  rowBody: {
    flex: 1,
    gap: 3,
  },
  rowTitle: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  rowText: {
    ...typography.body,
    color: colors.text.secondary,
  },
  rowTime: {
    ...typography.caption,
    color: colors.text.muted,
    marginTop: 2,
  },
});
