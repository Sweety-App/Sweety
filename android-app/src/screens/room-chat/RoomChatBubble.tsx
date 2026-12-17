import React from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  AlertCircle,
  Check,
  Gift,
  MoreHorizontal,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react-native';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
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
import type { RoomChatMessage } from '@/types/api';

function formatMessageTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const RoomChatBubble = React.memo(function RoomChatBubble({
  item,
  isSelf,
  onPressAvatar,
  onPressReport,
  onPressRetry,
  onPressDismiss,
}: {
  item: RoomChatMessage;
  isSelf: boolean;
  onPressAvatar: (userId: string) => void;
  onPressReport: (message: RoomChatMessage) => void;
  onPressRetry?: (message: RoomChatMessage) => void;
  onPressDismiss?: (message: RoomChatMessage) => void;
}) {
  const timestamp = formatMessageTime(item.createdAt);
  const avatar = getPresetAvatar(item.sender.avatarId);
  const deliveryStatus = item.clientStatus ?? 'sent';

  if (item.kind === 'system') {
    return (
      <View style={styles.systemWrap}>
        <Text style={styles.systemText}>{item.body}</Text>
      </View>
    );
  }

  if (item.kind === 'gift') {
    return (
      <SoftGradientSurface
        colors={['#3A1447', '#1F1138']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        borderRadius={radii.lg}
        style={styles.giftCard}
      >
        <Pressable
          onPress={() => onPressAvatar(item.sender.id)}
          accessibilityRole="button"
          accessibilityLabel={`Open profile for ${item.sender.displayName}`}
          style={({ pressed }) => [pressed && styles.pressed]}
        >
          <Image source={avatar.image} style={styles.giftAvatar} />
        </Pressable>

        <View style={styles.giftCopy}>
          <View style={styles.giftHeader}>
            <View style={styles.giftBadge}>
              <Gift size={11} strokeWidth={2.2} color={colors.accent.highlight} />
              <Text style={styles.giftBadgeText}>GIFT</Text>
              <Sparkles size={10} color={colors.accent.secondary} />
            </View>
            <Text style={[styles.timeText, tabularNums]}>{timestamp}</Text>
          </View>
          <Text style={styles.giftSender}>{item.sender.displayName}</Text>
          <Text style={styles.giftBody}>{item.body}</Text>
        </View>
      </SoftGradientSurface>
    );
  }

  return (
    <View style={[styles.rowOuter, isSelf && styles.rowOuterSelf]}>
      {!isSelf ? (
        <Pressable
          onPress={() => onPressAvatar(item.sender.id)}
          accessibilityRole="button"
          accessibilityLabel={`Open profile for ${item.sender.displayName}`}
          style={({ pressed }) => [pressed && styles.pressed]}
        >
          <Image source={avatar.image} style={styles.avatar} />
        </Pressable>
      ) : null}

      <View
        style={[
          styles.bubble,
          isSelf ? styles.bubbleSelf : styles.bubbleOther,
          deliveryStatus === 'failed' && styles.bubbleFailed,
        ]}
      >
        <View style={styles.bubbleTop}>
          <Pressable
            onPress={() => onPressAvatar(item.sender.id)}
            disabled={isSelf}
            style={styles.senderBtn}
          >
            <Text
              numberOfLines={1}
              style={[
                styles.senderName,
                isSelf ? { color: colors.accent.primaryText } : { color: colors.text.primary },
              ]}
            >
              {isSelf ? 'You' : item.sender.displayName}
            </Text>
            {!isSelf ? (
              <Text numberOfLines={1} style={styles.senderHandle}>
                @{item.sender.username}
              </Text>
            ) : null}
          </Pressable>

          <View style={styles.bubbleMetaRight}>
            <Text style={[styles.timeText, tabularNums]}>{timestamp}</Text>
            {!isSelf ? (
              <Pressable
                onPress={() => onPressReport(item)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={`Report message or open options for ${item.sender.displayName}`}
                style={({ pressed }) => [styles.reportBtn, pressed && styles.pressed]}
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

        <Text style={styles.msgBody}>{item.body}</Text>

        {isSelf && deliveryStatus === 'sending' ? (
          <View style={styles.statusRow}>
            <ActivityIndicator size={10} color={colors.accent.primaryText} />
            <Text style={styles.sendingText}>Sending...</Text>
          </View>
        ) : isSelf && deliveryStatus === 'sent' ? (
          <View style={styles.statusRow}>
            <Check size={11} color={colors.status.live} />
            <Text style={styles.sentText}>Sent</Text>
          </View>
        ) : isSelf && deliveryStatus === 'failed' ? (
          <View style={styles.failedWrap}>
            <View style={styles.failedMsgRow}>
              <AlertCircle size={12} color={colors.status.danger} />
              <Text numberOfLines={2} style={styles.failedText}>
                {item.localError ?? 'Failed to deliver'}
              </Text>
            </View>
            <View style={styles.failedActions}>
              {onPressRetry ? (
                <Pressable
                  onPress={() => onPressRetry(item)}
                  accessibilityRole="button"
                  accessibilityLabel="Retry sending message"
                  style={({ pressed }) => [styles.retryPill, pressed && styles.pressed]}
                >
                  <RotateCcw size={11} color={colors.text.primary} />
                  <Text style={styles.retryPillText}>Retry</Text>
                </Pressable>
              ) : null}
              {onPressDismiss ? (
                <Pressable
                  onPress={() => onPressDismiss(item)}
                  accessibilityRole="button"
                  accessibilityLabel="Dismiss failed message"
                  style={({ pressed }) => [styles.dismissPill, pressed && styles.pressed]}
                >
                  <X size={11} color={colors.text.secondary} />
                  <Text style={styles.dismissPillText}>Remove</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  systemWrap: {
    alignSelf: 'center',
    backgroundColor: colors.bg.subtle,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.full,
    paddingHorizontal: spacing.compact,
    paddingVertical: 4,
    marginVertical: 2,
  },
  systemText: {
    ...typography.caption,
    color: colors.text.muted,
    textAlign: 'center',
  },
  giftCard: {
    borderWidth: 1,
    borderColor: colors.accent.highlightBorder,
    padding: spacing.compact,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  giftAvatar: {
    width: 38,
    height: 38,
    borderRadius: radii.full,
    borderWidth: 2,
    borderColor: colors.accent.highlight,
    backgroundColor: colors.bg.elevated,
  },
  giftCopy: {
    flex: 1,
    gap: 2,
  },
  giftHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  giftBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.accent.highlightSubtle,
    borderWidth: 1,
    borderColor: colors.accent.highlightBorder,
    borderRadius: radii.full,
    paddingHorizontal: 7,
    paddingVertical: 1.5,
  },
  giftBadgeText: {
    ...typography.micro,
    color: colors.accent.highlight,
  },
  giftSender: {
    ...typography.label,
    fontSize: 13,
    color: colors.accent.highlight,
  },
  giftBody: {
    ...typography.body,
    color: colors.text.primary,
  },
  rowOuter: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    maxWidth: '94%',
  },
  rowOuterSelf: {
    alignSelf: 'flex-end',
  },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: radii.full,
    borderWidth: 1.5,
    borderColor: colors.border.default,
    backgroundColor: colors.bg.elevated,
  },
  bubble: {
    flexShrink: 1,
    minWidth: 150,
    borderRadius: radii.lg,
    borderWidth: 1,
    paddingHorizontal: spacing.compact,
    paddingVertical: 9,
    gap: 4,
  },
  bubbleOther: {
    backgroundColor: colors.bg.surface,
    borderColor: colors.border.subtle,
    borderBottomLeftRadius: 6,
  },
  bubbleSelf: {
    backgroundColor: 'rgba(147, 51, 255, 0.22)',
    borderColor: colors.accent.border,
    borderBottomRightRadius: 6,
  },
  bubbleTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  senderBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  senderName: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    flexShrink: 1,
  },
  senderHandle: {
    ...typography.caption,
    fontSize: 11,
    color: colors.text.muted,
    flexShrink: 1,
  },
  bubbleMetaRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  timeText: {
    ...typography.micro,
    fontWeight: fontWeights.medium,
    color: colors.text.muted,
  },
  reportBtn: {
    width: 24,
    height: 24,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  msgBody: {
    ...typography.body,
    color: colors.text.primary,
  },
  bubbleFailed: {
    borderColor: colors.status.dangerBorder,
    backgroundColor: colors.status.dangerSubtle,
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
    color: colors.accent.primaryText,
  },
  sentText: {
    ...typography.micro,
    color: colors.status.live,
  },
  failedWrap: {
    marginTop: 4,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: colors.status.dangerBorder,
    gap: 6,
  },
  failedMsgRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  failedText: {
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
    borderRadius: radii.full,
    backgroundColor: colors.accent.primary,
  },
  retryPillText: {
    ...typography.micro,
    color: colors.text.primary,
  },
  dismissPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  dismissPillText: {
    ...typography.micro,
    color: colors.text.secondary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
