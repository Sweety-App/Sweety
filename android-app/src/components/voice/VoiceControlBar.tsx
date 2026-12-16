import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  ArrowDownLeft,
  Gift,
  Hand,
  LogOut,
  MessageSquare,
  Mic,
  MicOff,
  Users,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AudioWaveform } from '@/components/foundation/AudioWaveform';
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
  tabularNums,
  typography,
} from '@/theme';
import type { RoomRole } from '@/types/api';
import type { VoicePermissionState } from '@/services/voice/voice.types';

export interface VoiceControlBarProps {
  myRole: RoomRole | null;
  canPublishAudio: boolean;
  isMicrophoneEnabled: boolean;
  micPermission: VoicePermissionState;
  hasPendingSpeakerRequest: boolean;
  pendingSpeakerRequestCount: number;
  isBusy?: boolean;
  onToggleMic: () => void;
  onRequestMic: () => void;
  onCancelMicRequest: () => void;
  onRequestMicPermission?: () => void;
  onStepDown: () => void;
  onOpenChat: () => void;
  onOpenGifts?: () => void;
  onOpenRequests: () => void;
  onOpenParticipants: () => void;
  onLeaveOrEnd?: () => void;
}

/**
 * Ergonomic Midnight Studio bottom control dock owned specifically by Live Voice Room.
 * Surfaces role-adapted audio controls (Mic toggle vs Raise/Lower Hand), Chat, Gifts,
 * Speaker Requests (host/moderator), People management, Step Down, and Leave/End.
 */
