import React from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { AlertTriangle, Play, Radio, Trash2 } from 'lucide-react-native';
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

export function RoomPreviewNotice({
  tone,
  message,
}: {
  tone: 'info' | 'warning' | 'danger';
  message: string;
}) {
  const palette =
    tone === 'danger'
      ? {
        bg: colors.status.dangerSubtle,
        border: colors.status.dangerBorder,
        fg: colors.status.danger,
      }
      : tone === 'warning'
        ? {
          bg: colors.status.warningSubtle,
          border: colors.status.warningBorder,
          fg: colors.status.warning,
        }
        : {
          bg: colors.status.infoSubtle,
          border: colors.status.infoBorder,
          fg: colors.accent.primaryText,
        };

  return (
    <View style={[styles.noticeCard, { backgroundColor: palette.bg, borderColor: palette.border }]}>
      <AlertTriangle size={15} strokeWidth={iconTokens.strokeWidth} color={palette.fg} />
      <Text style={[styles.noticeText, { color: palette.fg }]}>{message}</Text>
    </View>
  );
}

export interface RoomPreviewFooterCtaProps {
  isHost: boolean;
  isDraft: boolean;
  isClosed: boolean;
  isBannedFromRoom: boolean;
  isRoomFull: boolean;
  alreadyParticipating: boolean;
  isPublic: boolean;
  roomStatus: string;
  activating: boolean;
  joining: boolean;
  closing: boolean;
  onActivate: () => void;
  onRequestEndDraft: () => void;
  onJoin: () => void;
}

export function RoomPreviewFooterCta({
  isHost,
  isDraft,
  isClosed,
  isBannedFromRoom,
  isRoomFull,
  alreadyParticipating,
  isPublic,
  roomStatus,
  activating,
  joining,
  closing,
  onActivate,
  onRequestEndDraft,
  onJoin,
}: RoomPreviewFooterCtaProps) {
  const joinLabel =
    roomStatus === 'ended'
      ? 'Room Ended'
      : roomStatus === 'expired'
        ? 'Room Expired'
        : isBannedFromRoom
          ? 'Access Denied'
          : isRoomFull && !alreadyParticipating
            ? 'Room Full'
            : alreadyParticipating
              ? 'Enter Live Room'
              : 'Join Room';

  const joinDisabled =
    isClosed ||
    isDraft ||
    isBannedFromRoom ||
    (isRoomFull && !alreadyParticipating) ||
    joining;

  return (
    <View style={styles.ctaSection}>
      {isDraft && isHost ? (
        <>
          <Pressable
            onPress={onActivate}
            disabled={activating || closing}
            accessibilityRole="button"
            accessibilityLabel="Activate and Go Live"
            style={({ pressed }) => [
              pressed && styles.pressed,
              (activating || closing) && styles.disabled,
            ]}
          >
            <SoftGradientSurface
              colors={gradients.mintLive.colors}
              start={gradients.mintLive.start}
              end={gradients.mintLive.end}
              borderRadius={radii.md}
              style={styles.primaryCta}
            >
              {activating ? (
                <ActivityIndicator size="small" color={colors.text.inverse} />
              ) : (
                <>
                  <Play size={18} strokeWidth={2.3} color={colors.text.inverse} />
                  <Text style={[styles.primaryCtaText, { color: colors.text.inverse }]}>
                    Activate & Go Live
                  </Text>
                </>
              )}
            </SoftGradientSurface>
          </Pressable>

          <Pressable
            onPress={onRequestEndDraft}
            disabled={activating || closing}
            accessibilityRole="button"
            accessibilityLabel="End Draft"
            style={({ pressed }) => [
              styles.dangerBtn,
              pressed && styles.pressed,
              (activating || closing) && styles.disabled,
            ]}
          >
            {closing ? (
              <ActivityIndicator size="small" color={colors.status.danger} />
            ) : (
              <>
                <Trash2 size={16} strokeWidth={iconTokens.strokeWidth} color={colors.status.danger} />
                <Text style={styles.dangerBtnText}>End Draft</Text>
              </>
            )}
          </Pressable>
        </>
      ) : (
        <>
          <Pressable
            onPress={onJoin}
            disabled={joinDisabled}
            accessibilityRole="button"
            accessibilityLabel={joinLabel}
            accessibilityState={{ disabled: joinDisabled }}
            style={({ pressed }) => [
              pressed && !joinDisabled && styles.pressed,
              joinDisabled && styles.disabled,
            ]}
          >
            <SoftGradientSurface
              colors={
                joinDisabled
                  ? [colors.bg.elevated, colors.bg.surface]
                  : gradients.brandPulse.colors
              }
              start={gradients.brandPulse.start}
              end={gradients.brandPulse.end}
              borderRadius={radii.md}
              style={[
                styles.primaryCta,
                !joinDisabled && styles.primaryGlow,
              ]}
            >
              {joining ? (
                <ActivityIndicator
                  size="small"
                  color={joinDisabled ? colors.text.muted : colors.brand.onPrimary}
                />
              ) : (
                <>
                  <Radio
                    size={18}
                    strokeWidth={2.2}
                    color={joinDisabled ? colors.text.muted : colors.brand.onPrimary}
                  />
                  <Text
                    style={[
                      styles.primaryCtaText,
                      joinDisabled && { color: colors.text.muted },
                    ]}
                  >
                    {joinLabel}
                  </Text>
                </>
              )}
            </SoftGradientSurface>
          </Pressable>

          <Text style={styles.hintCopy}>
            {isDraft
              ? 'This room is still in draft mode. Wait for the host to activate the stage.'
              : isPublic
                ? 'You enter as a listener with your microphone muted unless promoted to a speaker.'
                : 'Private room — valid invitation access and room capacity are verified server-side.'}
          </Text>
        </>
      )}
    </View>
  );
}

