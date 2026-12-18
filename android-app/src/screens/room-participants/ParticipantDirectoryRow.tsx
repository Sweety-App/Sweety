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
        bg: 'rgba(245, 158, 11, 0.16)',
        border: 'rgba(245, 158, 11, 0.40)',
        fg: '#FCD34D',
      };
    case 'moderator':
      return {
        label: 'MOD',
        bg: 'rgba(232, 106, 74, 0.16)',
        border: 'rgba(232, 106, 74, 0.42)',
        fg: '#E86A4A',
      };
    case 'speaker':
      return {
        label: 'SPEAKER',
        bg: 'rgba(184, 13, 72, 0.20)',
        border: 'rgba(217, 56, 90, 0.42)',
        fg: '#F9A8D4',
      };
    case 'listener':
    default:
      return {
        label: 'LISTENER',
        bg: colors.stage.chip,
        border: colors.stage.border,
        fg: colors.stage.textSecondary,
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
            <Crown size={10} strokeWidth={2.3} color={colors.brand.onPrimary} />
          </View>
        ) : item.role === 'moderator' ? (
          <View style={styles.shieldBadge}>
            <Shield size={10} strokeWidth={2.2} color={colors.brand.onPrimary} />
          </View>
        ) : null}

        {isMutedPin(item) ? (
          <View style={styles.mutePin}>
            <MicOff size={10} strokeWidth={2.2} color="#FCA5A5" />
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
            <Hand size={11} strokeWidth={2.1} color="#FDE68A" />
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

        <ChevronRight size={15} strokeWidth={iconTokens.strokeWidth} color={colors.stage.textMuted} />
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
    backgroundColor: colors.stage.elevated,
    borderWidth: 1,
    borderColor: colors.stage.border,
    borderRadius: radii.lg,
    paddingHorizontal: spacing.compact,
    paddingVertical: 10,
  },
  hostRow: {
    backgroundColor: '#2A1424',
    borderColor: 'rgba(245, 158, 11, 0.42)',
  },
  modRow: {
    backgroundColor: '#261421',
    borderColor: 'rgba(232, 106, 74, 0.42)',
  },
  speakingRow: {
    borderColor: colors.brand.accent,
  },
  avatarAnchor: {
    position: 'relative',
  },
  avatar: {
    width: 46,
    height: 46,
    borderRadius: radii.md,
    borderWidth: 2,
    borderColor: colors.stage.border,
    backgroundColor: colors.stage.chip,
  },
  crownBadge: {
    position: 'absolute',
    top: -3,
    right: -3,
    width: 19,
    height: 19,
    borderRadius: radii.md,
    backgroundColor: colors.status.coins,
    borderWidth: 2,
    borderColor: colors.stage.elevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shieldBadge: {
    position: 'absolute',
    top: -2,
    right: -2,
    width: 18,
    height: 18,
    borderRadius: radii.md,
    backgroundColor: colors.brand.accent,
    borderWidth: 2,
    borderColor: colors.stage.elevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mutePin: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    width: 18,
    height: 18,
    borderRadius: radii.md,
    backgroundColor: colors.stage.background,
    borderWidth: 1.5,
    borderColor: 'rgba(248, 113, 113, 0.48)',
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
    color: colors.stage.textPrimary,
    flexShrink: 1,
  },
  handle: {
    ...typography.caption,
    color: colors.stage.textSecondary,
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
    borderRadius: radii.md,
    backgroundColor: 'rgba(184, 13, 72, 0.22)',
    borderWidth: 1,
    borderColor: 'rgba(217, 56, 90, 0.44)',
  },
  handBadgeText: {
    ...typography.micro,
    color: '#FDE68A',
  },
  rolePill: {
    borderWidth: 1,
    borderRadius: radii.md,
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
