import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { ShieldBan } from 'lucide-react-native';
import { getPresetAvatar } from '@/constants/avatars';
import {
  colors,
  fontWeights,
  motion,
  radii,
  spacing,
  tabularNums,
  typography,
} from '@/theme';
import type { DmThreadSummary } from '@/types/api';

function formatRelativeTime(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diffSec < 60) return 'now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86_400) return `${Math.floor(diffSec / 3600)}h`;
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export const DmThreadCard = React.memo(function DmThreadCard({
  thread,
  onPress,
}: {
  thread: DmThreadSummary;
  onPress: () => void;
}) {
  const avatar = getPresetAvatar(thread.peer.avatarId);
  const hasUnread = thread.unreadCount > 0;
  const timeText = formatRelativeTime(thread.lastMessageAt);

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Open conversation with ${thread.peer.displayName}`}
      style={({ pressed }) => [
        styles.card,
        hasUnread && styles.cardUnread,
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.avatarWrap}>
        <Image
          source={avatar.image}
          style={[
            styles.avatar,
            hasUnread && styles.avatarUnread,
            thread.isBlocked && styles.avatarBlocked,
          ]}
        />
        {hasUnread ? <View style={styles.unreadDot} /> : null}
      </View>

      <View style={styles.contentCol}>
        <View style={styles.topLine}>
          <View style={styles.nameWrap}>
            <Text numberOfLines={1} style={styles.displayName}>
              {thread.peer.displayName}
            </Text>
            <Text numberOfLines={1} style={styles.username}>
              @{thread.peer.username}
            </Text>
          </View>
          {timeText ? (
            <Text
              style={[
                styles.timeText,
                tabularNums,
                hasUnread && { color: colors.accent.secondary },
              ]}
            >
              {timeText}
            </Text>
          ) : null}
        </View>

        <View style={styles.bottomLine}>
          {thread.isBlocked ? (
            <View style={styles.blockedRow}>
              <ShieldBan size={12} color={colors.status.danger} />
              <Text style={styles.blockedLabel}>Blocked conversation</Text>
            </View>
          ) : (
            <Text
              numberOfLines={1}
              style={[styles.previewText, hasUnread && styles.previewUnread]}
            >
              {thread.lastMessageBody ?? 'No messages yet · Say hello'}
            </Text>
          )}

          {hasUnread ? (
            <View style={styles.unreadBadge}>
              <Text style={[styles.unreadBadgeText, tabularNums]}>
                {thread.unreadCount > 99 ? '99+' : thread.unreadCount}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  card: {
    minHeight: 76,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    paddingHorizontal: spacing[2],
    paddingVertical: 12,
    borderRadius: radii.xl,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  cardUnread: {
    backgroundColor: colors.bg.elevated,
    borderColor: colors.accent.border,
  },
  avatarWrap: {
    position: 'relative',
  },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: radii.full,
    borderWidth: 2,
    borderColor: colors.border.default,
    backgroundColor: colors.bg.elevated,
  },
  avatarUnread: {
    borderColor: colors.accent.secondary,
  },
  avatarBlocked: {
    opacity: 0.55,
    borderColor: colors.status.dangerBorder,
  },
  unreadDot: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 14,
    height: 14,
    borderRadius: radii.full,
    backgroundColor: colors.accent.secondary,
    borderWidth: 2,
    borderColor: colors.bg.surface,
  },
  contentCol: {
    flex: 1,
    gap: 5,
  },
  topLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  nameWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  displayName: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
    flexShrink: 1,
  },
  username: {
    ...typography.caption,
    color: colors.text.muted,
    flexShrink: 1,
  },
  timeText: {
    ...typography.micro,
    color: colors.text.muted,
  },
  bottomLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  previewText: {
    ...typography.body,
    fontSize: 13.5,
    color: colors.text.secondary,
    flex: 1,
  },
  previewUnread: {
    color: colors.text.primary,
    fontWeight: fontWeights.semibold,
  },
  blockedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flex: 1,
  },
  blockedLabel: {
    ...typography.caption,
    color: colors.status.danger,
  },
  unreadBadge: {
    minWidth: 22,
    height: 22,
    borderRadius: radii.full,
    backgroundColor: colors.accent.secondary,
    paddingHorizontal: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadBadgeText: {
    ...typography.micro,
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
