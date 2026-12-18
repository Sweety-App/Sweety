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
        colors={['#3E1535', '#22131E']}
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
              <Gift size={11} strokeWidth={2.2} color="#FCD34D" />
              <Text style={styles.giftBadgeText}>GIFT</Text>
              <Sparkles size={10} color={colors.brand.accent} />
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
                isSelf ? { color: '#FFE4EC' } : { color: colors.stage.textPrimary },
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
                  color={colors.stage.textSecondary}
                />
              </Pressable>
            ) : null}
          </View>
        </View>

        <Text style={styles.msgBody}>{item.body}</Text>

        {isSelf && deliveryStatus === 'sending' ? (
          <View style={styles.statusRow}>
            <ActivityIndicator size={10} color="#FFE4EC" />
            <Text style={styles.sendingText}>Sending...</Text>
          </View>
        ) : isSelf && deliveryStatus === 'sent' ? (
          <View style={styles.statusRow}>
            <Check size={11} color="#6EE7B7" />
            <Text style={styles.sentText}>Sent</Text>
          </View>
        ) : isSelf && deliveryStatus === 'failed' ? (
          <View style={styles.failedWrap}>
            <View style={styles.failedMsgRow}>
              <AlertCircle size={12} color="#FCA5A5" />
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
                  <RotateCcw size={11} color={colors.brand.onPrimary} />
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
                  <X size={11} color={colors.stage.textSecondary} />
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
    backgroundColor: colors.stage.chip,
    borderWidth: 1,
    borderColor: colors.stage.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.compact,
    paddingVertical: 4,
    marginVertical: 2,
  },
  systemText: {
    ...typography.caption,
    color: colors.stage.textMuted,
    textAlign: 'center',
  },
  giftCard: {
    borderWidth: 1,
    borderColor: 'rgba(252, 211, 77, 0.36)',
    padding: spacing.compact,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  giftAvatar: {
    width: 38,
    height: 38,
    borderRadius: radii.md,
    borderWidth: 2,
    borderColor: '#FCD34D',
    backgroundColor: colors.stage.chip,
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
    backgroundColor: 'rgba(245, 158, 11, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(252, 211, 77, 0.4)',
    borderRadius: radii.md,
    paddingHorizontal: 7,
    paddingVertical: 1.5,
  },
  giftBadgeText: {
    ...typography.micro,
    color: '#FCD34D',
  },
  giftSender: {
    ...typography.label,
    fontSize: 13,
    color: '#FCD34D',
  },
  giftBody: {
    ...typography.body,
    color: colors.stage.textPrimary,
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
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: colors.stage.border,
    backgroundColor: colors.stage.chip,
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
    backgroundColor: colors.stage.elevated,
    borderColor: colors.stage.border,
    borderBottomLeftRadius: 6,
  },
  bubbleSelf: {
    backgroundColor: 'rgba(184, 13, 72, 0.34)',
    borderColor: 'rgba(217, 56, 90, 0.56)',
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
    color: colors.stage.textMuted,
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
    color: colors.stage.textMuted,
  },
  reportBtn: {
    width: 24,
    height: 24,
    borderRadius: radii.md,
    backgroundColor: colors.stage.chip,
    alignItems: 'center',
    justifyContent: 'center',
  },
  msgBody: {
    ...typography.body,
    color: colors.stage.textPrimary,
  },
  bubbleFailed: {
    borderColor: 'rgba(248, 113, 113, 0.42)',
    backgroundColor: 'rgba(185, 28, 28, 0.24)',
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
    color: '#FFE4EC',
  },
  sentText: {
    ...typography.micro,
    color: '#6EE7B7',
  },
  failedWrap: {
    marginTop: 4,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: 'rgba(248, 113, 113, 0.36)',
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
    color: '#FCA5A5',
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
  retryPillText: {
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
    backgroundColor: colors.stage.chip,
    borderWidth: 1,
    borderColor: colors.stage.border,
  },
  dismissPillText: {
    ...typography.micro,
    color: colors.stage.textSecondary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
