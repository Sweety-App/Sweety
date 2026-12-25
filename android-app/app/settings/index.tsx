import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import {
  ArrowLeft,
  Ban,
  ChevronRight,
  Coins,
  Flag,
  Gift,
  Lock,
  LogOut,
  ShieldAlert,
  Smartphone,
  Trash2,
  UserCheck,
} from 'lucide-react-native';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { ConfirmSheet, SecondaryButton, Toast } from '@/components/tweo';
import { useSession } from '@/context/session';
import { getErrorMessage } from '@/services/api';
import {
  brandColors,
  colors,
  fontWeights,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  shadows,
  spacing,
  typography,
} from '@/theme';

export default function SettingsScreen() {
  const router = useRouter();
  const { user, signOut, signOutAllDevices, deleteAccount } = useSession();
  const [confirmMode, setConfirmMode] = useState<'single' | 'all' | 'delete' | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleSignOut = async () => {
    setSigningOut(true);
    setActionError(null);
    try {
      if (confirmMode === 'delete') {
        await deleteAccount();
      } else if (confirmMode === 'all') {
        await signOutAllDevices();
      } else {
        await signOut();
      }
      setConfirmMode(null);
      router.replace('/(auth)');
    } catch (err) {
      setConfirmMode(null);
      setActionError(getErrorMessage(err));
    } finally {
      setSigningOut(false);
    }
  };

  const groups = [
    {
      title: 'ACCOUNT',
      items: [
        {
          label: 'Edit Profile',
          icon: UserCheck,
          orbBg: brandColors.secondaryBg,
          orbColor: brandColors.primary,
          route: '/profile/edit' as const,
        },
        {
          label: 'Diamond Wallet',
          icon: Coins,
          orbBg: colors.status.warningBg,
          orbColor: colors.status.coins,
          route: '/wallet' as const,
        },
        {
          label: 'Gift Catalogue',
          icon: Gift,
          orbBg: 'rgba(232, 106, 74, 0.14)',
          orbColor: brandColors.accent,
          route: '/gifts' as const,
        },
      ],
    },
    {
      title: 'PRIVACY & SAFETY',
      items: [
        {
          label: 'Privacy Controls',
          icon: Lock,
          orbBg: colors.status.successBg,
          orbColor: colors.status.success,
          route: '/settings/privacy' as const,
        },
        {
          label: 'Active Devices',
          icon: Smartphone,
          orbBg: brandColors.secondaryBg,
          orbColor: brandColors.primary,
          route: '/settings/sessions' as const,
        },
        {
          label: 'Blocked Users',
          icon: Ban,
          orbBg: colors.status.dangerBg,
          orbColor: colors.status.danger,
          route: '/settings/blocked' as const,
        },
        {
          label: 'Submit a Report',
          icon: Flag,
          orbBg: colors.status.warningBg,
          orbColor: colors.status.warning,
          route: '/settings/report' as const,
        },
      ],
    },
  ];

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/profile'))}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle}>Settings</Text>
          <Text style={styles.headerSub}>Account, safety & active sessions</Text>
        </View>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scroll}>
        {actionError ? (
          <View style={styles.bannerWrap}>
            <Toast tone="error" message={actionError} onDismiss={() => setActionError(null)} />
          </View>
        ) : null}

        {groups.map((group) => (
          <View key={group.title} style={styles.group}>
            <Text style={styles.groupTitle}>{group.title}</Text>
            <View style={styles.cardList}>
              {group.items.map((item, idx) => {
                const Icon = item.icon;
                return (
                  <Pressable
                    key={item.route}
                    onPress={() => router.push(item.route as never)}
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      styles.row,
                      idx > 0 && styles.rowDivider,
                      pressed && styles.rowPressed,
                    ]}
                  >
                    <View style={styles.rowLeft}>
                      <View style={[styles.iconOrb, { backgroundColor: item.orbBg }]}>
                        <Icon
                          size={18}
                          strokeWidth={iconTokens.strokeWidth}
                          color={item.orbColor}
                        />
                      </View>
                      <Text style={styles.rowLabel}>{item.label}</Text>
                    </View>
                    <ChevronRight
                      size={18}
                      strokeWidth={iconTokens.strokeWidth}
                      color={colors.text.muted}
                    />
                  </Pressable>
                );
              })}
            </View>
          </View>
        ))}

        <View style={styles.group}>
          <Text style={styles.groupTitle}>SESSION</Text>
          <View style={styles.cardList}>
            <Pressable
              disabled={signingOut}
              onPress={() => setConfirmMode('single')}
              accessibilityRole="button"
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            >
              <View style={styles.rowLeft}>
                <View style={[styles.iconOrb, { backgroundColor: colors.status.dangerBg }]}>
                  <LogOut
                    size={18}
                    strokeWidth={iconTokens.strokeWidth}
                    color={colors.status.danger}
                  />
                </View>
                <Text style={styles.signOutText}>Sign Out</Text>
              </View>
              <Text numberOfLines={1} style={styles.emailText}>
                {user?.email ?? ''}
              </Text>
            </Pressable>

            <Pressable
              disabled={signingOut}
              onPress={() => setConfirmMode('all')}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.row,
                styles.rowDivider,
                pressed && styles.rowPressed,
              ]}
            >
              <View style={styles.rowLeft}>
                <View style={[styles.iconOrb, { backgroundColor: colors.status.dangerBg }]}>
                  <ShieldAlert
                    size={18}
                    strokeWidth={iconTokens.strokeWidth}
                    color={colors.status.danger}
                  />
                </View>
                <Text style={styles.signOutText}>Sign Out All Devices</Text>
              </View>
              <ChevronRight
                size={18}
                strokeWidth={iconTokens.strokeWidth}
                color={colors.text.muted}
              />
            </Pressable>

            <Pressable
              disabled={signingOut}
              onPress={() => setConfirmMode('delete')}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.row,
                styles.rowDivider,
                pressed && styles.rowPressed,
              ]}
            >
              <View style={styles.rowLeft}>
                <View style={[styles.iconOrb, { backgroundColor: colors.status.dangerBg }]}>
                  <Trash2
                    size={18}
                    strokeWidth={iconTokens.strokeWidth}
                    color={colors.status.danger}
                  />
                </View>
                <Text style={styles.signOutText}>Delete Account</Text>
              </View>
              <ChevronRight
                size={18}
                strokeWidth={iconTokens.strokeWidth}
                color={colors.text.muted}
              />
            </Pressable>
          </View>
        </View>

        {typeof __DEV__ !== 'undefined' && __DEV__ ? (
          <View style={styles.devBtnWrap}>
            <SecondaryButton
              label="Network Diagnostics (Dev)"
              size="md"
              onPress={() => router.push('/dev-diagnostics' as never)}
            />
          </View>
        ) : null}

        <Text style={styles.versionNote}>Tweo Android MVP · v1.0.0</Text>
      </ScrollView>

      <ConfirmSheet
        visible={Boolean(confirmMode)}
        title={
          confirmMode === 'delete'
            ? 'Delete your Tweo account?'
            : confirmMode === 'all'
              ? 'Sign out on all devices?'
              : 'Sign out of Tweo?'
        }
        body={
          confirmMode === 'delete'
            ? 'This permanently removes your Firebase sign-in identity and deactivates your profile, friends, and active room participation.'
            : confirmMode === 'all'
              ? 'This revokes every active session on all devices immediately.'
              : 'You will disconnect from any active room and will need to sign back in to continue.'
        }
        confirmLabel={
          confirmMode === 'delete'
            ? 'Delete Account'
            : confirmMode === 'all'
              ? 'Revoke All Sessions'
              : 'Sign Out'
        }
        destructive
        loading={signingOut}
        onConfirm={() => void handleSignOut()}
        onCancel={() => setConfirmMode(null)}
      />
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[1],
    paddingBottom: spacing.compact,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    backgroundColor: colors.bg.canvas,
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
    ...shadows.card,
  },
  headerCopy: {
    flex: 1,
    gap: 1,
  },
  headerTitle: {
    ...typography.h2,
    color: colors.text.primary,
  },
  headerSub: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  scroll: {
    padding: layoutTokens.mobile.screenGutter,
    paddingBottom: spacing[6],
    gap: spacing[2],
  },
  bannerWrap: {
    marginBottom: 4,
  },
  group: {
    gap: spacing[1],
  },
  groupTitle: {
    paddingHorizontal: 4,
    ...typography.overline,
    color: colors.text.muted,
  },
  cardList: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.xl,
    overflow: 'hidden',
    ...shadows.card,
  },
  row: {
    minHeight: 58,
    paddingHorizontal: spacing[2],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[1],
  },
  rowDivider: {
    borderTopWidth: 1,
    borderTopColor: colors.border.subtle,
  },
  rowPressed: {
    backgroundColor: colors.bg.subtle,
  },
  rowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  iconOrb: {
    width: 34,
    height: 34,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowLabel: {
    ...typography.label,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  signOutText: {
    ...typography.label,
    fontWeight: fontWeights.semibold,
    color: colors.status.danger,
  },
  emailText: {
    maxWidth: 160,
    ...typography.caption,
    color: colors.text.muted,
  },
  devBtnWrap: {
    marginTop: spacing[1],
  },
  versionNote: {
    marginTop: spacing[2],
    textAlign: 'center',
    ...typography.caption,
    color: colors.text.muted,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
