import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react-native';
import { colors, fontWeights, iconTokens, radii, spacing, typography } from '@/constants/theme';
import {
  REPORT_REASONS,
  REPORT_TARGET_TYPES,
  type ReportReason,
  type ReportTargetType,
  submitReportSchema,
} from '@/types/api';
import { api, getErrorMessage } from '@/services/api';
import {
  AppButton,
  AppInput,
  EmptyState,
  ScreenHeader,
  ScreenShell,
  StatusBanner,
} from '@/components/ui';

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

  if (submitMutation.isSuccess) {
    return (
      <ScreenShell>
        <ScreenHeader title="Report Submitted" fallbackRoute="/settings" />
        <View style={styles.submittedWrap}>
          <EmptyState
            icon={
              <ShieldCheck
                size={24}
                strokeWidth={iconTokens.strokeWidth}
                color={colors.status.live}
              />
            }
            title="Thank you for reporting"
            body="Our trust and safety moderators review every report. Your identity remains confidential."
            actionLabel="Done"
            onAction={() => router.back()}
          />
        </View>
      </ScreenShell>
    );
  }

  return (
    <ScreenShell>
      <ScreenHeader title="Report Issue" fallbackRoute="/settings" />
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {submitMutation.isError ? (
          <StatusBanner tone="danger" message={getErrorMessage(submitMutation.error)} />
        ) : null}

        {params.targetLabel ? (
          <View style={styles.contextBox}>
            <Text style={styles.contextLabel}>
              REPORTING {TARGET_LABELS[targetType].toUpperCase()}
            </Text>
            <Text style={styles.contextValue}>{params.targetLabel}</Text>
          </View>
        ) : (
          <>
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

            <AppInput
              label="Target username or ID"
              value={targetId}
              onChangeText={setTargetId}
              placeholder="Enter @username, room ID, or message ID"
              autoCapitalize="none"
            />
          </>
        )}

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

        <AppInput
          label="Additional context (optional)"
          value={details}
          onChangeText={setDetails}
          placeholder="Describe what happened so moderators can act quickly..."
          multiline
          maxLength={500}
        />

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
              trackColor={{ false: colors.border.default, true: colors.accent.primary }}
              thumbColor={colors.bg.surface}
            />
          </View>
        ) : null}

        <AppButton
          label="Submit Report"
          variant="destructive"
          size="lg"
          disabled={!parsed.success || !reason}
          loading={submitMutation.isPending}
          onPress={() => submitMutation.mutate()}
        />
      </ScrollView>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  submittedWrap: {
    flex: 1,
    justifyContent: 'center',
  },
  scroll: {
    padding: spacing[2],
    gap: spacing[3],
    paddingBottom: spacing[6],
  },
  contextBox: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    padding: spacing[2],
    gap: 2,
  },
  contextLabel: {
    fontSize: typography.overline.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.text.muted,
  },
  contextValue: {
    fontSize: typography.label.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  fieldBlock: {
    gap: spacing[1],
  },
  fieldLabel: {
    fontSize: typography.label.fontSize,
    fontWeight: fontWeights.medium,
    color: colors.text.primary,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1],
  },
  chip: {
    paddingHorizontal: spacing.compact,
    paddingVertical: spacing[1],
    borderRadius: radii.md,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  chipSelected: {
    backgroundColor: colors.accent.subtle,
    borderColor: colors.accent.primary,
  },
  chipText: {
    fontSize: typography.body.fontSize,
    color: colors.text.secondary,
    fontWeight: fontWeights.medium,
  },
  chipTextSelected: {
    color: colors.accent.primary,
  },
  blockToggle: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    padding: spacing[2],
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  blockCopy: {
    flex: 1,
    gap: 2,
  },
  helperText: {
    fontSize: typography.caption.fontSize,
    color: colors.text.secondary,
  },
});
