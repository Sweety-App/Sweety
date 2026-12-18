import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Image, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useQuery } from '@tanstack/react-query';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { PrimaryButton, SecondaryButton, StateView } from '@/components/tweo';
import { TWEO_BRAND, TWEO_LOGO_SOURCE } from '@/constants/brand';
import { ApiError, api, getErrorMessage } from '@/services/api';
import { useSession } from '@/context/session';
import { brandColors, colors, fontWeights, radii, shadows, spacing, typography } from '@/theme';

export default function SplashRoute() {
  const router = useRouter();
  const { isHydrated, hasStoredCredentials, setUser, signOut } = useSession();

  const scaleAnim = useRef(new Animated.Value(0.9)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;
  const progressPulse = useRef(new Animated.Value(0.35)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.spring(scaleAnim, {
        toValue: 1,
        friction: 7,
        tension: 48,
        useNativeDriver: true,
      }),
      Animated.timing(opacityAnim, {
        toValue: 1,
        duration: 360,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
    ]).start();

    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(progressPulse, {
          toValue: 1,
          duration: 750,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(progressPulse, {
          toValue: 0.35,
          duration: 750,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacityAnim, progressPulse, scaleAnim]);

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
      router.replace('/(auth)');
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
        router.replace('/(auth)');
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
      <StudioBackdrop style={styles.errorCenter}>
        <StatusBar style="dark" />
        <View style={styles.errorWrap}>
          <StateView
            kind="error"
            title="Could not connect to Tweo"
            body={getErrorMessage(meQuery.error)}
            actionLabel="Retry Connection"
            onAction={() => void meQuery.refetch()}
          />
          <PrimaryButton
            label="Switch Account"
            onPress={() => {
              void signOut().then(() => router.replace('/(auth)'));
            }}
          />
          {typeof __DEV__ !== 'undefined' && __DEV__ ? (
            <SecondaryButton
              label="Network Diagnostics (Dev)"
              size="sm"
              onPress={() => router.push('/dev-diagnostics' as never)}
            />
          ) : null}
        </View>
      </StudioBackdrop>
    );
  }

  return (
    <StudioBackdrop variant="splash" edges={['top', 'bottom', 'left', 'right']} style={styles.splashRoot}>
      <StatusBar style="light" />
      <View style={styles.center}>
        <Animated.View
          style={[
            styles.brandBlock,
            {
              opacity: opacityAnim,
              transform: [{ scale: scaleAnim }],
            },
          ]}
        >
          <View style={styles.logoFrame}>
            <Image source={TWEO_LOGO_SOURCE} resizeMode="cover" style={styles.logoImage} />
          </View>
          <Text style={styles.brandName}>{TWEO_BRAND.name}</Text>
          <Text style={styles.tagline}>{TWEO_BRAND.tagline}</Text>
        </Animated.View>
      </View>

      <View style={styles.bottomLoader}>
        <View style={styles.progressTrack}>
          <Animated.View
            style={[
              styles.progressFill,
              {
                opacity: progressPulse,
                transform: [{ scaleX: progressPulse }],
              },
            ]}
          />
        </View>
      </View>
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  splashRoot: {
    justifyContent: 'space-between',
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[5],
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  brandBlock: {
    alignItems: 'center',
    gap: spacing[1],
  },
  logoFrame: {
    width: 96,
    height: 96,
    borderRadius: radii.xl,
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.28)',
    overflow: 'hidden',
    marginBottom: spacing[1],
    ...shadows.elevated,
  },
  logoImage: {
    width: '100%',
    height: '100%',
  },
  brandName: {
    ...typography.hero,
    fontSize: 34,
    lineHeight: 40,
    fontWeight: fontWeights.extrabold,
    color: brandColors.onPrimary,
  },
  tagline: {
    ...typography.bodyLg,
    color: 'rgba(255, 255, 255, 0.86)',
    textAlign: 'center',
  },
  bottomLoader: {
    alignItems: 'center',
    paddingBottom: spacing[2],
  },
  progressTrack: {
    width: 140,
    height: 4,
    borderRadius: radii.md,
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressFill: {
    width: 140,
    height: 4,
    borderRadius: radii.md,
    backgroundColor: colors.brand.onPrimary,
  },
  errorCenter: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing[3],
  },
  errorWrap: {
    width: '100%',
    maxWidth: 380,
    gap: spacing.compact,
  },
});
