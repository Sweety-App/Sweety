import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { ArrowUpRight, Globe, Headphones, Mic, Users } from 'lucide-react-native';
import { AudioWaveform } from '@/components/foundation/AudioWaveform';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { getPresetAvatar } from '@/constants/avatars';
import { getPresetRoomCover } from '@/constants/covers';
import { getRoomAvailability, type RoomListItem } from '@/types/api';
import {
  categoryPalette,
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

export interface DiscoverRoomCardProps {
  room: RoomListItem;
  onPress: () => void;
}

/**
 * Social-first Discover stage card displaying cover artwork tint, animated audio waveform,
 * host identity, category, language, live metrics, and stage availability.
 */
export const DiscoverRoomCard = React.memo(function DiscoverRoomCard({
  room,
  onPress,
}: DiscoverRoomCardProps) {
  const palette = categoryPalette[room.category];
  const cover = getPresetRoomCover(room.coverImageId);
  const availability = getRoomAvailability(room);
  const hostAvatar = getPresetAvatar(room.host.avatarId);
  const cardColors = cover?.gradient ?? gradients.studioSurface.colors;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Preview live room ${room.title} hosted by ${room.host.displayName}`}
      style={({ pressed }) => [styles.outer, pressed && styles.pressed]}
    >
      <SoftGradientSurface
        colors={cardColors}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        borderRadius={radii.lg}
        style={[styles.card, cover ? { borderColor: cover.borderColor } : null]}
      >
        <View style={styles.topRow}>
          <View style={styles.metaPills}>
            <View
              style={[
                styles.categoryBadge,
                { backgroundColor: palette.tint, borderColor: palette.border },
              ]}
            >
              <Text style={[styles.categoryText, { color: palette.accent }]}>
                {room.category.toUpperCase()}
              </Text>
            </View>

            {room.language ? (
              <View style={styles.langPill}>
                <Globe size={11} strokeWidth={iconTokens.strokeWidth} color={colors.text.secondary} />
                <Text style={styles.langText}>{room.language}</Text>
              </View>
            ) : null}

            {(room.friendCountInRoom ?? 0) > 0 ? (
              <View style={styles.friendPill}>
                <Users size={11} strokeWidth={2} color={colors.accent.secondary} />
                <Text style={[styles.friendText, tabularNums]}>
                  {room.friendCountInRoom} {room.friendCountInRoom === 1 ? 'friend' : 'friends'}
                </Text>
              </View>
            ) : null}
          </View>

          <View style={styles.liveMeter}>
            <AudioWaveform
              active
              barCount={3}
              height={13}
              barWidth={2.5}
              gap={2}
              activeColor={colors.status.live}
            />
          </View>
        </View>

        <Text numberOfLines={2} style={styles.title}>
          {room.title}
        </Text>

        <View style={styles.bottomRow}>
          <View style={styles.hostRow}>
            <Image source={hostAvatar.image} style={styles.avatar} />
            <View style={styles.hostTextCol}>
              <Text numberOfLines={1} style={styles.hostName}>
                {room.host.displayName}
              </Text>
              <Text numberOfLines={1} style={styles.hostHandle}>
                @{room.host.username}
              </Text>
            </View>
          </View>

          <View style={styles.metricsCol}>
            <View style={styles.statBadges}>
              <View style={styles.statBadge}>
                <Mic size={12} strokeWidth={iconTokens.strokeWidth} color={colors.accent.primaryText} />
                <Text style={[styles.statText, tabularNums]}>
                  {room.speakerCount}/{room.maxSpeakers}
                </Text>
              </View>
              <View style={styles.statBadge}>
                <Headphones size={12} strokeWidth={iconTokens.strokeWidth} color={colors.status.live} />
                <Text style={[styles.statText, tabularNums]}>
                  {room.participantCount}/{room.maxParticipants}
                </Text>
              </View>
            </View>
            <View style={styles.availabilityRow}>
              <Text
                numberOfLines={1}
                style={[
                  styles.availabilityText,
                  availability.isRoomFull && styles.availabilityFull,
                ]}
              >
                {availability.label}
              </Text>
              <ArrowUpRight size={13} strokeWidth={2.2} color={colors.text.secondary} />
            </View>
          </View>
        </View>
      </SoftGradientSurface>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  outer: {
    borderRadius: radii.lg,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
    transform: [{ scale: motion.pressFeedback.scale }],
  },
  card: {
    borderWidth: 1,
    borderColor: colors.border.glass,
    padding: spacing[2],
    gap: spacing.compact,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[1],
  },
  metaPills: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  categoryBadge: {
    borderWidth: 1,
    borderRadius: radii.full,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  categoryText: {
    ...typography.micro,
  },
  langPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: radii.full,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  langText: {
    ...typography.micro,
    color: colors.text.secondary,
  },
  friendPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.accent.secondarySubtle,
    borderWidth: 1,
    borderColor: colors.accent.secondaryBorder,
    borderRadius: radii.full,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  friendText: {
    ...typography.micro,
    color: colors.accent.secondary,
  },
  liveMeter: {
    width: 28,
    height: 24,
    borderRadius: radii.full,
    backgroundColor: 'rgba(11, 7, 21, 0.5)',
    borderWidth: 1,
    borderColor: colors.status.liveBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    ...typography.h3,
    color: colors.text.primary,
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.compact,
    paddingTop: 4,
  },
  hostRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: radii.full,
    borderWidth: 1.5,
    borderColor: colors.border.default,
    backgroundColor: colors.bg.elevated,
  },
  hostTextCol: {
    flex: 1,
  },
  hostName: {
    ...typography.label,
    fontSize: 13,
    color: colors.text.primary,
  },
  hostHandle: {
    ...typography.caption,
    color: colors.text.muted,
  },
  metricsCol: {
    alignItems: 'flex-end',
    gap: 4,
  },
  statBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(11, 7, 21, 0.45)',
    borderRadius: radii.full,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  statText: {
    ...typography.micro,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  availabilityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  availabilityText: {
    ...typography.caption,
    fontSize: 11,
    fontWeight: fontWeights.semibold,
    color: colors.status.live,
  },
  availabilityFull: {
    color: colors.accent.highlight,
  },
});
