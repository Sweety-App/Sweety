import React, { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useQuery } from '@tanstack/react-query';
import { Radio } from 'lucide-react-native';
import { colors, fontWeights, iconTokens, radii, spacing, typography } from '@/constants/theme';
import { ApiError, api, getErrorMessage } from '@/services/api';
import { useSession } from '@/context/session';
import { AppButton, ErrorState, ScreenShell } from '@/components/ui';

export default function SplashRoute() {
  const router = useRouter();
  const { isHydrated, hasStoredCredentials, setUser, signOut } = useSession();

  const meQuery = useQuery({
    queryKey: ['me', 'bootstrap'],
    queryFn: api.getMe,
    enabled: isHydrated && hasStoredCredentials,
    retry: false,
  });

  useEffect(() => {
    if (!isHydrated) return;
    void SplashScreen.hideAsync();

    if (!hasStoredCredentials) {
      router.replace('/(auth)/welcome');
    }
  }, [isHydrated, hasStoredCredentials, router]);

  useEffect(() => {
    if (!meQuery.data) return;
    setUser(meQuery.data);
    if (!meQuery.data.profileCompleted) {
      router.replace('/(auth)/profile-setup');
    } else {
      router.replace('/(tabs)/discover');
    }
  }, [meQuery.data, router, setUser]);

  useEffect(() => {
    if (
      meQuery.error instanceof ApiError &&
      (meQuery.error.status === 401 || meQuery.error.status === 403)
    ) {
      void signOut().then(() => {
        router.replace('/(auth)/welcome');
      });
    }
  }, [meQuery.error, router, signOut]);

  if (
    meQuery.isError &&
    !(
      meQuery.error instanceof ApiError &&
      (meQuery.error.status === 401 || meQuery.error.status === 403)
    )
  ) {
    return (
      <ScreenShell style={styles.center}>
        <View style={styles.errorWrap}>
          <ErrorState
            title="Could not verify your session"
            message={getErrorMessage(meQuery.error)}
            onRetry={() => void meQuery.refetch()}
          />
          <AppButton
            label="Switch Account"
            variant="ghost"
            onPress={() => {
              void signOut().then(() => router.replace('/(auth)/welcome'));
            }}
          />
          {typeof __DEV__ !== 'undefined' && __DEV__ ? (
            <AppButton
              label="Network Diagnostics (Dev)"
              variant="secondary"
              size="sm"
              onPress={() => router.push('/dev-diagnostics' as never)}
            />
          ) : null}
        </View>
      </ScreenShell>
    );
  }

  return (
    <ScreenShell style={styles.center}>
      <View style={styles.brandBlock}>
        <View style={styles.logoMark}>
          <Radio size={28} strokeWidth={iconTokens.strokeWidth} color={colors.accent.primary} />
        </View>
        <Text style={styles.brandName}>Cadence</Text>
        <Text style={styles.tagline}>Live voice rooms and real community</Text>
        <ActivityIndicator size="small" color={colors.accent.primary} style={styles.spinner} />
      </View>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  center: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing[3],
  },
  brandBlock: {
    alignItems: 'center',
    gap: spacing[1],
  },
  logoMark: {
    width: 56,
    height: 56,
    borderRadius: radii.lg,
    backgroundColor: colors.accent.subtle,
    borderWidth: 1,
    borderColor: colors.accent.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing[1],
  },
  brandName: {
    fontSize: typography.h1.fontSize,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  tagline: {
    fontSize: typography.body.fontSize,
    color: colors.text.secondary,
  },
  spinner: {
    marginTop: spacing[3],
  },
  errorWrap: {
    width: '100%',
    maxWidth: 380,
    gap: spacing[1],
  },
});
