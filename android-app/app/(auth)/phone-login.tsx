import React, { useMemo, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { ChevronDown, X } from 'lucide-react-native';
import { colors, fontWeights, iconTokens, radii, spacing, typography } from '@/constants/theme';
import { phoneNumberSchema } from '@/types/api';
import { api, getErrorMessage } from '@/services/api';
import { AppButton, AppInput, ScreenHeader, ScreenShell, StatusBanner } from '@/components/ui';

const DIAL_CODES = [
  { label: 'India', code: '+91' },
  { label: 'United States / Canada', code: '+1' },
  { label: 'United Kingdom', code: '+44' },
  { label: 'Singapore', code: '+65' },
  { label: 'United Arab Emirates', code: '+971' },
  { label: 'Australia', code: '+61' },
] as const;

export default function PhoneLoginScreen() {
  const router = useRouter();
  const [dialCode, setDialCode] = useState<(typeof DIAL_CODES)[number]>(DIAL_CODES[0]);
  const [nationalNumber, setNationalNumber] = useState('');
  const [pickerVisible, setPickerVisible] = useState(false);
  const [touched, setTouched] = useState(false);

  const normalizedPhone = useMemo(() => {
    const digits = nationalNumber.replace(/\D/g, '');
    return `${dialCode.code}${digits}`;
  }, [dialCode.code, nationalNumber]);

  const validation = useMemo(() => phoneNumberSchema.safeParse(normalizedPhone), [normalizedPhone]);

  const requestOtpMutation = useMutation({
    mutationFn: () => api.requestOtp(normalizedPhone),
    onSuccess: (res) => {
      router.push({
        pathname: '/(auth)/otp-verify',
        params: {
          phoneNumber: normalizedPhone,
          challengeId: res.challengeId,
          resendAvailableInSeconds: String(res.resendAvailableInSeconds),
          devCodeHint: res.devCodeHint ?? '',
        },
      });
    },
  });

  const fieldError = touched && !validation.success ? validation.error.issues[0]?.message : null;

  return (
    <ScreenShell>
      <ScreenHeader title="Sign in" fallbackRoute="/(auth)/welcome" />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}
      >
        <View style={styles.content}>
          <View style={styles.intro}>
            <Text style={styles.heading}>Enter your phone number</Text>
            <Text style={styles.description}>
              We will send a 6-digit verification code. Your number stays private and is never shown
              publicly.
            </Text>
          </View>

          {requestOtpMutation.isError ? (
            <StatusBanner tone="danger" message={getErrorMessage(requestOtpMutation.error)} />
          ) : null}

          <View style={styles.phoneRow}>
            <View style={styles.codeField}>
              <Text style={styles.codeLabel}>Country</Text>
              <Pressable
                onPress={() => setPickerVisible(true)}
                accessibilityRole="button"
                accessibilityLabel="Select country dial code"
                style={styles.codeSelector}
              >
                <Text style={styles.codeValue}>{dialCode.code}</Text>
                <ChevronDown
                  size={16}
                  strokeWidth={iconTokens.strokeWidth}
                  color={colors.text.secondary}
                />
              </Pressable>
            </View>

            <View style={styles.numberField}>
              <AppInput
                label="Phone number"
                value={nationalNumber}
                onChangeText={(text) => {
                  setNationalNumber(text.replace(/[^\d\s-]/g, ''));
                  if (requestOtpMutation.isError) requestOtpMutation.reset();
                }}
                onBlur={() => setTouched(true)}
                placeholder="9876543210"
                keyboardType="phone-pad"
                autoFocus
                maxLength={15}
                error={fieldError}
              />
            </View>
          </View>

          <AppButton
            label="Send Verification Code"
            size="lg"
            disabled={!validation.success}
            loading={requestOtpMutation.isPending}
            onPress={() => {
              setTouched(true);
              if (validation.success) {
                requestOtpMutation.mutate();
              }
            }}
          />

          {typeof __DEV__ !== 'undefined' && __DEV__ ? (
            <AppButton
              label="Network Diagnostics (Dev)"
              variant="ghost"
              size="sm"
              onPress={() => router.push('/dev-diagnostics' as never)}
            />
          ) : null}
        </View>
      </KeyboardAvoidingView>

      <Modal
        visible={pickerVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setPickerVisible(false)}
      >
        <View style={styles.sheetOverlay}>
          <View style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Select Country Code</Text>
              <Pressable
                onPress={() => setPickerVisible(false)}
                accessibilityRole="button"
                accessibilityLabel="Close country picker"
                style={styles.closeBtn}
              >
                <X size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
              </Pressable>
            </View>
            <FlatList
              data={DIAL_CODES}
              keyExtractor={(item) => item.code}
              renderItem={({ item }) => (
                <Pressable
                  onPress={() => {
                    setDialCode(item);
                    setPickerVisible(false);
                  }}
                  style={styles.countryRow}
                >
                  <Text style={styles.countryName}>{item.label}</Text>
                  <Text style={styles.countryCode}>{item.code}</Text>
                </Pressable>
              )}
            />
          </View>
        </View>
      </Modal>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: {
    flex: 1,
    padding: spacing[3],
    gap: spacing[3],
  },
  intro: {
    gap: spacing[1],
  },
  heading: {
    fontSize: typography.h2.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  description: {
    fontSize: typography.body.fontSize,
    lineHeight: typography.body.lineHeight,
    color: colors.text.secondary,
  },
  phoneRow: {
    flexDirection: 'row',
    gap: spacing.compact,
    alignItems: 'flex-start',
  },
  codeField: {
    width: 96,
    gap: spacing.xs,
  },
  codeLabel: {
    fontSize: typography.label.fontSize,
    lineHeight: typography.label.lineHeight,
    fontWeight: fontWeights.medium,
    color: colors.text.primary,
  },
  codeSelector: {
    height: 44,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: radii.md,
    paddingHorizontal: spacing.compact,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  codeValue: {
    fontSize: typography.body.fontSize,
    fontWeight: fontWeights.medium,
    color: colors.text.primary,
    fontVariant: ['tabular-nums'],
  },
  numberField: {
    flex: 1,
  },
  sheetOverlay: {
    flex: 1,
    backgroundColor: colors.bg.overlay,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.bg.surface,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    padding: spacing[2],
    maxHeight: '60%',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: spacing[1],
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  sheetTitle: {
    fontSize: typography.h3.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  closeBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countryRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[1],
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  countryName: {
    fontSize: typography.body.fontSize,
    color: colors.text.primary,
  },
  countryCode: {
    fontSize: typography.body.fontSize,
    fontWeight: fontWeights.medium,
    color: colors.text.secondary,
    fontVariant: ['tabular-nums'],
  },
});
