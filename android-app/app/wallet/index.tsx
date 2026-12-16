import React, { useEffect } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Coins, Gift, History } from 'lucide-react-native';
import { colors, fontWeights, iconTokens, radii, spacing, typography } from '@/constants/theme';
import { api, getErrorMessage } from '@/services/api';
import { useSession } from '@/context/session';
import {
  AppButton,
  ErrorState,
  LoadingState,
  ScreenHeader,
  ScreenShell,
  StatusBanner,
} from '@/components/ui';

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
    queryKey: ['wallet', 'transactions', 'all'],
    queryFn: () => api.listWalletTransactions('all'),
  });

  const topupMutation = useMutation({
    mutationFn: api.claimDemoRefill,
    onSuccess: (updated) => {
      if (user) setUser({ ...user, coinBalance: updated.coinBalance });
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
    },
  });

  const wallet = walletQuery.data;
  const recentTx = (historyPreviewQuery.data?.transactions ?? []).slice(0, 5);

  return (
    <ScreenShell>
      <ScreenHeader title="Demo Wallet" fallbackRoute="/(tabs)/profile" />

      {walletQuery.isPending ? (
        <LoadingState rows={3} />
      ) : walletQuery.isError || !wallet ? (
        <ErrorState
          title="Could not load wallet"
          message={walletQuery.error ? getErrorMessage(walletQuery.error) : 'Wallet unavailable.'}
          onRetry={() => void walletQuery.refetch()}
        />
      ) : (
        <ScrollView
          contentContainerStyle={styles.scroll}
          refreshControl={
            <RefreshControl
              refreshing={walletQuery.isRefetching}
              onRefresh={() => {
                void walletQuery.refetch();
                void historyPreviewQuery.refetch();
              }}
              tintColor={colors.accent.primary}
            />
          }
        >
          {topupMutation.isError ? (
            <StatusBanner tone="danger" message={getErrorMessage(topupMutation.error)} />
          ) : null}
          {topupMutation.isSuccess ? (
            <StatusBanner
              tone="live"
              message={`Added ${wallet.refillAmount} demo coins to your balance.`}
            />
          ) : null}

          <View style={styles.balanceCard}>
            <View style={styles.balanceLabelRow}>
              <Coins size={18} strokeWidth={iconTokens.strokeWidth} color={colors.status.warning} />
              <Text style={styles.balanceLabel}>DEMO COIN BALANCE</Text>
            </View>
            <Text style={styles.balanceAmount}>{wallet.coinBalance.toLocaleString()}</Text>
            <Text style={styles.disclaimer}>
              Demo coins are strictly for testing virtual gifts and carry no real-world monetary
              value.
            </Text>

            <AppButton
              label={`Claim Free Refill (+${wallet.refillAmount} coins)`}
              size="lg"
              disabled={!wallet.canClaimDemoRefill}
              loading={topupMutation.isPending}
              onPress={() => topupMutation.mutate()}
            />

            {!wallet.canClaimDemoRefill ? (
              <Text style={styles.cooldownNote}>
                {wallet.nextRefillAt
                  ? `Next refill available at ${new Date(wallet.nextRefillAt).toLocaleTimeString(
                      [],
                      {
                        hour: '2-digit',
                        minute: '2-digit',
                      },
                    )}.`
                  : 'Refill is currently unavailable while your balance is above the refill threshold.'}
              </Text>
            ) : null}
          </View>

          <View style={styles.linkRow}>
            <AppButton
              label="Transaction History"
              variant="secondary"
              icon={
                <History
                  size={18}
                  strokeWidth={iconTokens.strokeWidth}
                  color={colors.text.primary}
                />
              }
              onPress={() => router.push('/wallet/transactions')}
              style={styles.flexBtn}
            />
            <AppButton
              label="Gift Catalogue"
              variant="secondary"
              icon={
                <Gift size={18} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
              }
              onPress={() => router.push('/gifts')}
              style={styles.flexBtn}
            />
          </View>

          <View style={styles.recentSection}>
            <View style={styles.recentHeader}>
              <Text style={styles.sectionLabel}>RECENT ACTIVITY</Text>
              <AppButton
                label="View all"
                variant="ghost"
                size="sm"
                onPress={() => router.push('/wallet/transactions')}
              />
            </View>

            {recentTx.length === 0 ? (
              <Text style={styles.emptyRecent}>No coin transactions recorded yet.</Text>
            ) : (
              recentTx.map((tx) => (
                <View key={tx.id} style={styles.txRow}>
                  <View style={styles.txCopy}>
                    <Text style={styles.txDesc}>{tx.description}</Text>
                    <Text style={styles.txTime}>{new Date(tx.createdAt).toLocaleDateString()}</Text>
                  </View>
                  <Text style={[styles.txDelta, tx.delta >= 0 ? styles.txCredit : styles.txDebit]}>
                    {tx.delta >= 0 ? `+${tx.delta}` : tx.delta}
                  </Text>
                </View>
              ))
            )}
          </View>
        </ScrollView>
      )}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  scroll: {
    padding: spacing[2],
    gap: spacing[2],
    paddingBottom: spacing[6],
  },
  balanceCard: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.lg,
    padding: spacing[3],
    gap: spacing.compact,
  },
  balanceLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  balanceLabel: {
    fontSize: typography.overline.fontSize,
    fontWeight: fontWeights.semibold,
    letterSpacing: typography.overline.letterSpacing,
    color: colors.text.muted,
  },
  balanceAmount: {
    fontSize: 32,
    lineHeight: 38,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
    fontVariant: ['tabular-nums'],
  },
  disclaimer: {
    fontSize: typography.caption.fontSize,
    lineHeight: typography.caption.lineHeight,
    color: colors.text.secondary,
  },
  cooldownNote: {
    fontSize: typography.caption.fontSize,
    color: colors.text.muted,
    textAlign: 'center',
  },
  linkRow: {
    flexDirection: 'row',
    gap: spacing.compact,
  },
  flexBtn: {
    flex: 1,
  },
  recentSection: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.lg,
    padding: spacing[2],
    gap: spacing[1],
  },
  recentHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionLabel: {
    fontSize: typography.overline.fontSize,
    fontWeight: fontWeights.semibold,
    letterSpacing: typography.overline.letterSpacing,
    color: colors.text.muted,
  },
  emptyRecent: {
    fontSize: typography.body.fontSize,
    color: colors.text.muted,
    paddingVertical: spacing[1],
  },
  txRow: {
    paddingVertical: spacing[1],
    borderTopWidth: 1,
    borderTopColor: colors.border.subtle,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.compact,
  },
  txCopy: {
    flex: 1,
  },
  txDesc: {
    fontSize: typography.body.fontSize,
    color: colors.text.primary,
  },
  txTime: {
    fontSize: typography.caption.fontSize,
    color: colors.text.muted,
  },
  txDelta: {
    fontSize: typography.label.fontSize,
    fontWeight: fontWeights.semibold,
    fontVariant: ['tabular-nums'],
  },
  txCredit: {
    color: colors.status.live,
  },
  txDebit: {
    color: colors.text.primary,
  },
});
