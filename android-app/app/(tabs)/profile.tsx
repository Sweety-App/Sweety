import React, { useEffect } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Coins, Gift, History, Mail, Settings, Users } from 'lucide-react-native';
import { colors, fontWeights, iconTokens, spacing, typography } from '@/constants/theme';
import { api, getErrorMessage } from '@/services/api';
import { useSession } from '@/context/session';
import {
  AppButton,
  Avatar,
  ErrorState,
  LoadingState,
  ScreenHeader,
  ScreenShell,
} from '@/components/ui';

export default function OwnProfileScreen() {
  const router = useRouter();
  const { user, setUser } = useSession();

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
      meta: `${profile?.coinBalance ?? 0} coins`,
      icon: Coins,
      route: '/wallet' as const,
    },
    {
      label: 'Transaction History',
      meta: 'Coin ledger',
      icon: History,
      route: '/wallet/transactions' as const,
    },
    {
      label: 'Gift Catalogue',
      meta: 'Browse virtual gifts',
      icon: Gift,
      route: '/gifts' as const,
    },
    {
      label: 'Friends',
      meta: 'Manage connections',
      icon: Users,
      route: '/friends' as const,
    },
    {
      label: 'Room Invitations',
      meta: 'Pending invites',
      icon: Mail,
      route: '/activity/invitations' as const,
    },
  ];

  return (
    <ScreenShell>
      <ScreenHeader
        title="Profile"
        showBack={false}
        right={
          <Pressable
            onPress={() => router.push('/settings')}
            accessibilityRole="button"
            accessibilityLabel="Open settings"
            style={styles.settingsBtn}
          >
            <Settings size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
          </Pressable>
        }
      />

      {meQuery.isPending && !profile ? (
        <LoadingState rows={4} />
      ) : meQuery.isError && !profile ? (
        <ErrorState
          title="Could not load profile"
          message={getErrorMessage(meQuery.error)}
          onRetry={() => void meQuery.refetch()}
        />
      ) : profile ? (
        <ScrollView
          contentContainerStyle={styles.scroll}
          refreshControl={
            <RefreshControl
              refreshing={meQuery.isRefetching}
              onRefresh={() => void meQuery.refetch()}
              tintColor={colors.accent.primary}
            />
          }
        >
          <View style={styles.profileHeader}>
            <Avatar name={profile.displayName} avatarId={profile.avatarId} size={64} />
            <View style={styles.identity}>
              <Text style={styles.displayName}>{profile.displayName}</Text>
              <Text style={styles.username}>@{profile.username}</Text>
              <Text style={styles.phoneMasked}>{profile.phoneMasked}</Text>
            </View>
            <AppButton
              label="Edit Profile"
              variant="secondary"
              size="sm"
              onPress={() => router.push('/profile/edit')}
            />
          </View>

          {profile.bio ? (
            <View style={styles.bioSection}>
              <Text style={styles.bioText}>{profile.bio}</Text>
            </View>
          ) : null}

          <View style={styles.section}>
            {menuRows.map((row) => {
              const Icon = row.icon;
              return (
                <Pressable
                  key={row.route}
                  onPress={() => router.push(row.route)}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.menuRow, pressed && styles.menuRowPressed]}
                >
                  <View style={styles.menuLeft}>
                    <Icon
                      size={20}
                      strokeWidth={iconTokens.strokeWidth}
                      color={colors.text.secondary}
                    />
                    <Text style={styles.menuLabel}>{row.label}</Text>
                  </View>
                  <View style={styles.menuRight}>
                    <Text style={styles.menuMeta}>{row.meta}</Text>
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
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  settingsBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    paddingBottom: spacing[8],
  },
  profileHeader: {
    backgroundColor: colors.bg.surface,
    padding: spacing[2],
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  identity: {
    flex: 1,
    gap: 2,
  },
  displayName: {
    fontSize: typography.h3.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  username: {
    fontSize: typography.body.fontSize,
    color: colors.text.secondary,
  },
  phoneMasked: {
    fontSize: typography.caption.fontSize,
    color: colors.text.muted,
    fontVariant: ['tabular-nums'],
  },
  bioSection: {
    backgroundColor: colors.bg.surface,
    paddingHorizontal: spacing[2],
    paddingBottom: spacing[2],
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  bioText: {
    fontSize: typography.body.fontSize,
    lineHeight: typography.body.lineHeight,
    color: colors.text.secondary,
  },
  section: {
    marginTop: spacing[2],
    backgroundColor: colors.bg.surface,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.border.subtle,
  },
  menuRow: {
    minHeight: 52,
    paddingHorizontal: spacing[2],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  menuRowPressed: {
    backgroundColor: colors.bg.subtle,
  },
  menuLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  menuLabel: {
    fontSize: typography.body.fontSize,
    fontWeight: fontWeights.medium,
    color: colors.text.primary,
  },
  menuRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  menuMeta: {
    fontSize: typography.caption.fontSize,
    color: colors.text.muted,
    fontVariant: ['tabular-nums'],
  },
});
