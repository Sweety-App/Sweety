import React, { useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Radio, RefreshCw, Search, Users, WifiOff } from 'lucide-react-native';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { type SearchResultsTab } from '@/screens/search-results/SearchResultsHeader';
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

export function SearchSkeletonList({ tab }: { tab: SearchResultsTab }) {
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
    <View style={styles.listGap}>
      {[0, 1, 2, 3].map((idx) => (
        <Animated.View key={idx} style={[styles.skeletonCard, { opacity: pulse }]}>
          {tab === 'rooms' ? (
            <>
              <View style={[styles.bone, { width: 84, height: 18, borderRadius: radii.md }]} />
              <View style={[styles.bone, { width: '74%', height: 20 }]} />
              <View style={styles.personBoneRow}>
                <View style={styles.avatarBoneSm} />
                <View style={[styles.bone, { width: 120, height: 14 }]} />
              </View>
            </>
          ) : (
            <View style={styles.personBoneRow}>
              <View style={styles.avatarBoneLg} />
              <View style={{ flex: 1, gap: 6 }}>
                <View style={[styles.bone, { width: '56%', height: 16 }]} />
                <View style={[styles.bone, { width: '38%', height: 12 }]} />
              </View>
            </View>
          )}
        </Animated.View>
      ))}
    </View>
  );
}

export function SearchEmptyResults({
  tab,
  query,
  hasActiveQuery,
  onSwitchTab,
  onCreateRoom,
}: {
  tab: SearchResultsTab;
  query: string;
  hasActiveQuery: boolean;
  onSwitchTab: (next: SearchResultsTab) => void;
  onCreateRoom: () => void;
}) {
  if (!hasActiveQuery) {
    return (
      <SoftGradientSurface
        colors={gradients.studioSurface.colors}
        start={gradients.studioSurface.start}
        end={gradients.studioSurface.end}
        borderRadius={radii.xl}
        style={styles.stateCard}
      >
        <View style={styles.iconOrb}>
          <Search size={24} strokeWidth={iconTokens.strokeWidth} color={colors.accent.primaryText} />
        </View>
        <Text style={styles.stateTitle}>Ready when you are</Text>
        <Text style={styles.stateBody}>
          Enter at least 2 characters above to search live public rooms or community members.
        </Text>
      </SoftGradientSurface>
    );
  }

  const isRooms = tab === 'rooms';

  return (
    <SoftGradientSurface
      colors={gradients.studioSurface.colors}
      start={gradients.studioSurface.start}
      end={gradients.studioSurface.end}
      borderRadius={radii.xl}
      style={styles.stateCard}
    >
      <View style={styles.iconOrb}>
        {isRooms ? (
          <Radio size={24} strokeWidth={iconTokens.strokeWidth} color={colors.accent.secondary} />
        ) : (
          <Users size={24} strokeWidth={iconTokens.strokeWidth} color={colors.accent.primaryText} />
        )}
      </View>
      <Text style={styles.stateTitle}>
        {isRooms ? `No live rooms for "${query}"` : `No people matched "${query}"`}
      </Text>
      <Text style={styles.stateBody}>
        {isRooms
          ? 'No active public rooms match that title or category right now. Check People or start a stage yourself.'
          : 'Try another username or display name, or check live rooms matching this topic.'}
      </Text>

      <View style={styles.actionsRow}>
        <Pressable
          onPress={() => onSwitchTab(isRooms ? 'people' : 'rooms')}
          accessibilityRole="button"
          style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
        >
          <Text style={styles.secondaryText}>
            {isRooms ? 'Check People' : 'Check Live Rooms'}
          </Text>
        </Pressable>

        {isRooms ? (
          <Pressable
            onPress={onCreateRoom}
            accessibilityRole="button"
            style={({ pressed }) => [pressed && styles.pressed]}
          >
            <SoftGradientSurface
              colors={gradients.heroBerry.colors}
              start={gradients.heroBerry.start}
              end={gradients.heroBerry.end}
              borderRadius={radii.md}
              style={styles.primaryBtn}
            >
              <Text style={styles.primaryText}>Start a Room</Text>
            </SoftGradientSurface>
          </Pressable>
        ) : null}
      </View>
    </SoftGradientSurface>
  );
}

export function SearchErrorCard({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <View style={styles.errorCard}>
      <WifiOff size={24} strokeWidth={iconTokens.strokeWidth} color={colors.status.danger} />
      <Text style={styles.stateTitle}>Search unavailable</Text>
      <Text style={styles.stateBody}>{message}</Text>
      <Pressable
        onPress={onRetry}
        accessibilityRole="button"
        style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
      >
        <RefreshCw size={15} strokeWidth={2} color={colors.brand.onPrimary} />
        <Text style={styles.primaryText}>Retry Search</Text>
      </Pressable>
    </View>
  );
}

export function SearchPaginationFooter({
  tab,
  isFetchingNextPage,
  isFetchNextPageError,
  hasNextPage,
  hasItems,
  errorMessage,
  onRetryNextPage,
}: {
  tab: SearchResultsTab;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  hasNextPage: boolean;
  hasItems: boolean;
  errorMessage?: string;
  onRetryNextPage: () => void;
}) {
  if (isFetchingNextPage) {
    return (
      <View style={styles.footerWrap}>
        <ActivityIndicator size="small" color={colors.accent.primaryText} />
        <Text style={styles.footerText}>
          Loading more {tab === 'rooms' ? 'rooms' : 'people'}...
        </Text>
      </View>
    );
  }

  if (isFetchNextPageError) {
    return (
      <View style={styles.footerErrCard}>
        <Text style={styles.footerErrText}>{errorMessage || 'Failed to load more results.'}</Text>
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
        <Text style={styles.footerEndText}>
          {tab === 'rooms' ? 'End of matching rooms' : 'End of matching people'}
        </Text>
      </View>
    );
  }

  return null;
}

const styles = StyleSheet.create({
  listGap: {
    gap: spacing.compact,
  },
  skeletonCard: {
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
  personBoneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  avatarBoneSm: {
    width: 34,
    height: 34,
    borderRadius: radii.md,
    backgroundColor: colors.bg.elevated,
  },
  avatarBoneLg: {
    width: 48,
    height: 48,
    borderRadius: radii.md,
    backgroundColor: colors.bg.elevated,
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
  iconOrb: {
    width: 56,
    height: 56,
    borderRadius: radii.md,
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
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spacing[1],
    marginTop: 4,
  },
  secondaryBtn: {
    minHeight: 42,
    justifyContent: 'center',
    paddingHorizontal: spacing[2],
    borderRadius: radii.md,
    backgroundColor: colors.brand.secondaryBg,
    borderWidth: 1,
    borderColor: colors.brand.secondaryBorder,
  },
  secondaryText: {
    ...typography.label,
    color: colors.brand.secondaryText,
  },
  primaryBtn: {
    minHeight: 42,
    justifyContent: 'center',
    paddingHorizontal: spacing[2],
    borderRadius: radii.md,
  },
  retryBtn: {
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: spacing[2],
    borderRadius: radii.md,
    backgroundColor: colors.brand.primary,
  },
  primaryText: {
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
  footerErrCard: {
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
  footerErrText: {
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
