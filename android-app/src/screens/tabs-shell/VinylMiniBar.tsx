import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Mic, MicOff, PhoneOff } from 'lucide-react-native';
import { AudioWaveform } from '@/components/foundation/AudioWaveform';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { type ActiveRoomSession } from '@/context/session';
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

export interface VinylMiniBarProps {
  room: ActiveRoomSession;
  bottomOffset: number;
  isBusy: boolean;
  errorText: string | null;
  onOpenRoom: () => void;
  onToggleMic: () => void;
  onLeaveRoom: () => void;
}

/**
 * Floating vinyl audio strip displayed above the bottom dock while the user minimizes a live room.
 * Keeps audio waveform feedback, mic toggle (for publishers), and clean leave controls accessible.
 */
export function VinylMiniBar({
  room,
  bottomOffset,
  isBusy,
  errorText,
  onOpenRoom,
  onToggleMic,
  onLeaveRoom,
}: VinylMiniBarProps) {
  const canPublish = room.role === 'host' || room.role === 'moderator' || room.role === 'speaker';
  const statusCopy = !canPublish
    ? 'LISTENING LIVE'
    : room.isMuted
      ? 'ON STAGE · MUTED'
      : 'MIC LIVE';

  return (
    <View pointerEvents="box-none" style={[styles.anchor, { bottom: bottomOffset }]}>
      <SoftGradientSurface
        colors={gradients.studioSurface.colors}
        start={gradients.studioSurface.start}
        end={gradients.studioSurface.end}
        borderRadius={radii.lg}
        style={styles.card}
      >
        <View style={styles.mainRow}>
          <Pressable
            onPress={onOpenRoom}
            accessibilityRole="button"
            accessibilityLabel={`Return to ${room.title}`}
            style={({ pressed }) => [styles.roomTrigger, pressed && styles.pressedSoft]}
          >
            <View style={[styles.vinylDisc, !room.isMuted && canPublish && styles.vinylDiscActive]}>
              <AudioWaveform
                active={!room.isMuted}
                muted={!canPublish || room.isMuted}
                barCount={4}
                height={18}
                barWidth={3}
                gap={2.5}
                activeColor={colors.status.live}
                inactiveColor={colors.accent.primaryText}
              />
            </View>

            <View style={styles.copyCol}>
              <View style={styles.eyebrowRow}>
                <View
                  style={[
                    styles.statusDot,
                    { backgroundColor: !room.isMuted && canPublish ? colors.status.live : colors.accent.primaryText },
                  ]}
                />
                <Text style={styles.statusText}>{statusCopy}</Text>
                <View style={styles.rolePill}>
                  <Text style={styles.rolePillText}>{room.role.toUpperCase()}</Text>
                </View>
              </View>
              <Text numberOfLines={1} style={styles.roomTitle}>
                {room.title}
              </Text>
            </View>
          </Pressable>

          <View style={styles.controlsRow}>
            {canPublish ? (
              <Pressable
                onPress={onToggleMic}
                disabled={isBusy}
                hitSlop={4}
                accessibilityRole="button"
                accessibilityLabel={room.isMuted ? 'Unmute microphone' : 'Mute microphone'}
                style={({ pressed }) => [
                  styles.controlBtn,
                  room.isMuted ? styles.micMutedBtn : styles.micLiveBtn,
                  pressed && styles.pressedSoft,
                  isBusy && styles.disabledBtn,
                ]}
              >
                {room.isMuted ? (
                  <MicOff size={17} strokeWidth={iconTokens.strokeWidth} color={colors.status.danger} />
                ) : (
                  <Mic size={17} strokeWidth={iconTokens.strokeWidth} color={colors.status.live} />
                )}
              </Pressable>
            ) : null}

            <Pressable
              onPress={onLeaveRoom}
              disabled={isBusy}
              hitSlop={4}
              accessibilityRole="button"
              accessibilityLabel="Leave active voice room"
              style={({ pressed }) => [
                styles.controlBtn,
                styles.leaveBtn,
                pressed && styles.pressedSoft,
                isBusy && styles.disabledBtn,
              ]}
            >
              {isBusy ? (
                <ActivityIndicator size="small" color={colors.status.danger} />
              ) : (
                <PhoneOff size={17} strokeWidth={iconTokens.strokeWidth} color={colors.status.danger} />
              )}
            </Pressable>
          </View>
        </View>

        {errorText ? (
          <Text numberOfLines={2} style={styles.errorText}>
            {errorText}
          </Text>
        ) : null}
      </SoftGradientSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  anchor: {
    position: 'absolute',
    left: spacing.compact,
    right: spacing.compact,
    zIndex: 25,
  },
  card: {
    minHeight: layoutTokens.mobile.miniPlayerHeight,
    borderWidth: 1,
    borderColor: colors.border.glowPrimary,
    paddingHorizontal: spacing.compact,
    paddingVertical: 10,
    gap: 6,
    shadowColor: shadows.glowPurple.shadowColor,
    shadowOffset: shadows.glowPurple.shadowOffset,
    shadowOpacity: shadows.glowPurple.shadowOpacity,
    shadowRadius: shadows.glowPurple.shadowRadius,
    elevation: shadows.glowPurple.androidElevation,
  },
  mainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.compact,
  },
  roomTrigger: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  vinylDisc: {
    width: 42,
    height: 42,
    borderRadius: radii.full,
    backgroundColor: colors.bg.canvas,
    borderWidth: 1.5,
    borderColor: colors.accent.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  vinylDiscActive: {
    borderColor: colors.status.liveBorder,
  },
  copyCol: {
    flex: 1,
    gap: 2,
  },
  eyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: radii.full,
  },
  statusText: {
    ...typography.micro,
    color: colors.status.live,
    letterSpacing: 0.6,
  },
  rolePill: {
    backgroundColor: colors.bg.subtle,
    borderRadius: radii.full,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  rolePillText: {
    fontSize: 9,
    lineHeight: 12,
    fontWeight: fontWeights.bold,
    color: colors.text.secondary,
  },
  roomTitle: {
    ...typography.label,
    color: colors.text.primary,
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  controlBtn: {
    width: 42,
    height: 42,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  micLiveBtn: {
    backgroundColor: colors.status.liveSubtle,
    borderColor: colors.status.liveBorder,
  },
  micMutedBtn: {
    backgroundColor: colors.status.dangerSubtle,
    borderColor: colors.status.dangerBorder,
  },
  leaveBtn: {
    backgroundColor: colors.status.dangerSubtle,
    borderColor: colors.status.dangerBorder,
  },
  pressedSoft: {
    opacity: motion.pressFeedback.opacity,
  },
  disabledBtn: {
    opacity: 0.55,
  },
  errorText: {
    ...typography.caption,
    color: colors.status.danger,
  },
});
