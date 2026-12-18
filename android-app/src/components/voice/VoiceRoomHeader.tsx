import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronDown, Globe, Link2, Lock, MoreVertical, Shield, Users } from 'lucide-react-native';
import { AudioWaveform } from '@/components/foundation/AudioWaveform';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { getPresetAvatar } from '@/constants/avatars';
import {
  colors,
  fontWeights,
  gradients,
  iconTokens,
  motion,
  radii,
  spacing,
  tabularNums,
  typography,
} from '@/theme';
import type { RoomRole, RoomStatus, UserSummary } from '@/types/api';
import type {
  VoiceAudioOutputRoute,
  VoiceConnectionState,
  VoiceNetworkQuality,
} from '@/services/voice/voice.types';
import { ConnectionStatus } from './ConnectionStatus';

export interface VoiceRoomHeaderProps {
  title: string;
  category: string;
  isPublic: boolean;
  roomStatus?: RoomStatus;
  participantCount: number;
  maxParticipants: number;
  isHost: boolean;
  host?: UserSummary & { isOnline?: boolean };
  moderators?: Array<{ userId?: string; displayName: string; username: string; role?: RoomRole }>;
  connectionState: VoiceConnectionState;
  networkQuality?: VoiceNetworkQuality;
  audioOutput?: VoiceAudioOutputRoute;
  onBack: () => void;
  onInvite: () => void;
  onOpenMenu?: () => void;
  onPressHost?: () => void;
  onEndOrLeave: () => void;
  onCycleAudioOutput?: () => void;
  onRetryConnect?: () => void;
}

const ROOM_STATUS_BADGE: Record<RoomStatus, { label: string; bg: string; border: string; text: string }> = {
  live: {
    label: 'LIVE',
    bg: 'rgba(232, 106, 74, 0.16)',
    border: 'rgba(232, 106, 74, 0.42)',
    text: '#E86A4A',
  },
  created: {
    label: 'DRAFT',
    bg: 'rgba(184, 13, 72, 0.22)',
    border: 'rgba(217, 56, 90, 0.44)',
    text: '#FDE68A',
  },
  ended: {
    label: 'ENDED',
    bg: colors.stage.chip,
    border: colors.stage.border,
    text: colors.stage.textSecondary,
  },
  expired: {
    label: 'EXPIRED',
    bg: 'rgba(245, 158, 11, 0.16)',
    border: 'rgba(245, 158, 11, 0.36)',
    text: '#FCD34D',
  },
};

