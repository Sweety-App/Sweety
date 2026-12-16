import React, { useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { History } from 'lucide-react-native';
import { colors, fontWeights, iconTokens, radii, spacing, typography } from '@/constants/theme';
import { type WalletTransaction } from '@/types/api';
import { api, getErrorMessage } from '@/services/api';
import { EmptyState, ErrorState, LoadingState, ScreenHeader, ScreenShell } from '@/components/ui';

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'credits', label: 'Credits' },
  { key: 'gifts', label: 'Gifts Sent' },
  { key: 'admin', label: 'Adjustments' },
] as const;

export default function TransactionHistoryScreen() {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('all');

  const txQuery = useQuery({
    queryKey: ['wallet', 'transactions', filter],
    queryFn: () => api.listWalletTransactions(filter),
  });

  const transactions = txQuery.data?.transactions ?? [];

  const renderTx = ({ item }: { item: WalletTransaction }) => (
    <View style={styles.row}>
      <View style={styles.copy}>
        <Text style={styles.desc}>{item.description}</Text>
        <Text style={styles.meta}>
          {item.entryType.replace(/_/g, ' ')} · {new Date(item.createdAt).toLocaleString()}
        </Text>
      </View>
      <View style={styles.amounts}>
        <Text style={[styles.delta, item.delta >= 0 ? styles.credit : styles.debit]}>
          {item.delta >= 0 ? `+${item.delta}` : item.delta}
        </Text>
        <Text style={styles.balanceAfter}>Bal: {item.balanceAfter}</Text>
      </View>
    </View>
  );

  return (
    <ScreenShell>
      <ScreenHeader
        title="Transaction History"
        subtitle={
          txQuery.data ? `Balance: ${txQuery.data.coinBalance.toLocaleString()} coins` : undefined
        }
        fallbackRoute="/wallet"
      />

      <View style={styles.filterBar}>
        {FILTERS.map((f) => {
          const active = f.key === filter;
          return (
            <Pressable
              key={f.key}
              onPress={() => setFilter(f.key)}
              style={[styles.filterPill, active && styles.filterPillActive]}
            >
              <Text style={[styles.filterText, active && styles.filterTextActive]}>{f.label}</Text>
            </Pressable>
          );
        })}
      </View>

      {txQuery.isPending ? (
        <LoadingState rows={5} />
      ) : txQuery.isError ? (
        <ErrorState
          title="Could not load transactions"
          message={getErrorMessage(txQuery.error)}
          onRetry={() => void txQuery.refetch()}
        />
      ) : (
        <FlatList
          data={transactions}
          keyExtractor={(item) => item.id}
          renderItem={renderTx}
          contentContainerStyle={transactions.length === 0 ? styles.emptyGrow : undefined}
          refreshControl={
            <RefreshControl
              refreshing={txQuery.isRefetching}
              onRefresh={() => void txQuery.refetch()}
              tintColor={colors.accent.primary}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon={
                <History size={24} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
              }
              title="No transactions found"
              body="Demo coin credits and virtual gifts you send will appear in this ledger."
              actionLabel={filter !== 'all' ? 'Show All Transactions' : undefined}
              onAction={filter !== 'all' ? () => setFilter('all') : undefined}
            />
          }
        />
      )}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  filterBar: {
    backgroundColor: colors.bg.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing.compact,
    flexDirection: 'row',
    gap: spacing[1],
  },
  filterPill: {
    paddingHorizontal: spacing.compact,
    paddingVertical: 6,
    borderRadius: radii.sm,
    backgroundColor: colors.bg.subtle,
  },
  filterPillActive: {
    backgroundColor: colors.accent.subtle,
    borderWidth: 1,
    borderColor: colors.accent.border,
  },
  filterText: {
    fontSize: typography.caption.fontSize,
    fontWeight: fontWeights.medium,
    color: colors.text.secondary,
  },
  filterTextActive: {
    color: colors.accent.primary,
  },
  row: {
    backgroundColor: colors.bg.surface,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing.compact,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.compact,
  },
  copy: {
    flex: 1,
    gap: 2,
  },
  desc: {
    fontSize: typography.body.fontSize,
    fontWeight: fontWeights.medium,
    color: colors.text.primary,
  },
  meta: {
    fontSize: typography.caption.fontSize,
    color: colors.text.muted,
    textTransform: 'capitalize',
  },
  amounts: {
    alignItems: 'flex-end',
    gap: 2,
  },
  delta: {
    fontSize: typography.label.fontSize,
    fontWeight: fontWeights.semibold,
    fontVariant: ['tabular-nums'],
  },
  credit: {
    color: colors.status.live,
  },
  debit: {
    color: colors.text.primary,
  },
  balanceAfter: {
    fontSize: 11,
    color: colors.text.muted,
    fontVariant: ['tabular-nums'],
  },
  emptyGrow: {
    flexGrow: 1,
    justifyContent: 'center',
  },
});