export function ConfirmEndDraftModal({
  visible,
  loading,
  onCancel,
  onConfirm,
}: {
  visible: boolean;
  loading: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.modalOverlay}>
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>Discard this room draft?</Text>
          <Text style={styles.modalBody}>
            Ending the draft closes this room before it goes live so you can create a fresh one anytime.
          </Text>
          <View style={styles.modalActions}>
            <Pressable
              onPress={onCancel}
              disabled={loading}
              accessibilityRole="button"
              style={({ pressed }) => [styles.modalCancelBtn, pressed && styles.pressed]}
            >
              <Text style={styles.modalCancelText}>Keep Draft</Text>
            </Pressable>
            <Pressable
              onPress={onConfirm}
              disabled={loading}
              accessibilityRole="button"
              style={({ pressed }) => [styles.modalConfirmBtn, pressed && styles.pressed]}
            >
              {loading ? (
                <ActivityIndicator size="small" color={colors.brand.onPrimary} />
              ) : (
                <Text style={styles.modalConfirmText}>End Draft</Text>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  noticeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.compact,
    paddingVertical: 10,
  },
  noticeText: {
    flex: 1,
    ...typography.caption,
    fontWeight: fontWeights.semibold,
  },
  ctaSection: {
    gap: spacing.compact,
    paddingTop: spacing[1],
  },
  primaryCta: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: spacing[3],
  },
  primaryGlow: {
    shadowColor: shadows.glowPurple.shadowColor,
    shadowOffset: shadows.glowPurple.shadowOffset,
    shadowOpacity: shadows.glowPurple.shadowOpacity,
    shadowRadius: shadows.glowPurple.shadowRadius,
    elevation: shadows.glowPurple.androidElevation,
  },
  primaryCtaText: {
    ...typography.label,
    fontSize: 16,
    fontWeight: fontWeights.extrabold,
    color: colors.brand.onPrimary,
  },
  dangerBtn: {
    minHeight: layoutTokens.mobile.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.status.dangerSubtle,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
    borderRadius: radii.md,
  },
  dangerBtnText: {
    ...typography.label,
    color: colors.status.danger,
  },
  hintCopy: {
    ...typography.caption,
    color: colors.text.muted,
    textAlign: 'center',
    paddingHorizontal: spacing[1],
  },
  disabled: {
    opacity: 0.55,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
    transform: [{ scale: motion.pressFeedback.scale }],
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: colors.bg.overlay,
    justifyContent: 'center',
    padding: spacing[3],
  },
  modalCard: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.glass,
    borderRadius: radii.xl,
    padding: spacing[3],
    gap: spacing.compact,
  },
  modalTitle: {
    ...typography.h3,
    color: colors.text.primary,
  },
  modalBody: {
    ...typography.body,
    color: colors.text.secondary,
  },
  modalActions: {
    flexDirection: 'row',
    gap: spacing.compact,
    marginTop: spacing[1],
  },
  modalCancelBtn: {
    flex: 1,
    minHeight: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.md,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.default,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCancelText: {
    ...typography.label,
    color: colors.text.primary,
  },
  modalConfirmBtn: {
    flex: 1,
    minHeight: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.md,
    backgroundColor: colors.status.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalConfirmText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.brand.onPrimary,
  },
});
