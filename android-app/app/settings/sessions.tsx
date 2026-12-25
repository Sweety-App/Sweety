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
import {
  ArrowLeft,
  Laptop,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Tablet,
} from 'lucide-react-native';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { ConfirmSheet, SecondaryButton, StateView, Toast } from '@/components/tweo';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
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
import type { AuthSessionItem } from '@/types/api';

function formatRelativeOrDate(iso: string | null | undefined): string {
  if (!iso) return 'Unknown';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'Unknown';
  const diffMs = Date.now() - ts;
  if (diffMs < 60_000) return 'Active now';
  if (diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)}m ago`;
  if (diffMs < 86_400_000) return `${Math.floor(diffMs / 3_600_000)}h ago`;
  return new Date(ts).toLocaleDateString();
}

function formatExpiryDate(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'N/A';
  return new Date(ts).toLocaleDateString();
}

function formatPlatformLabel(platform?: AuthSessionItem['platform']): string {
  switch (platform) {
    case 'android':
      return 'Android';
    case 'ios':
      return 'iOS';
    case 'web':
      return 'Web';
    default:
      return 'Mobile';
  }
}

export default function ActiveSessionsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { signOut, signOutAllDevices } = useSession();

  const [pendingRevoke, setPendingRevoke] = useState<AuthSessionItem | null>(null);
  const [confirmAllOpen, setConfirmAllOpen] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const sessionsQuery = useQuery({
    queryKey: ['auth', 'sessions'],
    queryFn: () => api.listAuthSessions(),
  });

  const revokeMutation = useMutation({
    mutationFn: async (session: AuthSessionItem) => {
      if (session.isCurrent) {
        await signOut();
        return { isCurrent: true, id: session.id };
      }
      await api.revokeAuthSession(session.id);
      return { isCurrent: false, id: session.id };
    },
    onSuccess: (res) => {
      setPendingRevoke(null);
      setBannerError(null);
      if (res.isCurrent) {
        router.replace('/(auth)');
        return;
      }
      queryClient.setQueryData<{ sessions: AuthSessionItem[] }>(['auth', 'sessions'], (prev) =>
        prev
          ? { sessions: prev.sessions.filter((item) => item.id !== res.id) }
          : prev,
      );
      void queryClient.invalidateQueries({ queryKey: ['auth', 'sessions'] });
    },
    onError: (err) => {
      setPendingRevoke(null);
      setBannerError(getErrorMessage(err));
    },
  });

  const revokeAllMutation = useMutation({
    mutationFn: () => signOutAllDevices(),
    onSuccess: () => {
      setConfirmAllOpen(false);
      router.replace('/(auth)');
    },
    onError: () => {
      setConfirmAllOpen(false);
      router.replace('/(auth)');
    },
  });

  const sessions = sessionsQuery.data?.sessions ?? [];

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/settings'))}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle}>Active Devices</Text>
          <Text style={styles.headerSub}>Manage signed-in phones and sessions</Text>
        </View>
        <Pressable
          onPress={() => void sessionsQuery.refetch()}
          accessibilityRole="button"
          accessibilityLabel="Refresh sessions"
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <RefreshCw size={18} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
        </Pressable>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={sessionsQuery.isRefetching}
            onRefresh={() => void sessionsQuery.refetch()}
            tintColor={brandColors.primary}
          />
        }
      >
        {bannerError ? (
          <View style={styles.bannerWrap}>
            <Toast tone="error" message={bannerError} onDismiss={() => setBannerError(null)} />
          </View>
        ) : null}

        <View style={styles.infoCard}>
          <ShieldCheck size={18} strokeWidth={iconTokens.strokeWidth} color={colors.status.success} />
          <Text style={styles.infoText}>
            Your session stays active for up to 30 days of activity per device. Revoking a device logs it out immediately.
          </Text>
        </View>

        {sessionsQuery.isLoading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color={brandColors.primary} />
          </View>
        ) : sessionsQuery.isError ? (
          <StateView
            kind="error"
            title="Unable to load active devices"
            body={getErrorMessage(sessionsQuery.error)}
            actionLabel="Retry"
            onAction={() => void sessionsQuery.refetch()}
          />
        ) : sessions.length === 0 ? (
          <StateView
            kind="empty"
            title="No active device sessions"
            body="Sign in again to register this device."
          />
        ) : (
          <View style={styles.cardList}>
            {sessions.map((session, idx) => {
              const Icon =
                session.platform === 'web'
                  ? Laptop
                  : session.deviceName?.toLowerCase().includes('ipad') ||
                      session.deviceName?.toLowerCase().includes('tablet')
                    ? Tablet
                    : Smartphone;
              const deviceTitle = session.deviceName ?? session.deviceLabel ?? 'Tweo Device';
              const lastSeen = session.lastActivityAt ?? session.lastUsedAt ?? session.createdAt;
              return (
                <View
                  key={session.id}
                  style={[styles.sessionRow, idx > 0 && styles.rowDivider]}
                >
                  <View style={styles.rowLeft}>
                    <View
                      style={[
                        styles.iconOrb,
                        {
                          backgroundColor: session.isCurrent
                            ? brandColors.secondaryBg
                            : colors.bg.subtle,
                        },
                      ]}
                    >
                      <Icon
                        size={18}
                        strokeWidth={iconTokens.strokeWidth}
                        color={session.isCurrent ? brandColors.primary : colors.text.secondary}
                      />
                    </View>
                    <View style={styles.rowCopy}>
                      <View style={styles.titleLine}>
                        <Text numberOfLines={1} style={styles.deviceTitle}>
                          {deviceTitle}
                        </Text>
                        {session.isCurrent ? (
                          <View style={styles.currentBadge}>
                            <Text style={styles.currentBadgeText}>Current Device</Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={styles.metaText}>
                        {formatPlatformLabel(session.platform)} · Last active{' '}
                        {formatRelativeOrDate(lastSeen)}
                      </Text>
                      <Text style={styles.expiryText}>
                        Expires {formatExpiryDate(session.expiresAt)}
                      </Text>
                    </View>
                  </View>

                  <Pressable
                    onPress={() => setPendingRevoke(session)}
                    disabled={revokeMutation.isPending}
                    accessibilityRole="button"
                    accessibilityLabel={`Revoke ${deviceTitle}`}
                    style={({ pressed }) => [styles.revokeBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.revokeBtnText}>
                      {session.isCurrent ? 'Sign Out' : 'Revoke'}
                    </Text>
                  </Pressable>
                </View>
              );
            })}
          </View>
        )}

        <View style={styles.allWrap}>
          <SecondaryButton
            label="Sign Out All Devices"
            size="md"
            icon={<LogOut size={16} strokeWidth={iconTokens.strokeWidth} color={brandColors.primary} />}
            onPress={() => setConfirmAllOpen(true)}
          />
        </View>
      </ScrollView>

      <ConfirmSheet
        visible={Boolean(pendingRevoke)}
        title={pendingRevoke?.isCurrent ? 'Sign out of this device?' : 'Revoke device session?'}
        body={
          pendingRevoke?.isCurrent
            ? 'You will be signed out of Tweo on this device.'
            : `${pendingRevoke?.deviceName ?? pendingRevoke?.deviceLabel ?? 'This device'} will immediately lose access and must sign in again.`
        }
        confirmLabel={pendingRevoke?.isCurrent ? 'Sign Out' : 'Revoke Access'}
        destructive
        loading={revokeMutation.isPending}
        onConfirm={() => {
          if (pendingRevoke) revokeMutation.mutate(pendingRevoke);
        }}
        onCancel={() => setPendingRevoke(null)}
      />

      <ConfirmSheet
        visible={confirmAllOpen}
        title="Sign out on all devices?"
        body="Every active Tweo session across all your phones and tablets will be signed out immediately."
        confirmLabel="Sign Out All Devices"
        destructive
        loading={revokeAllMutation.isPending}
        onConfirm={() => revokeAllMutation.mutate()}
        onCancel={() => setConfirmAllOpen(false)}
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
  infoCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    padding: spacing[2],
    backgroundColor: colors.bg.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  infoText: {
    flex: 1,
    ...typography.caption,
    color: colors.text.secondary,
  },
  centerBox: {
    paddingVertical: spacing[6],
    alignItems: 'center',
  },
  cardList: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.xl,
    overflow: 'hidden',
    ...shadows.card,
  },
  sessionRow: {
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[2],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[1],
  },
  rowDivider: {
    borderTopWidth: 1,
    borderTopColor: colors.border.subtle,
  },
  rowLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  iconOrb: {
    width: 38,
    height: 38,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowCopy: {
    flex: 1,
    gap: 2,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  deviceTitle: {
    ...typography.label,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
    flexShrink: 1,
  },
  currentBadge: {
    backgroundColor: colors.status.successBg,
    borderRadius: radii.full,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  currentBadgeText: {
    fontSize: 11,
    fontWeight: fontWeights.semibold,
    color: colors.status.success,
  },
  metaText: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  expiryText: {
    fontSize: 11,
    color: colors.text.muted,
  },
  revokeBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radii.md,
    backgroundColor: colors.status.dangerBg,
  },
  revokeBtnText: {
    fontSize: 12,
    fontWeight: fontWeights.semibold,
    color: colors.status.danger,
  },
  allWrap: {
    marginTop: spacing[1],
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
