import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, History, RefreshCw, WifiOff } from 'lucide-react-native';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { useSession } from '@/context/session';
import {
  GiftCatalogGrid,
  GiftCategoryTabs,
  GiftConfirmationModal,
  GiftSendControls,
  GiftsHeader,
  RecipientCarousel,
  RoomGiftFeedSection,
} from '@/screens/room-gifts/GiftSelectionSections';
import { api, getErrorMessage } from '@/services/api';
import {
  colors,
  fontWeights,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  spacing,
  typography,
} from '@/theme';
import type { GiftCategory } from '@/types/api';

export default function GiftSelectionScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { id = '', recipientId: initialRecipientId } = useLocalSearchParams<{
    id: string;
    recipientId?: string;
  }>();
  const { user, setUser } = useSession();

  const [recipientId, setRecipientId] = useState<string>(initialRecipientId ?? '');
  const [selectedCategory, setSelectedCategory] = useState<GiftCategory | 'all'>('all');
  const [selectedGiftId, setSelectedGiftId] = useState<string>('');
  const [quantity, setQuantity] = useState<number>(1);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sentNotice, setSentNotice] = useState<string | null>(null);
  const [attemptNonce, setAttemptNonce] = useState<number>(() => Date.now());
  const [isRefreshing, setIsRefreshing] = useState(false);

  const categoriesQuery = useQuery({
    queryKey: ['gifts', 'categories'],
    queryFn: api.listGiftCategories,
  });

  const catalogQuery = useQuery({
    queryKey: ['gifts', 'catalog', selectedCategory],
    queryFn: () =>
      api.listGiftCatalog(selectedCategory === 'all' ? undefined : selectedCategory),
  });

  const walletQuery = useQuery({
    queryKey: ['wallet'],
    queryFn: api.getWallet,
  });

  const recipientsQuery = useQuery({
    queryKey: ['room', id, 'gift-recipients'],
    queryFn: () => api.listRoomGiftRecipients(id),
    enabled: Boolean(id),
    refetchInterval: 8000,
  });

  const giftFeedQuery = useQuery({
    queryKey: ['room', id, 'gifts'],
    queryFn: () => api.listRoomGiftFeed(id),
    enabled: Boolean(id),
    refetchInterval: 8000,
  });

  const recipients = useMemo(
    () => (recipientsQuery.data?.recipients ?? []).filter((p) => p.userId !== user?.id),
    [recipientsQuery.data?.recipients, user?.id],
  );

  useEffect(() => {
    if (recipients.length === 0) {
      if (recipientId) setRecipientId('');
      return;
    }
    const stillEligible = recipients.some((r) => r.userId === recipientId);
    if (!stillEligible) {
      setRecipientId(recipients[0]!.userId);
    }
  }, [recipientId, recipients]);

  const categories = categoriesQuery.data?.categories ?? [];
  const gifts = (catalogQuery.data?.gifts ?? []).filter((g) => g.active);
  const selectedGift = gifts.find((g) => g.id === selectedGiftId) ?? null;
  const selectedRecipient = recipients.find((r) => r.userId === recipientId) ?? null;
  const balance = walletQuery.data?.coinBalance ?? user?.coinBalance ?? 0;
  const totalCost = selectedGift ? selectedGift.coinCost * quantity : 0;
  const insufficient = selectedGift ? balance < totalCost : false;

  const stableIdempotencyKey = useMemo(
    () => `gift-${id}-${recipientId}-${selectedGiftId}-${quantity}-${attemptNonce}`,
    [attemptNonce, id, quantity, recipientId, selectedGiftId],
  );

  const sendMutation = useMutation({
    mutationFn: () =>
      api.sendRoomGift(id, {
        recipientUserId: recipientId,
        giftId: selectedGiftId,
        quantity,
        idempotencyKey: stableIdempotencyKey,
      }),
    onSuccess: (res) => {
      setConfirmOpen(false);
      if (user) setUser({ ...user, coinBalance: res.newBalance });
      setSentNotice(
        res.idempotentReplay
          ? `Gift already recorded (${res.giftName}) — wallet balance ${res.newBalance} coins.`
          : `Sent ${quantity}x ${res.giftName ?? selectedGift?.name ?? 'gift'}!`,
      );
      setAttemptNonce(Date.now());
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
      void queryClient.invalidateQueries({ queryKey: ['room', id, 'gifts'] });
      void queryClient.invalidateQueries({ queryKey: ['room', id, 'messages'] });
      void queryClient.invalidateQueries({ queryKey: ['gifts', 'history'] });
    },
  });

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([
        categoriesQuery.refetch(),
        catalogQuery.refetch(),
        walletQuery.refetch(),
        recipientsQuery.refetch(),
        giftFeedQuery.refetch(),
      ]);
    } finally {
      setIsRefreshing(false);
    }
  };

  const isLoading =
    (catalogQuery.isPending && !catalogQuery.data) ||
    (walletQuery.isPending && !walletQuery.data) ||
    (recipientsQuery.isPending && !recipientsQuery.data);
  const firstError = catalogQuery.error ?? walletQuery.error ?? recipientsQuery.error;
  const recentGifts = giftFeedQuery.data?.gifts ?? [];

  return (
    <StudioBackdrop>
      <GiftsHeader
        balance={balance}
        onBack={() =>
          router.canGoBack()
            ? router.back()
            : router.replace({ pathname: '/room/[id]', params: { id } })
        }
        onOpenWallet={() => router.push('/wallet')}
      />

      {isLoading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={colors.accent.primaryText} />
          <Text style={styles.loadingText}>Loading gift showcase...</Text>
        </View>
      ) : firstError ? (
        <View style={styles.statePad}>
          <View style={styles.errorCard}>
            <WifiOff size={24} color={colors.status.danger} />
            <Text style={styles.stateTitle}>Could not load gifts</Text>
            <Text style={styles.stateBody}>{getErrorMessage(firstError)}</Text>
            <Pressable
              onPress={() => {
                void categoriesQuery.refetch();
                void catalogQuery.refetch();
                void walletQuery.refetch();
                void recipientsQuery.refetch();
              }}
              accessibilityRole="button"
              style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
            >
              <RefreshCw size={15} color={colors.text.primary} />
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
              refreshing={isRefreshing}
              onRefresh={() => void handleRefresh()}
              tintColor={colors.accent.primaryText}
              colors={[colors.accent.primary, colors.accent.secondary]}
              progressBackgroundColor={colors.bg.elevated}
            />
          }
        >
          {sentNotice ? (
            <View style={styles.successBanner}>
              <CheckCircle2 size={16} strokeWidth={iconTokens.strokeWidth} color={colors.status.live} />
              <Text style={styles.successText}>{sentNotice}</Text>
            </View>
          ) : null}

          {sendMutation.isError && !confirmOpen ? (
            <View style={styles.errorBanner}>
              <AlertCircle size={16} strokeWidth={iconTokens.strokeWidth} color={colors.status.danger} />
              <Text style={styles.errorBannerText}>{getErrorMessage(sendMutation.error)}</Text>
            </View>
          ) : null}

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>1. SELECT ELIGIBLE RECIPIENT</Text>
            <RecipientCarousel
              recipients={recipients}
              selectedId={recipientId}
              onSelect={(uid) => {
                setRecipientId(uid);
                setAttemptNonce(Date.now());
                setSentNotice(null);
                if (sendMutation.isError) sendMutation.reset();
              }}
            />
          </View>

          <View style={styles.section}>
            <View style={styles.sectionHeadRow}>
              <Text style={styles.sectionLabel}>2. CHOOSE GIFT</Text>
              <Pressable
                onPress={() => router.push('/gifts?tab=sent' as never)}
                accessibilityRole="button"
                style={({ pressed }) => [styles.historyLinkPill, pressed && styles.pressed]}
              >
                <History size={12} color={colors.accent.primaryText} />
                <Text style={styles.historyLinkText}>My Gift History</Text>
              </Pressable>
            </View>

            <GiftCategoryTabs
              categories={categories}
              selectedCategory={selectedCategory}
              onSelectCategory={(cat) => {
                setSelectedCategory(cat);
                setSelectedGiftId('');
                setAttemptNonce(Date.now());
                setSentNotice(null);
                if (sendMutation.isError) sendMutation.reset();
              }}
            />

            <GiftCatalogGrid
              gifts={gifts}
              selectedGiftId={selectedGiftId}
              onSelectGift={(gid) => {
                setSelectedGiftId(gid);
                setAttemptNonce(Date.now());
                setSentNotice(null);
                if (sendMutation.isError) sendMutation.reset();
              }}
            />
          </View>

          <GiftSendControls
            quantity={quantity}
            selectedGift={selectedGift}
            balance={balance}
            totalCost={totalCost}
            insufficient={insufficient}
            hasRecipient={Boolean(selectedRecipient)}
            sending={sendMutation.isPending}
            onSelectQuantity={(q) => {
              setQuantity(q);
              setAttemptNonce(Date.now());
              if (sendMutation.isError) sendMutation.reset();
            }}
            onOpenWallet={() => router.push('/wallet')}
            onSendGift={() => {
              if (!selectedGift || !selectedRecipient || insufficient) return;
              if (sendMutation.isError) sendMutation.reset();
              setConfirmOpen(true);
            }}
          />

          <RoomGiftFeedSection
            gifts={recentGifts}
            isPending={giftFeedQuery.isPending}
            isError={giftFeedQuery.isError}
            errorMessage={
              giftFeedQuery.isError ? getErrorMessage(giftFeedQuery.error) : undefined
            }
            onRetry={() => void giftFeedQuery.refetch()}
          />
        </ScrollView>
      )}

      <GiftConfirmationModal
        visible={confirmOpen}
        gift={selectedGift}
        recipient={selectedRecipient}
        quantity={quantity}
        balance={balance}
        totalCost={totalCost}
        sending={sendMutation.isPending}
        errorMessage={sendMutation.isError ? getErrorMessage(sendMutation.error) : undefined}
        onConfirm={() => {
          if (!sendMutation.isPending) {
            sendMutation.mutate();
          }
        }}
        onCancel={() => {
          if (!sendMutation.isPending) {
            setConfirmOpen(false);
          }
        }}
      />
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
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
    borderRadius: radii.full,
    backgroundColor: colors.accent.primary,
  },
  retryText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  scroll: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[1],
    paddingBottom: spacing[6],
    gap: spacing[3],
  },
  section: {
    gap: spacing[1],
  },
  sectionHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionLabel: {
    ...typography.overline,
    color: colors.text.secondary,
  },
  historyLinkPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  historyLinkText: {
    ...typography.micro,
    color: colors.accent.primaryText,
  },
  successBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.status.liveSubtle,
    borderWidth: 1,
    borderColor: colors.status.liveBorder,
    borderRadius: radii.md,
    paddingHorizontal: spacing.compact,
    paddingVertical: 10,
  },
  successText: {
    flex: 1,
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.status.live,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.status.dangerSubtle,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
    borderRadius: radii.md,
    paddingHorizontal: spacing.compact,
    paddingVertical: 10,
  },
  errorBannerText: {
    flex: 1,
    ...typography.caption,
    color: colors.status.danger,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
