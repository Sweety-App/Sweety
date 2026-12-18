import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react-native';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { PrimaryButton, StateView, Toast } from '@/components/tweo';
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
import { PRIVACY_AUDIENCE, type PrivacyAudience, type PrivacySettings } from '@/types/api';

export default function PrivacySettingsScreen() {
  const router = useRouter();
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
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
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
          <Text style={styles.headerTitle}>Privacy</Text>
          <Text style={styles.headerSub}>Control who can message or invite you</Text>
        </View>
      </View>

      {privacyQuery.isPending || !draft ? (
        <View style={styles.statePad}>
          <StateView kind="loading" rows={3} />
        </View>
      ) : privacyQuery.isError ? (
        <View style={styles.statePad}>
          <StateView
            kind="error"
            title="Could not load privacy settings"
            body={getErrorMessage(privacyQuery.error)}
            actionLabel="Retry"
            onAction={() => void privacyQuery.refetch()}
          />
        </View>
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scroll}>
          {saveMutation.isError ? (
            <Toast tone="error" message={getErrorMessage(saveMutation.error)} />
          ) : null}
          {saveMutation.isSuccess && !isDirty ? (
            <Toast tone="success" message="Privacy preferences updated." />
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
              trackColor={{ false: colors.border.default, true: brandColors.primary }}
              thumbColor={brandColors.onPrimary}
            />
          </View>

          <PrimaryButton
            label="Save Preferences"
            size="lg"
            gradient
            disabled={!isDirty}
            loading={saveMutation.isPending}
            onPress={() => saveMutation.mutate(draft)}
          />
        </ScrollView>
      )}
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
  statePad: {
    padding: layoutTokens.mobile.screenGutter,
  },
  scroll: {
    padding: layoutTokens.mobile.screenGutter,
    gap: spacing[2],
    paddingBottom: spacing[6],
  },
  block: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.xl,
    padding: spacing[2],
    gap: spacing[1],
    ...shadows.card,
  },
  blockTitle: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  blockDesc: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  optionsRow: {
    flexDirection: 'row',
    gap: spacing[1],
    marginTop: spacing[1],
  },
  optionBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: radii.md,
    backgroundColor: colors.bg.subtle,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionBtnActive: {
    backgroundColor: brandColors.primary,
    borderColor: brandColors.primary,
  },
  optionText: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.text.secondary,
  },
  optionTextActive: {
    color: brandColors.onPrimary,
    fontWeight: fontWeights.bold,
  },
  switchBlock: {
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
  switchCopy: {
    flex: 1,
    gap: 2,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
