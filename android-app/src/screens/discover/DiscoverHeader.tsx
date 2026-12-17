import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Coins, Search, SlidersHorizontal } from 'lucide-react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import {
  colors,
  fontWeights,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  shadows,
  spacing,
  tabularNums,
  typography,
} from '@/theme';

export interface DiscoverHeaderProps {
  displayName?: string | null;
  coinBalance: number;
  liveRoomCount?: number;
  onPressWallet: () => void;
  onPressSearch: () => void;
}

/**
 * Custom branded Discover header featuring Sweety's Midnight Velvet studio identity,
 * interactive Wallet coin balance pill, and expressive full-width Search shortcut.
 */
export function DiscoverHeader({
  displayName,
  coinBalance,
  liveRoomCount,
  onPressWallet,
  onPressSearch,
}: DiscoverHeaderProps) {
  const firstName = displayName?.trim().split(/\s+/)[0];

  return (
    <View style={styles.wrap}>
      <View style={styles.topRow}>
        <View style={styles.brandGroup}>
          <View style={styles.brandGlyph}>
            <Svg width={36} height={36} viewBox="0 0 36 36">
              <Defs>
                <LinearGradient id="sweetyGlyph" x1="0%" y1="0%" x2="100%" y2="100%">
                  <Stop offset="0%" stopColor={colors.accent.primary} />
                  <Stop offset="100%" stopColor={colors.accent.secondary} />
                </LinearGradient>
              </Defs>
              <Rect x="0" y="0" width="36" height="36" rx="12" fill="url(#sweetyGlyph)" />
              <Rect x="9" y="14" width="3.5" height="8" rx="1.75" fill="#FFFFFF" />
              <Rect x="16" y="8" width="4" height="20" rx="2" fill="#FFFFFF" />
              <Rect x="23.5" y="12" width="3.5" height="12" rx="1.75" fill={colors.accent.highlight} />
            </Svg>
          </View>
          <View>
            <View style={styles.titleRow}>
              <Text style={styles.brandName}>Sweety</Text>
              <View style={styles.onAirBadge}>
                <View style={styles.onAirDot} />
                <Text style={[styles.onAirText, tabularNums]}>
                  {typeof liveRoomCount === 'number' && liveRoomCount > 0
                    ? `${liveRoomCount} LIVE`
                    : 'LIVE AUDIO'}
                </Text>
              </View>
            </View>
            <Text numberOfLines={1} style={styles.subtitle}>
              {firstName ? `Welcome back, ${firstName}` : 'Drop into a live voice lounge'}
            </Text>
          </View>
        </View>

        <Pressable
          onPress={onPressWallet}
          accessibilityRole="button"
          accessibilityLabel={`Wallet balance ${coinBalance} coins`}
          style={({ pressed }) => [styles.coinPill, pressed && styles.pressed]}
        >
          <Coins size={15} strokeWidth={2.1} color={colors.accent.highlight} />
          <Text style={[styles.coinText, tabularNums]}>{coinBalance.toLocaleString()}</Text>
        </Pressable>
      </View>

      <Pressable
        onPress={onPressSearch}
        accessibilityRole="button"
        accessibilityLabel="Search live voice rooms and people"
        style={({ pressed }) => [styles.searchShortcut, pressed && styles.pressed]}
      >
        <View style={styles.searchIconBadge}>
          <Search size={17} strokeWidth={iconTokens.strokeWidth} color={colors.accent.primaryText} />
        </View>
        <Text numberOfLines={1} style={styles.searchPlaceholder}>
          Search live rooms, topics, or people...
        </Text>
        <View style={styles.searchHintPill}>
          <SlidersHorizontal size={13} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[1],
    paddingBottom: spacing.compact,
    gap: spacing.compact,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.compact,
  },
  brandGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  brandGlyph: {
    width: 36,
    height: 36,
    borderRadius: radii.md,
    overflow: 'hidden',
    shadowColor: shadows.glowPurple.shadowColor,
    shadowOffset: shadows.glowPurple.shadowOffset,
    shadowOpacity: shadows.glowPurple.shadowOpacity,
    shadowRadius: shadows.glowPurple.shadowRadius,
    elevation: shadows.glowPurple.androidElevation,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandName: {
    ...typography.h2,
    color: colors.text.primary,
    letterSpacing: -0.4,
  },
  onAirBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.status.liveSubtle,
    borderWidth: 1,
    borderColor: colors.status.liveBorder,
    borderRadius: radii.full,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  onAirDot: {
    width: 6,
    height: 6,
    borderRadius: radii.full,
    backgroundColor: colors.status.live,
  },
  onAirText: {
    ...typography.micro,
    color: colors.status.live,
  },
  subtitle: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  coinPill: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.compact,
    borderRadius: radii.full,
    backgroundColor: colors.accent.highlightSubtle,
    borderWidth: 1,
    borderColor: colors.accent.highlightBorder,
  },
  coinText: {
    ...typography.label,
    fontWeight: fontWeights.extrabold,
    color: colors.accent.highlight,
  },
  searchShortcut: {
    minHeight: layoutTokens.mobile.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.glass,
    borderRadius: radii.lg,
    paddingHorizontal: spacing.compact,
    paddingVertical: 8,
  },
  searchIconBadge: {
    width: 32,
    height: 32,
    borderRadius: radii.md,
    backgroundColor: colors.accent.subtle,
    borderWidth: 1,
    borderColor: colors.accent.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchPlaceholder: {
    flex: 1,
    ...typography.body,
    color: colors.text.muted,
  },
  searchHintPill: {
    width: 30,
    height: 30,
    borderRadius: radii.sm,
    backgroundColor: colors.bg.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
    transform: [{ scale: 0.985 }],
  },
});
