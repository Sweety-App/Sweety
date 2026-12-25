import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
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
  Coins,
  Gift,
  RefreshCw,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react-native';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { GiftBagAndSendModal } from '@/components/wallet/GiftBagAndSendModal';
import { getPresetAvatar } from '@/constants/avatars';
import { useSession } from '@/context/session';
import { GiftArtwork } from '@/components/tweo/GiftArtwork';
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
import type { GiftCatalogItem, GiftCategory, GiftHistoryItem } from '@/types/api';

type ScreenTab = 'catalogue' | 'sent' | 'received';

export default function GiftCatalogueAndHistoryScreen() {
  const router = useRouter();
  const { tab: initialTab, giftTxId: initialGiftTxId } = useLocalSearchParams<{
    tab?: string;
    giftTxId?: string;
  }>();
  const { user, activeRoom } = useSession();

  const [activeTab, setActiveTab] = useState<ScreenTab>(
    initialTab === 'sent' ? 'sent' : initialTab === 'received' ? 'received' : 'catalogue',
  );
  const [selectedCategory, setSelectedCategory] = useState<GiftCategory | 'all'>('all');
  const [selectedGiftTxId, setSelectedGiftTxId] = useState<string | null>(
    initialGiftTxId ?? null,
  );

  useEffect(() => {
    if (initialTab === 'sent' || initialTab === 'received' || initialTab === 'catalogue') {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  useEffect(() => {
    if (initialGiftTxId) setSelectedGiftTxId(initialGiftTxId);
  }, [initialGiftTxId]);

  const categoriesQuery = useQuery({
    queryKey: ['gifts', 'categories'],
    queryFn: api.listGiftCategories,
  });

  const giftsQuery = useQuery({
    queryKey: ['gifts', 'catalog', selectedCategory],
    queryFn: () =>
      api.listGiftCatalog(selectedCategory === 'all' ? undefined : selectedCategory),
    enabled: activeTab === 'catalogue',
  });

  const walletQuery = useQuery({
    queryKey: ['wallet'],
    queryFn: api.getWallet,
  });

  const sentHistoryQuery = useInfiniteQuery({
    queryKey: ['gifts', 'history', 'sent'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api.listSentGiftHistory({ cursor: pageParam, limit: 20 }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: activeTab === 'sent',
  });

  const receivedHistoryQuery = useInfiniteQuery({
    queryKey: ['gifts', 'history', 'received'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api.listReceivedGiftHistory({ cursor: pageParam, limit: 20 }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: activeTab === 'received',
  });

  const detailQuery = useQuery({
    queryKey: ['gifts', 'transaction', selectedGiftTxId],
    queryFn: () => api.getGiftTransactionDetails(selectedGiftTxId!),
    enabled: Boolean(selectedGiftTxId),
  });

  const balance = walletQuery.data?.availableDiamonds ?? user?.coinBalance ?? 0;
  const categories = categoriesQuery.data?.categories ?? [];
  const gifts = useMemo(
    () => (giftsQuery.data?.gifts ?? []).filter((g) => g.active),
    [giftsQuery.data?.gifts],
  );

  const sentHistory = useMemo(() => {
    const seen = new Set<string>();
    const out: GiftHistoryItem[] = [];
    for (const p of sentHistoryQuery.data?.pages ?? []) {
      for (const item of p.gifts) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        out.push(item);
      }
    }
    return out;
  }, [sentHistoryQuery.data?.pages]);

  const receivedHistory = useMemo(() => {
    const seen = new Set<string>();
    const out: GiftHistoryItem[] = [];
    for (const p of receivedHistoryQuery.data?.pages ?? []) {
      for (const item of p.gifts) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        out.push(item);
      }
    }
    return out;
  }, [receivedHistoryQuery.data?.pages]);

  const detailItem = detailQuery.data?.gift;

  const renderCatalogItem = ({ item }: { item: GiftCatalogItem }) => (
    <View style={styles.giftRow}>
      <GiftArtwork iconKey={item.iconKey} tier={item.tier} size={46} />
      <View style={styles.giftCopy}>
        <View style={styles.giftTitleRow}>
          <Text style={styles.giftName}>{item.name}</Text>
          {item.tier === 'featured' ? (
            <View style={styles.featuredTag}>
              <Sparkles size={10} color={colors.accent.highlight} />
              <Text style={styles.featuredTagText}>FEATURED</Text>
            </View>
          ) : null}
        </View>
        <Text style={styles.giftDesc}>{item.description}</Text>
        <Text style={styles.giftCatText}>{item.category ?? 'appreciation'}</Text>
      </View>
      <View style={styles.costPill}>
        <Coins size={13} color={colors.accent.highlight} />
        <Text style={[styles.costText, tabularNums]}>{item.coinCost}</Text>
      </View>
    </View>
  );

  const renderHistoryItem = ({ item }: { item: GiftHistoryItem }) => {
    const isSent = activeTab === 'sent';
    const counterparty = isSent ? item.recipient : item.sender;
    const avatar = getPresetAvatar(counterparty.avatarId);
    return (
      <Pressable
        onPress={() => setSelectedGiftTxId(item.id)}
        accessibilityRole="button"
        style={({ pressed }) => [styles.historyRow, pressed && styles.pressed]}
      >
        <GiftArtwork
          iconKey={item.iconKey}
          tier={item.category === 'vip' || item.category === 'spotlight' ? 'featured' : 'standard'}
          size={42}
        />
        <View style={styles.giftCopy}>
          <Text numberOfLines={1} style={styles.giftName}>
            {item.quantity}x {item.giftName}
          </Text>
          <View style={styles.counterpartyRow}>
            <Image source={avatar.image} style={styles.miniAvatar} />
            <Text numberOfLines={1} style={styles.giftDesc}>
              {isSent ? `To ${counterparty.displayName}` : `From ${counterparty.displayName}`} ·{' '}
              {item.roomTitle}
            </Text>
          </View>
          <Text style={[styles.giftMetaText, tabularNums]}>
            {item.totalCoinCost.toLocaleString()} coins · {item.deliveryStatus} ·{' '}
            {new Date(item.createdAt).toLocaleDateString()}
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
          <Text style={styles.headerTitle}>Gifts & History</Text>
          <Text style={styles.headerSubtitle}>Catalogue, sent gifts & receipts</Text>
        </View>

        <Pressable
          onPress={() => router.push('/wallet')}
          accessibilityRole="button"
          accessibilityLabel={`Wallet balance ${balance} coins`}
          style={({ pressed }) => [styles.balanceChip, pressed && styles.pressed]}
        >
          <Coins size={14} color={colors.accent.highlight} />
          <Text style={[styles.balanceText, tabularNums]}>{balance.toLocaleString()}</Text>
        </Pressable>
      </View>

      <View style={styles.tabRow}>
        {(
          [
            { key: 'catalogue', label: 'Catalogue' },
            { key: 'sent', label: 'Sent Gifts' },
            { key: 'received', label: 'Received' },
          ] as const
        ).map((t) => {
          const active = activeTab === t.key;
          return (
            <Pressable
              key={t.key}
              onPress={() => setActiveTab(t.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={({ pressed }) => [
                styles.tabBtn,
                active && styles.tabBtnActive,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.tabText, active && styles.tabTextActive]}>{t.label}</Text>
            </Pressable>
          );
        })}
      </View>

      <GiftBagAndSendModal />

      {activeTab === 'catalogue' ? (
        <>
          <View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.categoryBar}
            >
              <Pressable
                onPress={() => setSelectedCategory('all')}
                style={[
                  styles.categoryChip,
                  selectedCategory === 'all' && styles.categoryChipActive,
                ]}
              >
                <Text
                  style={[
                    styles.categoryText,
                    selectedCategory === 'all' && styles.categoryTextActive,
                  ]}
                >
                  All
                </Text>
              </Pressable>
              {categories.map((cat) => {
                const active = cat.category === selectedCategory;
                return (
                  <Pressable
                    key={cat.category}
                    onPress={() => setSelectedCategory(cat.category)}
                    style={[styles.categoryChip, active && styles.categoryChipActive]}
                  >
                    <Text style={[styles.categoryText, active && styles.categoryTextActive]}>
                      {cat.label} ({cat.giftCount})
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          {giftsQuery.isPending ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color={colors.accent.primaryText} />
            </View>
          ) : giftsQuery.isError ? (
            <View style={styles.statePad}>
              <View style={styles.errorCard}>
                <WifiOff size={24} color={colors.status.danger} />
                <Text style={styles.stateTitle}>Could not load gift catalogue</Text>
                <Text style={styles.stateBody}>{getErrorMessage(giftsQuery.error)}</Text>
                <Pressable
                  onPress={() => void giftsQuery.refetch()}
                  style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
                >
                  <RefreshCw size={15} color={colors.brand.onPrimary} />
                  <Text style={styles.retryText}>Retry</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <FlatList
              data={gifts}
              keyExtractor={(item) => item.id}
              renderItem={renderCatalogItem}
              contentContainerStyle={
                gifts.length === 0 ? styles.emptyGrow : styles.listContent
              }
              refreshControl={
                <RefreshControl
                  refreshing={giftsQuery.isRefetching}
                  onRefresh={() => {
                    void categoriesQuery.refetch();
                    void giftsQuery.refetch();
                  }}
                  tintColor={colors.brand.primary}
                  colors={[colors.brand.primary, colors.brand.accent]}
                  progressBackgroundColor={colors.bg.surface}
                />
              }
              ListFooterComponent={
                gifts.length > 0 ? (
                  <Pressable
                    onPress={() => {
                      if (activeRoom) {
                        router.push({
                          pathname: '/room/[sessionId]',
                          params: {
                            sessionId: activeRoom.id,
                            ...(activeRoom.spaceId ? { spaceId: activeRoom.spaceId } : {}),
                          },
                        });
                      } else {
                        router.replace('/(tabs)');
                      }
                    }}
                    style={({ pressed }) => [styles.footerCtaWrap, pressed && styles.pressed]}
                  >
                    <SoftGradientSurface
                      colors={gradients.heroBerry.colors}
                      start={gradients.heroBerry.start}
                      end={gradients.heroBerry.end}
                      borderRadius={radii.md}
                      style={styles.footerCtaBtn}
                    >
                      <Gift size={17} color={colors.brand.onPrimary} />
                      <Text style={styles.footerCtaText}>
                        {activeRoom ? 'Send Gift in Current Room' : 'Find a Room to Send Gifts'}
                      </Text>
                    </SoftGradientSurface>
                  </Pressable>
                ) : undefined
              }
              ListEmptyComponent={
                <View style={styles.emptyCard}>
                  <Gift size={24} color={colors.text.muted} />
                  <Text style={styles.stateTitle}>No gifts in this category</Text>
                  <Text style={styles.stateBody}>
                    Switch categories to browse all virtual gifts.
                  </Text>
                  {selectedCategory !== 'all' ? (
                    <Pressable
                      onPress={() => setSelectedCategory('all')}
                      style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.retryText}>Show All Gifts</Text>
                    </Pressable>
                  ) : null}
                </View>
              }
            />
          )}
        </>
      ) : (
        (() => {
          const historyQuery = activeTab === 'sent' ? sentHistoryQuery : receivedHistoryQuery;
          const items = activeTab === 'sent' ? sentHistory : receivedHistory;
          if (historyQuery.isPending) {
            return (
              <View style={styles.centerBox}>
                <ActivityIndicator size="large" color={colors.accent.primaryText} />
              </View>
            );
          }
          if (historyQuery.isError) {
            return (
              <View style={styles.statePad}>
                <View style={styles.errorCard}>
                  <WifiOff size={24} color={colors.status.danger} />
                  <Text style={styles.stateTitle}>Could not load gift history</Text>
                  <Text style={styles.stateBody}>{getErrorMessage(historyQuery.error)}</Text>
                  <Pressable
                    onPress={() => void historyQuery.refetch()}
                    style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
                  >
                    <RefreshCw size={15} color={colors.brand.onPrimary} />
                    <Text style={styles.retryText}>Retry</Text>
                  </Pressable>
                </View>
              </View>
            );
          }
          return (
            <FlatList
              data={items}
              keyExtractor={(item) => item.id}
              renderItem={renderHistoryItem}
              onEndReached={() => {
                if (historyQuery.hasNextPage && !historyQuery.isFetchingNextPage) {
                  void historyQuery.fetchNextPage();
                }
              }}
              onEndReachedThreshold={0.35}
              contentContainerStyle={
                items.length === 0 ? styles.emptyGrow : styles.listContent
              }
              refreshControl={
                <RefreshControl
                  refreshing={historyQuery.isRefetching && !historyQuery.isFetchingNextPage}
                  onRefresh={() => void historyQuery.refetch()}
                  tintColor={colors.brand.primary}
                  colors={[colors.brand.primary, colors.brand.accent]}
                  progressBackgroundColor={colors.bg.surface}
                />
              }
              ListFooterComponent={
                historyQuery.isFetchingNextPage ? (
                  <View style={styles.footerSpinner}>
                    <ActivityIndicator size="small" color={colors.accent.primaryText} />
                  </View>
                ) : undefined
              }
              ListEmptyComponent={
                <View style={styles.emptyCard}>
                  <Gift size={26} color={colors.text.muted} />
                  <Text style={styles.stateTitle}>
                    {activeTab === 'sent' ? 'No sent gifts yet' : 'No received gifts yet'}
                  </Text>
                  <Text style={styles.stateBody}>
                    {activeTab === 'sent'
                      ? 'Send a virtual gift inside any live voice room to see your history here.'
                      : 'Virtual gifts sent to you during voice rooms appear here.'}
                  </Text>
                </View>
              }
            />
          );
        })()
      )}

      <Modal
        visible={Boolean(selectedGiftTxId)}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedGiftTxId(null)}
      >
        <View style={styles.modalOverlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setSelectedGiftTxId(null)} />
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Gift Receipt</Text>
              <Pressable
                onPress={() => setSelectedGiftTxId(null)}
                hitSlop={8}
                accessibilityRole="button"
                style={styles.modalCloseBtn}
              >
                <X size={17} color={colors.text.secondary} />
              </Pressable>
            </View>

            {detailQuery.isPending ? (
              <View style={styles.modalLoading}>
                <ActivityIndicator size="small" color={colors.accent.primaryText} />
              </View>
            ) : detailQuery.isError || !detailItem ? (
              <View style={styles.modalLoading}>
                <Text style={styles.modalErrorText}>
                  {detailQuery.error
                    ? getErrorMessage(detailQuery.error)
                    : 'Gift receipt unavailable.'}
                </Text>
              </View>
            ) : (
              <View style={styles.detailBody}>
                <View style={styles.receiptHero}>
                  <GiftArtwork
                    iconKey={detailItem.iconKey}
                    tier={
                      detailItem.category === 'vip' || detailItem.category === 'spotlight'
                        ? 'featured'
                        : 'standard'
                    }
                    size={54}
                  />
                  <View style={styles.receiptCopy}>
                    <Text style={styles.receiptTitle}>
                      {detailItem.quantity}x {detailItem.giftName}
                    </Text>
                    <Text style={styles.receiptCost}>
                      {detailItem.totalCoinCost.toLocaleString()} diamonds (
                      {detailItem.unitCoinCost} each)
                    </Text>
                  </View>
                </View>

                <View style={styles.detailBox}>
                  <ReceiptRow label="Sender" value={detailItem.sender.displayName} />
                  <ReceiptRow label="Recipient" value={detailItem.recipient.displayName} />
                  <ReceiptRow label="Voice Room" value={detailItem.roomTitle} />
                  <ReceiptRow
                    label="Delivery Status"
                    value={detailItem.deliveryStatus.toUpperCase()}
                  />
                  <ReceiptRow
                    label="Timestamp"
                    value={new Date(detailItem.createdAt).toLocaleString()}
                  />
                  <ReceiptRow label="Gift TX ID" value={detailItem.id} mono />
                </View>

                {detailItem.walletTransactionId ? (
                  <Pressable
                    onPress={() => {
                      const wid = detailItem.walletTransactionId!;
                      setSelectedGiftTxId(null);
                      router.push(`/wallet/transactions?txId=${wid}` as never);
                    }}
                    style={({ pressed }) => [styles.linkedLedgerBtn, pressed && styles.pressed]}
                  >
                    <Coins size={15} color={colors.accent.primaryText} />
                    <Text style={styles.linkedLedgerText}>Inspect Wallet Ledger Entry</Text>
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

function ReceiptRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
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
  balanceChip: {
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    borderRadius: radii.md,
    backgroundColor: colors.accent.highlightSubtle,
    borderWidth: 1,
    borderColor: colors.accent.highlightBorder,
  },
  balanceText: {
    ...typography.label,
    fontWeight: fontWeights.extrabold,
    color: colors.accent.highlight,
  },
  tabRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingBottom: spacing.compact,
  },
  tabBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: radii.md,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBtnActive: {
    backgroundColor: colors.brand.primary,
    borderColor: colors.brand.primary,
  },
  tabText: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.text.secondary,
  },
  tabTextActive: {
    color: colors.brand.onPrimary,
    fontWeight: fontWeights.bold,
  },
  categoryBar: {
    gap: 8,
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingBottom: spacing.compact,
  },
  categoryChip: {
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: radii.md,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryChipActive: {
    backgroundColor: colors.accent.secondarySubtle,
    borderColor: colors.accent.secondaryBorder,
  },
  categoryText: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  categoryTextActive: {
    color: colors.text.primary,
    fontWeight: fontWeights.bold,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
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
  giftRow: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.lg,
    padding: spacing.compact,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    ...shadows.card,
  },
  historyRow: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.lg,
    padding: spacing.compact,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    ...shadows.card,
  },
  giftCopy: {
    flex: 1,
    gap: 3,
  },
  giftTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  giftName: {
    ...typography.label,
    color: colors.text.primary,
  },
  featuredTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radii.md,
    backgroundColor: colors.accent.highlightSubtle,
  },
  featuredTagText: {
    fontSize: 8,
    fontWeight: fontWeights.extrabold,
    color: colors.accent.highlight,
  },
  giftDesc: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  giftCatText: {
    ...typography.micro,
    color: colors.text.muted,
    textTransform: 'uppercase',
  },
  giftMetaText: {
    ...typography.caption,
    fontSize: 11,
    color: colors.text.muted,
  },
  counterpartyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  miniAvatar: {
    width: 18,
    height: 18,
    borderRadius: radii.md,
  },
  costPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.md,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.accent.highlightBorder,
  },
  costText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.accent.highlight,
  },
  footerCtaWrap: {
    marginTop: spacing[2],
  },
  footerCtaBtn: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  footerCtaText: {
    ...typography.label,
    fontWeight: fontWeights.extrabold,
    color: colors.brand.onPrimary,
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
  receiptHero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    backgroundColor: colors.bg.elevated,
    borderRadius: radii.lg,
    padding: spacing.compact,
  },
  receiptCopy: {
    flex: 1,
    gap: 2,
  },
  receiptTitle: {
    ...typography.h3,
    color: colors.text.primary,
  },
  receiptCost: {
    ...typography.caption,
    color: colors.accent.highlight,
    fontWeight: fontWeights.bold,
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
  linkedLedgerBtn: {
    minHeight: 46,
    borderRadius: radii.md,
    backgroundColor: colors.accent.subtle,
    borderWidth: 1,
    borderColor: colors.accent.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  linkedLedgerText: {
    ...typography.label,
    color: colors.accent.primaryText,
    fontWeight: fontWeights.bold,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
