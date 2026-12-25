import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import { useIAP, type Purchase, type Product } from 'expo-iap';
import { ArrowLeft, CheckCircle2, ChevronRight, Clock3, Gift, History, Sparkles, WifiOff } from 'lucide-react-native';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { WalletStatsAndShortcuts } from '@/components/wallet/WalletStatsAndShortcuts';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
import { colors, fontWeights, iconTokens, layoutTokens, motion, radii, shadows, spacing, tabularNums, typography } from '@/theme';
import DiamondIcon from '@/components/icons/DiamondIcon';

export default function DiamondWalletScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, setUser } = useSession();
  const [purchaseMessage, setPurchaseMessage] = useState<string | null>(null);
  const [purchaseError, setPurchaseError] = useState<string | null>(null);
  const verifyingTokens = useRef(new Set<string>());

  const walletQuery = useQuery({ queryKey: ['wallet'], queryFn: api.getWallet, staleTime: 20_000 });
  const packagesQuery = useQuery({ queryKey: ['wallet', 'packages'], queryFn: api.listWalletPackages, staleTime: 5 * 60_000 });
  const tasksQuery = useQuery({ queryKey: ['wallet', 'rewards', 'tasks'], queryFn: api.listWalletRewardTasks, staleTime: 30_000 });
  const historyPreviewQuery = useQuery({
    queryKey: ['wallet', 'transactions', 'all', 'preview'],
    queryFn: () => api.listWalletTransactions('all', { limit: 5 }),
  });

  const storeProductIds = useMemo(
    () => packagesQuery.data?.packages.map((item) => item.productId) ?? [],
    [packagesQuery.data?.packages],
  );
  const { connected, products, availablePurchases, fetchProducts, getAvailablePurchases, requestPurchase, finishTransaction } = useIAP({
    onPurchaseSuccess: async (purchase: Purchase) => {
      const token = purchase.purchaseToken;
      if (!token || verifyingTokens.current.has(token)) return;
      verifyingTokens.current.add(token);
      try {
        const result = await api.verifyWalletPurchase({ productId: purchase.productId, purchaseToken: token });
        if (result.status !== 'credited' || !result.wallet) {
          setPurchaseError(result.status === 'revoked'
            ? 'Google Play reported that this purchase was refunded or revoked.'
            : 'Purchase verification is still pending. Your wallet was not credited.');
          return;
        }
        await finishTransaction({ purchase, isConsumable: true });
        setPurchaseError(null);
        setPurchaseMessage(result.idempotentReplay ? 'This purchase was already added to your wallet.' : 'Diamonds added to your wallet.');
        void queryClient.invalidateQueries({ queryKey: ['wallet'] });
        void queryClient.invalidateQueries({ queryKey: ['wallet', 'transactions'] });
        if (user) setUser({ ...user, coinBalance: result.wallet.availableDiamonds });
      } catch (error) {
        setPurchaseError(getErrorMessage(error));
      } finally {
        verifyingTokens.current.delete(token);
      }
    },
    onPurchaseError: (error) => {
      setPurchaseError(error.message || 'Google Play could not complete this purchase.');
    },
    onError: (error) => setPurchaseError(error.message),
  });

  useEffect(() => {
    if (connected && storeProductIds.length) void fetchProducts({ skus: storeProductIds, type: 'in-app' });
  }, [connected, fetchProducts, storeProductIds]);

  useEffect(() => {
    if (connected) void getAvailablePurchases();
  }, [connected, getAvailablePurchases]);

  useEffect(() => {
    for (const purchase of availablePurchases) {
      const token = purchase.purchaseToken;
      if (!token || verifyingTokens.current.has(token)) continue;
      verifyingTokens.current.add(token);
      void (async () => {
        try {
          const result = await api.verifyWalletPurchase({ productId: purchase.productId, purchaseToken: token });
          if (result.status === 'credited') {
            await finishTransaction({ purchase, isConsumable: true });
            void queryClient.invalidateQueries({ queryKey: ['wallet'] });
            void queryClient.invalidateQueries({ queryKey: ['wallet', 'transactions'] });
          }
        } catch {
          // Leave unverified purchases unfinished so Google Play can retry reconciliation.
        } finally {
          verifyingTokens.current.delete(token);
        }
      })();
    }
  }, [availablePurchases, finishTransaction, queryClient]);

  const claimMutation = useMutation({
    mutationFn: (taskCode: string) => api.claimWalletReward({
      taskCode,
      idempotencyKey: `reward_${user?.id ?? 'user'}_${taskCode}_${new Date().toISOString().slice(0, 10)}`,
    }),
    onSuccess: (result) => {
      if (user) setUser({ ...user, coinBalance: result.wallet.availableDiamonds });
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
      void queryClient.invalidateQueries({ queryKey: ['wallet', 'transactions'] });
      void queryClient.invalidateQueries({ queryKey: ['wallet', 'rewards'] });
    },
  });

  const wallet = walletQuery.data;
  const storeProducts = useMemo(() => new Map<string, Product>(products.map((p) => [p.id, p])), [products]);
  const tasks = tasksQuery.data?.tasks ?? [];
  const recent = historyPreviewQuery.data?.transactions ?? [];

  const buyPackage = async (productId: string) => {
    setPurchaseError(null);
    setPurchaseMessage(null);
    try {
      await requestPurchase({
        request: { google: { skus: [productId], obfuscatedAccountId: user?.id } },
        type: 'in-app',
      });
    } catch (error) {
      setPurchaseError(getErrorMessage(error));
    }
  };

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <Pressable onPress={() => router.canGoBack() ? router.back() : router.replace('/(tabs)/profile')} accessibilityRole="button" accessibilityLabel="Back" style={styles.backBtn}>
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle}>Diamond Wallet</Text>
          <Text style={styles.headerSubtitle}>Recharge, earn, and send a little sparkle.</Text>
        </View>
      </View>

      {walletQuery.isPending ? (
        <View style={styles.center}><ActivityIndicator size="large" color="#B80D48" /><Text style={styles.body}>Loading your wallet…</Text></View>
      ) : walletQuery.isError || !wallet ? (
        <View style={styles.center}><WifiOff size={26} color={colors.status.danger} /><Text style={styles.sectionTitle}>Wallet unavailable</Text><Text style={styles.body}>{getErrorMessage(walletQuery.error)}</Text><Pressable onPress={() => void walletQuery.refetch()} style={styles.retry}><Text style={styles.retryText}>Try again</Text></Pressable></View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scroll}
          refreshControl={<RefreshControl refreshing={walletQuery.isRefetching} onRefresh={() => { void walletQuery.refetch(); void packagesQuery.refetch(); void tasksQuery.refetch(); void historyPreviewQuery.refetch(); }} tintColor="#B80D48" />}
        >
          {purchaseMessage ? <View style={styles.successBanner}><CheckCircle2 size={17} color="#16834A" /><Text style={styles.successText}>{purchaseMessage}</Text></View> : null}
          {purchaseError || claimMutation.isError ? <View style={styles.errorBanner}><WifiOff size={16} color={colors.status.danger} /><Text style={styles.errorText}>{purchaseError ?? getErrorMessage(claimMutation.error)}</Text></View> : null}

          <SoftGradientSurface
            colors={['#B80D48', '#D9385A']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            borderRadius={radii.xl}
            style={styles.balanceCard}
          >
            <View style={styles.balanceContent}>
              <View style={styles.balanceInfo}>
                <View style={styles.balanceHeader}>
                  <Text style={styles.balanceLabelText}>
                    AVAILABLE DIAMONDS
                  </Text>
                </View>

                <Text style={[styles.balanceAmount, tabularNums]}>
                  {wallet.availableDiamonds.toLocaleString()}
                </Text>

                <View style={styles.balanceBreakdown}>
                  <Text style={styles.balanceBreakdownText}>
                    Purchased {wallet.purchasedDiamonds.toLocaleString()}
                  </Text>

                  <View style={styles.balanceDivider} />

                  <Text style={styles.balanceBreakdownText}>
                    Earned {wallet.earnedDiamonds.toLocaleString()}
                  </Text>
                </View>
              </View>

              <View style={styles.balanceDiamond}>
                <DiamondIcon size={50} />
              </View>
            </View>

            {wallet.walletDebt > 0 ? (
              <Text style={styles.debtNotice}>
                Wallet review in progress: {wallet.walletDebt.toLocaleString()} diamonds
              </Text>
            ) : (
              <Text style={styles.balanceHint}>
                Diamonds are protected by Tweo's secure wallet ledger.
              </Text>
            )}
          </SoftGradientSurface>

          <View style={styles.sectionHeading}><View><Text style={styles.sectionTitle}>Recharge diamonds</Text><Text style={styles.body}>Choose a Google Play package</Text></View><DiamondIcon size={50} /></View>
          {packagesQuery.isLoading ? <ActivityIndicator color="#B80D48" /> : packagesQuery.isError ? <Text style={styles.errorText}>{getErrorMessage(packagesQuery.error)}</Text> : (
            <View style={styles.packageGrid}>
              {(packagesQuery.data?.packages ?? []).map((pack, index) => {
                const storeProduct = storeProducts.get(pack.productId);
                const featured = index === 2 || index === 4;
                return (
                  <Pressable key={pack.id} onPress={() => void buyPackage(pack.productId)} disabled={!connected || !storeProduct || Boolean(wallet.walletDebt)} accessibilityRole="button" style={({ pressed }) => [styles.packageCard, featured && styles.packageFeatured, pressed && styles.pressed, (!connected || !storeProduct || wallet.walletDebt > 0) && styles.disabled]}>
                    {featured ? <View style={styles.popularTag}><Text style={styles.popularText}>POPULAR</Text></View> : null}
                    {/* <Gem size={25} color="#B80D48" /> */}
                    <DiamondIcon size={50} />
                    <Text style={[styles.packageAmount, tabularNums]}>{(pack.diamondAmount + pack.bonusAmount).toLocaleString()}</Text>
                    <Text style={styles.packageLabel}>diamonds</Text>
                    {pack.bonusAmount > 0 ? <Text style={styles.bonus}>+{pack.bonusAmount.toLocaleString()} bonus</Text> : <Text style={styles.packageSub}>{pack.diamondAmount.toLocaleString()} purchased</Text>}
                    <View style={styles.pricePill}>
                      <Text style={styles.priceText} numberOfLines={1}>
                        {storeProduct?.displayPrice ||
                          (connected ? 'Unavailable' : 'Connecting…')}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          )}
          <Text style={styles.storeNote}>Payments are handled securely by Google Play. Diamonds are credited only after server verification.</Text>

          <View style={styles.sectionHeading}><View><Text style={styles.sectionTitle}>Earn diamonds</Text><Text style={styles.body}>Rewards are checked by Tweo</Text></View><Gift size={21} color="#B80D48" /></View>
          {tasksQuery.isLoading ? <ActivityIndicator color="#B80D48" /> : tasks.map((task) => {
            const claimed = task.completed || task.claimsToday >= task.dailyLimit;
            return (
              <View key={task.id} style={styles.taskRow}>
                <View style={styles.taskIcon}></View>
                <View style={styles.taskCopy}><Text style={styles.taskTitle}>{task.title}</Text><Text style={styles.taskDescription}>{task.description}</Text></View>
                <Pressable onPress={() => claimMutation.mutate(task.taskCode)} disabled={claimed || claimMutation.isPending} style={[styles.claimButton, claimed && styles.claimedButton]}>
                  {claimMutation.isPending ? <ActivityIndicator size="small" color="#B80D48" /> : <Text style={[styles.claimText, claimed && styles.claimedText]}>{claimed ? 'Claimed' : `+${task.rewardDiamonds}`}</Text>}
                </Pressable>
              </View>
            );
          })}

          <View style={styles.shortcutGrid}>
            <Pressable onPress={() => router.push('/wallet/transactions')} style={styles.shortcut}><History size={19} color="#B80D48" /><Text style={styles.shortcutTitle}>Transactions</Text><Text style={styles.shortcutSub}>Purchases and rewards</Text></Pressable>
            <Pressable onPress={() => router.push('/gifts?tab=sent' as never)} style={styles.shortcut}><Gift size={19} color="#B80D48" /><Text style={styles.shortcutTitle}>Gifts</Text><Text style={styles.shortcutSub}>Catalog and gift history</Text></Pressable>
          </View>

          <View style={styles.recentSection}>
            <View style={styles.recentHeading}><Text style={styles.eyebrow}>RECENT ACTIVITY</Text><Pressable onPress={() => router.push('/wallet/transactions')}><Text style={styles.viewAll}>View all</Text></Pressable></View>
            {historyPreviewQuery.isLoading ? <ActivityIndicator color="#B80D48" /> : recent.length ? recent.map((tx) => <Pressable key={tx.id} onPress={() => router.push(`/wallet/transactions?txId=${tx.id}` as never)} style={styles.txRow}><View style={styles.txIcon}><Clock3 size={15} color="#B80D48" /></View><View style={styles.txCopy}><Text numberOfLines={1} style={styles.txDescription}>{tx.description}</Text><Text style={styles.txDate}>{new Date(tx.createdAt).toLocaleDateString()}</Text></View><Text style={[styles.txAmount, tx.delta < 0 && styles.txDebit]}>{tx.delta > 0 ? '+' : ''}{tx.delta.toLocaleString()}</Text><ChevronRight size={15} color={colors.text.muted} /></Pressable>) : <Text style={styles.body}>No wallet activity yet.</Text>}
          </View>
          <WalletStatsAndShortcuts wallet={wallet} />
        </ScrollView>
      )}
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  balanceCard: {
    padding: spacing[3],
    gap: 14,
    borderWidth: 1,
    borderColor: '#DB476D',
    ...shadows.card,
  },

  balanceContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },

  balanceInfo: {
    flex: 1,
    minWidth: 0,
    gap: 5,
  },

  balanceHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },

  balanceLabelText: {
    ...typography.micro,
    color: '#FFE6EF',
    letterSpacing: 1,
    fontWeight: fontWeights.bold,
  },

  balanceAmount: {
    fontSize: 40,
    lineHeight: 48,
    fontWeight: fontWeights.extrabold,
    color: '#FFFFFF',
    flexShrink: 1,
  },

  balanceDiamond: {
    width: 62,
    height: 62,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },

  balanceBreakdown: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },

  balanceBreakdownText: {
    ...typography.caption,
    color: '#FFE6EF',
  },

  balanceDivider: {
    width: 1,
    height: 16,
    backgroundColor: 'rgba(255,255,255,0.4)',
  },

  balanceHint: {
    ...typography.micro,
    color: '#FFE6EF',
  },

  debtNotice: {
    ...typography.caption,
    color: '#FFF1B8',
  },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: layoutTokens.mobile.screenGutter, paddingTop: spacing[1], paddingBottom: spacing.compact, gap: spacing.compact },
  backBtn: { width: 42, height: 42, borderRadius: radii.md, backgroundColor: colors.bg.surface, borderWidth: 1, borderColor: colors.border.subtle, alignItems: 'center', justifyContent: 'center' },
  headerCopy: { flex: 1 }, headerTitle: { ...typography.h2, color: colors.text.primary }, headerSubtitle: { ...typography.caption, color: colors.text.secondary },
  scroll: { paddingHorizontal: layoutTokens.mobile.screenGutter, paddingBottom: spacing[6], gap: spacing[2] },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.compact, padding: spacing[3] },
  body: { ...typography.caption, color: colors.text.secondary }, sectionTitle: { ...typography.h3, color: colors.text.primary },

  sectionHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing[1] },
  packageGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.compact },
  packageCard: { width: '48%', minHeight: 174, alignItems: 'center', justifyContent: 'center', gap: 5, padding: spacing.compact, backgroundColor: colors.bg.surface, borderWidth: 1, borderColor: colors.border.subtle, borderRadius: radii.lg, position: 'relative', ...shadows.card },
  packageFeatured: { borderColor: '#D9385A', backgroundColor: '#FFF7FA' }, popularTag: { position: 'absolute', top: 8, right: 8, paddingHorizontal: 7, paddingVertical: 3, backgroundColor: '#F7E6EC', borderRadius: radii.sm }, popularText: { ...typography.micro, color: '#B80D48', fontWeight: fontWeights.bold },
  packageAmount: { ...typography.h3, color: '#B80D48' }, packageLabel: { ...typography.caption, color: colors.text.secondary }, bonus: { ...typography.micro, color: '#B80D48', fontWeight: fontWeights.bold }, packageSub: { ...typography.micro, color: colors.text.muted },
  pricePill: {
    width: '100%',
    minHeight: 38,
    paddingHorizontal: 8,
    paddingVertical: 8,
    marginTop: 6,
    borderRadius: 24,
    backgroundColor: '#B80D48',
    alignItems: 'center',
    justifyContent: 'center',
  },

  priceText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '800',
    color: '#FFFFFF',
    textAlign: 'center',
    includeFontPadding: false,
  },
  storeNote: {
    ...typography.caption,
    color: colors.text.secondary,
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
    marginTop: spacing[1],
  },
  taskRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: spacing.compact, backgroundColor: colors.bg.surface, borderWidth: 1, borderColor: colors.border.subtle, borderRadius: radii.lg }, taskIcon: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#F7E6EC', alignItems: 'center', justifyContent: 'center' }, taskCopy: { flex: 1, gap: 2 }, taskTitle: { ...typography.label, color: colors.text.primary }, taskDescription: { ...typography.micro, color: colors.text.secondary },
  claimButton: { minWidth: 54, minHeight: 34, paddingHorizontal: 9, alignItems: 'center', justifyContent: 'center', borderRadius: radii.md, backgroundColor: '#F7E6EC' }, claimText: { ...typography.label, color: '#B80D48' }, claimedButton: { backgroundColor: colors.bg.subtle }, claimedText: { color: colors.text.muted },
  shortcutGrid: { flexDirection: 'row', gap: spacing.compact }, shortcut: { flex: 1, minHeight: 98, alignItems: 'flex-start', justifyContent: 'center', gap: 4, padding: spacing.compact, borderRadius: radii.lg, backgroundColor: colors.bg.surface, borderWidth: 1, borderColor: colors.border.subtle }, shortcutTitle: { ...typography.label, color: colors.text.primary }, shortcutSub: { ...typography.micro, color: colors.text.secondary },
  recentSection: { padding: spacing[2], gap: 6, backgroundColor: colors.bg.surface, borderWidth: 1, borderColor: colors.border.subtle, borderRadius: radii.lg }, recentHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: 4 }, eyebrow: { ...typography.overline, color: colors.text.muted }, viewAll: { ...typography.caption, fontWeight: fontWeights.bold, color: '#B80D48' },
  txRow: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 9, borderTopWidth: 1, borderColor: colors.border.subtle, paddingVertical: 6 }, txIcon: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: '#F7E6EC' }, txCopy: { flex: 1 }, txDescription: { ...typography.caption, color: colors.text.primary, fontWeight: fontWeights.semibold }, txDate: { ...typography.micro, color: colors.text.muted }, txAmount: { ...typography.label, color: '#16834A', fontVariant: ['tabular-nums'] }, txDebit: { color: '#D9385A' },
  successBanner: { flexDirection: 'row', gap: 8, alignItems: 'center', padding: 11, backgroundColor: '#ECFDF3', borderRadius: radii.md }, successText: { ...typography.caption, color: '#166534', flex: 1 }, errorBanner: { flexDirection: 'row', gap: 8, alignItems: 'center', padding: 11, backgroundColor: '#FFF1F2', borderRadius: radii.md }, errorText: { ...typography.caption, color: colors.status.danger, flex: 1 }, retry: { paddingHorizontal: 18, paddingVertical: 10, backgroundColor: '#B80D48', borderRadius: radii.md }, retryText: { ...typography.label, color: '#FFFFFF' }, disabled: { opacity: 0.5 }, pressed: { opacity: motion.pressFeedback.opacity },

});