export const VoiceRoomHeader = React.memo(function VoiceRoomHeader({
  title,
  category,
  isPublic,
  roomStatus = 'live',
  participantCount,
  maxParticipants,
  isHost,
  host,
  moderators = [],
  connectionState,
  networkQuality,
  audioOutput,
  onBack,
  onInvite,
  onOpenMenu,
  onPressHost,
  onEndOrLeave,
  onCycleAudioOutput,
  onRetryConnect,
}: VoiceRoomHeaderProps) {
  const statusMeta = ROOM_STATUS_BADGE[roomStatus] ?? ROOM_STATUS_BADGE.live;
  const hostAvatar = host ? getPresetAvatar(host.avatarId) : null;

  return (
    <SoftGradientSurface
      colors={gradients.stagePlum.colors}
      start={gradients.stagePlum.start}
      end={gradients.stagePlum.end}
      style={styles.container}
    >
      <View style={styles.topRow}>
        <Pressable
          onPress={onBack}
          style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel="Minimize voice room"
        >
          <ChevronDown size={20} strokeWidth={iconTokens.strokeWidth} color={colors.stage.textPrimary} />
        </Pressable>

        <View style={styles.titleBlock}>
          <Text numberOfLines={1} style={styles.title}>
            {title}
          </Text>
          <View style={styles.metaRow}>
            <View
              style={[
                styles.statusChip,
                { backgroundColor: statusMeta.bg, borderColor: statusMeta.border },
              ]}
            >
              {roomStatus === 'live' ? (
                <AudioWaveform
                  active
                  barCount={3}
                  height={10}
                  barWidth={2}
                  gap={1.5}
                  activeColor={colors.brand.accent}
                />
              ) : null}
              <Text style={[styles.statusChipText, { color: statusMeta.text }]}>
                {statusMeta.label}
              </Text>
            </View>
            <Text style={styles.categoryLabel}>{category.toUpperCase()}</Text>
            <View style={styles.visibilityChip}>
              {isPublic ? (
                <Globe size={11} color={colors.stage.textSecondary} />
              ) : (
                <Lock size={11} color="#FDE68A" />
              )}
              <Text style={styles.visibilityText}>{isPublic ? 'Public' : 'Private'}</Text>
            </View>
            <View style={styles.capacityChip}>
              <Users size={11} color={colors.stage.textSecondary} />
              <Text style={[styles.capacityText, tabularNums]}>
                {participantCount}/{maxParticipants}
              </Text>
            </View>
          </View>
        </View>

        <Pressable
          onPress={onInvite}
          style={({ pressed }) => [styles.iconBtn, styles.inviteBtn, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel="Share room invite"
        >
          <Link2 size={18} strokeWidth={iconTokens.strokeWidth} color="#FFF9FB" />
        </Pressable>

        {onOpenMenu ? (
          <Pressable
            onPress={onOpenMenu}
            style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="Open room menu"
          >
            <MoreVertical size={18} strokeWidth={iconTokens.strokeWidth} color={colors.stage.textPrimary} />
          </Pressable>
        ) : null}

        <Pressable
          onPress={onEndOrLeave}
          style={({ pressed }) => [
            styles.actionBtn,
            isHost ? styles.endBtn : styles.leaveBtn,
            pressed && styles.pressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel={isHost ? 'End voice room' : 'Leave voice room'}
        >
          <Text style={[styles.actionBtnText, isHost && styles.endBtnText]}>
            {isHost ? 'End' : 'Leave'}
          </Text>
        </Pressable>
      </View>

      {host && hostAvatar ? (
        <View style={styles.identityRow}>
          <Pressable
            onPress={onPressHost}
            disabled={!onPressHost}
            style={({ pressed }) => [styles.hostBadge, pressed && onPressHost && styles.pressed]}
            accessibilityRole={onPressHost ? 'button' : undefined}
            accessibilityLabel={`Hosted by ${host.displayName}`}
          >
            <Image source={hostAvatar.image} style={styles.hostMiniAvatar} />
            <Text numberOfLines={1} style={styles.hostText}>
              Host: <Text style={styles.hostNameStrong}>{host.displayName}</Text>
            </Text>
          </Pressable>

          {moderators.length > 0 ? (
            <View style={styles.modsBadge}>
              <Shield size={11} strokeWidth={2} color={colors.status.live} />
              <Text numberOfLines={1} style={styles.modsText}>
                Mods:{' '}
                {moderators
                  .slice(0, 2)
                  .map((m) => `@${m.username || m.displayName}`)
                  .join(', ')}
                {moderators.length > 2 ? ` +${moderators.length - 2}` : ''}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}

      <ConnectionStatus
        state={connectionState}
        networkQuality={networkQuality}
        audioOutput={audioOutput}
        onCycleAudioOutput={onCycleAudioOutput}
        onRetryConnect={onRetryConnect}
      />
    </SoftGradientSurface>
  );
});

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: spacing[2],
    paddingTop: spacing[1],
    paddingBottom: spacing.compact,
    borderBottomWidth: 1,
    borderBottomColor: colors.stage.border,
    gap: 8,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: radii.md,
    backgroundColor: colors.stage.chip,
    borderWidth: 1,
    borderColor: colors.stage.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inviteBtn: {
    backgroundColor: 'rgba(184, 13, 72, 0.25)',
    borderColor: 'rgba(217, 56, 90, 0.48)',
  },
  titleBlock: {
    flex: 1,
    gap: 3,
  },
  title: {
    ...typography.h3,
    fontSize: 16,
    fontWeight: fontWeights.bold,
    color: colors.stage.textPrimary,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 5,
  },
  statusChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.md,
    borderWidth: 1,
  },
  statusChipText: {
    ...typography.micro,
  },
  categoryLabel: {
    ...typography.micro,
    color: colors.brand.accent,
  },
  visibilityChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radii.md,
    backgroundColor: colors.stage.chip,
  },
  visibilityText: {
    ...typography.micro,
    color: colors.stage.textSecondary,
  },
  capacityChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radii.md,
    backgroundColor: colors.stage.chip,
  },
  capacityText: {
    ...typography.micro,
    color: colors.stage.textPrimary,
  },
  actionBtn: {
    minHeight: 38,
    paddingHorizontal: 13,
    borderRadius: radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  leaveBtn: {
    backgroundColor: colors.stage.chip,
    borderColor: colors.stage.border,
  },
  endBtn: {
    backgroundColor: 'rgba(185, 28, 28, 0.24)',
    borderColor: 'rgba(248, 113, 113, 0.42)',
  },
  actionBtnText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.stage.textPrimary,
  },
  endBtnText: {
    color: '#FCA5A5',
  },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  hostBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingRight: 8,
    paddingLeft: 4,
    paddingVertical: 3,
    borderRadius: radii.md,
    backgroundColor: colors.stage.elevated,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.42)',
  },
  hostMiniAvatar: {
    width: 22,
    height: 22,
    borderRadius: radii.md,
    backgroundColor: colors.stage.chip,
  },
  hostText: {
    ...typography.caption,
    color: colors.stage.textSecondary,
  },
  hostNameStrong: {
    fontWeight: fontWeights.bold,
    color: colors.stage.textPrimary,
  },
  modsBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(232, 106, 74, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(232, 106, 74, 0.40)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radii.md,
    maxWidth: '60%',
  },
  modsText: {
    ...typography.micro,
    color: colors.brand.accent,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
