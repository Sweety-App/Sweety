import React, { useState } from 'react';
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
import { ArrowLeft, CheckCircle2, Lock, Sparkles, WifiOff } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { RoomBackgroundVisual } from '@/constants/backgrounds';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
import {
  brandColors,
  colors,
  fontWeights,
  layoutTokens,
  radii,
  shadows,
  spacing,
  tabularNums,
  typography,
} from '@/theme';
import type { RoomBackgroundCatalogItem } from '@/types/api';
import DiamondIcon from '@/components/icons/DiamondIcon';

export default function RoomBackgroundsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { activeRoom, user, setUser } = useSession();

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [busyCode, setBusyCode] = useState<string | null>(null);

  const backgroundsQuery = useQuery({
    queryKey: ['backgrounds', 'catalog'],
    queryFn: api.listBackgrounds,
  });

  const walletQuery = useQuery({
    queryKey: ['wallet'],
    queryFn: api.getWallet,
  });

  const purchaseMutation = useMutation({
    mutationFn: async (item: RoomBackgroundCatalogItem) => {
      setBusyCode(item.code);
      const idem = `bg_${user?.id ?? 'u'}_${item.code}_${Date.now()}`;
      return api.purchaseBackground(item.code, idem);
    },
    onSuccess: (res) => {
      if (user) {
        setUser({ ...user, coinBalance: res.wallet.availableDiamonds });
      }
      setErrorMessage(null);
      setStatusMessage(`Unlocked "${res.background.title}" permanently!`);
      void queryClient.invalidateQueries({ queryKey: ['backgrounds'] });
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
      void queryClient.invalidateQueries({ queryKey: ['wallet', 'transactions'] });
    },
    onError: (err) => {
      setStatusMessage(null);
      setErrorMessage(getErrorMessage(err));
    },
    onSettled: () => setBusyCode(null),
  });

  const applyMutation = useMutation({
    mutationFn: async (code: string) => {
      if (!activeRoom) throw new Error('Enter a voice room first to apply a background live.');
      setBusyCode(code);
      return api.selectSessionBackground(activeRoom.id, code);
    },
    onSuccess: (res) => {
      setErrorMessage(null);
      setStatusMessage(`Applied "${res.background.title}" to your live voice room!`);
      void queryClient.invalidateQueries({ queryKey: ['session', res.sessionId] });
      void queryClient.invalidateQueries({ queryKey: ['spaces'] });
    },
    onError: (err) => {
      setStatusMessage(null);
      setErrorMessage(getErrorMessage(err));
    },
    onSettled: () => setBusyCode(null),
  });

  const availableDiamonds = walletQuery.data?.availableDiamonds ?? user?.coinBalance ?? 0;
  const items = backgroundsQuery.data?.backgrounds ?? [];
  const freeItems = items.filter((b) => b.tier === 'free');
  const premiumItems = items.filter((b) => b.tier === 'premium');

  const canApplyLive = Boolean(
    activeRoom &&
    (activeRoom.role === 'host' || activeRoom.role === 'moderator'),
  );

  const renderCard = (item: RoomBackgroundCatalogItem) => {
    const isBusy = busyCode === item.code;
    return (
      <View key={item.id} style={styles.card}>
        <View style={styles.previewBox}>
          <RoomBackgroundVisual code={item.code} idSuffix={`col_${item.code}`} />
          <View style={styles.previewOverlay}>
            <View style={[styles.tierBadge, item.tier === 'premium' ? styles.premiumBadge : styles.freeBadge]}>
              {item.tier === 'premium' ? (
                <Sparkles size={11} color="#FFD166" />
              ) : null}
              <Text style={styles.tierBadgeText}>
                {item.tier === 'premium' ? 'PREMIUM' : 'FREE'}
              </Text>
            </View>
            {item.owned ? (
              <View style={styles.ownedBadge}>
                <CheckCircle2 size={13} color="#22C55E" />
                <Text style={styles.ownedBadgeText}>Unlocked</Text>
              </View>
            ) : null}
          </View>
        </View>

        <View style={styles.cardBody}>
          <Text style={styles.cardTitle}>{item.title}</Text>
          <Text style={styles.cardDesc} numberOfLines={2}>
            {item.description}
          </Text>

          <View style={styles.cardFooter}>
            {item.owned ? (
              canApplyLive ? (
                <Pressable
                  disabled={isBusy}
                  onPress={() => applyMutation.mutate(item.code)}
                  style={styles.applyBtn}
                >
                  {isBusy ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.applyBtnText}>Use in Live Room</Text>
                  )}
                </Pressable>
              ) : (
                <View style={styles.ownedPill}>
                  <Text style={styles.ownedPillText}>Ready in Your Collection</Text>
                </View>
              )
            ) : (
              <Pressable
                disabled={isBusy}
                onPress={() => purchaseMutation.mutate(item)}
                style={styles.buyBtn}
              >
                {isBusy ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Lock size={14} color="#FFFFFF" />
                    <DiamondIcon size={20} />
                    <Text style={styles.buyBtnText}>Unlock · {item.priceDiamonds}</Text>
                  </>
                )}
              </Pressable>
            )}
          </View>
        </View>
      </View>
    );
  };

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />

      <View style={[styles.header, { paddingTop: Math.max(insets.top, spacing[1]) }]}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/profile'))}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={styles.backBtn}
        >
          <ArrowLeft size={20} color={colors.text.primary} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle}>Room Backgrounds</Text>
          <Text style={styles.headerSub}>Unlock permanently with diamonds & customize stages</Text>
        </View>
        <Pressable onPress={() => router.push('/wallet')} style={styles.walletPill}>
          <DiamondIcon size={20} />
          <Text style={[styles.walletPillText, tabularNums]}>{availableDiamonds.toLocaleString()}</Text>
        </Pressable>
      </View>

      {backgroundsQuery.isPending ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={brandColors.primary} />
          <Text style={styles.helperText}>Loading room backgrounds...</Text>
        </View>
      ) : backgroundsQuery.isError ? (
        <View style={styles.center}>
          <WifiOff size={26} color={colors.status.danger} />
          <Text style={styles.helperText}>{getErrorMessage(backgroundsQuery.error)}</Text>
        </View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 24 }]}
          refreshControl={
            <RefreshControl
              refreshing={backgroundsQuery.isRefetching}
              onRefresh={() => {
                void backgroundsQuery.refetch();
                void walletQuery.refetch();
              }}
              tintColor={brandColors.primary}
            />
          }
        >
          {statusMessage ? (
            <View style={styles.successBanner}>
              <Text style={styles.successText}>{statusMessage}</Text>
            </View>
          ) : null}
          {errorMessage ? (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>{errorMessage}</Text>
            </View>
          ) : null}

          <Text style={styles.sectionTitle}>Free Backgrounds</Text>
          <View style={styles.grid}>{freeItems.map(renderCard)}</View>

          <Text style={[styles.sectionTitle, { marginTop: 10 }]}>Premium Backgrounds</Text>
          <Text style={styles.sectionSub}>
            Buy once to unlock permanently across all rooms you host or moderate.
          </Text>
          <View style={styles.grid}>{premiumItems.map(renderCard)}</View>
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
    paddingBottom: spacing.compact,
    gap: spacing.compact,
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: radii.md,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: { flex: 1 },
  headerTitle: { ...typography.h2, color: colors.text.primary },
  headerSub: { ...typography.caption, color: colors.text.secondary },
  walletPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: brandColors.secondaryBg,
    borderWidth: 1,
    borderColor: brandColors.secondaryBorder,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 999,
  },
  walletPillText: { ...typography.label, color: brandColors.primary },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 24 },
  helperText: { ...typography.body, color: colors.text.secondary },
  scroll: { paddingHorizontal: layoutTokens.mobile.screenGutter, gap: 12 },
  sectionTitle: { ...typography.h3, color: colors.text.primary },
  sectionSub: { ...typography.caption, color: colors.text.secondary, marginTop: -6 },
  grid: { gap: 12 },
  card: {
    backgroundColor: colors.bg.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    overflow: 'hidden',
    ...shadows.card,
  },
  previewBox: { height: 132, width: '100%', position: 'relative' },
  previewOverlay: {
    flex: 1,
    padding: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  tierBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  freeBadge: { backgroundColor: 'rgba(15, 23, 42, 0.72)' },
  premiumBadge: { backgroundColor: 'rgba(184, 13, 72, 0.88)' },
  tierBadgeText: { fontSize: 10, fontWeight: fontWeights.extrabold, color: '#FFFFFF', letterSpacing: 0.6 },
  ownedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(20, 11, 18, 0.78)',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  ownedBadgeText: { fontSize: 11, fontWeight: fontWeights.bold, color: '#86EFAC' },
  cardBody: { padding: 14, gap: 6 },
  cardTitle: { ...typography.h3, color: colors.text.primary },
  cardDesc: { ...typography.caption, color: colors.text.secondary },
  cardFooter: { marginTop: 6 },
  buyBtn: {
    minHeight: 44,
    borderRadius: radii.md,
    backgroundColor: brandColors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  buyBtnText: { ...typography.label, color: '#FFFFFF' },
  applyBtn: {
    minHeight: 44,
    borderRadius: radii.md,
    backgroundColor: '#140B12',
    alignItems: 'center',
    justifyContent: 'center',
  },
  applyBtnText: { ...typography.label, color: '#FFFFFF' },
  ownedPill: {
    minHeight: 40,
    borderRadius: radii.md,
    backgroundColor: colors.status.successBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ownedPillText: { ...typography.label, color: colors.status.success },
  successBanner: { backgroundColor: '#DCFCE7', padding: 12, borderRadius: radii.md },
  successText: { ...typography.caption, color: '#166534', fontWeight: fontWeights.semibold },
  errorBanner: { backgroundColor: '#FEE2E2', padding: 12, borderRadius: radii.md },
  errorText: { ...typography.caption, color: '#B91C1C', fontWeight: fontWeights.semibold },
});
