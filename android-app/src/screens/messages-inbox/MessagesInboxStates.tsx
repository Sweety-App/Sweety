import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronRight, MessageSquarePlus, RefreshCw, UserPlus, WifiOff } from 'lucide-react-native';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import {
  colors,
  fontWeights,
  gradients,
  iconTokens,
  motion,
  radii,
  spacing,
  typography,
} from '@/theme';

export function InboxRequestsBanner({
  count,
  onPress,
}: {
  count: number;
  onPress: () => void;
}) {
  if (count <= 0) return null;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Review ${count} pending friend requests`}
      style={({ pressed }) => [pressed && styles.pressed]}
    >
      <SoftGradientSurface
        colors={['#3A1447', '#21143B']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        borderRadius={radii.lg}
        style={styles.requestBanner}
      >
        <View style={styles.requestOrb}>
          <UserPlus size={18} color={colors.accent.secondary} />
        </View>
        <View style={styles.requestCopy}>
          <Text style={styles.requestTitle}>
            {count} pending friend {count === 1 ? 'request' : 'requests'}
          </Text>
          <Text style={styles.requestSub}>Review and accept to unlock friends-only messaging</Text>
        </View>
        <ChevronRight size={18} color={colors.text.secondary} />
      </SoftGradientSurface>
    </Pressable>
  );
}

export function InboxLoadingView() {
  return (
    <View style={styles.centerBox}>
      <ActivityIndicator size="large" color={colors.accent.primaryText} />
      <Text style={styles.loadingText}>Loading conversations...</Text>
    </View>
  );
}

export function InboxErrorCard({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <View style={styles.statePad}>
      <View style={styles.errorCard}>
        <WifiOff size={26} color={colors.status.danger} />
        <Text style={styles.stateTitle}>Could not load messages</Text>
        <Text style={styles.stateBody}>{message}</Text>
        <Pressable
          onPress={onRetry}
          accessibilityRole="button"
          style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
        >
          <RefreshCw size={15} color={colors.text.primary} />
          <Text style={styles.primaryBtnText}>Retry</Text>
        </Pressable>
      </View>
    </View>
  );
}

export function InboxEmptyState({
  hasFilter,
  onClearFilter,
  onOpenFriends,
}: {
  hasFilter: boolean;
  onClearFilter: () => void;
  onOpenFriends: () => void;
}) {
  return (
    <SoftGradientSurface
      colors={gradients.studioSurface.colors}
      start={gradients.studioSurface.start}
      end={gradients.studioSurface.end}
      borderRadius={radii.xl}
      style={styles.emptyCard}
    >
      <View style={styles.emptyOrb}>
        <MessageSquarePlus
          size={26}
          strokeWidth={iconTokens.strokeWidth}
          color={colors.accent.primaryText}
        />
      </View>
      <Text style={styles.stateTitle}>
        {hasFilter ? 'No matching conversations' : 'No direct messages yet'}
      </Text>
      <Text style={styles.stateBody}>
        {hasFilter
          ? 'No threads matched that display name or @username.'
          : 'Open a friend profile or tap someone in a live room to start a private conversation.'}
      </Text>
      <Pressable
        onPress={hasFilter ? onClearFilter : onOpenFriends}
        accessibilityRole="button"
        style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
      >
        <Text style={styles.primaryBtnText}>
          {hasFilter ? 'Clear Filter' : 'Find Friends'}
        </Text>
      </Pressable>
    </SoftGradientSurface>
  );
}

const styles = StyleSheet.create({
  requestBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    padding: spacing[2],
    borderWidth: 1,
    borderColor: colors.accent.secondaryBorder,
  },
  requestOrb: {
    width: 38,
    height: 38,
    borderRadius: radii.full,
    backgroundColor: colors.accent.secondarySubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  requestCopy: {
    flex: 1,
    gap: 2,
  },
  requestTitle: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  requestSub: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.compact,
  },
  loadingText: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  statePad: {
    padding: spacing[2],
  },
  errorCard: {
    backgroundColor: colors.bg.surface,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
    padding: spacing[3],
    alignItems: 'center',
    gap: spacing.compact,
  },
  emptyCard: {
    borderWidth: 1,
    borderColor: colors.border.glass,
    padding: spacing[3],
    alignItems: 'center',
    gap: spacing.compact,
  },
  emptyOrb: {
    width: 58,
    height: 58,
    borderRadius: radii.full,
    backgroundColor: colors.accent.subtle,
    borderWidth: 1,
    borderColor: colors.accent.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stateTitle: {
    ...typography.h3,
    color: colors.text.primary,
    textAlign: 'center',
  },
  stateBody: {
    ...typography.body,
    color: colors.text.secondary,
    textAlign: 'center',
  },
  primaryBtn: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: spacing[3],
    borderRadius: radii.full,
    backgroundColor: colors.accent.primary,
    marginTop: spacing[1],
  },
  primaryBtnText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
