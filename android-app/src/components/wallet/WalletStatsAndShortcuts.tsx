import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { CheckCircle2, Gift, Image as ImageIcon, Sparkles } from 'lucide-react-native';
import { brandColors, colors, fontWeights, radii, shadows, spacing, tabularNums } from '@/theme';
import type { WalletSummary } from '@/types/api';
import DiamondIcon from '../icons/DiamondIcon';

export function WalletStatsAndShortcuts({ wallet }: { wallet?: WalletSummary }) {
  const router = useRouter();

  const totalPurchased = wallet?.totalPurchasedDiamonds ?? wallet?.purchasedDiamonds ?? 0;
  const totalEarned = wallet?.totalEarnedDiamonds ?? wallet?.earnedDiamonds ?? 0;
  const totalSpent = wallet?.totalSpentDiamonds ?? 0;

  return (
    <View style={styles.wrap}>
      <View style={styles.totalsCard}>
        <Text style={styles.sectionTitle}>Lifetime Diamond Activity</Text>
        <View style={styles.totalsRow}>
          <View style={styles.statBox}>
            <Text style={[styles.statVal, tabularNums]}>{totalPurchased.toLocaleString()}</Text>
            <Text style={styles.statLabel}>Purchased</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={[styles.statVal, tabularNums, { color: '#15803D' }]}>
              {totalEarned.toLocaleString()}
            </Text>
            <Text style={styles.statLabel}>Earned</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={[styles.statVal, tabularNums, { color: brandColors.primary }]}>
              {totalSpent.toLocaleString()}
            </Text>
            <Text style={styles.statLabel}>Spent</Text>
          </View>
        </View>
      </View>

      <View style={styles.shortcutsRow}>
        <Pressable
          onPress={() => router.push('/tasks')}
          accessibilityRole="button"
          style={({ pressed }) => [styles.shortcutTile, pressed && styles.pressed]}
        >
          <View style={[styles.iconOrb, { backgroundColor: '#FEF3C7' }]}>
            <CheckCircle2 size={16} color="#D97706" />
          </View>
          <Text style={styles.tileTitle}>Daily Tasks</Text>
          <Text style={styles.tileSub}>Earn rewards</Text>
        </Pressable>

        <Pressable
          onPress={() => router.push('/gifts')}
          accessibilityRole="button"
          style={({ pressed }) => [styles.shortcutTile, pressed && styles.pressed]}
        >
          <View style={[styles.iconOrb, { backgroundColor: '#FCE7F3' }]}>
            <Gift size={16} color="#DB2777" />
          </View>
          <Text style={styles.tileTitle}>Gift Bag</Text>
          <Text style={styles.tileSub}>Buy & send</Text>
        </Pressable>

        <Pressable
          onPress={() => router.push('/backgrounds')}
          accessibilityRole="button"
          style={({ pressed }) => [styles.shortcutTile, pressed && styles.pressed]}
        >
          <View style={[styles.iconOrb, { backgroundColor: '#EDE9FE' }]}>
            <ImageIcon size={16} color="#7C3AED" />
          </View>
          <Text style={styles.tileTitle}>Room BGs</Text>
          <Text style={styles.tileSub}>Unlock themes</Text>
        </Pressable>
      </View>

      <View style={styles.earnBanner}>
        <Sparkles size={15} color={brandColors.primary} />
        <Text style={styles.earnText}>
          Complete Daily Tasks & Milestones to earn bonus diamonds and free gifts without spending.
        </Text>
        <DiamondIcon size={20} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: spacing[1],
    marginBottom: spacing[1],
  },
  totalsCard: {
    backgroundColor: colors.bg.surface,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: spacing[2],
    gap: 10,
    ...shadows.card,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: fontWeights.extrabold,
    color: colors.text.primary,
  },
  totalsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  statBox: {
    flex: 1,
    backgroundColor: colors.bg.canvas,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: 'center',
    gap: 2,
  },
  statVal: {
    fontSize: 16,
    fontWeight: fontWeights.extrabold,
    color: colors.text.primary,
  },
  statLabel: {
    fontSize: 11,
    fontWeight: fontWeights.semibold,
    color: colors.text.secondary,
  },
  shortcutsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  shortcutTile: {
    flex: 1,
    backgroundColor: colors.bg.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: 10,
    alignItems: 'center',
    gap: 4,
    ...shadows.card,
  },
  iconOrb: {
    width: 32,
    height: 32,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileTitle: {
    fontSize: 12,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  tileSub: {
    fontSize: 10,
    color: colors.text.secondary,
  },
  earnBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: radii.md,
    backgroundColor: brandColors.secondaryBg,
    borderWidth: 1,
    borderColor: brandColors.secondaryBorder,
  },
  earnText: {
    flex: 1,
    fontSize: 11,
    color: brandColors.secondaryText,
    lineHeight: 15,
  },
  pressed: {
    opacity: 0.85,
  },
});
