import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { colors, fontWeights, radii, spacing, typography } from '@/constants/theme';
import { PRIVACY_AUDIENCE, type PrivacyAudience, type PrivacySettings } from '@/types/api';
import { api, getErrorMessage } from '@/services/api';
import {
  AppButton,
  ErrorState,
  LoadingState,
  ScreenHeader,
  ScreenShell,
  StatusBanner,
} from '@/components/ui';

export default function PrivacySettingsScreen() {
  const queryClient = useQueryClient();

  const privacyQuery = useQuery({
    queryKey: ['privacy'],
    queryFn: api.getPrivacySettings,
  });

  const [draft, setDraft] = useState<PrivacySettings | null>(null);

  useEffect(() => {
    if (privacyQuery.data && !draft) {
      setDraft(privacyQuery.data);
    }
  }, [privacyQuery.data, draft]);

  const saveMutation = useMutation({
    mutationFn: (next: PrivacySettings) => api.updatePrivacySettings(next),
    onSuccess: (updated) => {
      setDraft(updated);
      void queryClient.invalidateQueries({ queryKey: ['privacy'] });
    },
  });

  const saved = privacyQuery.data;
  const isDirty = Boolean(
    saved &&
    draft &&
    (saved.dmPolicy !== draft.dmPolicy ||
      saved.roomInvitePolicy !== draft.roomInvitePolicy ||
      saved.showActiveStatus !== draft.showActiveStatus),
  );

  const renderAudienceSelector = (
    title: string,
    description: string,
    value: PrivacyAudience,
    onChange: (next: PrivacyAudience) => void,
  ) => (
    <View style={styles.block}>
      <Text style={styles.blockTitle}>{title}</Text>
      <Text style={styles.blockDesc}>{description}</Text>
      <View style={styles.optionsRow}>
        {PRIVACY_AUDIENCE.map((option) => {
          const active = option === value;
          return (
            <Pressable
              key={option}
              onPress={() => onChange(option)}
              style={[styles.optionBtn, active && styles.optionBtnActive]}
            >
              <Text style={[styles.optionText, active && styles.optionTextActive]}>
                {option === 'everyone' ? 'Everyone' : 'Friends Only'}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );

  return (
    <ScreenShell>
      <ScreenHeader title="Privacy" fallbackRoute="/settings" />

      {privacyQuery.isPending || !draft ? (
        <LoadingState rows={3} />
      ) : privacyQuery.isError ? (
        <ErrorState
          title="Could not load privacy settings"
          message={getErrorMessage(privacyQuery.error)}
          onRetry={() => void privacyQuery.refetch()}
        />
      ) : (
        <ScrollView contentContainerStyle={styles.scroll}>
          {saveMutation.isError ? (
            <StatusBanner tone="danger" message={getErrorMessage(saveMutation.error)} />
          ) : null}
          {saveMutation.isSuccess && !isDirty ? (
            <StatusBanner tone="live" message="Privacy preferences updated." />
          ) : null}

          {renderAudienceSelector(
            'Direct messages',
            'Control who can open a new 1:1 message thread with you.',
            draft.dmPolicy,
            (dmPolicy) => setDraft({ ...draft, dmPolicy }),
          )}

          {renderAudienceSelector(
            'Room invitations',
            'Control who can send you invitations to live voice rooms.',
            draft.roomInvitePolicy,
            (roomInvitePolicy) => setDraft({ ...draft, roomInvitePolicy }),
          )}

          <View style={styles.switchBlock}>
            <View style={styles.switchCopy}>
              <Text style={styles.blockTitle}>Show active status</Text>
              <Text style={styles.blockDesc}>
                Allow friends to see when you are online or currently in a public live room.
              </Text>
            </View>
            <Switch
              value={draft.showActiveStatus}
              onValueChange={(showActiveStatus) => setDraft({ ...draft, showActiveStatus })}
              trackColor={{ false: colors.border.default, true: colors.accent.primary }}
              thumbColor={colors.bg.surface}
            />
          </View>

          <AppButton
            label="Save Preferences"
            size="lg"
            disabled={!isDirty}
            loading={saveMutation.isPending}
            onPress={() => saveMutation.mutate(draft)}
          />
        </ScrollView>
      )}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  scroll: {
    padding: spacing[2],
    gap: spacing[2],
  },
  block: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.lg,
    padding: spacing[2],
    gap: spacing[1],
  },
  blockTitle: {
    fontSize: typography.label.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  blockDesc: {
    fontSize: typography.caption.fontSize,
    lineHeight: typography.caption.lineHeight,
    color: colors.text.secondary,
  },
  optionsRow: {
    flexDirection: 'row',
    gap: spacing[1],
    marginTop: spacing[1],
  },
  optionBtn: {
    flex: 1,
    height: 40,
    borderRadius: radii.md,
    backgroundColor: colors.bg.subtle,
    borderWidth: 1,
    borderColor: colors.border.default,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionBtnActive: {
    backgroundColor: colors.accent.subtle,
    borderColor: colors.accent.primary,
  },
  optionText: {
    fontSize: typography.body.fontSize,
    fontWeight: fontWeights.medium,
    color: colors.text.secondary,
  },
  optionTextActive: {
    color: colors.accent.primary,
  },
  switchBlock: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.lg,
    padding: spacing[2],
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  switchCopy: {
    flex: 1,
    gap: 2,
  },
});
