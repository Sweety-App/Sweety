import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { ArrowLeft, MoreVertical, ShieldBan, Wifi, WifiOff } from 'lucide-react-native';
import { getPresetAvatar } from '@/constants/avatars';
import type { MessagingSocketConnectionState } from '@/services/realtime/messagingSocket';
import {
  colors,
  fontWeights,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  spacing,
  typography,
} from '@/theme';
import type { DmThreadSummary } from '@/types/api';

export function DmThreadHeader({
  thread,
  connectionState,
  onBack,
  onOpenProfile,
  onOpenMenu,
  onReconnect,
}: {
  thread?: DmThreadSummary;
  connectionState: MessagingSocketConnectionState;
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenMenu: () => void;
  onReconnect: () => void;
}) {
  const isLive = connectionState === 'connected';
  const isSyncing = connectionState === 'connecting' || connectionState === 'reconnecting';
  const avatar = getPresetAvatar(thread?.peer.avatarId);

  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <Pressable
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel="Back to messages"
          style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
        </Pressable>

        <Pressable
          onPress={onOpenProfile}
          disabled={!thread}
          accessibilityRole="button"
          accessibilityLabel={
            thread ? `Open profile for ${thread.peer.displayName}` : 'Conversation header'
          }
          style={({ pressed }) => [styles.peerBtn, pressed && styles.pressed]}
        >
          {thread ? (
            <Image
              source={avatar.image}
              style={[styles.avatar, thread.isBlocked && styles.avatarBlocked]}
            />
          ) : null}

          <View style={styles.peerCopy}>
            <View style={styles.nameLine}>
              <Text numberOfLines={1} style={styles.peerName}>
                {thread?.peer.displayName ?? 'Direct Message'}
              </Text>
              {thread?.isBlocked ? (
                <View style={styles.blockedPill}>
                  <ShieldBan size={10} color={colors.status.danger} />
                  <Text style={styles.blockedText}>Blocked</Text>
                </View>
              ) : null}
            </View>
            <View style={styles.metaLine}>
              {thread ? (
                <Text numberOfLines={1} style={styles.handle}>
                  @{thread.peer.username}
                </Text>
              ) : null}
              <Pressable
                onPress={!isLive ? onReconnect : undefined}
                disabled={isLive}
                style={styles.syncChip}
              >
                {isLive ? (
                  <View style={[styles.dot, { backgroundColor: colors.status.live }]} />
                ) : isSyncing ? (
                  <Wifi size={10} color={colors.accent.highlight} />
                ) : (
                  <WifiOff size={10} color={colors.status.danger} />
                )}
                <Text
                  style={[
                    styles.syncText,
                    !isLive && {
                      color: isSyncing ? colors.accent.highlight : colors.status.danger,
                    },
                  ]}
                >
                  {isLive ? 'Live' : isSyncing ? 'Syncing' : 'Offline'}
                </Text>
              </Pressable>
            </View>
          </View>
        </Pressable>

        {thread ? (
          <Pressable
            onPress={onOpenMenu}
            accessibilityRole="button"
            accessibilityLabel="Conversation actions"
            style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
          >
            <MoreVertical
              size={19}
              strokeWidth={iconTokens.strokeWidth}
              color={colors.text.primary}
            />
          </Pressable>
        ) : (
          <View style={styles.placeholderBtn} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[1],
    paddingBottom: spacing.compact,
    backgroundColor: colors.bg.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  iconBtn: {
    width: layoutTokens.mobile.minTouchTarget,
    height: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  placeholderBtn: {
    width: layoutTokens.mobile.minTouchTarget,
    height: layoutTokens.mobile.minTouchTarget,
  },
  peerBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: radii.full,
    borderWidth: 1.5,
    borderColor: colors.accent.border,
    backgroundColor: colors.bg.elevated,
  },
  avatarBlocked: {
    opacity: 0.5,
    borderColor: colors.status.dangerBorder,
  },
  peerCopy: {
    flex: 1,
    gap: 2,
  },
  nameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  peerName: {
    ...typography.h3,
    color: colors.text.primary,
    flexShrink: 1,
  },
  blockedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radii.full,
    backgroundColor: colors.status.dangerSubtle,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
  },
  blockedText: {
    ...typography.micro,
    fontSize: 10,
    color: colors.status.danger,
  },
  metaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  handle: {
    ...typography.caption,
    color: colors.text.secondary,
    flexShrink: 1,
  },
  syncChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: radii.full,
  },
  syncText: {
    ...typography.micro,
    fontWeight: fontWeights.semibold,
    color: colors.status.live,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
