import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, ShieldCheck } from 'lucide-react-native';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { InputField, PrimaryButton, StateView, Toast } from '@/components/tweo';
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
import {
  REPORT_REASONS,
  REPORT_TARGET_TYPES,
  type ReportReason,
  type ReportTargetType,
  submitReportSchema,
} from '@/types/api';

const REASON_LABELS: Record<ReportReason, string> = {
  harassment: 'Harassment',
  hate_speech: 'Hate Speech',
  spam: 'Spam',
  inappropriate_audio: 'Inappropriate Audio',
  impersonation: 'Impersonation',
  other: 'Other',
};

const TARGET_LABELS: Record<ReportTargetType, string> = {
  user: 'User',
  room: 'Voice Room',
  room_message: 'Room Message',
  dm_message: 'Direct Message',
};

export default function ReportScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    targetType?: string;
    targetId?: string;
    targetLabel?: string;
  }>();

  const initialType = REPORT_TARGET_TYPES.includes(params.targetType as ReportTargetType)
    ? (params.targetType as ReportTargetType)
    : 'user';

  const [targetType, setTargetType] = useState<ReportTargetType>(initialType);
  const [targetId, setTargetId] = useState(params.targetId ?? '');
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [alsoBlockUser, setAlsoBlockUser] = useState(false);

  const canShowBlockToggle =
    targetType === 'user' || targetType === 'room_message' || targetType === 'dm_message';

  const parsed = submitReportSchema.safeParse({
    targetType,
    targetId: targetId.trim(),
    reason: reason ?? undefined,
    details: details.trim() || undefined,
    alsoBlockUser: canShowBlockToggle ? alsoBlockUser : undefined,
  });

  const submitMutation = useMutation({
    mutationFn: () =>
      api.submitReport({
        targetType,
        targetId: targetId.trim(),
        reason: reason!,
        details: details.trim() || undefined,
        alsoBlockUser: canShowBlockToggle ? alsoBlockUser : undefined,
      }),
  });

  const renderHeader = (title: string) => (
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
        <Text style={styles.headerTitle}>{title}</Text>
        <Text style={styles.headerSub}>Confidential trust & safety review</Text>
      </View>
    </View>
  );

  if (submitMutation.isSuccess) {
    return (
      <StudioBackdrop>
        <StatusBar style="dark" />
        {renderHeader('Report Submitted')}
        <View style={styles.submittedWrap}>
          <StateView
            kind="empty"
            icon={
              <ShieldCheck
                size={26}
                strokeWidth={iconTokens.strokeWidth}
                color={colors.status.success}
              />
            }
            title="Thank you for reporting"
            body="Our trust and safety moderators review every report. Your identity remains confidential."
            actionLabel="Done"
            onAction={() => router.back()}
          />
        </View>
      </StudioBackdrop>
    );
  }

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      {renderHeader('Report Issue')}
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flex}
      >
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {submitMutation.isError ? (
            <Toast tone="error" message={getErrorMessage(submitMutation.error)} />
          ) : null}

          {params.targetLabel ? (
            <View style={styles.contextBox}>
              <Text style={styles.contextLabel}>
                REPORTING {TARGET_LABELS[targetType].toUpperCase()}
              </Text>
              <Text style={styles.contextValue}>{params.targetLabel}</Text>
            </View>
          ) : (
            <View style={styles.card}>
              <View style={styles.fieldBlock}>
                <Text style={styles.fieldLabel}>What are you reporting?</Text>
                <View style={styles.chipRow}>
                  {REPORT_TARGET_TYPES.map((type) => {
                    const selected = type === targetType;
                    return (
                      <Pressable
                        key={type}
                        onPress={() => setTargetType(type)}
                        style={[styles.chip, selected && styles.chipSelected]}
                      >
                        <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
                          {TARGET_LABELS[type]}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <InputField
                label="Target username or ID"
                value={targetId}
                onChangeText={setTargetId}
                placeholder="Enter @username, room ID, or message ID"
                autoCapitalize="none"
              />
            </View>
          )}

          <View style={styles.card}>
            <View style={styles.fieldBlock}>
              <Text style={styles.fieldLabel}>Reason for report</Text>
              <View style={styles.chipRow}>
                {REPORT_REASONS.map((item) => {
                  const selected = item === reason;
                  return (
                    <Pressable
                      key={item}
                      onPress={() => setReason(item)}
                      style={[styles.chip, selected && styles.chipSelected]}
                    >
                      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
                        {REASON_LABELS[item]}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <InputField
              label="Additional context (optional)"
              value={details}
              onChangeText={setDetails}
              placeholder="Describe what happened so moderators can act quickly..."
              multiline
              maxLength={500}
            />
          </View>

          {canShowBlockToggle ? (
            <View style={styles.blockToggle}>
              <View style={styles.blockCopy}>
                <Text style={styles.fieldLabel}>Also block this user</Text>
                <Text style={styles.helperText}>
                  Immediately prevent them from messaging or interacting with you.
                </Text>
              </View>
              <Switch
                value={alsoBlockUser}
                onValueChange={setAlsoBlockUser}
                trackColor={{ false: colors.border.default, true: brandColors.primary }}
                thumbColor={brandColors.onPrimary}
              />
            </View>
          ) : null}

          <PrimaryButton
            label="Submit Report"
            tone="danger"
            size="lg"
            disabled={!parsed.success || !reason}
            loading={submitMutation.isPending}
            onPress={() => submitMutation.mutate()}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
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
  submittedWrap: {
    flex: 1,
    justifyContent: 'center',
    padding: layoutTokens.mobile.screenGutter,
  },
  scroll: {
    padding: layoutTokens.mobile.screenGutter,
    gap: spacing[2],
    paddingBottom: spacing[6],
  },
  card: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.xl,
    padding: spacing[2],
    gap: spacing[2],
    ...shadows.card,
  },
  contextBox: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.xl,
    padding: spacing[2],
    gap: 2,
    ...shadows.card,
  },
  contextLabel: {
    ...typography.overline,
    color: colors.text.muted,
  },
  contextValue: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  fieldBlock: {
    gap: spacing[1],
  },
  fieldLabel: {
    ...typography.label,
    color: colors.text.primary,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1],
  },
  chip: {
    paddingHorizontal: spacing.compact,
    paddingVertical: 8,
    borderRadius: radii.md,
    backgroundColor: colors.bg.subtle,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  chipSelected: {
    backgroundColor: brandColors.primary,
    borderColor: brandColors.primary,
  },
  chipText: {
    ...typography.caption,
    color: colors.text.secondary,
    fontWeight: fontWeights.semibold,
  },
  chipTextSelected: {
    color: brandColors.onPrimary,
    fontWeight: fontWeights.bold,
  },
  blockToggle: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.xl,
    padding: spacing[2],
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    ...shadows.card,
  },
  blockCopy: {
    flex: 1,
    gap: 2,
  },
  helperText: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
