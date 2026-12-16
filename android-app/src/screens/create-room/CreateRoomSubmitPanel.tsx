import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { AlertCircle, Eye, Radio } from 'lucide-react-native';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import {
  colors,
  fontWeights,
  gradients,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  shadows,
  spacing,
  typography,
} from '@/theme';

export interface CreateRoomSubmitPanelProps {
  activeRoomTitle: string | null;
  serverError: string | null;
  submittingMode: 'live' | 'draft' | null;
  onReturnToActiveRoom: () => void;
  onCreateAndGoLive: () => void;
  onSaveDraftAndPreview: () => void;
}

/**
 * Create Room notices (active session conflict / server error) + dual activation/draft CTAs.
 */
export function CreateRoomSubmitPanel({
  activeRoomTitle,
  serverError,
  submittingMode,
  onReturnToActiveRoom,
  onCreateAndGoLive,
  onSaveDraftAndPreview,
}: CreateRoomSubmitPanelProps) {
  const isBusy = submittingMode !== null;

  return (
    <View style={styles.wrap}>
      {activeRoomTitle ? (
        <View style={styles.warningCard}>
          <AlertCircle size={17} strokeWidth={iconTokens.strokeWidth} color={colors.accent.highlight} />
          <View style={styles.noticeCopy}>
            <Text style={styles.warningTitle}>Active voice room running</Text>
            <Text style={styles.warningBody}>
              You are currently in &ldquo;{activeRoomTitle}&rdquo;. Leave or finish that room first if duplicate active rooms are restricted.
            </Text>
          </View>
          <Pressable
            onPress={onReturnToActiveRoom}
            accessibilityRole="button"
            style={({ pressed }) => [styles.returnBtn, pressed && styles.pressed]}
          >
            <Text style={styles.returnBtnText}>Open</Text>
          </Pressable>
        </View>
      ) : null}

      {serverError ? (
        <View style={styles.errorCard}>
          <AlertCircle size={17} strokeWidth={iconTokens.strokeWidth} color={colors.status.danger} />
          <Text style={styles.errorText}>{serverError}</Text>
        </View>
      ) : null}

      <Pressable
        onPress={onCreateAndGoLive}
        disabled={isBusy}
        accessibilityRole="button"
        accessibilityLabel="Create and Go Live"
        style={({ pressed }) => [
          pressed && !isBusy && styles.pressed,
          isBusy && styles.disabled,
        ]}
      >
        <SoftGradientSurface
          colors={gradients.brandPulse.colors}
          start={gradients.brandPulse.start}
          end={gradients.brandPulse.end}
          borderRadius={radii.full}
          style={styles.primaryBtn}
        >
          {submittingMode === 'live' ? (
            <ActivityIndicator size="small" color={colors.text.primary} />
          ) : (
            <>
              <Radio size={18} strokeWidth={2.2} color={colors.text.primary} />
              <Text style={styles.primaryBtnText}>Create Room & Go Live</Text>
            </>
          )}
        </SoftGradientSurface>
      </Pressable>

      <Pressable
        onPress={onSaveDraftAndPreview}
        disabled={isBusy}
        accessibilityRole="button"
        accessibilityLabel="Save Draft and Preview First"
        style={({ pressed }) => [
          styles.draftBtn,
          pressed && !isBusy && styles.pressed,
          isBusy && styles.disabled,
        ]}
      >
        {submittingMode === 'draft' ? (
          <ActivityIndicator size="small" color={colors.text.primary} />
        ) : (
          <>
            <Eye size={17} strokeWidth={iconTokens.strokeWidth} color={colors.text.secondary} />
            <Text style={styles.draftBtnText}>Create & Preview First</Text>
          </>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: spacing.compact,
  },
  warningCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    backgroundColor: colors.status.warningSubtle,
    borderWidth: 1,
    borderColor: colors.status.warningBorder,
    borderRadius: radii.md,
    padding: spacing.compact,
  },
  noticeCopy: {
    flex: 1,
    gap: 2,
  },
  warningTitle: {
    ...typography.label,
    fontSize: 13,
    color: colors.accent.highlight,
  },
  warningBody: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  returnBtn: {
    minHeight: 36,
    paddingHorizontal: spacing.compact,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.accent.highlightBorder,
    justifyContent: 'center',
  },
  returnBtnText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.accent.highlight,
  },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.status.dangerSubtle,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
    borderRadius: radii.md,
    padding: spacing.compact,
  },
  errorText: {
    flex: 1,
    ...typography.caption,
    color: colors.status.danger,
  },
  primaryBtn: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: spacing[3],
    shadowColor: shadows.glowPurple.shadowColor,
    shadowOffset: shadows.glowPurple.shadowOffset,
    shadowOpacity: shadows.glowPurple.shadowOpacity,
    shadowRadius: shadows.glowPurple.shadowRadius,
    elevation: shadows.glowPurple.androidElevation,
  },
  primaryBtnText: {
    ...typography.label,
    fontSize: 16,
    fontWeight: fontWeights.extrabold,
    color: colors.text.primary,
  },
  draftBtn: {
    minHeight: layoutTokens.mobile.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: radii.full,
    paddingHorizontal: spacing[2],
  },
  draftBtnText: {
    ...typography.label,
    color: colors.text.primary,
  },
  disabled: {
    opacity: 0.55,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
    transform: [{ scale: motion.pressFeedback.scale }],
  },
});
