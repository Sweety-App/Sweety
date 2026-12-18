import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Search, SlidersHorizontal } from 'lucide-react-native';
import { CoinBalancePill } from '@/components/tweo';
import { TWEO_LOGO_SOURCE } from '@/constants/brand';
import {
  brandColors,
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
 * Custom branded Discover header featuring Tweo's light studio identity,
 * live count pill, CoinBalancePill, and expressive full-width Search shortcut.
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
            <Image style={styles.image} source={TWEO_LOGO_SOURCE} />
          </View>
          <View style={styles.brandCopy}>
            <View style={styles.titleRow}>
              <Text style={styles.brandName}>Tweo</Text>
              {typeof liveRoomCount === 'number' && liveRoomCount > 0 ? (
                <View style={styles.onAirBadge}>
                  <View style={styles.onAirDot} />
                  <Text style={[styles.onAirText, tabularNums]}>{liveRoomCount} live</Text>
                </View>
              ) : null}
            </View>
            <Text numberOfLines={1} style={styles.subtitle}>
              {firstName ? `Welcome back, ${firstName}` : 'Drop into a live voice lounge'}
            </Text>
          </View>
        </View>

        <CoinBalancePill balance={coinBalance} onPress={onPressWallet} />
      </View>

      <Pressable
        onPress={onPressSearch}
        accessibilityRole="button"
        accessibilityLabel="Search live voice rooms and people"
        style={({ pressed }) => [styles.searchShortcut, pressed && styles.pressed]}
      >
        <View style={styles.searchIconBadge}>
          <Search size={17} strokeWidth={iconTokens.strokeWidth} color={brandColors.primary} />
        </View>
        <Text numberOfLines={1} style={styles.searchPlaceholder}>
          Search live rooms, topics, or people...
        </Text>
        <View style={styles.searchHintPill}>
          <SlidersHorizontal size={14} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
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
  brandCopy: {
    flex: 1,
  },
  brandGlyph: {
    width: 36,
    height: 36,
    borderRadius: radii.sm,
    overflow: 'hidden',
    ...shadows.card,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandName: {
    ...typography.h1,
    fontWeight: fontWeights.extrabold,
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
    borderRadius: radii.md,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  onAirDot: {
    width: 6,
    height: 6,
    borderRadius: radii.md,
    backgroundColor: brandColors.accent,
  },
  onAirText: {
    ...typography.micro,
    color: brandColors.accent,
  },
  subtitle: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  searchShortcut: {
    minHeight: layoutTokens.mobile.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    paddingHorizontal: spacing[1],
    paddingVertical: 6,
    ...shadows.card,
  },
  searchIconBadge: {
    width: 34,
    height: 34,
    borderRadius: radii.md,
    backgroundColor: brandColors.secondaryBg,
    borderWidth: 1,
    borderColor: brandColors.secondaryBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchPlaceholder: {
    flex: 1,
    ...typography.body,
    color: colors.text.muted,
  },
  searchHintPill: {
    width: 32,
    height: 32,
    borderRadius: radii.md,
    backgroundColor: colors.bg.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
    transform: [{ scale: 0.985 }],
  },
  image: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
});
