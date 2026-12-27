
import React from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { AlertCircle, Check, MoreHorizontal, RotateCcw, X } from 'lucide-react-native';
import { getPresetAvatar } from '@/constants/avatars';
import {
  colors,
  fontWeights,
  iconTokens,
  motion,
  radii,
  spacing,
  tabularNums,
  typography,
} from '@/theme';
import type { DmMessage, UserSummary } from '@/types/api';
import { RoomInvitationCard } from '@/screens/dm-thread/RoomInvitationCard';
import { parseRoomInvitation } from '@/utils/roomInvitation';

function formatMessageTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const DmMessageBubble = React.memo(function DmMessageBubble({
  item,
  isSelf,
  peer,
  onPressAvatar,
  onPressMessageMenu,
  onPressRetry,
  onPressDismiss,
  onPressJoinRoom,
}: {
  item: DmMessage;
  isSelf: boolean;
  peer?: UserSummary;
  onPressAvatar: () => void;
  onPressMessageMenu: (message: DmMessage) => void;
  onPressRetry: (message: DmMessage) => void;
  onPressDismiss: (message: DmMessage) => void;
  onPressJoinRoom: (sessionId: string) => void;
}) {
  const deliveryStatus = item.clientStatus ?? 'sent';
  const timeText = formatMessageTime(item.createdAt);
  const avatar = getPresetAvatar(peer?.avatarId);
  const isBerryBubble = isSelf && deliveryStatus !== 'failed';


  return (
    <View style={[styles.rowOuter, isSelf && styles.rowOuterSelf]}>
      {!isSelf ? (
        <Pressable
          onPress={onPressAvatar}
          accessibilityRole="button"
          accessibilityLabel={`Open profile for ${peer?.displayName ?? 'user'}`}
          style={({ pressed }) => [pressed && styles.pressed]}
        >
          <Image source={avatar.image} style={styles.avatar} />
        </Pressable>
      ) : null}

      <View
        style={[
          styles.bubble,
          isSelf ? styles.bubbleSelf : styles.bubblePeer,
          deliveryStatus === 'failed' && styles.bubbleFailed,
        ]}
      >
        <View style={styles.topRow}>
          <Text style={[styles.senderLabel, isBerryBubble && styles.berryTextMuted]}>
            {isSelf ? 'You' : (peer?.displayName ?? 'Peer')}
          </Text>
          <View style={styles.metaRight}>
            <Text style={[styles.timeText, isBerryBubble && styles.berryTextMuted, tabularNums]}>
              {timeText}
            </Text>
            {!isSelf ? (
              <Pressable
                onPress={() => onPressMessageMenu(item)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Direct message options"
                style={({ pressed }) => [styles.menuBtn, pressed && styles.pressed]}
              >
                <MoreHorizontal
                  size={13}
                  strokeWidth={iconTokens.strokeWidth}
                  color={colors.text.secondary}
                />
              </Pressable>
            ) : null}
          </View>
        </View>

        {parseRoomInvitation(item.body) ? (
          <RoomInvitationCard
            body={item.body}
            onJoin={onPressJoinRoom}
          />
        ) : (
          <Text style={[styles.body, isBerryBubble && styles.berryTextPrimary]}>
            {item.body}
          </Text>
        )}

        {isSelf && deliveryStatus === 'sending' ? (
          <View style={styles.statusRow}>
            <ActivityIndicator size={10} color={colors.brand.onPrimary} />
            <Text style={styles.sendingText}>Sending...</Text>
          </View>
        ) : isSelf && deliveryStatus === 'sent' ? (
          <View style={styles.statusRow}>
            <Check size={11} color="#A7F3D0" />
            <Text style={styles.sentText}>Sent</Text>
          </View>
        ) : isSelf && deliveryStatus === 'failed' ? (
          <View style={styles.failedWrap}>
            <View style={styles.failedInfo}>
              <AlertCircle size={12} color={colors.status.danger} />
              <Text numberOfLines={2} style={styles.failedError}>
                {item.localError ?? 'Failed to send message'}
              </Text>
            </View>
            <View style={styles.failedActions}>
              <Pressable
                onPress={() => onPressRetry(item)}
                accessibilityRole="button"
                accessibilityLabel="Retry sending direct message"
                style={({ pressed }) => [styles.retryPill, pressed && styles.pressed]}
              >
                <RotateCcw size={11} color={colors.brand.onPrimary} />
                <Text style={styles.retryText}>Retry</Text>
              </Pressable>
              <Pressable
                onPress={() => onPressDismiss(item)}
                accessibilityRole="button"
                accessibilityLabel="Dismiss failed direct message"
                style={({ pressed }) => [styles.dismissPill, pressed && styles.pressed]}
              >
                <X size={11} color={colors.text.secondary} />
                <Text style={styles.dismissText}>Remove</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  rowOuter: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    maxWidth: '90%',
  },
  rowOuterSelf: {
    alignSelf: 'flex-end',
  },
  avatar: {
    width: 32,
    height: 32,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: colors.border.default,
    backgroundColor: colors.bg.elevated,
  },
  bubble: {
    minWidth: 144,
    flexShrink: 1,
    borderRadius: radii.lg,
    borderWidth: 1,
    paddingHorizontal: spacing.compact,
    paddingVertical: 10,
    gap: 4,
  },
  bubblePeer: {
    backgroundColor: colors.bg.surface,
    borderColor: colors.border.subtle,
    borderBottomLeftRadius: 6,
  },
  bubbleSelf: {
    backgroundColor: colors.brand.primary,
    borderColor: colors.brand.primaryPressed,
    borderBottomRightRadius: 6,
  },
  bubbleFailed: {
    backgroundColor: colors.status.dangerSubtle,
    borderColor: colors.status.dangerBorder,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  senderLabel: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.text.secondary,
  },
  metaRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  timeText: {
    ...typography.micro,
    color: colors.text.muted,
  },
  menuBtn: {
    width: 24,
    height: 24,
    borderRadius: radii.md,
    backgroundColor: colors.bg.elevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    ...typography.body,
    color: colors.text.primary,
  },
  berryTextPrimary: {
    color: colors.brand.onPrimary,
  },
  berryTextMuted: {
    color: 'rgba(255, 255, 255, 0.80)',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 4,
    marginTop: 2,
  },
  sendingText: {
    ...typography.micro,
    color: 'rgba(255, 255, 255, 0.90)',
  },
  sentText: {
    ...typography.micro,
    color: '#A7F3D0',
  },
  failedWrap: {
    marginTop: 4,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: colors.status.dangerBorder,
    gap: 6,
  },
  failedInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  failedError: {
    ...typography.caption,
    fontSize: 12,
    color: colors.status.danger,
    flex: 1,
  },
  failedActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  retryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.md,
    backgroundColor: colors.brand.primary,
  },
  retryText: {
    ...typography.micro,
    color: colors.brand.onPrimary,
  },
  dismissPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.md,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  dismissText: {
    ...typography.micro,
    color: colors.text.secondary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
