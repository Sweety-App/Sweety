import React, { useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { colors, fontWeights, spacing, typography } from '@/constants/theme';
import { otpCodeSchema } from '@/types/api';
import { ApiError, api, getErrorMessage } from '@/services/api';
import { useSession } from '@/context/session';
import {
  AppButton,
  AppInput,
  ErrorState,
  ScreenHeader,
  ScreenShell,
  StatusBanner,
} from '@/components/ui';

export default function OtpVerifyScreen() {
  const router = useRouter();
  const { setAuthenticatedSession } = useSession();
  const params = useLocalSearchParams<{
    phoneNumber?: string;
    challengeId?: string;
    resendAvailableInSeconds?: string;
    devCodeHint?: string;
  }>();

  const initialCooldown = Math.max(
    0,
    Number.parseInt(params.resendAvailableInSeconds ?? '30', 10) || 30,
  );
  const phoneNumber = params.phoneNumber ?? '';
  const [challengeId, setChallengeId] = useState(params.challengeId ?? '');
  const [devCodeHint, setDevCodeHint] = useState(params.devCodeHint ?? '');
  const [code, setCode] = useState('');
  const [cooldown, setCooldown] = useState(initialCooldown);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const verifyMutation = useMutation({
    mutationFn: () =>
      api.verifyOtp({
        phoneNumber,
        challengeId,
        code: code.trim(),
        deviceLabel: `${Platform.OS} device`,
      }),
    onSuccess: async (tokens) => {
      await setAuthenticatedSession(tokens);
      if (tokens.isNewUser || !tokens.user.profileCompleted) {
        router.replace('/(auth)/profile-setup');
      } else {
        router.replace('/(tabs)/discover');
      }
    },
  });

  const resendMutation = useMutation({
    mutationFn: () => api.requestOtp(phoneNumber),
    onSuccess: (res) => {
      setChallengeId(res.challengeId);
      setDevCodeHint(res.devCodeHint ?? '');
      setCooldown(res.resendAvailableInSeconds);
      setCode('');
      verifyMutation.reset();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.retryAfterSeconds) {
        setCooldown(err.retryAfterSeconds);
      }
    },
  });

  if (!phoneNumber || !challengeId) {
    return (
      <ScreenShell>
        <ScreenHeader title="Verify Phone" fallbackRoute="/(auth)/phone-login" />
        <ErrorState
          title="Verification session missing"
          message="Return to phone sign-in to request a fresh code."
          onRetry={() => router.replace('/(auth)/phone-login')}
        />
      </ScreenShell>
    );
  }

  const parsed = otpCodeSchema.safeParse(code);

  return (
    <ScreenShell>
      <ScreenHeader title="Verify code" fallbackRoute="/(auth)/phone-login" />
      <View style={styles.content}>
        <View style={styles.intro}>
          <Text style={styles.heading}>Enter the 6-digit code</Text>
          <Text style={styles.description}>Sent to {phoneNumber}</Text>
        </View>

        {devCodeHint ? (
          <StatusBanner
            tone="info"
            message={`Development mode verification code: ${devCodeHint}`}
          />
        ) : null}

        {verifyMutation.isError ? (
          <StatusBanner tone="danger" message={getErrorMessage(verifyMutation.error)} />
        ) : null}

        {resendMutation.isError ? (
          <StatusBanner tone="danger" message={getErrorMessage(resendMutation.error)} />
        ) : null}

        <AppInput
          label="Verification code"
          value={code}
          onChangeText={(text) => {
            setCode(text.replace(/\D/g, '').slice(0, 6));
            if (verifyMutation.isError) verifyMutation.reset();
          }}
          placeholder="000000"
          keyboardType="number-pad"
          textContentType="oneTimeCode"
          autoComplete="sms-otp"
          maxLength={6}
          autoFocus
        />

        <AppButton
          label="Verify and Continue"
          size="lg"
          disabled={!parsed.success}
          loading={verifyMutation.isPending}
          onPress={() => verifyMutation.mutate()}
        />

        <View style={styles.resendRow}>
          <AppButton
            label={cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend Code'}
            variant="ghost"
            size="sm"
            disabled={cooldown > 0}
            loading={resendMutation.isPending}
            onPress={() => resendMutation.mutate()}
          />
        </View>
      </View>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  content: {
    flex: 1,
    padding: spacing[3],
    gap: spacing[2],
  },
  intro: {
    gap: spacing.xs,
    marginBottom: spacing[1],
  },
  heading: {
    fontSize: typography.h2.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  description: {
    fontSize: typography.body.fontSize,
    color: colors.text.secondary,
  },
  resendRow: {
    alignItems: 'center',
    marginTop: spacing[1],
  },
});
