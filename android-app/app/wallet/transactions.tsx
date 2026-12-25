import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  ChevronRight,
  Gift,
  History,
  RefreshCw,
  WifiOff,
  X,
} from 'lucide-react-native';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { api, getErrorMessage } from '@/services/api';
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
import type { WalletTransaction } from '@/types/api';

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'diamond_purchase', label: 'Recharges' },
  { key: 'task_reward', label: 'Tasks' },
  { key: 'milestone_reward', label: 'Milestones' },
  { key: 'gift_purchase', label: 'Gift Bag' },
  { key: 'gift_sent', label: 'Gifts' },
  { key: 'background_purchase', label: 'Backgrounds' },
  { key: 'refund', label: 'Refunds' },
] as const;

export default function TransactionHistoryScreen() {
  const router = useRouter();
  const { txId: initialTxId } = useLocalSearchParams<{ txId?: string }>();

  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('all');
  const [selectedTxId, setSelectedTxId] = useState<string | null>(initialTxId ?? null);

  useEffect(() => {
    if (initialTxId) setSelectedTxId(initialTxId);
  }, [initialTxId]);

  const txQuery = useInfiniteQuery({
    queryKey: ['wallet', 'transactions', filter],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.listWalletTransactions(filter, { cursor: pageParam, limit: 20 }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const detailQuery = useQuery({
    queryKey: ['wallet', 'transaction', selectedTxId],
    queryFn: () => api.getWalletTransactionDetails(selectedTxId!),
    enabled: Boolean(selectedTxId),
  });

  const transactions = useMemo(() => {
    const seen = new Set<string>();
    const list: WalletTransaction[] = [];
    for (const page of txQuery.data?.pages ?? []) {
      for (const tx of page.transactions) {
        if (seen.has(tx.id)) continue;
        seen.add(tx.id);
        list.push(tx);
      }
    }
    return list;
  }, [txQuery.data?.pages]);

  const currentBalance = txQuery.data?.pages[0]?.wallet.availableDiamonds;
  const detailTx = detailQuery.data?.transaction;

  const renderTx = ({ item }: { item: WalletTransaction }) => {
    const isCredit = item.delta >= 0;
    return (
      <Pressable
        onPress={() => setSelectedTxId(item.id)}
        accessibilityRole="button"
        accessibilityLabel={`${item.description}, ${isCredit ? '+' : ''}${item.delta} diamonds`}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      >
        <View style={styles.copy}>
          <Text numberOfLines={1} style={styles.desc}>
            {item.description}
          </Text>
          <Text style={styles.meta}>
            {item.entryType.replace(/_/g, ' ')} · {item.status ?? 'completed'} ·{' '}
            {new Date(item.createdAt).toLocaleString()}
          </Text>
        </View>
        <View style={styles.amounts}>
          <Text style={[styles.delta, tabularNums, isCredit ? styles.credit : styles.debit]}>
            {isCredit ? `+${item.delta}` : item.delta}
          </Text>
          <Text style={[styles.balanceAfter, tabularNums]}>
            {typeof item.balanceBefore === 'number'
              ? `${item.balanceBefore} -> ${item.balanceAfter}`
              : `Bal: ${item.balanceAfter}`}
          </Text>
        </View>
        <ChevronRight size={15} color={colors.text.muted} />
      </Pressable>
    );
  };

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/wallet'))}
          accessibilityRole="button"
          accessibilityLabel="Back to diamond wallet"
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle}>Transaction History</Text>
          <Text style={[styles.headerSubtitle, tabularNums]}>
            {typeof currentBalance === 'number'
              ? `Current balance: ${currentBalance.toLocaleString()} diamonds`
              : 'Your secure diamond ledger'}
          </Text>
        </View>
      </View>

      <View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterBar}
        >
          {FILTERS.map((f) => {
            const active = f.key === filter;
            return (
              <Pressable
                key={f.key}
                onPress={() => setFilter(f.key)}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                style={({ pressed }) => [
                  styles.filterPill,
                  active && styles.filterPillActive,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.filterText, active && styles.filterTextActive]}>{f.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {txQuery.isPending ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={colors.accent.primaryText} />
          <Text style={styles.loadingText}>Loading transaction ledger...</Text>
        </View>
      ) : txQuery.isError ? (
        <View style={styles.statePad}>
          <View style={styles.errorCard}>
            <WifiOff size={24} color={colors.status.danger} />
            <Text style={styles.stateTitle}>Could not load transactions</Text>
            <Text style={styles.stateBody}>{getErrorMessage(txQuery.error)}</Text>
            <Pressable
              onPress={() => void txQuery.refetch()}
              accessibilityRole="button"
              style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
            >
              <RefreshCw size={15} color={colors.brand.onPrimary} />
              <Text style={styles.retryText}>Retry</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <FlatList
          data={transactions}
          keyExtractor={(item) => item.id}
          renderItem={renderTx}
          onEndReached={() => {
            if (txQuery.hasNextPage && !txQuery.isFetchingNextPage) {
              void txQuery.fetchNextPage();
            }
          }}
          onEndReachedThreshold={0.35}
          contentContainerStyle={
            transactions.length === 0 ? styles.emptyGrow : styles.listContent
          }
          refreshControl={
            <RefreshControl
              refreshing={txQuery.isRefetching && !txQuery.isFetchingNextPage}
              onRefresh={() => void txQuery.refetch()}
              tintColor={colors.brand.primary}
              colors={[colors.brand.primary, colors.brand.accent]}
              progressBackgroundColor={colors.bg.surface}
            />
          }
          ListFooterComponent={
            txQuery.isFetchingNextPage ? (
              <View style={styles.footerSpinner}>
                <ActivityIndicator size="small" color={colors.accent.primaryText} />
              </View>
            ) : undefined
          }
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <History size={26} color={colors.text.muted} />
              <Text style={styles.stateTitle}>No transactions found</Text>
              <Text style={styles.stateBody}>
                Diamond purchases, rewards, gifts, and adjustments appear in this ledger.
              </Text>
              {filter !== 'all' ? (
                <Pressable
                  onPress={() => setFilter('all')}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.retryText}>Show All Transactions</Text>
                </Pressable>
              ) : null}
            </View>
          }
        />
      )}

      <Modal
        visible={Boolean(selectedTxId)}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedTxId(null)}
      >
        <View style={styles.modalOverlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setSelectedTxId(null)} />
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Transaction Details</Text>
              <Pressable
                onPress={() => setSelectedTxId(null)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Close transaction details"
                style={styles.modalCloseBtn}
              >
                <X size={17} color={colors.text.secondary} />
              </Pressable>
            </View>

            {detailQuery.isPending ? (
              <View style={styles.modalLoading}>
                <ActivityIndicator size="small" color={colors.accent.primaryText} />
              </View>
            ) : detailQuery.isError || !detailTx ? (
              <View style={styles.modalLoading}>
                <Text style={styles.modalErrorText}>
                  {detailQuery.error
                    ? getErrorMessage(detailQuery.error)
                    : 'Transaction details unavailable.'}
                </Text>
              </View>
            ) : (
              <View style={styles.detailBody}>
                <Text
                  style={[
                    styles.detailDelta,
                    tabularNums,
                    detailTx.delta >= 0 ? styles.credit : styles.debit,
                  ]}
                >
                  {detailTx.delta >= 0 ? `+${detailTx.delta}` : detailTx.delta} diamonds
                </Text>
                <Text style={styles.detailDesc}>{detailTx.description}</Text>

                <View style={styles.detailBox}>
                  <DetailRow label="Status" value={(detailTx.status ?? 'completed').toUpperCase()} />
                  <DetailRow label="Entry Type" value={detailTx.entryType.replace(/_/g, ' ')} />
                  <DetailRow
                    label="Balance Before"
                    value={
                      typeof detailTx.balanceBefore === 'number'
                        ? `${detailTx.balanceBefore.toLocaleString()} diamonds`
                        : '—'
                    }
                  />
                  <DetailRow
                    label="Balance After"
                    value={`${detailTx.balanceAfter.toLocaleString()} diamonds`}
                  />
                  <DetailRow
                    label="Timestamp"
                    value={new Date(detailTx.createdAt).toLocaleString()}
                  />
                  <DetailRow label="Transaction ID" value={detailTx.id} mono />
                </View>

                {detailTx.giftTransactionId ? (
                  <Pressable
                    onPress={() => {
                      const gid = detailTx.giftTransactionId!;
                      setSelectedTxId(null);
                      router.push(`/gifts?tab=sent&giftTxId=${gid}` as never);
                    }}
                    accessibilityRole="button"
                    style={({ pressed }) => [styles.linkedGiftBtn, pressed && styles.pressed]}
                  >
                    <Gift size={16} color={colors.accent.highlight} />
                    <Text style={styles.linkedGiftText}>View Linked Gift Receipt</Text>
                  </Pressable>
                ) : null}
              </View>
            )}
          </View>
        </View>
      </Modal>
    </StudioBackdrop>
  );
}

function DetailRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text
        numberOfLines={1}
        ellipsizeMode="middle"
        style={[styles.detailValue, tabularNums, mono && styles.detailMono]}
      >
        {value}
      </Text>
    </View>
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
  filterBar: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingBottom: spacing.compact,
  },
  filterPill: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: radii.md,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterPillActive: {
    backgroundColor: colors.brand.primary,
    borderColor: colors.brand.primary,
  },
  filterText: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.text.secondary,
  },
  filterTextActive: {
    color: colors.brand.onPrimary,
    fontWeight: fontWeights.bold,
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
  emptyCard: {
    margin: layoutTokens.mobile.screenGutter,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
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
  listContent: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingBottom: spacing[6],
    gap: spacing[1],
  },
  emptyGrow: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  row: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.lg,
    paddingHorizontal: spacing.compact,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    ...shadows.card,
  },
  copy: {
    flex: 1,
    gap: 3,
  },
  desc: {
    ...typography.body,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  meta: {
    ...typography.caption,
    fontSize: 11,
    color: colors.text.muted,
    textTransform: 'capitalize',
  },
  amounts: {
    alignItems: 'flex-end',
    gap: 2,
  },
  delta: {
    ...typography.label,
    fontWeight: fontWeights.bold,
  },
  credit: {
    color: colors.status.live,
  },
  debit: {
    color: colors.accent.secondary,
  },
  balanceAfter: {
    ...typography.caption,
    fontSize: 11,
    color: colors.text.muted,
  },
  footerSpinner: {
    paddingVertical: spacing[2],
    alignItems: 'center',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: colors.bg.overlay,
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: colors.bg.surface,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    borderTopWidth: 1,
    borderColor: colors.border.subtle,
    padding: spacing[2],
    paddingBottom: spacing[4],
    gap: spacing.compact,
    ...shadows.sheet,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modalTitle: {
    ...typography.h3,
    color: colors.text.primary,
  },
  modalCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: radii.md,
    backgroundColor: colors.bg.elevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalLoading: {
    paddingVertical: spacing[3],
    alignItems: 'center',
  },
  modalErrorText: {
    ...typography.body,
    color: colors.status.danger,
  },
  detailBody: {
    gap: spacing.compact,
  },
  detailDelta: {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: fontWeights.extrabold,
  },
  detailDesc: {
    ...typography.body,
    color: colors.text.secondary,
  },
  detailBox: {
    backgroundColor: colors.bg.canvas,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: spacing.compact,
    gap: 8,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  detailLabel: {
    ...typography.caption,
    color: colors.text.muted,
  },
  detailValue: {
    flex: 1,
    textAlign: 'right',
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  detailMono: {
    fontSize: 11,
    color: colors.text.secondary,
  },
  linkedGiftBtn: {
    minHeight: 46,
    borderRadius: radii.md,
    backgroundColor: colors.accent.highlightSubtle,
    borderWidth: 1,
    borderColor: colors.accent.highlightBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  linkedGiftText: {
    ...typography.label,
    color: colors.accent.highlight,
    fontWeight: fontWeights.bold,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
