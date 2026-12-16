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
    bg: colors.status.liveSubtle,
    border: colors.status.liveBorder,
    text: colors.status.live,
  },
  created: {
    label: 'DRAFT',
    bg: colors.accent.subtle,
    border: colors.accent.border,
    text: colors.accent.primaryText,
  },
  ended: {
    label: 'ENDED',
    bg: colors.bg.subtle,
    border: colors.border.subtle,
    text: colors.text.secondary,
  },
  expired: {
    label: 'EXPIRED',
    bg: colors.status.warningSubtle,
    border: colors.status.warningBorder,
    text: colors.accent.highlight,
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
      colors={gradients.studioSurface.colors}
      start={{ x: 0, y: 0 }}
      end={{ x: 0, y: 1 }}
      style={styles.container}
    >
      <View style={styles.topRow}>
        <Pressable
          onPress={onBack}
          style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel="Minimize voice room"
        >
          <ChevronDown size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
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
                  activeColor={colors.status.live}
                />
              ) : null}
              <Text style={[styles.statusChipText, { color: statusMeta.text }]}>
                {statusMeta.label}
              </Text>
            </View>
            <Text style={styles.categoryLabel}>{category.toUpperCase()}</Text>
            <View style={styles.visibilityChip}>
              {isPublic ? (
                <Globe size={11} color={colors.text.secondary} />
              ) : (
                <Lock size={11} color={colors.accent.highlight} />
              )}
              <Text style={styles.visibilityText}>{isPublic ? 'Public' : 'Private'}</Text>
            </View>
            <View style={styles.capacityChip}>
              <Users size={11} color={colors.text.secondary} />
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
          <Link2 size={18} strokeWidth={iconTokens.strokeWidth} color={colors.accent.primaryText} />
        </Pressable>

        {onOpenMenu ? (
          <Pressable
            onPress={onOpenMenu}
            style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="Open room menu"
          >
            <MoreVertical size={18} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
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
    borderBottomColor: colors.border.glass,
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
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inviteBtn: {
    backgroundColor: colors.accent.subtle,
    borderColor: colors.accent.border,
  },
  titleBlock: {
    flex: 1,
    gap: 3,
  },
  title: {
    ...typography.h3,
    fontSize: 16,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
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
    borderRadius: radii.full,
    borderWidth: 1,
  },
  statusChipText: {
    ...typography.micro,
  },
  categoryLabel: {
    ...typography.micro,
    color: colors.accent.primaryText,
  },
  visibilityChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radii.full,
    backgroundColor: colors.bg.subtle,
  },
  visibilityText: {
    ...typography.micro,
    color: colors.text.secondary,
  },
  capacityChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radii.full,
    backgroundColor: colors.bg.subtle,
  },
  capacityText: {
    ...typography.micro,
    color: colors.text.primary,
  },
  actionBtn: {
    minHeight: 38,
    paddingHorizontal: 13,
    borderRadius: radii.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  leaveBtn: {
    backgroundColor: colors.bg.elevated,
    borderColor: colors.border.default,
  },
  endBtn: {
    backgroundColor: colors.status.dangerSubtle,
    borderColor: colors.status.dangerBorder,
  },
  actionBtnText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  endBtnText: {
    color: colors.status.danger,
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
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.accent.highlightBorder,
  },
  hostMiniAvatar: {
    width: 22,
    height: 22,
    borderRadius: radii.full,
    backgroundColor: colors.bg.canvas,
  },
  hostText: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  hostNameStrong: {
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  modsBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.status.liveSubtle,
    borderWidth: 1,
    borderColor: colors.status.liveBorder,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radii.full,
    maxWidth: '60%',
  },
  modsText: {
    ...typography.micro,
    color: colors.status.live,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
