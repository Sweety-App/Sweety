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
    ? colors.status.live
    : role === 'host'
      ? colors.accent.highlight
      : role === 'moderator'
        ? colors.status.liveBorder
        : hasRaisedHand
          ? colors.accent.primary
          : colors.border.default;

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
                borderRadius: radii.full,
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
              borderRadius: radii.full,
              borderColor: ringBorderColor,
            },
          ]}
        >
          <Image
            source={avatar.image}
            style={{
              width: avatarSize,
              height: avatarSize,
              borderRadius: radii.full,
              backgroundColor: colors.bg.elevated,
            }}
          />
        </View>

        {role === 'host' ? (
          <View style={styles.crownPin}>
            <Crown size={11} strokeWidth={2.2} color={colors.text.inverse} />
          </View>
        ) : role === 'moderator' ? (
          <View style={styles.modPin}>
            <Shield size={10} strokeWidth={2.2} color={colors.text.inverse} />
          </View>
        ) : null}

        {hasRaisedHand && role === 'listener' ? (
          <View style={styles.handBadge}>
            <Hand size={11} strokeWidth={2.1} color={colors.text.primary} />
          </View>
        ) : isActivelySpeaking ? (
          <View style={styles.indicatorFloat}>
            <SpeakerIndicator active muted={false} audioLevel={audioLevel} />
          </View>
        ) : isMuted && role !== 'listener' ? (
          <View style={styles.mutedBadge}>
            <MicOff size={10} strokeWidth={2.2} color={colors.status.danger} />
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
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    gap: 6,
  },
  tileFeaturedHost: {
    backgroundColor: colors.bg.elevated,
    borderColor: colors.accent.highlightBorder,
    paddingVertical: spacing[2],
    paddingHorizontal: spacing[2],
    shadowColor: shadows.glowPurple.shadowColor,
    shadowOffset: shadows.glowPurple.shadowOffset,
    shadowOpacity: 0.28,
    shadowRadius: 12,
    elevation: 5,
  },
  tileModerator: {
    borderColor: colors.status.liveBorder,
    backgroundColor: colors.bg.surfaceAlt,
  },
  tileCompact: {
    paddingVertical: spacing[1],
    backgroundColor: colors.bg.surface,
  },
  tileSpeaking: {
    borderColor: colors.status.live,
    backgroundColor: colors.status.liveSubtle,
  },
  tileRaisedHand: {
    borderColor: colors.accent.border,
    backgroundColor: colors.accent.subtle,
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
    backgroundColor: colors.status.live,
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
    borderRadius: radii.full,
    backgroundColor: colors.accent.highlight,
    borderWidth: 2,
    borderColor: colors.bg.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modPin: {
    position: 'absolute',
    top: -2,
    right: -2,
    width: 19,
    height: 19,
    borderRadius: radii.full,
    backgroundColor: colors.status.live,
    borderWidth: 2,
    borderColor: colors.bg.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  handBadge: {
    position: 'absolute',
    bottom: -2,
    right: -4,
    width: 20,
    height: 20,
    borderRadius: radii.full,
    backgroundColor: colors.accent.primary,
    borderWidth: 1.5,
    borderColor: colors.bg.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mutedBadge: {
    position: 'absolute',
    bottom: -2,
    right: -4,
    width: 20,
    height: 20,
    borderRadius: radii.full,
    backgroundColor: colors.bg.canvas,
    borderWidth: 1.5,
    borderColor: colors.status.dangerBorder,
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
    color: colors.text.primary,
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
    borderRadius: radii.full,
    paddingHorizontal: 8,
    paddingVertical: 1.5,
  },
  rolePillText: {
    ...typography.micro,
  },
  handPill: {
    backgroundColor: colors.accent.subtle,
    borderWidth: 1,
    borderColor: colors.accent.border,
    borderRadius: radii.full,
    paddingHorizontal: 7,
    paddingVertical: 1,
  },
  handCaption: {
    ...typography.micro,
    color: colors.accent.primaryText,
  },
  roleCaption: {
    ...typography.caption,
    fontSize: 11,
    color: colors.text.muted,
    fontWeight: fontWeights.medium,
  },
});
