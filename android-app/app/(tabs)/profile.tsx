import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Award,
  CheckCircle2,
  Edit3,
  Gamepad2,

  Gift,
  Heart,
  Image as ImageIcon,
  Settings,
  Share2,
  Sparkles,
  Trophy,
  Users,
  Wallet,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { AvatarWithPresence, GiftArtwork, StateView } from '@/components/tweo';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
import {
  brandColors,
  colors,
  fontWeights,
  gradients,
  layoutTokens,
  radii,
  shadows,
  spacing,
  tabularNums,
  typography,
} from '@/theme';
import DiamondIcon from '@/components/icons/DiamondIcon';

type ProfileTab = 'moments' | 'gifts' | 'achievements' | 'info';

function makeShareKey(): string {
  return `share-prof-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function ProfileTabScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { user, activeRoom, setUser } = useSession();

  const [tab, setTab] = useState<ProfileTab>('moments');
  const [refreshing, setRefreshing] = useState(false);

  const walletQuery = useQuery({
    queryKey: ['wallet', 'balance'],
    queryFn: api.getWallet,
    staleTime: 20_000,
  });

  const friendsQuery = useQuery({
    queryKey: ['friends', 'profile-summary'],
    queryFn: () => api.listFriends({ limit: 50 }),
    staleTime: 30_000,
  });

  const closeFriendsQuery = useQuery({
    queryKey: ['close-friends', 'profile-count'],
    queryFn: () => api.listCloseFriends({ limit: 20 }),
    staleTime: 30_000,
  });

  const tasksQuery = useQuery({
    queryKey: ['tasks', 'overview'],
    queryFn: api.listTasks,
    staleTime: 30_000,
  });

  const xpQuery = useQuery({
    queryKey: ['users', 'me', 'xp'],
    queryFn: () => api.getMyXp(15),
    enabled: Boolean(user?.id),
    staleTime: 30_000,
  });

  const momentsQuery = useQuery({
    queryKey: ['moments', 'mine', user?.id],
    queryFn: () => api.listMoments({ feed: 'mine', limit: 20 }),
    enabled: Boolean(user?.id) && tab === 'moments',
  });

  const inventoryQuery = useQuery({
    queryKey: ['wallet', 'gifts', 'inventory'],
    queryFn: api.listWalletGiftInventory,
    enabled: tab === 'gifts',
  });

  const gamesQuery = useQuery({
    queryKey: ['games', 'catalog'],
    queryFn: api.listGames,
    enabled: tab === 'achievements',
  });

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        api.getMe().then((me) => setUser(me)).catch(() => undefined),
        walletQuery.refetch(),
        friendsQuery.refetch(),
        closeFriendsQuery.refetch(),
        tasksQuery.refetch(),
        xpQuery.refetch(),
        momentsQuery.refetch(),
        inventoryQuery.refetch(),
        gamesQuery.refetch(),
      ]);
    } finally {
      setRefreshing(false);
    }
  }, [
    closeFriendsQuery,
    friendsQuery,
    gamesQuery,
    inventoryQuery,
    momentsQuery,
    setUser,
    tasksQuery,
    walletQuery,
  ]);

  const handleShareProfile = async () => {
    if (!user) return;
    try {
      const result = await Share.share({
        message: `Join me on Tweo! Add @${user.username} for live voice rooms and multiplayer games.`,
      });
      if (result.action !== Share.dismissedAction) {
        await api.recordShareAction({
          targetType: 'profile',
          targetId: user.id,
          channel: 'system_share',
          idempotencyKey: makeShareKey(),
        });
        void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      }
    } catch {
      // Ignore share cancellation
    }
  };

  const wallet = walletQuery.data;
  const availableDiamonds = wallet?.availableDiamonds ?? user?.coinBalance ?? 0;
  const totalPurchased = wallet?.totalPurchasedDiamonds ?? wallet?.purchasedDiamonds ?? 0;
  const totalEarned = wallet?.totalEarnedDiamonds ?? wallet?.earnedDiamonds ?? 0;
  const totalSpent = wallet?.totalSpentDiamonds ?? 0;

  const friendsCount = friendsQuery.data?.friends.length ?? 0;
  const closeFriendsCount = closeFriendsQuery.data?.closeFriends.length ?? 0;
  const claimableCount = tasksQuery.data?.summary.claimableCount ?? 0;
  const xpSummary = xpQuery.data;
  const profileXpLevel = xpSummary?.xpLevel ?? user?.xpLevel ?? 1;
  const profileXpTotal = xpSummary?.xpTotal ?? user?.xpTotal ?? 0;
  const profileCurrentLevelXp = xpSummary?.currentLevelXp ?? profileXpTotal;
  const profileXpToNext = xpSummary?.xpToNextLevel ?? 1000;
  const profileXpProgress = xpSummary?.progressPercent ?? 0;

  const bottomPadding = activeRoom
    ? layoutTokens.mobile.tabScrollWithMiniBarClearance
    : layoutTokens.mobile.tabScrollBottomClearance;

  const shortcuts = [
    {
      key: 'tasks',
      label: 'Tasks',
      route: '/tasks' as const,
      badge: claimableCount > 0 ? String(claimableCount) : null,
      bg: '#FEF3C7',
      color: '#D97706',
      Icon: CheckCircle2,
    },
    {
      key: 'wallet',
      label: 'Wallet',
      route: '/wallet' as const,
      badge: null,
      bg: '#E0F2FE',
      color: '#0284C7',
      Icon: Wallet,
    },
    {
      key: 'gifts',
      label: 'Gifts Bag',
      route: '/gifts' as const,
      badge: null,
      bg: '#FCE7F3',
      color: '#DB2777',
      Icon: Gift,
    },
    {
      key: 'backgrounds',
      label: 'Room BGs',
      route: '/backgrounds' as const,
      badge: null,
      bg: '#EDE9FE',
      color: '#7C3AED',
      Icon: ImageIcon,
    },
    {
      key: 'close_friends',
      label: 'Close Friends',
      route: '/close-friends' as const,
      badge: closeFriendsCount > 0 ? String(closeFriendsCount) : null,
      bg: '#FFE4E6',
      color: '#E11D48',
      Icon: Heart,
    },
    {
      key: 'moments',
      label: 'Moments',
      route: '/moments' as const,
      badge: null,
      bg: '#FFEDD5',
      color: '#EA580C',
      Icon: Sparkles,
    },
    {
      key: 'games',
      label: 'Games',
      route: '/games' as const,
      badge: null,
      bg: '#DCFCE7',
      color: '#15803D',
      Icon: Gamepad2,
    },
    {
      key: 'rankings',
      label: 'Rankings',
      route: '/rankings' as const,
      badge: null,
      bg: '#F3ECEF',
      color: '#B80D48',
      Icon: Trophy,
    },
  ] as const;

  return (
    <StudioBackdrop edges={['left', 'right']}>
      <StatusBar style="dark" />

      <View style={[styles.header, { paddingTop: Math.max(insets.top, spacing[1]) + 6 }]}>
        <Text style={styles.headerTitle}>Profile</Text>
        <View style={styles.headerRight}>
          <Pressable
            onPress={() => void handleShareProfile()}
            accessibilityRole="button"
            accessibilityLabel="Share Tweo Profile"
            style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
          >
            <Share2 size={18} color={colors.text.primary} />
          </Pressable>
          <Pressable
            onPress={() => router.push('/profile/edit')}
            accessibilityRole="button"
            accessibilityLabel="Edit profile"
            style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
          >
            <Edit3 size={18} color={colors.text.primary} />
          </Pressable>
          <Pressable
            onPress={() => router.push('/settings')}
            accessibilityRole="button"
            accessibilityLabel="Settings"
            style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
          >
            <Settings size={18} color={colors.text.primary} />
          </Pressable>
        </View>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.scroll, { paddingBottom: bottomPadding }]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void handleRefresh()}
            tintColor={brandColors.primary}
          />
        }
      >
        {/* Identity & Social Metrics Card */}
        <View style={styles.profileCard}>
          <View style={styles.identityRow}>
            <AvatarWithPresence
              name={user?.displayName ?? 'Tweo User'}
              avatarId={user?.avatarId}
              size="lg"
              online
            />
            <View style={styles.identityCopy}>
              <Text style={styles.displayName} numberOfLines={1}>
                {user?.displayName ?? 'Tweo Member'}
              </Text>
              <Text style={styles.username} numberOfLines={1}>
                @{user?.username ?? 'member'}
              </Text>
              {user?.publicProfileId ? (
                <Text style={styles.publicIdText} numberOfLines={1}>
                  ID: {user.publicProfileId}
                </Text>
              ) : null}
              {user?.bio ? (
                <Text style={styles.bio} numberOfLines={2}>
                  {user.bio}
                </Text>
              ) : (
                <Text style={styles.bioMuted}>Tap edit to add your bio</Text>
              )}
            </View>
          </View>

          <View style={styles.statsRow}>
            <Pressable
              onPress={() => router.push('/friends')}
              style={styles.statCell}
            >
              <Text style={[styles.statNum, tabularNums]}>{friendsCount}</Text>
              <Text style={styles.statLabel}>Friends</Text>
            </Pressable>
            <View style={styles.statDivider} />
            <Pressable
              onPress={() =>
                user?.id
                  ? router.push({ pathname: '/users/[id]', params: { id: user.id } })
                  : undefined
              }
              style={styles.statCell}
            >
              <Text style={[styles.statNum, tabularNums]}>{user?.followersCount ?? 0}</Text>
              <Text style={styles.statLabel}>Followers</Text>
            </Pressable>
            <View style={styles.statDivider} />
            <View style={styles.statCell}>
              <Text style={[styles.statNum, tabularNums]}>{user?.followingCount ?? 0}</Text>
              <Text style={styles.statLabel}>Following</Text>
            </View>
            <View style={styles.statDivider} />
            <Pressable
              onPress={() => router.push('/close-friends')}
              style={styles.statCell}
            >
              <Text style={[styles.statNum, tabularNums]}>{closeFriendsCount}</Text>
              <Text style={styles.statLabel}>Close Circle</Text>
            </Pressable>
          </View>

          <View style={styles.xpProgressCard}>
            <View style={styles.xpProgressTop}>
              <View style={styles.xpLevelPill}>
                <Sparkles size={12} color="#FFFFFF" />
                <Text style={styles.xpLevelPillText}>Profile Lv. {profileXpLevel}</Text>
              </View>
              <Text style={[styles.xpProgressNums, tabularNums]}>
                {profileCurrentLevelXp.toLocaleString()} / {profileXpToNext.toLocaleString()} XP
              </Text>
            </View>
            <View style={styles.xpTrack}>
              <View style={[styles.xpFill, { width: `${Math.min(100, Math.max(4, profileXpProgress))}%` }]} />
            </View>
            <Text style={[styles.xpSubtext, tabularNums]}>
              Lifetime XP: {profileXpTotal.toLocaleString()} · Gift XP 20% sent / 10% received
            </Text>
          </View>
        </View>

        {/* Diamond Wallet Card */}
        <SoftGradientSurface
          colors={gradients.heroBerry.colors}
          start={gradients.heroBerry.start}
          end={gradients.heroBerry.end}
          borderRadius={22}
          style={styles.walletBanner}
        >
          <View style={styles.walletTop}>
            <View style={styles.walletLabelRow}>
              <DiamondIcon size={20} />
              <Text style={styles.walletLabel}>Diamond Wallet</Text>
            </View>
            <Pressable
              onPress={() => router.push('/tasks')}
              style={({ pressed }) => [styles.taskQuickPill, pressed && styles.pressed]}
            >
              {/* <Sparkles size={12} color="#FDE047" /> */}
              <Text style={styles.taskQuickText}>
                {claimableCount > 0 ? `Claim (${claimableCount})` : 'Earn Diamonds'}
              </Text>
            </Pressable>
          </View>

          <Pressable
            onPress={() => router.push('/wallet')}
            style={styles.walletMainRow}
          >
            <View>
              <Text style={[styles.walletBalance, tabularNums]}>
                {availableDiamonds.toLocaleString()}
              </Text>
              <Text style={styles.walletSub}>Available Diamonds</Text>
            </View>
            <View style={styles.openWalletBtn}>
              <Text style={styles.openWalletText}>Top Up / Open</Text>
            </View>
          </Pressable>

          <View style={styles.walletTotalsRow}>
            <View style={styles.walletTotalCell}>
              <Text style={[styles.walletTotalNum, tabularNums]}>
                {totalPurchased.toLocaleString()}
              </Text>
              <Text style={styles.walletTotalLabel}>Purchased</Text>
            </View>
            <View style={styles.walletTotalCell}>
              <Text style={[styles.walletTotalNum, tabularNums]}>
                {totalEarned.toLocaleString()}
              </Text>
              <Text style={styles.walletTotalLabel}>Earned</Text>
            </View>
            <View style={styles.walletTotalCell}>
              <Text style={[styles.walletTotalNum, tabularNums]}>
                {totalSpent.toLocaleString()}
              </Text>
              <Text style={styles.walletTotalLabel}>Spent</Text>
            </View>
          </View>
        </SoftGradientSurface>

        {/* Functional Quick Actions Grid */}
        <View style={styles.gridCard}>
          {shortcuts.map((item) => {
            const IconComp = item.Icon;
            return (
              <Pressable
                key={item.key}
                onPress={() => router.push(item.route)}
                accessibilityRole="button"
                accessibilityLabel={item.label}
                style={({ pressed }) => [styles.gridItem, pressed && styles.pressed]}
              >
                <View style={[styles.gridIconBox, { backgroundColor: item.bg }]}>
                  <IconComp size={19} color={item.color} />
                  {item.badge ? (
                    <View style={styles.gridBadge}>
                      <Text style={styles.gridBadgeText}>{item.badge}</Text>
                    </View>
                  ) : null}
                </View>
                <Text numberOfLines={1} style={styles.gridLabel}>
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Profile Sub-Tabs */}
        <View style={styles.tabsBar}>
          {(
            [
              { key: 'moments', label: 'Moments' },
              { key: 'gifts', label: 'Gifts Bag' },
              { key: 'achievements', label: 'Awards' },
              { key: 'info', label: 'Info' },
            ] as const
          ).map((t) => {
            const active = tab === t.key;
            return (
              <Pressable
                key={t.key}
                onPress={() => setTab(t.key)}
                style={[styles.subTab, active && styles.subTabActive]}
              >
                <Text style={[styles.subTabText, active && styles.subTabTextActive]}>
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {tab === 'moments' ? (
          <View style={styles.tabBodyCard}>
            <View style={styles.tabSectionHeader}>
              <Text style={styles.tabSectionTitle}>Your Moments</Text>
              <Pressable onPress={() => router.push('/moments')}>
                <Text style={styles.linkText}>Open Feed & Post</Text>
              </Pressable>
            </View>
            {momentsQuery.isPending ? (
              <ActivityIndicator color={brandColors.primary} />
            ) : momentsQuery.isError ? (
              <Text style={styles.mutedBody}>{getErrorMessage(momentsQuery.error)}</Text>
            ) : (momentsQuery.data?.moments.length ?? 0) === 0 ? (
              <StateView
                kind="empty"
                title="No Moments yet"
                body="Post your first Moment so friends can like and cheer you on!"
                actionLabel="Post Moment"
                onAction={() => router.push('/moments')}
              />
            ) : (
              momentsQuery.data!.moments.slice(0, 5).map((m) => (
                <View key={m.id} style={styles.momentPreviewRow}>
                  <Text style={styles.momentPreviewBody}>{m.body}</Text>
                  <Text style={styles.momentPreviewMeta}>
                    {m.likesCount} likes · #{m.category}
                  </Text>
                </View>
              ))
            )}
          </View>
        ) : null}

        {tab === 'gifts' ? (
          <View style={styles.tabBodyCard}>
            <View style={styles.tabSectionHeader}>
              <Text style={styles.tabSectionTitle}>Owned Gift Inventory</Text>
              <Pressable onPress={() => router.push('/gifts')}>
                <Text style={styles.linkText}>Open Gift Store</Text>
              </Pressable>
            </View>
            {inventoryQuery.isPending ? (
              <ActivityIndicator color={brandColors.primary} />
            ) : (inventoryQuery.data?.inventory.length ?? 0) === 0 ? (
              <StateView
                kind="empty"
                title="Gift Bag is empty"
                body="Buy gifts with diamonds or claim gifts in the Task Center."
                actionLabel="Browse Gifts"
                onAction={() => router.push('/gifts')}
              />
            ) : (
              inventoryQuery.data!.inventory.map((g) => (
                <Pressable
                  key={g.giftId}
                  onPress={() => router.push('/gifts')}
                  style={styles.inventoryRow}
                >
                  <GiftArtwork iconKey={g.iconKey} tier={g.tier} size={38} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.inventoryName}>{g.giftName}</Text>
                    <Text style={styles.inventoryMeta}>{g.coinCost} diamonds value</Text>
                  </View>
                  <View style={styles.qtyPill}>
                    <Text style={[styles.qtyText, tabularNums]}>x{g.ownedQuantity}</Text>
                  </View>
                </Pressable>
              ))
            )}
          </View>
        ) : null}

        {tab === 'achievements' ? (
          <View style={styles.tabBodyCard}>
            <View style={styles.tabSectionHeader}>
              <Text style={styles.tabSectionTitle}>Game Stats & Achievements</Text>
              <Pressable onPress={() => router.push('/games')}>
                <Text style={styles.linkText}>Play Arcade</Text>
              </Pressable>
            </View>
            {gamesQuery.isPending ? (
              <ActivityIndicator color={brandColors.primary} />
            ) : (
              <>
                <View style={styles.gameStatsBar}>
                  <Text style={styles.gameStatsText}>
                    Matches Played: {gamesQuery.data?.stats.matchesPlayed ?? 0} · Wins:{' '}
                    {gamesQuery.data?.stats.wins ?? 0}
                  </Text>
                </View>
                {(gamesQuery.data?.achievements ?? []).map((ach) => (
                  <View
                    key={ach.code}
                    style={[styles.achRow, ach.unlocked && styles.achRowUnlocked]}
                  >
                    <Award
                      size={18}
                      color={ach.unlocked ? '#15803D' : colors.text.muted}
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.achTitle}>{ach.title}</Text>
                      <Text style={styles.achDesc}>{ach.description}</Text>
                    </View>
                    <Text style={[styles.achStatus, ach.unlocked && styles.achStatusUnlocked]}>
                      {ach.unlocked ? 'Unlocked' : 'Locked'}
                    </Text>
                  </View>
                ))}
              </>
            )}
          </View>
        ) : null}

        {tab === 'info' ? (
          <View style={styles.tabBodyCard}>
            <Text style={styles.tabSectionTitle}>Account Details</Text>
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Email</Text>
              <Text style={styles.infoVal}>{user?.email || 'Not linked'}</Text>
            </View>
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Sign-in Provider</Text>
              <Text style={styles.infoVal}>{user?.authProvider || 'password'}</Text>
            </View>
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Joined</Text>
              <Text style={styles.infoVal}>
                {user?.createdAt ? new Date(user.createdAt).toLocaleDateString() : '-'}
              </Text>
            </View>
            <Pressable
              onPress={() => router.push('/friends')}
              style={styles.friendsShortcutBtn}
            >
              <Users size={15} color={brandColors.secondaryText} />
              <Text style={styles.friendsShortcutText}>Manage Friends & Requests</Text>
            </Pressable>
          </View>
        ) : null}
      </ScrollView>
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[2],
    paddingBottom: 10,
  },
  headerTitle: {
    ...typography.h1,
    color: colors.text.primary,
  },
  headerRight: {
    flexDirection: 'row',
    gap: 8,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    paddingHorizontal: spacing[2],
    gap: 14,
  },
  profileCard: {
    backgroundColor: colors.bg.surface,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: 16,
    gap: 14,
    ...shadows.card,
  },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
  },
  identityCopy: {
    flex: 1,
    gap: 2,
  },
  displayName: {
    fontSize: 19,
    fontWeight: fontWeights.extrabold,
    color: colors.text.primary,
  },
  username: {
    fontSize: 12,
    fontWeight: fontWeights.semibold,
    color: brandColors.primary,
  },
  publicIdText: {
    fontSize: 11.5,
    fontWeight: fontWeights.semibold,
    color: colors.text.secondary,
    fontVariant: ['tabular-nums'],
  },
  bio: {
    fontSize: 13,
    color: colors.text.secondary,
    marginTop: 2,
  },
  bioMuted: {
    fontSize: 12,
    color: colors.text.muted,
    marginTop: 2,
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.bg.canvas,
    borderRadius: 14,
    paddingVertical: 10,
  },
  statCell: {
    flex: 1,
    alignItems: 'center',
    gap: 1,
  },
  statNum: {
    fontSize: 16,
    fontWeight: fontWeights.extrabold,
    color: colors.text.primary,
  },
  statLabel: {
    fontSize: 10,
    fontWeight: fontWeights.semibold,
    color: colors.text.secondary,
  },
  statDivider: {
    width: 1,
    height: 24,
    backgroundColor: colors.border.subtle,
  },
  walletBanner: {
    padding: 16,
    gap: 12,
    ...shadows.card,
  },
  walletTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  walletLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  walletLabel: {
    color: '#FFE4EE',
    fontSize: 12,
    fontWeight: fontWeights.bold,
  },
  taskQuickPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
    backgroundColor: 'rgba(20, 11, 18, 0.36)',
  },
  taskQuickText: {
    color: '#FEF08A',
    fontSize: 11,
    fontWeight: fontWeights.extrabold,
  },
  walletMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  walletBalance: {
    color: '#FFFFFF',
    fontSize: 30,
    fontWeight: fontWeights.extrabold,
  },
  walletSub: {
    color: 'rgba(255,255,255,0.82)',
    fontSize: 11,
  },
  openWalletBtn: {
    backgroundColor: '#FFFFFF',
    borderRadius: radii.full,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  openWalletText: {
    color: brandColors.primary,
    fontSize: 12,
    fontWeight: fontWeights.extrabold,
  },
  walletTotalsRow: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.2)',
    paddingTop: 10,
    gap: 8,
  },
  walletTotalCell: {
    flex: 1,
    gap: 1,
  },
  walletTotalNum: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: fontWeights.extrabold,
  },
  walletTotalLabel: {
    color: 'rgba(255,255,255,0.78)',
    fontSize: 10,
  },
  gridCard: {
    backgroundColor: colors.bg.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: 12,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    ...shadows.card,
  },

  gridItem: {
    width: '21%',
    flexGrow: 0,
    flexShrink: 0,
    alignItems: 'center',
    gap: 5,
    paddingVertical: 6,
  },
  gridIconBox: {
    width: 44,
    height: 44,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  gridBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: brandColors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  gridBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: fontWeights.extrabold,
  },
  gridLabel: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
    textAlign: 'center',
  },
  tabsBar: {
    flexDirection: 'row',
    backgroundColor: colors.bg.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: 4,
    gap: 4,
  },
  subTab: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
  },
  subTabActive: {
    backgroundColor: brandColors.primary,
  },
  subTabText: {
    fontSize: 12,
    fontWeight: fontWeights.bold,
    color: colors.text.secondary,
  },
  subTabTextActive: {
    color: '#FFFFFF',
  },
  tabBodyCard: {
    backgroundColor: colors.bg.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: 15,
    gap: 10,
    ...shadows.card,
  },
  tabSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tabSectionTitle: {
    fontSize: 15,
    fontWeight: fontWeights.extrabold,
    color: colors.text.primary,
  },
  linkText: {
    fontSize: 12,
    fontWeight: fontWeights.bold,
    color: brandColors.primary,
  },
  mutedBody: {
    fontSize: 13,
    color: colors.text.secondary,
  },
  momentPreviewRow: {
    padding: 10,
    borderRadius: 12,
    backgroundColor: colors.bg.canvas,
    gap: 4,
  },
  momentPreviewBody: {
    fontSize: 13,
    color: colors.text.primary,
  },
  momentPreviewMeta: {
    fontSize: 11,
    color: colors.text.muted,
  },
  inventoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 8,
    borderRadius: 12,
    backgroundColor: colors.bg.canvas,
  },
  inventoryName: {
    fontSize: 14,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  inventoryMeta: {
    fontSize: 11,
    color: colors.text.secondary,
  },
  qtyPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.full,
    backgroundColor: brandColors.secondaryBg,
  },
  qtyText: {
    color: brandColors.secondaryText,
    fontSize: 12,
    fontWeight: fontWeights.extrabold,
  },
  gameStatsBar: {
    padding: 10,
    borderRadius: 12,
    backgroundColor: brandColors.secondaryBg,
  },
  gameStatsText: {
    color: brandColors.secondaryText,
    fontSize: 12,
    fontWeight: fontWeights.bold,
  },
  achRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 12,
    backgroundColor: colors.bg.canvas,
  },
  achRowUnlocked: {
    backgroundColor: '#F0FDF4',
  },
  achTitle: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  achDesc: {
    fontSize: 11,
    color: colors.text.secondary,
  },
  achStatus: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: colors.text.muted,
  },
  achStatusUnlocked: {
    color: '#15803D',
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  infoLabel: {
    fontSize: 12,
    color: colors.text.secondary,
  },
  infoVal: {
    fontSize: 12,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  friendsShortcutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 4,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: brandColors.secondaryBg,
  },
  friendsShortcutText: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: brandColors.secondaryText,
  },
  xpProgressCard: {
    marginTop: 10,
    backgroundColor: brandColors.secondaryBg,
    borderWidth: 1,
    borderColor: brandColors.secondaryBorder,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 6,
  },
  xpProgressTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  xpLevelPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: brandColors.primary,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
  },
  xpLevelPillText: {
    fontSize: 11,
    fontWeight: fontWeights.extrabold,
    color: '#FFFFFF',
  },
  xpProgressNums: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: brandColors.secondaryText,
  },
  xpTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(184, 13, 72, 0.16)',
    overflow: 'hidden',
  },
  xpFill: {
    height: 6,
    borderRadius: 3,
    backgroundColor: brandColors.primary,
  },
  xpSubtext: {
    fontSize: 10,
    color: colors.text.secondary,
  },
  pressed: {
    opacity: 0.85,
  },
});
