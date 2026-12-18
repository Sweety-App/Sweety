import React, { useEffect } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Coins, Gift, History, Mail, Pencil, Settings, Users } from 'lucide-react-native';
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
  iconTokens,
  layoutTokens,
  motion,
  radii,
  shadows,
  spacing,
  tabularNums,
  typography,
} from '@/theme';

export default function OwnProfileScreen() {
  const router = useRouter();
  const { activeRoom, user, setUser } = useSession();

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: api.getMe,
  });

  useEffect(() => {
    if (meQuery.data) setUser(meQuery.data);
  }, [meQuery.data, setUser]);

  const profile = meQuery.data ?? user;

  const menuRows = [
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
      orbBg: 'rgba(232, 106, 74, 0.14)',
      orbColor: brandColors.accent,
      route: '/gifts' as const,
    },
    {
      label: 'Friends',
      meta: 'Manage connections',
      icon: Users,
      orbBg: colors.status.successBg,
      orbColor: colors.status.success,
      route: '/friends' as const,
    },
    {
      label: 'Room Invitations',
      meta: 'Pending invites',
      icon: Mail,
      orbBg: colors.bg.subtle,
      orbColor: brandColors.secondary,
      route: '/activity/invitations' as const,
    },
  ];

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Text style={styles.headerTitle}>Profile</Text>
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
              refreshing={meQuery.isRefetching}
              onRefresh={() => void meQuery.refetch()}
              tintColor={brandColors.primary}
              colors={[brandColors.primary, brandColors.accent]}
              progressBackgroundColor={colors.bg.surface}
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
              icon={<Pencil size={15} strokeWidth={iconTokens.strokeWidth} color={brandColors.secondaryText} />}
              onPress={() => router.push('/profile/edit')}
            />
          </View>

          <Text style={styles.sectionLabel}>WALLET & COMMUNITY</Text>

          <View style={styles.menuCard}>
            {menuRows.map((row, idx) => {
              const Icon = row.icon;
              return (
                <Pressable
                  key={row.route}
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
                      <Icon
                        size={18}
                        strokeWidth={iconTokens.strokeWidth}
                        color={row.orbColor}
                      />
                    </View>
                    <Text style={styles.menuLabel}>{row.label}</Text>
                  </View>
                  <View style={styles.menuRight}>
                    <Text style={[styles.menuMeta, tabularNums]}>{row.meta}</Text>
                    <ChevronRight
                      size={18}
                      strokeWidth={iconTokens.strokeWidth}
                      color={colors.text.muted}
                    />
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
    paddingTop: spacing[1],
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
    ...shadows.card,
  },
  statePad: {
    padding: layoutTokens.mobile.screenGutter,
  },
  scroll: {
    padding: layoutTokens.mobile.screenGutter,
    gap: spacing[2],
  },
  identityCard: {
    backgroundColor: colors.bg.surface,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: spacing[2],
    gap: spacing[2],
    ...shadows.card,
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
    color: colors.text.muted,
    marginTop: 2,
  },
  bioBox: {
    backgroundColor: colors.bg.subtle,
    borderRadius: radii.md,
    paddingHorizontal: spacing.compact,
    paddingVertical: spacing[1],
  },
  bioText: {
    ...typography.body,
    color: colors.text.secondary,
  },
  sectionLabel: {
    ...typography.overline,
    color: colors.text.muted,
    paddingHorizontal: 4,
    marginTop: 2,
  },
  menuCard: {
    backgroundColor: colors.bg.surface,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    overflow: 'hidden',
    ...shadows.card,
  },
  menuRow: {
    minHeight: 58,
    paddingHorizontal: spacing[2],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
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
  },
  menuOrb: {
    width: 36,
    height: 36,
    borderRadius: radii.md,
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
    gap: spacing[1],
  },
  menuMeta: {
    ...typography.caption,
    color: colors.text.muted,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
