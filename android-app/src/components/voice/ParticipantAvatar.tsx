import React, { useEffect, useRef } from 'react';
import { Animated, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Crown, Hand, MicOff, Shield } from 'lucide-react-native';
import { getPresetAvatar } from '@/constants/avatars';
import {
  colors,
  fontWeights,
  motion,
  radii,
  shadows,
  spacing,
  typography,
} from '@/theme';
import type { AvatarId, RoomRole } from '@/types/api';
import { SpeakerIndicator } from './SpeakerIndicator';

export interface ParticipantAvatarProps {
  displayName: string;
  avatarId: AvatarId;
  role: RoomRole;
  isMuted: boolean;
  isSpeaking: boolean;
  hasRaisedHand?: boolean;
  audioLevel?: number;
  isLocal?: boolean;
  compact?: boolean;
  featuredHost?: boolean;
  onPress?: () => void;
}

function getRoleMeta(role: RoomRole): {
  label: string;
  bg: string;
  border: string;
  fg: string;
} {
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

/**
 * Custom Midnight Studio stage/audience participant tile with role-distinct halos,
 * animated active-speaker ring pulse, mute pill, and raised-hand aura.
 */
export const ParticipantAvatar = React.memo(function ParticipantAvatar({
  displayName,
  avatarId,
  role,
  isMuted,
  isSpeaking,
  hasRaisedHand = false,
  audioLevel = 0,
  isLocal = false,
  compact = false,
  featuredHost = false,
  onPress,
}: ParticipantAvatarProps) {
  const isActivelySpeaking = isSpeaking && !isMuted;
  const pulseAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!isActivelySpeaking) {
      pulseAnim.setValue(0);
      return;
    }

    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: motion.durations.pulseHalo * 0.5,
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 0,
          duration: motion.durations.pulseHalo * 0.5,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [isActivelySpeaking, pulseAnim]);

  const avatar = getPresetAvatar(avatarId);
  const avatarSize = featuredHost ? 78 : compact ? 48 : 58;
  const roleMeta = getRoleMeta(role);

  const ringBorderColor = isActivelySpeaking
    ? colors.brand.accent
    : role === 'host'
      ? colors.status.coins
      : role === 'moderator'
        ? 'rgba(232, 106, 74, 0.50)'
        : hasRaisedHand
          ? colors.brand.primary
          : colors.stage.border;

  const haloScale = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.13],
  });
  const haloOpacity = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.55, 0.1],
  });

  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => [
        styles.tile,
        featuredHost && styles.tileFeaturedHost,
        role === 'moderator' && !featuredHost && styles.tileModerator,
        compact && styles.tileCompact,
        isActivelySpeaking && styles.tileSpeaking,
        hasRaisedHand && role === 'listener' && styles.tileRaisedHand,
        pressed && onPress && styles.tilePressed,
      ]}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${displayName}${isLocal ? ' (You)' : ''}, ${role}${isMuted ? ', muted' : ''}${hasRaisedHand ? ', raised hand' : ''}`}
    >
      <View style={styles.avatarAnchor}>
        {isActivelySpeaking ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.pulseHalo,
              {
                width: avatarSize + 8,
                height: avatarSize + 8,
                borderRadius: radii.md,
                transform: [{ scale: haloScale }],
                opacity: haloOpacity,
              },
            ]}
          />
        ) : null}

        <View
          style={[
            styles.avatarFrame,
            {
              width: avatarSize + 4,
              height: avatarSize + 4,
              borderRadius: radii.md,
              borderColor: ringBorderColor,
            },
          ]}
        >
          <Image
            source={avatar.image}
            style={{
              width: avatarSize,
              height: avatarSize,
              borderRadius: avatarSize / 2,
              backgroundColor: colors.stage.chip,
            }}
          />
        </View>

        {role === 'host' ? (
          <View style={styles.crownPin}>
            <Crown size={11} strokeWidth={2.2} color={colors.brand.onPrimary} />
          </View>
        ) : role === 'moderator' ? (
          <View style={styles.modPin}>
            <Shield size={10} strokeWidth={2.2} color={colors.brand.onPrimary} />
          </View>
        ) : null}

        {hasRaisedHand && role === 'listener' ? (
          <View style={styles.handBadge}>
            <Hand size={11} strokeWidth={2.1} color={colors.brand.onPrimary} />
          </View>
        ) : isActivelySpeaking ? (
          <View style={styles.indicatorFloat}>
            <SpeakerIndicator active muted={false} audioLevel={audioLevel} />
          </View>
        ) : isMuted && role !== 'listener' ? (
          <View style={styles.mutedBadge}>
            <MicOff size={10} strokeWidth={2.2} color="#FCA5A5" />
          </View>
        ) : null}
      </View>

      <Text numberOfLines={1} style={[styles.name, featuredHost && styles.hostNameText]}>
        {isLocal ? `${displayName} (You)` : displayName}
      </Text>

      <View style={styles.metaRow}>
        {role === 'host' || role === 'moderator' || featuredHost ? (
          <View
            style={[
              styles.rolePill,
              { backgroundColor: roleMeta.bg, borderColor: roleMeta.border },
            ]}
          >
            <Text style={[styles.rolePillText, { color: roleMeta.fg }]}>{roleMeta.label}</Text>
          </View>
        ) : hasRaisedHand ? (
          <View style={styles.handPill}>
            <Text style={styles.handCaption}>Raised Hand</Text>
          </View>
        ) : (
          <Text style={styles.roleCaption}>{role === 'speaker' ? 'Speaker' : 'Listener'}</Text>
        )}
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  tile: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: spacing.compact,
    paddingHorizontal: spacing[1],
    borderRadius: radii.lg,
    backgroundColor: colors.stage.elevated,
    borderWidth: 1,
    borderColor: colors.stage.border,
    gap: 6,
  },
  tileFeaturedHost: {
    backgroundColor: '#2A1424',
    borderColor: 'rgba(184, 13, 72, 0.45)',
    paddingVertical: spacing[2],
    paddingHorizontal: spacing[2],
    shadowColor: shadows.glowBerry.shadowColor,
    shadowOffset: shadows.glowBerry.shadowOffset,
    shadowOpacity: 0.28,
    shadowRadius: 12,
    elevation: 5,
  },
  tileModerator: {
    borderColor: 'rgba(232, 106, 74, 0.42)',
    backgroundColor: '#261421',
  },
  tileCompact: {
    paddingVertical: spacing[1],
    backgroundColor: colors.stage.elevated,
  },
  tileSpeaking: {
    borderColor: colors.brand.accent,
    backgroundColor: 'rgba(232, 106, 74, 0.14)',
  },
  tileRaisedHand: {
    borderColor: 'rgba(217, 56, 90, 0.48)',
    backgroundColor: 'rgba(184, 13, 72, 0.20)',
  },
  tilePressed: {
    opacity: motion.pressFeedback.opacity,
    transform: [{ scale: motion.pressFeedback.scale }],
  },
  avatarAnchor: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pulseHalo: {
    position: 'absolute',
    backgroundColor: colors.brand.accent,
  },
  avatarFrame: {
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  crownPin: {
    position: 'absolute',
    top: -3,
    right: -3,
    width: 21,
    height: 21,
    borderRadius: radii.md,
    backgroundColor: colors.status.coins,
    borderWidth: 2,
    borderColor: colors.stage.elevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modPin: {
    position: 'absolute',
    top: -2,
    right: -2,
    width: 19,
    height: 19,
    borderRadius: radii.md,
    backgroundColor: colors.brand.accent,
    borderWidth: 2,
    borderColor: colors.stage.elevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  handBadge: {
    position: 'absolute',
    bottom: -2,
    right: -4,
    width: 20,
    height: 20,
    borderRadius: radii.md,
    backgroundColor: colors.brand.primary,
    borderWidth: 1.5,
    borderColor: colors.stage.elevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mutedBadge: {
    position: 'absolute',
    bottom: -2,
    right: -4,
    width: 20,
    height: 20,
    borderRadius: radii.md,
    backgroundColor: colors.stage.background,
    borderWidth: 1.5,
    borderColor: 'rgba(248, 113, 113, 0.48)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  indicatorFloat: {
    position: 'absolute',
    bottom: -5,
    right: -8,
  },
  name: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.stage.textPrimary,
    maxWidth: '96%',
  },
  hostNameText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
  },
  metaRow: {
    minHeight: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rolePill: {
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: 8,
    paddingVertical: 1.5,
  },
  rolePillText: {
    ...typography.micro,
  },
  handPill: {
    backgroundColor: 'rgba(184, 13, 72, 0.22)',
    borderWidth: 1,
    borderColor: 'rgba(217, 56, 90, 0.46)',
    borderRadius: radii.md,
    paddingHorizontal: 7,
    paddingVertical: 1,
  },
  handCaption: {
    ...typography.micro,
    color: '#FDE68A',
  },
  roleCaption: {
    ...typography.caption,
    fontSize: 11,
    color: colors.stage.textMuted,
    fontWeight: fontWeights.medium,
  },
});
