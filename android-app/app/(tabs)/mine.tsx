import React, { useCallback, useEffect, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import {
  Bell,
  ChevronRight,
  Coins,
  Gift,
  History,
  Mail,
  Pencil,
  Plus,
  Radio,
  Settings,
  Shield,
  Users,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import {
  AvatarWithPresence,
  CoinBalancePill,
  SecondaryButton,
  StateView,
} from '@/components/tweo';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
import {
  brandColors,
  colors,
  fontWeights,
  iconTokens,
  layoutTokens,
  radii,
  shadows,
  spacing,
  tabularNums,
  typography,
} from '@/theme';

export default function MineProfileTabScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { activeRoom, user, setUser } = useSession();
  const [isRefreshing, setIsRefreshing] = useState(false);

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: api.getMe,
  });

  const mySpacesQuery = useQuery({
    queryKey: ['spaces', 'mine'],
    queryFn: () => api.listMySpaces({ limit: 12 }),
    staleTime: 25_000,
  });

  const historyQuery = useQuery({
    queryKey: ['sessions', 'my-history'],
    queryFn: () => api.listMyRoomHistory({ limit: 6 }),
    staleTime: 25_000,
  });

  const notificationsQuery = useQuery({
    queryKey: ['notifications'],
    queryFn: api.listNotifications,
    staleTime: 20_000,
  });

  const invitationsQuery = useQuery({
    queryKey: ['invitations'],
    queryFn: api.listInvitations,
    staleTime: 25_000,
  });

  useEffect(() => {
    if (meQuery.data) setUser(meQuery.data);
  }, [meQuery.data, setUser]);

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([
        meQuery.refetch(),
        mySpacesQuery.refetch(),
        historyQuery.refetch(),
        notificationsQuery.refetch(),
        invitationsQuery.refetch(),
      ]);
    } finally {
      setIsRefreshing(false);
    }
  }, [historyQuery, invitationsQuery, meQuery, mySpacesQuery, notificationsQuery]);

  const profile = meQuery.data ?? user;
  const mySpaces = mySpacesQuery.data?.spaces ?? [];
  const historyItems = historyQuery.data?.sessions ?? [];
  const unreadNotifs = notificationsQuery.data?.unreadCount ?? 0;
  const pendingInvites =
    (invitationsQuery.data?.invitations.length ?? 0) +
    (invitationsQuery.data?.spaceInvitations?.length ?? 0);

  const menuRows = [
    {
      label: 'Notifications & Invites',
      meta:
        unreadNotifs + pendingInvites > 0
          ? `${unreadNotifs + pendingInvites} updates`
          : 'Inbox clear',
      icon: Bell,
      orbBg: brandColors.secondaryBg,
      orbColor: brandColors.primary,
      route: '/activity/invitations' as const,
    },
    {
      label: 'Families',
      meta: 'Community squads',
      icon: Shield,
      orbBg: 'rgba(184, 13, 72, 0.12)',
      orbColor: brandColors.primary,
      route: '/family' as const,
    },
    {
      label: 'Demo Wallet',
      meta: `${(profile?.coinBalance ?? 0).toLocaleString()} coins`,
      icon: Coins,
      orbBg: colors.status.warningBg,
      orbColor: colors.status.coins,
      route: '/wallet' as const,
    },
    {
      label: 'Transaction History',
      meta: 'Coin ledger',
      icon: History,
      orbBg: brandColors.secondaryBg,
      orbColor: brandColors.primary,
      route: '/wallet/transactions' as const,
    },
    {
      label: 'Gift Catalogue',
      meta: 'Browse virtual gifts',
      icon: Gift,
      orbBg: colors.status.liveSubtle,
      orbColor: colors.status.live,
      route: '/gifts' as const,
    },
    {
      label: 'Friends & Requests',
      meta: 'Connections',
      icon: Users,
      orbBg: colors.status.successBg,
      orbColor: colors.status.success,
      route: '/friends' as const,
    },
    {
      label: 'Invitations',
      meta: pendingInvites > 0 ? `${pendingInvites} pending` : 'Room & Space invites',
      icon: Mail,
      orbBg: colors.bg.subtle,
      orbColor: brandColors.secondary,
      route: '/activity/invitations' as const,
    },
  ];

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <View style={[styles.header, { paddingTop: Math.max(insets.top, spacing[1]) + 6 }]}>
        <View style={styles.headerLeft}>
          <Text style={styles.headerTitle}>Mine</Text>
        </View>
        <View style={styles.headerRight}>
          <CoinBalancePill
            balance={profile?.coinBalance ?? 0}
            compact
            onPress={() => router.push('/wallet')}
          />
          <Pressable
            onPress={() => router.push('/settings')}
            accessibilityRole="button"
            accessibilityLabel="Open settings"
            style={({ pressed }) => [styles.settingsBtn, pressed && styles.pressed]}
          >
            <Settings size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
          </Pressable>
        </View>
      </View>

      {meQuery.isPending && !profile ? (
        <View style={styles.statePad}>
          <StateView kind="loading" rows={4} />
        </View>
      ) : meQuery.isError && !profile ? (
        <View style={styles.statePad}>
          <StateView
            kind="error"
            title="Could not load profile"
            body={getErrorMessage(meQuery.error)}
            actionLabel="Retry"
            onAction={() => void meQuery.refetch()}
          />
        </View>
      ) : profile ? (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.scroll,
            {
              paddingBottom: activeRoom
                ? layoutTokens.mobile.tabScrollWithMiniBarClearance
                : layoutTokens.mobile.tabScrollBottomClearance,
            },
          ]}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => void handleRefresh()}
              tintColor={brandColors.primary}
            />
          }
        >
          <View style={styles.identityCard}>
            <View style={styles.identityRow}>
              <AvatarWithPresence
                name={profile.displayName}
                avatarId={profile.avatarId}
                size="xl"
                online
                ringColor={brandColors.primary}
              />
              <View style={styles.identityCopy}>
                <Text numberOfLines={1} style={styles.displayName}>
                  {profile.displayName}
                </Text>
                <Text numberOfLines={1} style={styles.username}>
                  @{profile.username}
                </Text>
                {profile.email ? (
                  <Text numberOfLines={1} style={styles.emailText}>
                    {profile.email}
                  </Text>
                ) : null}
              </View>
            </View>

            {profile.bio ? (
              <View style={styles.bioBox}>
                <Text style={styles.bioText}>{profile.bio}</Text>
              </View>
            ) : null}

            <SecondaryButton
              label="Edit Profile"
              size="md"
              icon={
                <Pencil size={15} strokeWidth={iconTokens.strokeWidth} color={brandColors.secondaryText} />
              }
              onPress={() => router.push('/profile/edit')}
            />
          </View>

          <View style={styles.sectionHeader}>
            <Text style={styles.sectionLabel}>MY PERMANENT SPACES</Text>
            <Pressable
              onPress={() => router.push('/party/create')}
              style={styles.newSpaceLink}
            >
              <Plus size={14} color={brandColors.primary} />
              <Text style={styles.newSpaceText}>New Space</Text>
            </Pressable>
          </View>

          {mySpaces.length === 0 ? (
            <Pressable onPress={() => router.push('/party/create')} style={styles.emptySpaceCard}>
              <Text style={styles.emptySpaceTitle}>Create your first Party Space</Text>
              <Text style={styles.emptySpaceSub}>
                Permanent communities remain active even after live voice sessions end.
              </Text>
            </Pressable>
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.spacesRail}
            >
              {mySpaces.map((sp) => (
                <Pressable
                  key={sp.id}
                  onPress={() => router.push({ pathname: '/party/[spaceId]', params: { spaceId: sp.id } })}
                  style={({ pressed }) => [styles.miniSpaceCard, pressed && styles.cardPressed]}
                >
                  <View style={styles.miniSpaceTop}>
                    <Text style={styles.miniRolePill}>{sp.myRole ?? 'MEMBER'}</Text>
                    {sp.hasActiveSession ? (
                      <View style={styles.miniLiveDotRow}>
                        <Radio size={11} color={colors.status.live} />
                        <Text style={styles.miniLiveText}>LIVE</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.miniSpaceName} numberOfLines={1}>
                    {sp.name}
                  </Text>
                  <Text style={[styles.miniSpaceMeta, tabularNums]}>
                    {sp.memberCount} members
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          )}

          {historyItems.length > 0 ? (
            <>
              <Text style={styles.sectionLabel}>RECENT SESSION HISTORY</Text>
              <View style={styles.menuCard}>
                {historyItems.slice(0, 4).map((hist, idx) => (
                  <Pressable
                    key={hist.sessionId}
                    onPress={() =>
                      router.push({ pathname: '/party/[spaceId]', params: { spaceId: hist.spaceId } })
                    }
                    style={({ pressed }) => [
                      styles.menuRow,
                      idx > 0 && styles.menuRowDivider,
                      pressed && styles.menuRowPressed,
                    ]}
                  >
                    <View style={styles.histCopy}>
                      <Text style={styles.menuLabel} numberOfLines={1}>
                        {hist.title || hist.spaceName}
                      </Text>
                      <Text style={styles.histSub} numberOfLines={1}>
                        {hist.spaceName} · Role: {hist.myRole} · {hist.status}
                      </Text>
                    </View>
                    <ChevronRight size={16} color={colors.text.muted} />
                  </Pressable>
                ))}
              </View>
            </>
          ) : null}

          <Text style={styles.sectionLabel}>WALLET, FRIENDS & SETTINGS</Text>

          <View style={styles.menuCard}>
            {menuRows.map((row, idx) => {
              const Icon = row.icon;
              return (
                <Pressable
                  key={`${row.label}-${row.route}`}
                  onPress={() => router.push(row.route)}
                  accessibilityRole="button"
                  style={({ pressed }) => [
                    styles.menuRow,
                    idx > 0 && styles.menuRowDivider,
                    pressed && styles.menuRowPressed,
                  ]}
                >
                  <View style={styles.menuLeft}>
                    <View style={[styles.menuOrb, { backgroundColor: row.orbBg }]}>
                      <Icon size={18} strokeWidth={iconTokens.strokeWidth} color={row.orbColor} />
                    </View>
                    <Text style={styles.menuLabel}>{row.label}</Text>
                  </View>
                  <View style={styles.menuRight}>
                    <Text style={[styles.menuMeta, tabularNums]}>{row.meta}</Text>
                    <ChevronRight size={18} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
                  </View>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>
      ) : null}
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingBottom: spacing.compact,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    backgroundColor: colors.bg.canvas,
  },
  headerLeft: {
    flex: 1,
  },
  headerTitle: {
    ...typography.h1,
    color: colors.text.primary,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  settingsBtn: {
    width: layoutTokens.mobile.minTouchTarget,
    height: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.md,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.85,
  },
  statePad: {
    padding: spacing[2],
  },
  scroll: {
    padding: spacing[2],
    gap: spacing[2],
  },
  identityCard: {
    backgroundColor: colors.bg.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: spacing[2],
    gap: spacing.compact,
    shadowColor: shadows.card.shadowColor,
    shadowOffset: shadows.card.shadowOffset,
    shadowOpacity: shadows.card.shadowOpacity,
    shadowRadius: shadows.card.shadowRadius,
    elevation: shadows.card.androidElevation,
  },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  identityCopy: {
    flex: 1,
    gap: 2,
  },
  displayName: {
    ...typography.h2,
    color: colors.text.primary,
  },
  username: {
    ...typography.label,
    color: brandColors.primary,
  },
  emailText: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  bioBox: {
    backgroundColor: colors.bg.canvas,
    borderRadius: radii.md,
    padding: spacing.compact,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  bioText: {
    ...typography.body,
    color: colors.text.secondary,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionLabel: {
    ...typography.micro,
    color: colors.text.muted,
    letterSpacing: 0.8,
  },
  newSpaceLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  newSpaceText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: brandColors.primary,
  },
  spacesRail: {
    gap: spacing[1],
  },
  emptySpaceCard: {
    backgroundColor: brandColors.secondaryBg,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: brandColors.secondaryBorder,
    padding: spacing[2],
    gap: 4,
  },
  emptySpaceTitle: {
    ...typography.label,
    color: brandColors.secondaryText,
  },
  emptySpaceSub: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  miniSpaceCard: {
    width: 162,
    backgroundColor: colors.bg.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: spacing.compact,
    gap: 4,
  },
  cardPressed: {
    borderColor: brandColors.primary,
    opacity: 0.92,
  },
  miniSpaceTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  miniRolePill: {
    ...typography.micro,
    color: brandColors.secondaryText,
    backgroundColor: brandColors.secondaryBg,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radii.sm,
  },
  miniLiveDotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  miniLiveText: {
    ...typography.micro,
    color: colors.status.live,
  },
  miniSpaceName: {
    ...typography.label,
    color: colors.text.primary,
  },
  miniSpaceMeta: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  menuCard: {
    backgroundColor: colors.bg.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    overflow: 'hidden',
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[2],
    paddingVertical: 14,
    gap: spacing.compact,
  },
  menuRowDivider: {
    borderTopWidth: 1,
    borderTopColor: colors.border.subtle,
  },
  menuRowPressed: {
    backgroundColor: colors.bg.subtle,
  },
  menuLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    flex: 1,
  },
  menuOrb: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuLabel: {
    ...typography.label,
    color: colors.text.primary,
  },
  menuRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  menuMeta: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  histCopy: {
    flex: 1,
    gap: 2,
  },
  histSub: {
    ...typography.caption,
    color: colors.text.secondary,
  },
});
