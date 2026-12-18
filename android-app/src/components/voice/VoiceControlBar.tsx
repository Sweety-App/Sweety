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
                borderRadius={radii.md}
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
                <MicOff size={18} strokeWidth={iconTokens.strokeWidth} color="#FCA5A5" />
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
                <Hand size={17} strokeWidth={2.1} color="#FDE68A" />
                <Text style={[styles.heroText, { color: '#FDE68A' }]}>
                  Lower Hand
                </Text>
              </View>
            ) : (
              <SoftGradientSurface
                colors={gradients.heroBerry.colors}
                start={gradients.heroBerry.start}
                end={gradients.heroBerry.end}
                borderRadius={radii.md}
                style={styles.heroPill}
              >
                <Hand size={17} strokeWidth={2.1} color={colors.brand.onPrimary} />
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
          <MessageSquare size={18} strokeWidth={iconTokens.strokeWidth} color={colors.stage.textPrimary} />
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
            <Gift size={18} strokeWidth={iconTokens.strokeWidth} color={colors.status.coins} />
            <Text style={[styles.toolLabel, { color: '#FCD34D' }]}>Gifts</Text>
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
                  ? '#FDE68A'
                  : colors.stage.textPrimary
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
          <Users size={18} strokeWidth={iconTokens.strokeWidth} color={colors.stage.textPrimary} />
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
              <ArrowDownLeft size={14} strokeWidth={iconTokens.strokeWidth} color={colors.stage.textSecondary} />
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
              <LogOut size={13} strokeWidth={iconTokens.strokeWidth} color="#FCA5A5" />
              <Text style={[styles.utilityChipText, { color: '#FCA5A5' }]}>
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
    borderTopColor: colors.stage.border,
    backgroundColor: colors.stage.elevated,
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
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.36)',
    borderRadius: radii.md,
    paddingHorizontal: spacing.compact,
    paddingVertical: 8,
  },
  permissionWarning: {
    flex: 1,
    ...typography.caption,
    color: '#FCD34D',
    fontWeight: fontWeights.semibold,
  },
  permissionActionBtn: {
    minHeight: 34,
    paddingHorizontal: spacing.compact,
    borderRadius: radii.md,
    backgroundColor: colors.stage.chip,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.42)',
    justifyContent: 'center',
  },
  permissionActionText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: '#FCD34D',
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
    borderRadius: radii.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: spacing.compact,
  },
  micMutedPill: {
    backgroundColor: 'rgba(185, 28, 28, 0.24)',
    borderWidth: 1.5,
    borderColor: 'rgba(248, 113, 113, 0.44)',
  },
  handRaisedPill: {
    backgroundColor: 'rgba(184, 13, 72, 0.22)',
    borderWidth: 1.5,
    borderColor: 'rgba(217, 56, 90, 0.46)',
  },
  heroText: {
    ...typography.label,
    fontWeight: fontWeights.extrabold,
    color: colors.stage.textPrimary,
  },
  toolOrb: {
    minWidth: 52,
    minHeight: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.md,
    backgroundColor: colors.stage.chip,
    borderWidth: 1,
    borderColor: colors.stage.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    gap: 2,
  },
  giftOrb: {
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
    borderColor: 'rgba(245, 158, 11, 0.36)',
  },
  requestsHotOrb: {
    backgroundColor: 'rgba(184, 13, 72, 0.24)',
    borderColor: 'rgba(217, 56, 90, 0.48)',
  },
  toolLabel: {
    ...typography.micro,
    color: colors.stage.textSecondary,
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
    borderRadius: radii.md,
    backgroundColor: colors.stage.chip,
    borderWidth: 1,
    borderColor: colors.stage.border,
  },
  leaveChip: {
    backgroundColor: 'rgba(185, 28, 28, 0.24)',
    borderColor: 'rgba(248, 113, 113, 0.42)',
  },
  utilityChipText: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.stage.textSecondary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
    transform: [{ scale: motion.pressFeedback.scale }],
  },
  disabled: {
    opacity: 0.52,
  },
});