export const VoiceControlBar = React.memo(function VoiceControlBar({
  myRole,
  canPublishAudio,
  isMicrophoneEnabled,
  micPermission,
  hasPendingSpeakerRequest,
  pendingSpeakerRequestCount,
  isBusy = false,
  onToggleMic,
  onRequestMic,
  onCancelMicRequest,
  onRequestMicPermission,
  onStepDown,
  onOpenChat,
  onOpenGifts,
  onOpenRequests,
  onOpenParticipants,
  onLeaveOrEnd,
}: VoiceControlBarProps) {
  const insets = useSafeAreaInsets();
  const canModerate = myRole === 'host' || myRole === 'moderator';
  const isHost = myRole === 'host';
  const isNonHostSpeaker = canPublishAudio && !isHost;
  const bottomPad = Math.max(insets.bottom, spacing.compact);

  return (
    <View style={[styles.container, { paddingBottom: bottomPad }]}>
      {micPermission === 'blocked' || micPermission === 'denied' ? (
        <View style={styles.permissionBanner}>
          <Text style={styles.permissionWarning}>
            {micPermission === 'blocked'
              ? 'Microphone permission blocked in Android Settings — listening only.'
              : 'Microphone permission denied — allow mic access to talk.'}
          </Text>
          {onRequestMicPermission ? (
            <Pressable
              onPress={onRequestMicPermission}
              style={({ pressed }) => [styles.permissionActionBtn, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel={
                micPermission === 'blocked' ? 'Open Android Settings' : 'Allow microphone access'
              }
            >
              <Text style={styles.permissionActionText}>
                {micPermission === 'blocked' ? 'Settings' : 'Allow Mic'}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <View style={styles.primaryDockRow}>
        {canPublishAudio ? (
          <Pressable
            onPress={onToggleMic}
            disabled={isBusy}
            style={({ pressed }) => [
              styles.heroTriggerFlex,
              pressed && !isBusy && styles.pressed,
              isBusy && styles.disabled,
            ]}
            accessibilityRole="button"
            accessibilityLabel={isMicrophoneEnabled ? 'Mute microphone' : 'Unmute microphone'}
          >
            {isMicrophoneEnabled ? (
              <SoftGradientSurface
                colors={gradients.mintLive.colors}
                start={gradients.mintLive.start}
                end={gradients.mintLive.end}
                borderRadius={radii.full}
                style={styles.heroPill}
              >
                <Mic size={18} strokeWidth={2.2} color={colors.text.inverse} />
                <Text style={[styles.heroText, { color: colors.text.inverse }]}>Mic On</Text>
                <AudioWaveform
                  active
                  barCount={3}
                  height={12}
                  barWidth={2}
                  gap={2}
                  activeColor={colors.text.inverse}
                />
              </SoftGradientSurface>
            ) : (
              <View style={[styles.heroPill, styles.micMutedPill]}>
                <MicOff size={18} strokeWidth={iconTokens.strokeWidth} color={colors.status.danger} />
                <Text style={styles.heroText}>Unmute</Text>
              </View>
            )}
          </Pressable>
        ) : (
          <Pressable
            onPress={hasPendingSpeakerRequest ? onCancelMicRequest : onRequestMic}
            disabled={isBusy}
            style={({ pressed }) => [
              styles.heroTriggerFlex,
              pressed && !isBusy && styles.pressed,
              isBusy && styles.disabled,
            ]}
            accessibilityRole="button"
            accessibilityLabel={
              hasPendingSpeakerRequest ? 'Lower hand and cancel request' : 'Raise hand to speak'
            }
          >
            {hasPendingSpeakerRequest ? (
              <View style={[styles.heroPill, styles.handRaisedPill]}>
                <Hand size={17} strokeWidth={2.1} color={colors.accent.primaryText} />
                <Text style={[styles.heroText, { color: colors.accent.primaryText }]}>
                  Lower Hand
                </Text>
              </View>
            ) : (
              <SoftGradientSurface
                colors={gradients.brandPulse.colors}
                start={gradients.brandPulse.start}
                end={gradients.brandPulse.end}
                borderRadius={radii.full}
                style={styles.heroPill}
              >
                <Hand size={17} strokeWidth={2.1} color={colors.text.primary} />
                <Text style={styles.heroText}>Raise Hand</Text>
              </SoftGradientSurface>
            )}
          </Pressable>
        )}

        <Pressable
          onPress={onOpenChat}
          style={({ pressed }) => [styles.toolOrb, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel="Open room chat"
        >
          <MessageSquare size={18} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
          <Text style={styles.toolLabel}>Chat</Text>
        </Pressable>

        {onOpenGifts ? (
          <Pressable
            onPress={onOpenGifts}
            disabled={isBusy}
            style={({ pressed }) => [
              styles.toolOrb,
              styles.giftOrb,
              pressed && !isBusy && styles.pressed,
              isBusy && styles.disabled,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Send gift"
          >
            <Gift size={18} strokeWidth={iconTokens.strokeWidth} color={colors.accent.highlight} />
            <Text style={[styles.toolLabel, { color: colors.accent.highlight }]}>Gifts</Text>
          </Pressable>
        ) : null}

        {canModerate ? (
          <Pressable
            onPress={onOpenRequests}
            style={({ pressed }) => [
              styles.toolOrb,
              pendingSpeakerRequestCount > 0 && styles.requestsHotOrb,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Review speaker requests"
          >
            <Hand
              size={18}
              strokeWidth={iconTokens.strokeWidth}
              color={
                pendingSpeakerRequestCount > 0
                  ? colors.accent.primaryText
                  : colors.text.primary
              }
            />
            <Text style={[styles.toolLabel, tabularNums]}>
              {pendingSpeakerRequestCount > 0
                ? `Req (${pendingSpeakerRequestCount})`
                : 'Requests'}
            </Text>
          </Pressable>
        ) : null}

        <Pressable
          onPress={onOpenParticipants}
          style={({ pressed }) => [styles.toolOrb, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel="Manage room participants"
        >
          <Users size={18} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
          <Text style={styles.toolLabel}>People</Text>
        </Pressable>
      </View>

      {isNonHostSpeaker || onLeaveOrEnd ? (
        <View style={styles.utilityStrip}>
          {isNonHostSpeaker ? (
            <Pressable
              onPress={onStepDown}
              disabled={isBusy}
              style={({ pressed }) => [
                styles.utilityChip,
                pressed && !isBusy && styles.pressed,
                isBusy && styles.disabled,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Step down to listener"
            >
              <ArrowDownLeft size={14} strokeWidth={iconTokens.strokeWidth} color={colors.text.secondary} />
              <Text style={styles.utilityChipText}>Step Down to Audience</Text>
            </Pressable>
          ) : (
            <View />
          )}

          {onLeaveOrEnd ? (
            <Pressable
              onPress={onLeaveOrEnd}
              style={({ pressed }) => [
                styles.utilityChip,
                styles.leaveChip,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={isHost ? 'End voice room' : 'Leave voice room'}
            >
              <LogOut size={13} strokeWidth={iconTokens.strokeWidth} color={colors.status.danger} />
              <Text style={[styles.utilityChipText, { color: colors.status.danger }]}>
                {isHost ? 'End Room' : 'Leave Room'}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    borderTopWidth: 1,
    borderTopColor: colors.border.glass,
    backgroundColor: colors.bg.surface,
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing.compact,
    gap: 8,
    shadowColor: shadows.sheet.shadowColor,
    shadowOffset: shadows.sheet.shadowOffset,
    shadowOpacity: shadows.sheet.shadowOpacity,
    shadowRadius: shadows.sheet.shadowRadius,
    elevation: shadows.sheet.androidElevation,
  },
  permissionBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[1],
    backgroundColor: colors.status.warningSubtle,
    borderWidth: 1,
    borderColor: colors.status.warningBorder,
    borderRadius: radii.md,
    paddingHorizontal: spacing.compact,
    paddingVertical: 8,
  },
  permissionWarning: {
    flex: 1,
    ...typography.caption,
    color: colors.accent.highlight,
    fontWeight: fontWeights.semibold,
  },
  permissionActionBtn: {
    minHeight: 34,
    paddingHorizontal: spacing.compact,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.accent.highlightBorder,
    justifyContent: 'center',
  },
  permissionActionText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.accent.highlight,
  },
  primaryDockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  heroTriggerFlex: {
    flex: 1,
  },
  heroPill: {
    minHeight: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.full,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: spacing.compact,
  },
  micMutedPill: {
    backgroundColor: colors.status.dangerSubtle,
    borderWidth: 1.5,
    borderColor: colors.status.dangerBorder,
  },
  handRaisedPill: {
    backgroundColor: colors.accent.subtle,
    borderWidth: 1.5,
    borderColor: colors.accent.border,
  },
  heroText: {
    ...typography.label,
    fontWeight: fontWeights.extrabold,
    color: colors.text.primary,
  },
  toolOrb: {
    minWidth: 52,
    minHeight: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.md,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    gap: 2,
  },
  giftOrb: {
    backgroundColor: colors.accent.highlightSubtle,
    borderColor: colors.accent.highlightBorder,
  },
  requestsHotOrb: {
    backgroundColor: colors.accent.subtle,
    borderColor: colors.accent.border,
  },
  toolLabel: {
    ...typography.micro,
    color: colors.text.secondary,
  },
  utilityStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[1],
  },
  utilityChip: {
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.compact,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  leaveChip: {
    backgroundColor: colors.status.dangerSubtle,
    borderColor: colors.status.dangerBorder,
  },
  utilityChipText: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.text.secondary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
    transform: [{ scale: motion.pressFeedback.scale }],
  },
  disabled: {
    opacity: 0.52,
  },
});
