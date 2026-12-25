import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Modal,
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
import Svg, { Circle, Defs, LinearGradient, Path, Polygon, Rect, Stop } from 'react-native-svg';
import {
  ArrowLeft,
  Award,
  Check,
  Flame,
  Gamepad2,

  Gift,
  Heart,
  Mic,
  Radio,
  Share2,
  Sparkles,
  ThumbsUp,
  TrendingUp,
  UserPlus,
  Users,
  WifiOff,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
import { tabularNums } from '@/theme';
import type { TaskCenterItem, TaskClaimResponse } from '@/types/api';
import DiamondIcon from '@/components/icons/DiamondIcon';

const ICON_BADGE_MAP: Record<string, { bg: string; color: string; Icon: typeof Sparkles }> = {
  flame: { bg: '#FEE2E2', color: '#DC2626', Icon: Flame },
  gift: { bg: '#FCE7F3', color: '#DB2777', Icon: Gift },
  dice: { bg: '#EDE9FE', color: '#7C3AED', Icon: Gamepad2 },
  mic: { bg: '#DCFCE7', color: '#15803D', Icon: Mic },
  heart: { bg: '#FFE4E6', color: '#E11D48', Icon: Heart },
  sparkles: { bg: '#FEF3C7', color: '#D97706', Icon: Sparkles },
  thumbs_up: { bg: '#DBEAFE', color: '#2563EB', Icon: ThumbsUp },
  target: { bg: '#FFEDD5', color: '#EA580C', Icon: Gamepad2 },
  grid: { bg: '#E0E7FF', color: '#4F46E5', Icon: Gamepad2 },
  trending_up: { bg: '#CCFBF1', color: '#0D9488', Icon: TrendingUp },
  share: { bg: '#E0F2FE', color: '#0284C7', Icon: Share2 },
  radio: { bg: '#FCE7F3', color: '#B80D48', Icon: Radio },
  user_plus: { bg: '#E0F2FE', color: '#2563EB', Icon: UserPlus },
  users: { bg: '#EDE9FE', color: '#6D28D9', Icon: Users },
  award: { bg: '#FEF3C7', color: '#B45309', Icon: Award },
};

function formatTaskProgress(item: TaskCenterItem): string {
  if (item.code === 'take_mic_15m') {
    const mins = Math.min(15, Math.floor(item.progress / 60));
    return `${mins}/15 min`;
  }
  return `${Math.min(item.targetCount, item.progress)}/${item.targetCount}`;
}

function formatRewardLabel(item: TaskCenterItem): string {
  const parts: string[] = [];
  if (item.rewardDiamonds > 0) parts.push(`${item.rewardDiamonds} Diamonds`);
  if (item.rewardGiftQty > 0) {
    parts.push(`${item.rewardGiftQty} ${item.rewardGiftQty === 1 ? 'Gift' : 'Gifts'}`);
  }
  return parts.join(' + ');
}

function RewardIllustration({ hasDiamonds, hasGift }: { hasDiamonds: boolean; hasGift: boolean }) {
  return (
    <Svg width={118} height={118} viewBox="0 0 120 120">
      <Defs>
        <LinearGradient id="rwDiamondGrad" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#7DD3FC" />
          <Stop offset="0.5" stopColor="#38BDF8" />
          <Stop offset="1" stopColor="#2563EB" />
        </LinearGradient>
        <LinearGradient id="rwGoldRing" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#FDE047" />
          <Stop offset="1" stopColor="#F59E0B" />
        </LinearGradient>
      </Defs>
      <Circle cx="60" cy="60" r="52" fill="#FACC15" fillOpacity="0.14" />
      <Circle cx="60" cy="60" r="40" stroke="url(#rwGoldRing)" strokeWidth="2.5" fill="none" />
      <Circle cx="20" cy="24" r="3" fill="#FDE047" />
      <Circle cx="101" cy="28" r="4" fill="#FF3B7F" />
      <Circle cx="98" cy="92" r="3" fill="#38BDF8" />
      <Circle cx="22" cy="90" r="3.5" fill="#70DDB0" />
      {hasDiamonds ? (
        <>
          {/* Main diamond shape */}
          <Polygon
            points="60,25 88,47 60,94 32,47"
            fill="url(#rwDiamondGrad)"
            stroke="#E0F2FE"
            strokeWidth={2}
            strokeLinejoin="round"
          />

          {/* Top facet */}
          <Polygon
            points="60,25 72,47 48,47"
            fill="#BAE6FD"
            opacity={0.9}
          />

          {/* Left facet */}
          <Polygon
            points="32,47 48,47 60,94"
            fill="#38BDF8"
            opacity={0.85}
          />

          {/* Right facet */}
          <Polygon
            points="72,47 88,47 60,94"
            fill="#1D4ED8"
            opacity={0.75}
          />

          {/* Center reflection */}
          <Polygon
            points="48,47 72,47 60,94"
            fill="#7DD3FC"
            opacity={0.65}
          />

          {/* Shine */}
          <Path
            d="M49 35 L56 29"
            stroke="#FFFFFF"
            strokeWidth={2.5}
            strokeLinecap="round"
          />
        </>
      ) : null}

      {hasGift && !hasDiamonds ? (
        <Rect
          x="34"
          y="40"
          width="52"
          height="46"
          rx="10"
          fill="#EC4899"
          stroke="#FCE7F3"
          strokeWidth="2"
        />
      ) : null}
    </Svg>
  );
}

export default function TaskCenterScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { user, setUser } = useSession();

  const [claimingKey, setClaimingKey] = useState<string | null>(null);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [rewardPopup, setRewardPopup] = useState<{
    title: string;
    diamonds: number;
    giftQty: number;
    giftName: string | null;
  } | null>(null);

  const scaleAnim = useRef(new Animated.Value(0.85)).current;

  useEffect(() => {
    if (rewardPopup) {
      scaleAnim.setValue(0.85);
      Animated.spring(scaleAnim, {
        toValue: 1,
        friction: 6,
        tension: 110,
        useNativeDriver: true,
      }).start();
    }
  }, [rewardPopup, scaleAnim]);

  const tasksQuery = useQuery({
    queryKey: ['tasks', 'center'],
    queryFn: api.listTasks,
    staleTime: 10_000,
  });

  const walletQuery = useQuery({
    queryKey: ['wallet'],
    queryFn: api.getWallet,
    staleTime: 20_000,
  });

  const claimMutation = useMutation({
    mutationFn: async (item: TaskCenterItem) => {
      const idem = `claim_${user?.id ?? 'u'}_${item.kind}_${item.code}_${item.periodKey ?? 'once'}`;
      setClaimingKey(`${item.kind}:${item.code}`);
      setClaimError(null);
      if (item.kind === 'milestone') {
        return { item, res: await api.claimMilestone(item.code, idem) };
      }
      return { item, res: await api.claimDailyTask(item.code, idem) };
    },
    onSuccess: ({ item, res }: { item: TaskCenterItem; res: TaskClaimResponse }) => {
      if (user) {
        setUser({ ...user, coinBalance: res.wallet.availableDiamonds });
      }
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
      void queryClient.invalidateQueries({ queryKey: ['wallet', 'transactions'] });
      void queryClient.invalidateQueries({ queryKey: ['wallet', 'gifts', 'inventory'] });

      setRewardPopup({
        title: item.title,
        diamonds: res.rewardDiamonds,
        giftQty: res.rewardGiftQty,
        giftName: res.rewardGiftName,
      });
    },
    onError: (err) => {
      setClaimError(getErrorMessage(err));
    },
    onSettled: () => {
      setClaimingKey(null);
    },
  });

  const handleGo = useCallback(
    (item: TaskCenterItem) => {
      router.push(item.goRoute as never);
    },
    [router],
  );

  const renderTaskRow = (item: TaskCenterItem) => {
    const meta = ICON_BADGE_MAP[item.iconKey] ?? ICON_BADGE_MAP.sparkles!;
    const Icon = meta.Icon;
    const isBusy = claimingKey === `${item.kind}:${item.code}`;
    const pct = Math.min(100, Math.round((item.progress / Math.max(1, item.targetCount)) * 100));

    return (
      <View key={`${item.kind}:${item.code}`} style={styles.taskCard}>
        <View style={[styles.iconBox, { backgroundColor: meta.bg }]}>
          <Icon size={20} color={meta.color} />
        </View>

        <View style={styles.taskBody}>
          <View style={styles.taskTitleRow}>
            <Text style={styles.taskTitle} numberOfLines={1}>
              {item.title}
            </Text>
            <Text style={[styles.progressText, tabularNums]}>{formatTaskProgress(item)}</Text>
          </View>
          <Text style={styles.taskDesc} numberOfLines={1}>
            {item.description}
          </Text>
          <View style={styles.progressTrack}>
            <View
              style={[
                styles.progressFill,
                { width: `${pct}%` },
                item.state === 'CLAIMABLE' && styles.progressFillReady,
                item.state === 'CLAIMED' && styles.progressFillDone,
              ]}
            />
          </View>
          <View style={styles.rewardRow}>
            <DiamondIcon size={20} />
            <Text style={styles.rewardText}>{formatRewardLabel(item)}</Text>
          </View>
        </View>

        {item.state === 'CLAIMED' ? (
          <View style={styles.doneBtn}>
            <Check size={14} color="#64748B" />
            <Text style={styles.doneBtnText}>Done</Text>
          </View>
        ) : item.state === 'CLAIMABLE' ? (
          <Pressable
            disabled={isBusy || claimMutation.isPending}
            onPress={() => claimMutation.mutate(item)}
            accessibilityRole="button"
            accessibilityLabel={`Get reward for ${item.title}`}
            style={({ pressed }) => [styles.getBtn, pressed && styles.btnPressed]}
          >
            {isBusy ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.getBtnText}>Get</Text>
            )}
          </Pressable>
        ) : (
          <Pressable
            onPress={() => handleGo(item)}
            accessibilityRole="button"
            accessibilityLabel={`Go complete ${item.title}`}
            style={({ pressed }) => [styles.goBtn, pressed && styles.btnPressed]}
          >
            <Text style={styles.goBtnText}>Go</Text>
          </Pressable>
        )}
      </View>
    );
  };

  const dailyTasks = tasksQuery.data?.dailyTasks ?? [];
  const milestones = tasksQuery.data?.milestones ?? [];
  const availableDiamonds = walletQuery.data?.availableDiamonds ?? user?.coinBalance ?? 0;

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <StatusBar style="dark" />

      <View style={styles.header}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/profile'))}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={styles.backBtn}
        >
          <ArrowLeft size={20} color="#0F172A" />
        </Pressable>
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>Task Center</Text>
          <Text style={styles.headerSubtitle}>Complete daily challenges & milestones</Text>
        </View>
        <Pressable onPress={() => router.push('/wallet')} style={styles.diamondPill}>
          <DiamondIcon size={20} />
          <Text style={[styles.diamondPillText, tabularNums]}>{availableDiamonds.toLocaleString()}</Text>
        </Pressable>
      </View>

      {tasksQuery.isPending ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color="#2563EB" />
          <Text style={styles.helperText}>Loading tasks and milestones...</Text>
        </View>
      ) : tasksQuery.isError ? (
        <View style={styles.centerBox}>
          <WifiOff size={26} color="#B91C1C" />
          <Text style={styles.errorTitle}>Could not load Task Center</Text>
          <Text style={styles.helperText}>{getErrorMessage(tasksQuery.error)}</Text>
          <Pressable onPress={() => void tasksQuery.refetch()} style={styles.retryBtn}>
            <Text style={styles.retryBtnText}>Retry</Text>
          </Pressable>
        </View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 28 }]}
          refreshControl={
            <RefreshControl
              refreshing={tasksQuery.isRefetching}
              onRefresh={() => {
                void tasksQuery.refetch();
                void walletQuery.refetch();
              }}
              tintColor="#2563EB"
            />
          }
        >
          {claimError ? (
            <View style={styles.errorBanner}>
              <Text style={styles.errorBannerText}>{claimError}</Text>
            </View>
          ) : null}

          <View style={styles.summaryStrip}>
            <View style={styles.summaryTile}>
              <Text style={[styles.summaryNum, tabularNums]}>
                {tasksQuery.data?.summary.claimableCount ?? 0}
              </Text>
              <Text style={styles.summaryLabel}>Ready to Claim</Text>
            </View>
            <View style={styles.summaryDivider} />
            <View style={styles.summaryTile}>
              <Text style={[styles.summaryNum, tabularNums]}>
                {tasksQuery.data?.summary.dailyCompletedCount ?? 0}/{dailyTasks.length}
              </Text>
              <Text style={styles.summaryLabel}>Daily Done</Text>
            </View>
            <View style={styles.summaryDivider} />
            <View style={styles.summaryTile}>
              <Text style={[styles.summaryNum, tabularNums]}>
                {tasksQuery.data?.summary.milestonesCompletedCount ?? 0}/{milestones.length}
              </Text>
              <Text style={styles.summaryLabel}>Milestones</Text>
            </View>
          </View>

          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Daily Tasks</Text>
            <Text style={styles.sectionHint}>Resets daily ({tasksQuery.data?.resetTimezone ?? 'UTC'})</Text>
          </View>
          <View style={styles.cardsStack}>{dailyTasks.map(renderTaskRow)}</View>

          <View style={[styles.sectionHeader, { marginTop: 12 }]}>
            <Text style={styles.sectionTitle}>Milestones</Text>
            <Text style={styles.sectionHint}>One-time platform achievements</Text>
          </View>
          <View style={styles.cardsStack}>{milestones.map(renderTaskRow)}</View>
        </ScrollView>
      )}

      {/* Congratulations Dark Overlay Popup */}
      <Modal
        visible={Boolean(rewardPopup)}
        transparent
        animationType="fade"
        onRequestClose={() => setRewardPopup(null)}
      >
        <View style={styles.modalBackdrop}>
          <Animated.View style={[styles.popupCard, { transform: [{ scale: scaleAnim }] }]}>
            <Text style={styles.congratsTitle}>Congratulations</Text>
            <Text style={styles.congratsSub}>{rewardPopup?.title ?? 'Task Complete'}</Text>

            <RewardIllustration
              hasDiamonds={(rewardPopup?.diamonds ?? 0) > 0}
              hasGift={(rewardPopup?.giftQty ?? 0) > 0}
            />

            <View style={styles.rewardLines}>
              {(rewardPopup?.diamonds ?? 0) > 0 ? (
                <Text style={[styles.rewardBigValue, tabularNums]}>
                  +{rewardPopup?.diamonds} Diamonds
                </Text>
              ) : null}
              {(rewardPopup?.giftQty ?? 0) > 0 ? (
                <Text style={styles.rewardGiftValue}>
                  +{rewardPopup?.giftQty} {rewardPopup?.giftName ?? 'Gift'} added to inventory
                </Text>
              ) : null}
            </View>

            <Pressable
              onPress={() => setRewardPopup(null)}
              accessibilityRole="button"
              accessibilityLabel="Close congratulations popup"
              style={({ pressed }) => [styles.okGoldBtn, pressed && styles.btnPressed]}
            >
              <Text style={styles.okGoldBtnText}>OK</Text>
            </Pressable>
          </Animated.View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F8FAFC' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    gap: 10,
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCenter: { flex: 1 },
  headerTitle: { fontSize: 19, fontWeight: '800', color: '#0F172A' },
  headerSubtitle: { fontSize: 12, color: '#64748B', marginTop: 1 },
  diamondPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 999,
  },
  diamondPillText: { fontSize: 13, fontWeight: '800', color: '#B45309' },
  scrollContent: { paddingHorizontal: 16, paddingTop: 14, gap: 12 },
  centerBox: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 24 },
  helperText: { fontSize: 13, color: '#64748B', textAlign: 'center' },
  errorTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  retryBtn: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    backgroundColor: '#2563EB',
    borderRadius: 10,
  },
  retryBtnText: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
  errorBanner: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    padding: 12,
  },
  errorBannerText: { fontSize: 13, color: '#B91C1C', fontWeight: '600' },
  summaryStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 12,
  },
  summaryTile: { flex: 1, alignItems: 'center', gap: 2 },
  summaryNum: { fontSize: 18, fontWeight: '800', color: '#0F172A' },
  summaryLabel: { fontSize: 11, color: '#64748B', fontWeight: '600' },
  summaryDivider: { width: 1, height: 28, backgroundColor: '#E2E8F0' },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  sectionHint: { fontSize: 12, color: '#64748B' },
  cardsStack: { gap: 9 },
  taskCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    gap: 11,
  },
  iconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  taskBody: { flex: 1, gap: 4 },
  taskTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  taskTitle: { fontSize: 14, fontWeight: '700', color: '#0F172A', flex: 1 },
  progressText: { fontSize: 12, fontWeight: '700', color: '#475569' },
  taskDesc: { fontSize: 12, color: '#64748B' },
  progressTrack: {
    height: 5,
    borderRadius: 99,
    backgroundColor: '#E2E8F0',
    overflow: 'hidden',
    marginTop: 2,
  },
  progressFill: { height: '100%', backgroundColor: '#3B82F6', borderRadius: 99 },
  progressFillReady: { backgroundColor: '#F59E0B' },
  progressFillDone: { backgroundColor: '#94A3B8' },
  rewardRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  rewardText: { fontSize: 12, fontWeight: '700', color: '#B45309' },
  goBtn: {
    minWidth: 66,
    minHeight: 38,
    borderRadius: 999,
    backgroundColor: '#2563EB',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  goBtnText: { fontSize: 13, fontWeight: '800', color: '#FFFFFF' },
  getBtn: {
    minWidth: 66,
    minHeight: 38,
    borderRadius: 999,
    backgroundColor: '#F59E0B',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  getBtnText: { fontSize: 13, fontWeight: '800', color: '#FFFFFF' },
  doneBtn: {
    minWidth: 66,
    minHeight: 38,
    borderRadius: 999,
    backgroundColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 12,
  },
  doneBtnText: { fontSize: 12, fontWeight: '700', color: '#64748B' },
  btnPressed: { opacity: 0.85, transform: [{ scale: 0.97 }] },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 6, 16, 0.82)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  popupCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: '#1E1128',
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: '#FACC15',
    padding: 24,
    alignItems: 'center',
    gap: 12,
  },
  congratsTitle: { fontSize: 24, fontWeight: '900', color: '#FDE047', letterSpacing: 0.4 },
  congratsSub: { fontSize: 14, fontWeight: '600', color: '#E2D4EA', textAlign: 'center' },
  rewardLines: { alignItems: 'center', gap: 4 },
  rewardBigValue: { fontSize: 22, fontWeight: '900', color: '#FFFFFF' },
  rewardGiftValue: { fontSize: 14, fontWeight: '700', color: '#F9A8D4', textAlign: 'center' },
  okGoldBtn: {
    width: '100%',
    minHeight: 48,
    borderRadius: 999,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  okGoldBtnText: { fontSize: 16, fontWeight: '900', color: '#1F1406' },
});
