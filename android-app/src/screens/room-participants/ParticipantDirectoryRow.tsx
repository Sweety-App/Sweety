import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronRight, Crown, Hand, MicOff, Shield } from 'lucide-react-native';
import { AudioWaveform } from '@/components/foundation/AudioWaveform';
import { getPresetAvatar } from '@/constants/avatars';
import {
  colors,
  iconTokens,
  motion,
  radii,
  spacing,
  typography,
} from '@/theme';
import type { RoomParticipant, RoomRole } from '@/types/api';

function getRoleStyle(role: RoomRole): { label: string; bg: string; border: string; fg: string } {
  switch (role) {
    case 'host':
      return {
        label: 'HOST',
        bg: colors.accent.highlightSubtle,
        border: colors.accent.highlightBorder,
        fg: colors.accent.highlight,
      };
    case 'moderator':
      return {
        label: 'MOD',
        bg: colors.status.liveSubtle,
        border: colors.status.liveBorder,
        fg: colors.status.live,
      };
    case 'speaker':
      return {
        label: 'SPEAKER',
        bg: colors.accent.subtle,
        border: colors.accent.border,
        fg: colors.accent.primaryText,
      };
    case 'listener':
    default:
      return {
        label: 'LISTENER',
        bg: colors.bg.subtle,
        border: colors.border.subtle,
        fg: colors.text.secondary,
      };
  }
}

export const ParticipantDirectoryRow = React.memo(function ParticipantDirectoryRow({
  item,
  isSelf,
  onPress,
}: {
  item: RoomParticipant;
  isSelf: boolean;
  onPress: () => void;
}) {
  const roleStyle = getRoleStyle(item.role);
  const avatar = getPresetAvatar(item.avatarId);
  const isSpeakingLive = item.isSpeaking && !item.isMuted;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Inspect participant ${item.displayName}, ${item.role}`}
      style={({ pressed }) => [
        styles.row,
        item.role === 'host' && styles.hostRow,
        item.role === 'moderator' && styles.modRow,
        isSpeakingLive && styles.speakingRow,
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.avatarAnchor}>
        <Image
          source={avatar.image}
          style={[
            styles.avatar,
            item.role === 'host' && { borderColor: colors.accent.highlight },
            item.role === 'moderator' && { borderColor: colors.status.liveBorder },
            isSpeakingLive && { borderColor: colors.status.live },
          ]}
        />
        {item.role === 'host' ? (
          <View style={styles.crownBadge}>
            <Crown size={10} strokeWidth={2.3} color={colors.text.inverse} />
          </View>
        ) : item.role === 'moderator' ? (
          <View style={styles.shieldBadge}>
            <Shield size={10} strokeWidth={2.2} color={colors.text.inverse} />
          </View>
        ) : null}

        {isMutedPin(item) ? (
          <View style={styles.mutePin}>
            <MicOff size={10} strokeWidth={2.2} color={colors.status.danger} />
          </View>
        ) : null}
      </View>

      <View style={styles.copyCol}>
        <View style={styles.nameLine}>
          <Text numberOfLines={1} style={styles.name}>
            {item.displayName}
            {isSelf ? ' (You)' : ''}
          </Text>
          {isSpeakingLive ? (
            <AudioWaveform
              active
              barCount={3}
              height={11}
              barWidth={2}
              gap={1.5}
              activeColor={colors.status.live}
            />
          ) : null}
        </View>
        <Text numberOfLines={1} style={styles.handle}>
          @{item.username}
        </Text>
      </View>

      <View style={styles.rightCluster}>
        {item.hasPendingSpeakerRequest && item.role === 'listener' ? (
          <View style={styles.handBadge}>
            <Hand size={11} strokeWidth={2.1} color={colors.accent.primaryText} />
            <Text style={styles.handBadgeText}>Hand</Text>
          </View>
        ) : null}

        <View
          style={[
            styles.rolePill,
            { backgroundColor: roleStyle.bg, borderColor: roleStyle.border },
          ]}
        >
          <Text style={[styles.roleText, { color: roleStyle.fg }]}>{roleStyle.label}</Text>
        </View>

        <ChevronRight size={15} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
      </View>
    </Pressable>
  );
});

function isMutedPin(item: RoomParticipant) {
  return item.role !== 'listener' && item.isMuted;
}

const styles = StyleSheet.create({
  row: {
    minHeight: 68,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.lg,
    paddingHorizontal: spacing.compact,
    paddingVertical: 10,
  },
  hostRow: {
    backgroundColor: colors.bg.elevated,
    borderColor: colors.accent.highlightBorder,
  },
  modRow: {
    backgroundColor: colors.bg.surfaceAlt,
    borderColor: colors.status.liveBorder,
  },
  speakingRow: {
    borderColor: colors.status.live,
  },
  avatarAnchor: {
    position: 'relative',
  },
  avatar: {
    width: 46,
    height: 46,
    borderRadius: radii.full,
    borderWidth: 2,
    borderColor: colors.border.default,
    backgroundColor: colors.bg.elevated,
  },
  crownBadge: {
    position: 'absolute',
    top: -3,
    right: -3,
    width: 19,
    height: 19,
    borderRadius: radii.full,
    backgroundColor: colors.accent.highlight,
    borderWidth: 2,
    borderColor: colors.bg.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shieldBadge: {
    position: 'absolute',
    top: -2,
    right: -2,
    width: 18,
    height: 18,
    borderRadius: radii.full,
    backgroundColor: colors.status.live,
    borderWidth: 2,
    borderColor: colors.bg.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mutePin: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    width: 18,
    height: 18,
    borderRadius: radii.full,
    backgroundColor: colors.bg.canvas,
    borderWidth: 1.5,
    borderColor: colors.status.dangerBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copyCol: {
    flex: 1,
    gap: 2,
  },
  nameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  name: {
    ...typography.label,
    color: colors.text.primary,
    flexShrink: 1,
  },
  handle: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  rightCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  handBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radii.full,
    backgroundColor: colors.accent.subtle,
    borderWidth: 1,
    borderColor: colors.accent.border,
  },
  handBadgeText: {
    ...typography.micro,
    color: colors.accent.primaryText,
  },
  rolePill: {
    borderWidth: 1,
    borderRadius: radii.full,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  roleText: {
    ...typography.micro,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
