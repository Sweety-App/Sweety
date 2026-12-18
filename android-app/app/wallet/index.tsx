import React, { useEffect } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Coins,
  Gift,
  History,
  RefreshCw,
  WifiOff,
} from 'lucide-react-native';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
import {
  colors,
  fontWeights,
  gradients,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  shadows,
  spacing,
  tabularNums,
  typography,
} from '@/theme';

export default function DemoWalletScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, setUser } = useSession();

  const walletQuery = useQuery({
    queryKey: ['wallet'],
    queryFn: api.getWallet,
  });

  useEffect(() => {
    if (walletQuery.data && user && user.coinBalance !== walletQuery.data.coinBalance) {
      setUser({ ...user, coinBalance: walletQuery.data.coinBalance });
    }
  }, [walletQuery.data, user, setUser]);

  const historyPreviewQuery = useQuery({
    queryKey: ['wallet', 'transactions', 'all', 'preview'],
    queryFn: () => api.listWalletTransactions('all', { limit: 6 }),
  });

  const topupMutation = useMutation({
    mutationFn: api.claimDemoRefill,
    onSuccess: (updated) => {
      if (user) setUser({ ...user, coinBalance: updated.coinBalance });
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
    },
  });

  const wallet = walletQuery.data;
  const recentTx = historyPreviewQuery.data?.transactions ?? [];

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <Pressable
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace('/(tabs)/profile')
          }
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
        </Pressable>

        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle}>Demo Wallet</Text>
          <Text style={styles.headerSubtitle}>Tweo non-monetary virtual coins</Text>
        </View>
      </View>

      {walletQuery.isPending ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={colors.accent.primaryText} />
          <Text style={styles.loadingText}>Loading authoritative coin balance...</Text>
        </View>
      ) : walletQuery.isError || !wallet ? (
        <View style={styles.statePad}>
          <View style={styles.errorCard}>
            <WifiOff size={24} color={colors.status.danger} />
            <Text style={styles.stateTitle}>Could not load wallet</Text>
            <Text style={styles.stateBody}>
              {walletQuery.error ? getErrorMessage(walletQuery.error) : 'Wallet unavailable.'}
            </Text>
            <Pressable
              onPress={() => void walletQuery.refetch()}
              accessibilityRole="button"
              style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
            >
              <RefreshCw size={15} color={colors.brand.onPrimary} />
              <Text style={styles.retryText}>Retry</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scroll}
          refreshControl={
            <RefreshControl
              refreshing={walletQuery.isRefetching || historyPreviewQuery.isRefetching}
              onRefresh={() => {
                void walletQuery.refetch();
                void historyPreviewQuery.refetch();
              }}
              tintColor={colors.brand.primary}
              colors={[colors.brand.primary, colors.brand.accent]}
              progressBackgroundColor={colors.bg.surface}
            />
          }
        >
          {topupMutation.isError ? (
            <View style={styles.dangerBanner}>
              <AlertCircle size={16} color={colors.status.danger} />
              <Text style={styles.dangerBannerText}>{getErrorMessage(topupMutation.error)}</Text>
            </View>
          ) : null}

          {topupMutation.isSuccess ? (
            <View style={styles.liveBanner}>
              <CheckCircle2 size={16} color={colors.status.live} />
              <Text style={styles.liveBannerText}>
                Added +{wallet.refillAmount} demo coins to your wallet ledger.
              </Text>
            </View>
          ) : null}

          <SoftGradientSurface
            colors={gradients.heroBerry.colors}
            start={gradients.heroBerry.start}
            end={gradients.heroBerry.end}
            borderRadius={radii.xl}
            style={styles.heroCard}
          >
            <View style={styles.heroTopRow}>
              <View style={styles.balanceTag}>
                <Coins size={15} color="#FDE68A" />
                <Text style={styles.balanceTagText}>DEMO COIN BALANCE</Text>
              </View>
              <View style={styles.mvpPill}>
                <Text style={styles.mvpPillText}>DEMO ONLY</Text>
              </View>
            </View>

            <Text style={[styles.balanceAmount, tabularNums]}>
              {wallet.coinBalance.toLocaleString()}
            </Text>

            <Text style={styles.disclaimer}>
              Demo coins carry zero real-world monetary value and cannot be purchased, withdrawn, or
              transferred between accounts.
            </Text>

            <Pressable
              onPress={() => topupMutation.mutate()}
              disabled={!wallet.canClaimDemoRefill || topupMutation.isPending}
              accessibilityRole="button"
              accessibilityLabel={`Claim Free Refill (+${wallet.refillAmount} coins)`}
              style={({ pressed }) => [
                (!wallet.canClaimDemoRefill || topupMutation.isPending) && styles.disabledBtn,
                pressed && wallet.canClaimDemoRefill && !topupMutation.isPending && styles.pressed,
              ]}
            >
              <SoftGradientSurface
                colors={
                  wallet.canClaimDemoRefill
                    ? ['#FFFFFF', '#FAF7F8']
                    : ['rgba(255, 255, 255, 0.22)', 'rgba(255, 255, 255, 0.14)']
                }
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                borderRadius={radii.md}
                style={styles.refillCta}
              >
                {topupMutation.isPending ? (
                  <ActivityIndicator
                    size="small"
                    color={wallet.canClaimDemoRefill ? colors.brand.primary : colors.brand.onPrimary}
                  />
                ) : (
                  <Text
                    style={[
                      styles.refillCtaText,
                      !wallet.canClaimDemoRefill && styles.refillCtaTextMuted,
                    ]}
                  >
                    {wallet.canClaimDemoRefill
                      ? `Claim Free Refill (+${wallet.refillAmount} coins)`
                      : 'Demo Refill Cooldown Active'}
                  </Text>
                )}
              </SoftGradientSurface>
            </Pressable>

            {!wallet.canClaimDemoRefill && wallet.nextRefillAt ? (
              <Text style={styles.cooldownNote}>
                Next free refill available at{' '}
                {new Date(wallet.nextRefillAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
                .
              </Text>
            ) : null}
          </SoftGradientSurface>

          <View style={styles.shortcutGrid}>
            <Pressable
              onPress={() => router.push('/wallet/transactions')}
              accessibilityRole="button"
              style={({ pressed }) => [styles.shortcutCard, pressed && styles.pressed]}
            >
              <View style={[styles.shortcutIconOrb, { backgroundColor: colors.accent.subtle }]}>
                <History size={18} color={colors.accent.primaryText} />
              </View>
              <Text style={styles.shortcutTitle}>Wallet Ledger</Text>
              <Text style={styles.shortcutMeta}>View full history & details</Text>
            </Pressable>

            <Pressable
              onPress={() => router.push('/gifts?tab=sent' as never)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.shortcutCard, pressed && styles.pressed]}
            >
              <View
                style={[styles.shortcutIconOrb, { backgroundColor: colors.accent.highlightSubtle }]}
              >
                <Gift size={18} color={colors.accent.highlight} />
              </View>
              <Text style={styles.shortcutTitle}>Gifts & History</Text>
              <Text style={styles.shortcutMeta}>Catalogue, sent & received</Text>
            </Pressable>
          </View>

          <View style={styles.recentSection}>
            <View style={styles.recentHeader}>
              <Text style={styles.sectionLabel}>RECENT LEDGER ACTIVITY</Text>
              <Pressable
                onPress={() => router.push('/wallet/transactions')}
                accessibilityRole="button"
                hitSlop={8}
              >
                <Text style={styles.viewAllLink}>View All</Text>
              </Pressable>
            </View>

            {historyPreviewQuery.isPending ? (
              <ActivityIndicator size="small" color={colors.accent.primaryText} />
            ) : recentTx.length === 0 ? (
              <Text style={styles.emptyRecent}>No coin transactions recorded yet.</Text>
            ) : (
              recentTx.map((tx) => (
                <Pressable
                  key={tx.id}
                  onPress={() => router.push(`/wallet/transactions?txId=${tx.id}` as never)}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.txRow, pressed && styles.pressed]}
                >
                  <View style={styles.txCopy}>
                    <Text numberOfLines={1} style={styles.txDesc}>
                      {tx.description}
                    </Text>
                    <Text style={styles.txMeta}>
                      {tx.entryType.replace(/_/g, ' ')} ·{' '}
                      {new Date(tx.createdAt).toLocaleDateString()}
                    </Text>
                  </View>
                  <View style={styles.txRight}>
                    <Text
                      style={[
                        styles.txDelta,
                        tabularNums,
                        tx.delta >= 0 ? styles.txCredit : styles.txDebit,
                      ]}
                    >
                      {tx.delta >= 0 ? `+${tx.delta}` : tx.delta}
                    </Text>
                    <ChevronRight size={14} color={colors.text.muted} />
                  </View>
                </Pressable>
              ))
            )}
          </View>
        </ScrollView>
      )}
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[1],
    paddingBottom: spacing.compact,
    gap: spacing.compact,
  },
  backBtn: {
    width: layoutTokens.mobile.minTouchTarget,
    height: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.md,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: {
    flex: 1,
    gap: 1,
  },
  headerTitle: {
    ...typography.h2,
    color: colors.text.primary,
  },
  headerSubtitle: {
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
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[3],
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
  stateTitle: {
    ...typography.h3,
    color: colors.text.primary,
  },
  stateBody: {
    ...typography.body,
    color: colors.text.secondary,
    textAlign: 'center',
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
  retryText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.brand.onPrimary,
  },
  scroll: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[1],
    paddingBottom: spacing[6],
    gap: spacing[2],
  },
  dangerBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.status.dangerSubtle,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
    borderRadius: radii.md,
    padding: spacing.compact,
  },
  dangerBannerText: {
    flex: 1,
    ...typography.caption,
    color: colors.status.danger,
  },
  liveBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.status.liveSubtle,
    borderWidth: 1,
    borderColor: colors.status.liveBorder,
    borderRadius: radii.md,
    padding: spacing.compact,
  },
  liveBannerText: {
    flex: 1,
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.status.live,
  },
  heroCard: {
    padding: spacing[3],
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    gap: spacing.compact,
    ...shadows.glowBerry,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  balanceTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  balanceTagText: {
    ...typography.overline,
    color: '#FDE68A',
  },
  mvpPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radii.md,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.28)',
  },
  mvpPillText: {
    ...typography.micro,
    color: colors.brand.onPrimary,
  },
  balanceAmount: {
    fontSize: 40,
    lineHeight: 46,
    fontWeight: fontWeights.extrabold,
    color: '#fff',
  },
  disclaimer: {
    ...typography.caption,
    color: 'rgba(255, 255, 255, 0.88)',
  },
  refillCta: {
    minHeight: 50,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing[2],
  },
  refillCtaText: {
    ...typography.label,
    fontWeight: fontWeights.extrabold,
    color: colors.brand.primary,
  },
  refillCtaTextMuted: {
    color: colors.brand.onPrimary,
  },
  cooldownNote: {
    ...typography.caption,
    color: 'rgba(255, 255, 255, 0.82)',
    textAlign: 'center',
  },
  shortcutGrid: {
    flexDirection: 'row',
    gap: spacing.compact,
  },
  shortcutCard: {
    flex: 1,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.xl,
    padding: spacing[2],
    gap: 6,
    ...shadows.card,
  },
  shortcutIconOrb: {
    width: 36,
    height: 36,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  shortcutTitle: {
    ...typography.label,
    color: colors.text.primary,
  },
  shortcutMeta: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  recentSection: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.xl,
    padding: spacing[2],
    gap: spacing[1],
    ...shadows.card,
  },
  recentHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 4,
  },
  sectionLabel: {
    ...typography.overline,
    color: colors.text.muted,
  },
  viewAllLink: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.accent.primaryText,
  },
  emptyRecent: {
    ...typography.body,
    color: colors.text.muted,
    paddingVertical: spacing[1],
  },
  txRow: {
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border.subtle,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.compact,
  },
  txCopy: {
    flex: 1,
    gap: 2,
  },
  txDesc: {
    ...typography.body,
    fontWeight: fontWeights.medium,
    color: colors.text.primary,
  },
  txMeta: {
    ...typography.caption,
    fontSize: 11,
    color: colors.text.muted,
    textTransform: 'capitalize',
  },
  txRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  txDelta: {
    ...typography.label,
    fontWeight: fontWeights.bold,
  },
  txCredit: {
    color: colors.status.live,
  },
  txDebit: {
    color: colors.accent.secondary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
  disabledBtn: {
    opacity: 0.65,
  },
});
