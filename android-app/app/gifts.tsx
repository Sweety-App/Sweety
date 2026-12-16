import React, { useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Coins, Gift } from 'lucide-react-native';
import { colors, fontWeights, iconTokens, radii, spacing, typography } from '@/constants/theme';
import { type GiftCatalogItem } from '@/types/api';
import { api, getErrorMessage } from '@/services/api';
import { useSession } from '@/context/session';
import {
  AppButton,
  EmptyState,
  ErrorState,
  LoadingState,
  ScreenHeader,
  ScreenShell,
} from '@/components/ui';

export default function GiftCatalogueScreen() {
  const router = useRouter();
  const { user, activeRoom } = useSession();
  const [tier, setTier] = useState<'all' | 'standard' | 'featured'>('all');

  const giftsQuery = useQuery({
    queryKey: ['gifts'],
    queryFn: api.listGiftCatalog,
  });

  const walletQuery = useQuery({
    queryKey: ['wallet'],
    queryFn: api.getWallet,
  });

  const gifts = useMemo(() => {
    const items = (giftsQuery.data?.gifts ?? []).filter((g) => g.active);
    if (tier === 'all') return items;
    return items.filter((g) => g.tier === tier);
  }, [giftsQuery.data?.gifts, tier]);

  const balance = walletQuery.data?.coinBalance ?? user?.coinBalance ?? 0;

  const renderGift = ({ item }: { item: GiftCatalogItem }) => (
    <View style={styles.giftRow}>
      <View style={styles.giftIconBox}>
        <Gift size={20} strokeWidth={iconTokens.strokeWidth} color={colors.status.warning} />
      </View>
      <View style={styles.giftCopy}>
        <Text style={styles.giftName}>{item.name}</Text>
        <Text style={styles.giftDesc}>{item.description}</Text>
      </View>
      <View style={styles.costPill}>
        <Coins size={14} strokeWidth={iconTokens.strokeWidth} color={colors.status.warning} />
        <Text style={styles.costText}>{item.coinCost}</Text>
      </View>
    </View>
  );

  return (
    <ScreenShell>
      <ScreenHeader
        title="Gift Catalogue"
        fallbackRoute="/(tabs)/profile"
        right={
          <AppButton
            label={`${balance} coins`}
            variant="subtle"
            size="sm"
            onPress={() => router.push('/wallet')}
          />
        }
      />

      <View style={styles.filterBar}>
        {(['all', 'standard', 'featured'] as const).map((key) => {
          const active = key === tier;
          return (
            <Pressable
              key={key}
              onPress={() => setTier(key)}
              style={[styles.filterChip, active && styles.filterChipActive]}
            >
              <Text style={[styles.filterText, active && styles.filterTextActive]}>
                {key === 'all' ? 'All Gifts' : key === 'standard' ? 'Standard' : 'Featured'}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {giftsQuery.isPending ? (
        <LoadingState rows={5} />
      ) : giftsQuery.isError ? (
        <ErrorState
          title="Could not load gift catalogue"
          message={getErrorMessage(giftsQuery.error)}
          onRetry={() => void giftsQuery.refetch()}
        />
      ) : (
        <FlatList
          data={gifts}
          keyExtractor={(item) => item.id}
          renderItem={renderGift}
          contentContainerStyle={gifts.length === 0 ? styles.emptyGrow : styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={giftsQuery.isRefetching}
              onRefresh={() => void giftsQuery.refetch()}
              tintColor={colors.accent.primary}
            />
          }
          ListFooterComponent={
            gifts.length > 0 ? (
              <View style={styles.footerCta}>
                <AppButton
                  label={activeRoom ? 'Send Gift in Current Room' : 'Find a Room to Send Gifts'}
                  variant="secondary"
                  onPress={() => {
                    if (activeRoom) {
                      router.push({ pathname: '/room/[id]/gifts', params: { id: activeRoom.id } });
                    } else {
                      router.replace('/(tabs)/discover');
                    }
                  }}
                />
              </View>
            ) : undefined
          }
          ListEmptyComponent={
            <EmptyState
              icon={
                <Gift size={24} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
              }
              title="No gifts in this category"
              body="Switch tabs to view all available virtual gifts."
              actionLabel={tier !== 'all' ? 'Show All Gifts' : undefined}
              onAction={tier !== 'all' ? () => setTier('all') : undefined}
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
  filterChip: {
    paddingHorizontal: spacing.compact,
    paddingVertical: 6,
    borderRadius: radii.sm,
    backgroundColor: colors.bg.subtle,
  },
  filterChipActive: {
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
  listContent: {
    paddingBottom: spacing[6],
  },
  emptyGrow: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  giftRow: {
    backgroundColor: colors.bg.surface,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing.compact,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  giftIconBox: {
    width: 40,
    height: 40,
    borderRadius: radii.md,
    backgroundColor: colors.status.warningSubtle,
    borderWidth: 1,
    borderColor: colors.status.warningBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  giftCopy: {
    flex: 1,
    gap: 2,
  },
  giftName: {
    fontSize: typography.label.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  giftDesc: {
    fontSize: typography.caption.fontSize,
    color: colors.text.secondary,
  },
  costPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing[1],
    paddingVertical: 4,
    borderRadius: radii.sm,
    backgroundColor: colors.bg.subtle,
  },
  costText: {
    fontSize: typography.caption.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
    fontVariant: ['tabular-nums'],
  },
  footerCta: {
    padding: spacing[2],
  },
});
