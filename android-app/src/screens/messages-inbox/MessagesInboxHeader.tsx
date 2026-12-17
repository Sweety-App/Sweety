import React from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Search, UserPlus, Users, Wifi, WifiOff, X } from 'lucide-react-native';
import type { MessagingSocketConnectionState } from '@/services/realtime/messagingSocket';
import {
  colors,
  fontWeights,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  spacing,
  tabularNums,
  typography,
} from '@/theme';

export function MessagesInboxHeader({
  totalUnread,
  pendingRequestsCount,
  connectionState,
  filterValue,
  onChangeFilter,
  onOpenRequests,
  onOpenFriends,
  onReconnect,
}: {
  totalUnread: number;
  pendingRequestsCount: number;
  connectionState: MessagingSocketConnectionState;
  filterValue: string;
  onChangeFilter: (text: string) => void;
  onOpenRequests: () => void;
  onOpenFriends: () => void;
  onReconnect: () => void;
}) {
  const isLive = connectionState === 'connected';
  const isSyncing = connectionState === 'connecting' || connectionState === 'reconnecting';

  return (
    <View style={styles.wrap}>
      <View style={styles.topRow}>
        <View style={styles.titleBlock}>
          <View style={styles.titleRow}>
            <Text style={styles.title}>Messages</Text>
            {totalUnread > 0 ? (
              <View style={styles.unreadHeaderPill}>
                <Text style={[styles.unreadHeaderText, tabularNums]}>{totalUnread} unread</Text>
              </View>
            ) : null}
          </View>
          <Pressable
            onPress={!isLive ? onReconnect : undefined}
            disabled={isLive}
            style={styles.statusRow}
          >
            {isLive ? (
              <View style={[styles.dot, { backgroundColor: colors.status.live }]} />
            ) : isSyncing ? (
              <Wifi size={12} color={colors.accent.highlight} />
            ) : (
              <WifiOff size={12} color={colors.status.danger} />
            )}
            <Text
              style={[
                styles.statusText,
                !isLive && {
                  color: isSyncing ? colors.accent.highlight : colors.status.danger,
                },
              ]}
            >
              {isLive
                ? 'Live messaging connected'
                : isSyncing
                  ? 'Syncing conversations...'
                  : 'Offline · Tap to reconnect'}
            </Text>
          </Pressable>
        </View>

        <View style={styles.actionsRow}>
          <Pressable
            onPress={onOpenRequests}
            accessibilityRole="button"
            accessibilityLabel="Friend requests"
            style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
          >
            <UserPlus
              size={18}
              strokeWidth={iconTokens.strokeWidth}
              color={pendingRequestsCount > 0 ? colors.accent.secondary : colors.text.primary}
            />
            {pendingRequestsCount > 0 ? (
              <View style={styles.badge}>
                <Text style={[styles.badgeText, tabularNums]}>{pendingRequestsCount}</Text>
              </View>
            ) : null}
          </Pressable>

          <Pressable
            onPress={onOpenFriends}
            accessibilityRole="button"
            accessibilityLabel="Open friends to start conversation"
            style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
          >
            <Users size={18} strokeWidth={iconTokens.strokeWidth} color={colors.accent.primaryText} />
          </Pressable>
        </View>
      </View>

      <View style={styles.searchShell}>
        <Search size={16} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
        <TextInput
          value={filterValue}
          onChangeText={onChangeFilter}
          placeholder="Search conversations or @username..."
          placeholderTextColor={colors.text.muted}
          returnKeyType="search"
          autoCapitalize="none"
          style={styles.searchInput}
          accessibilityLabel="Filter conversations"
        />
        {filterValue ? (
          <Pressable
            onPress={() => onChangeFilter('')}
            accessibilityRole="button"
            accessibilityLabel="Clear conversation filter"
            hitSlop={8}
            style={({ pressed }) => [styles.clearBtn, pressed && styles.pressed]}
          >
            <X size={14} color={colors.text.secondary} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[1],
    paddingBottom: spacing.compact,
    gap: spacing.compact,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    backgroundColor: colors.bg.canvas,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.compact,
  },
  titleBlock: {
    flex: 1,
    gap: 3,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    ...typography.h1,
    color: colors.text.primary,
  },
  unreadHeaderPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radii.full,
    backgroundColor: colors.accent.secondarySubtle,
    borderWidth: 1,
    borderColor: colors.accent.secondaryBorder,
  },
  unreadHeaderText: {
    ...typography.micro,
    color: colors.accent.secondary,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: radii.full,
  },
  statusText: {
    ...typography.caption,
    fontSize: 12,
    color: colors.text.secondary,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  actionBtn: {
    width: layoutTokens.mobile.minTouchTarget,
    height: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.full,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    top: 4,
    right: 4,
    minWidth: 16,
    height: 16,
    borderRadius: radii.full,
    backgroundColor: colors.accent.secondary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  searchShell: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    borderRadius: radii.full,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  searchInput: {
    flex: 1,
    ...typography.body,
    color: colors.text.primary,
    paddingVertical: 8,
  },
  clearBtn: {
    width: 24,
    height: 24,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
