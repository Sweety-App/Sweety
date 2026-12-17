import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  Ban,
  ChevronRight,
  Coins,
  Flag,
  Gift,
  Lock,
  LogOut,
  ShieldAlert,
  Trash2,
  UserCheck,
} from 'lucide-react-native';
import { colors, fontWeights, iconTokens, spacing, typography } from '@/constants/theme';
import { getErrorMessage } from '@/services/api';
import { useSession } from '@/context/session';
import { AppButton, ConfirmDialog, ScreenHeader, ScreenShell, StatusBanner } from '@/components/ui';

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
        { label: 'Edit Profile', icon: UserCheck, route: '/profile/edit' as const },
        { label: 'Demo Wallet', icon: Coins, route: '/wallet' as const },
        { label: 'Gift Catalogue', icon: Gift, route: '/gifts' as const },
      ],
    },
    {
      title: 'PRIVACY & SAFETY',
      items: [
        { label: 'Privacy Controls', icon: Lock, route: '/settings/privacy' as const },
        { label: 'Blocked Users', icon: Ban, route: '/settings/blocked' as const },
        { label: 'Submit a Report', icon: Flag, route: '/settings/report' as const },
      ],
    },
  ];

  return (
    <ScreenShell>
      <ScreenHeader title="Settings" fallbackRoute="/(tabs)/profile" />
      <ScrollView contentContainerStyle={styles.scroll}>
        {actionError ? (
          <View style={styles.bannerWrap}>
            <StatusBanner tone="danger" message={actionError} />
          </View>
        ) : null}
        {groups.map((group) => (
          <View key={group.title} style={styles.group}>
            <Text style={styles.groupTitle}>{group.title}</Text>
            <View style={styles.list}>
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <Pressable
                    key={item.route}
                    onPress={() => router.push(item.route)}
                    style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
                  >
                    <View style={styles.rowLeft}>
                      <Icon
                        size={20}
                        strokeWidth={iconTokens.strokeWidth}
                        color={colors.text.secondary}
                      />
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
          <View style={styles.list}>
            <Pressable
              disabled={signingOut}
              onPress={() => setConfirmMode('single')}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            >
              <View style={styles.rowLeft}>
                <LogOut
                  size={20}
                  strokeWidth={iconTokens.strokeWidth}
                  color={colors.status.danger}
                />
                <Text style={styles.signOutText}>Sign Out</Text>
              </View>
              <Text style={styles.phoneText}>{user?.email ?? ''}</Text>
            </Pressable>
            <Pressable
              disabled={signingOut}
              onPress={() => setConfirmMode('all')}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            >
              <View style={styles.rowLeft}>
                <ShieldAlert
                  size={20}
                  strokeWidth={iconTokens.strokeWidth}
                  color={colors.status.danger}
                />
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
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            >
              <View style={styles.rowLeft}>
                <Trash2
                  size={20}
                  strokeWidth={iconTokens.strokeWidth}
                  color={colors.status.danger}
                />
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
          <View style={styles.bannerWrap}>
            <AppButton
              label="Network Diagnostics (Dev)"
              variant="secondary"
              size="md"
              onPress={() => router.push('/dev-diagnostics' as never)}
            />
          </View>
        ) : null}

        <Text style={styles.versionNote}>Sweety Android MVP · v1.0.0</Text>
      </ScrollView>

      <ConfirmDialog
        visible={Boolean(confirmMode)}
        title={
          confirmMode === 'delete'
            ? 'Delete your Sweety account?'
            : confirmMode === 'all'
              ? 'Sign out on all devices?'
              : 'Sign out of Sweety?'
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
        loading={signingOut}
        onConfirm={() => void handleSignOut()}
        onCancel={() => setConfirmMode(null)}
      />
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  scroll: {
    paddingBottom: spacing[6],
  },
  bannerWrap: {
    paddingHorizontal: spacing[2],
    paddingTop: spacing[2],
  },
  group: {
    marginTop: spacing[3],
    gap: spacing[1],
  },
  groupTitle: {
    paddingHorizontal: spacing[2],
    fontSize: typography.overline.fontSize,
    fontWeight: fontWeights.semibold,
    letterSpacing: typography.overline.letterSpacing,
    color: colors.text.muted,
  },
  list: {
    backgroundColor: colors.bg.surface,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.border.subtle,
  },
  row: {
    minHeight: 52,
    paddingHorizontal: spacing[2],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  rowPressed: {
    backgroundColor: colors.bg.subtle,
  },
  rowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  rowLabel: {
    fontSize: typography.body.fontSize,
    fontWeight: fontWeights.medium,
    color: colors.text.primary,
  },
  signOutText: {
    fontSize: typography.body.fontSize,
    fontWeight: fontWeights.medium,
    color: colors.status.danger,
  },
  phoneText: {
    fontSize: typography.caption.fontSize,
    color: colors.text.muted,
  },
  versionNote: {
    marginTop: spacing[4],
    textAlign: 'center',
    fontSize: typography.caption.fontSize,
    color: colors.text.muted,
  },
});
