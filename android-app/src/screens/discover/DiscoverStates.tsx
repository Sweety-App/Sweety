import React, { useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Mic, Radio, RefreshCw, Users, WifiOff } from 'lucide-react-native';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { type RoomCategory } from '@/types/api';
import {
  colors,
  fontWeights,
  gradients,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  spacing,
  typography,
} from '@/theme';

export function DiscoverLoadingSkeletons() {
  const pulse = useRef(new Animated.Value(0.45)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.9,
          duration: motion.durations.shimmer * 0.5,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.45,
          duration: motion.durations.shimmer * 0.5,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  return (
    <View style={styles.skeletonWrap} accessibilityLabel="Loading live voice rooms">
      <Animated.View style={[styles.featuredSkeleton, { opacity: pulse }]}>
        <View style={[styles.bone, styles.boneChip]} />
        <View style={[styles.bone, styles.boneTitle]} />
        <View style={[styles.bone, styles.boneSubtitle]} />
        <View style={styles.boneRow}>
          <View style={styles.boneAvatar} />
          <View style={[styles.bone, styles.boneHost]} />
        </View>
      </Animated.View>

      {[0, 1, 2].map((idx) => (
        <Animated.View key={idx} style={[styles.cardSkeleton, { opacity: pulse }]}>
          <View style={[styles.bone, styles.boneChip]} />
          <View style={[styles.bone, styles.boneTitle]} />
          <View style={styles.boneRow}>
            <View style={styles.boneAvatarSm} />
            <View style={[styles.bone, styles.boneHost]} />
          </View>
        </Animated.View>
      ))}
    </View>
  );
}

export interface DiscoverEmptyStateProps {
  selectedCategory: RoomCategory | 'all';
  friendsActiveOnly: boolean;
  onClearFriends: () => void;
  onClearCategory: () => void;
  onCreateRoom: () => void;
}

export function DiscoverEmptyState({
  selectedCategory,
  friendsActiveOnly,
  onClearFriends,
  onClearCategory,
  onCreateRoom,
}: DiscoverEmptyStateProps) {
  const headline = friendsActiveOnly
    ? 'No friends are live right now'
    : selectedCategory !== 'all'
      ? `No live ${selectedCategory} rooms yet`
      : 'Quiet night in the studio';

  const body = friendsActiveOnly
    ? 'None of your friends are hosting or speaking at the moment. Switch back to all stages or open a room for them.'
    : selectedCategory !== 'all'
      ? 'Start the conversation in this category or switch filters to explore other live stages.'
      : 'Be the first voice on air tonight. Create a lounge and invite listeners in.';

  return (
    <View style={styles.stateWrap}>
      <SoftGradientSurface
        colors={gradients.studioSurface.colors}
        start={gradients.studioSurface.start}
        end={gradients.studioSurface.end}
        borderRadius={radii.xl}
        style={styles.stateCard}
      >
        <View style={styles.emptyOrb}>
          {friendsActiveOnly ? (
            <Users size={26} strokeWidth={iconTokens.strokeWidth} color={colors.accent.secondary} />
          ) : (
            <Radio size={26} strokeWidth={iconTokens.strokeWidth} color={colors.accent.primaryText} />
          )}
        </View>
        <Text style={styles.stateTitle}>{headline}</Text>
        <Text style={styles.stateBody}>{body}</Text>

        <View style={styles.emptyActions}>
          {friendsActiveOnly ? (
            <Pressable
              onPress={onClearFriends}
              accessibilityRole="button"
              style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
            >
              <Text style={styles.secondaryBtnText}>Show All Live Rooms</Text>
            </Pressable>
          ) : selectedCategory !== 'all' ? (
            <Pressable
              onPress={onClearCategory}
              accessibilityRole="button"
              style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
            >
              <Text style={styles.secondaryBtnText}>All Categories</Text>
            </Pressable>
          ) : null}

          <Pressable
            onPress={onCreateRoom}
            accessibilityRole="button"
            style={({ pressed }) => [pressed && styles.pressed]}
          >
            <SoftGradientSurface
              colors={gradients.brandPulse.colors}
              start={gradients.brandPulse.start}
              end={gradients.brandPulse.end}
              borderRadius={radii.md}
              style={styles.primaryBtn}
            >
              <Mic size={16} strokeWidth={2.1} color={colors.brand.onPrimary} />
              <Text style={styles.primaryBtnText}>Create Room</Text>
            </SoftGradientSurface>
          </Pressable>
        </View>
      </SoftGradientSurface>
    </View>
  );
}

export interface DiscoverErrorStateProps {
  message: string;
  onRetry: () => void;
}

export function DiscoverErrorState({ message, onRetry }: DiscoverErrorStateProps) {
  return (
    <View style={styles.stateWrap}>
      <View style={styles.errorCard}>
        <View style={styles.errorOrb}>
          <WifiOff size={24} strokeWidth={iconTokens.strokeWidth} color={colors.status.danger} />
        </View>
        <Text style={styles.stateTitle}>Unable to load live stages</Text>
        <Text style={styles.stateBody}>{message}</Text>
        <Pressable
          onPress={onRetry}
          accessibilityRole="button"
          style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
        >
          <RefreshCw size={15} strokeWidth={2} color={colors.brand.onPrimary} />
          <Text style={styles.retryBtnText}>Try Again</Text>
        </Pressable>
      </View>
    </View>
  );
}

export interface DiscoverPaginationFooterProps {
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  hasNextPage: boolean;
  hasItems: boolean;
  errorMessage?: string;
  onRetryNextPage: () => void;
}

export function DiscoverPaginationFooter({
  isFetchingNextPage,
  isFetchNextPageError,
  hasNextPage,
  hasItems,
  errorMessage,
  onRetryNextPage,
}: DiscoverPaginationFooterProps) {
  if (isFetchingNextPage) {
    return (
      <View style={styles.footerWrap}>
        <ActivityIndicator size="small" color={colors.accent.primaryText} />
        <Text style={styles.footerText}>Loading more live rooms...</Text>
      </View>
    );
  }

  if (isFetchNextPageError) {
    return (
      <View style={styles.footerErrorCard}>
        <Text style={styles.footerErrorText}>{errorMessage || 'Could not load more rooms.'}</Text>
        <Pressable
          onPress={onRetryNextPage}
          accessibilityRole="button"
          style={({ pressed }) => [styles.footerRetryBtn, pressed && styles.pressed]}
        >
          <Text style={styles.footerRetryText}>Retry</Text>
        </Pressable>
      </View>
    );
  }

  if (!hasNextPage && hasItems) {
    return (
      <View style={styles.footerWrap}>
        <Text style={styles.footerEndText}>You have reached the end of live stages</Text>
      </View>
    );
  }

  return null;
}

const styles = StyleSheet.create({
  skeletonWrap: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    gap: spacing.compact,
  },
  featuredSkeleton: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.xl,
    padding: spacing[2],
    gap: spacing.compact,
    minHeight: 190,
  },
  cardSkeleton: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.lg,
    padding: spacing[2],
    gap: spacing.compact,
  },
  bone: {
    backgroundColor: colors.bg.elevated,
    borderRadius: radii.sm,
  },
  boneChip: {
    width: 92,
    height: 20,
    borderRadius: radii.md,
  },
  boneTitle: {
    width: '78%',
    height: 22,
  },
  boneSubtitle: {
    width: '52%',
    height: 16,
  },
  boneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    marginTop: 4,
  },
  boneAvatar: {
    width: 42,
    height: 42,
    borderRadius: radii.md,
    backgroundColor: colors.bg.elevated,
  },
  boneAvatarSm: {
    width: 34,
    height: 34,
    borderRadius: radii.md,
    backgroundColor: colors.bg.elevated,
  },
  boneHost: {
    width: 140,
    height: 14,
  },
  stateWrap: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[2],
  },
  stateCard: {
    borderWidth: 1,
    borderColor: colors.border.glass,
    padding: spacing[3],
    alignItems: 'center',
    gap: spacing.compact,
  },
  errorCard: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
    borderRadius: radii.xl,
    padding: spacing[3],
    alignItems: 'center',
    gap: spacing.compact,
  },
  emptyOrb: {
    width: 58,
    height: 58,
    borderRadius: radii.md,
    backgroundColor: colors.accent.subtle,
    borderWidth: 1,
    borderColor: colors.accent.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorOrb: {
    width: 58,
    height: 58,
    borderRadius: radii.md,
    backgroundColor: colors.status.dangerSubtle,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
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
  emptyActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spacing[1],
    marginTop: spacing[1],
  },
  primaryBtn: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: spacing[2],
    borderRadius: radii.md,
  },
  primaryBtnText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.brand.onPrimary,
  },
  secondaryBtn: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing[2],
    borderRadius: radii.md,
    backgroundColor: colors.brand.secondaryBg,
    borderWidth: 1,
    borderColor: colors.brand.secondaryBorder,
  },
  secondaryBtnText: {
    ...typography.label,
    color: colors.brand.secondaryText,
  },
  retryBtn: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: spacing[2],
    borderRadius: radii.md,
    backgroundColor: colors.brand.primary,
  },
  retryBtnText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.brand.onPrimary,
  },
  footerWrap: {
    paddingVertical: spacing[2],
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  footerText: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  footerEndText: {
    ...typography.caption,
    color: colors.text.muted,
  },
  footerErrorCard: {
    backgroundColor: colors.status.dangerSubtle,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
    borderRadius: radii.md,
    padding: spacing.compact,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[1],
  },
  footerErrorText: {
    flex: 1,
    ...typography.caption,
    color: colors.status.danger,
  },
  footerRetryBtn: {
    minHeight: 34,
    paddingHorizontal: spacing.compact,
    borderRadius: radii.md,
    backgroundColor: colors.bg.elevated,
    justifyContent: 'center',
  },
  footerRetryText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
