import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { ArrowRight, Globe, Headphones, Mic, Sparkles, Users } from 'lucide-react-native';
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
  layoutTokens,
  motion,
  radii,
  shadows,
  spacing,
  tabularNums,
  typography,
} from '@/theme';

export interface FeaturedRoomCardProps {
  room: RoomListItem;
  onPress: () => void;
}

/**
 * Hero spotlight live room card rendered for the lead live room returned by the Discover feed.
 * Always sourced strictly from real API data (never synthetic placeholder rooms).
 */
export function FeaturedRoomCard({ room, onPress }: FeaturedRoomCardProps) {
  const cover = getPresetRoomCover(room.coverImageId);
  const palette = categoryPalette[room.category];
  const availability = getRoomAvailability(room);
  const heroColors = cover?.gradient ?? gradients.stageAurora.colors;
  const hostAvatar = getPresetAvatar(room.host.avatarId);

  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <View style={styles.spotlightTitleRow}>
          <Sparkles size={14} strokeWidth={2.1} color={colors.accent.highlight} />
          <Text style={styles.sectionEyebrow}>FEATURED STAGE RIGHT NOW</Text>
        </View>
      </View>

      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`Open featured live room ${room.title} hosted by ${room.host.displayName}`}
        style={({ pressed }) => [pressed && styles.pressed]}
      >
        <SoftGradientSurface
          colors={heroColors}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          borderRadius={radii.xl}
          style={[
            styles.card,
            { borderColor: cover?.borderColor ?? colors.border.glowPrimary },
          ]}
        >
          <View style={styles.topRow}>
            <View style={styles.liveChip}>
              <AudioWaveform
                active
                barCount={4}
                height={14}
                barWidth={2.5}
                gap={2}
                activeColor={colors.status.live}
              />
              <Text style={styles.liveChipText}>LIVE STAGE</Text>
            </View>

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
              <View style={styles.languagePill}>
                <Globe size={11} strokeWidth={iconTokens.strokeWidth} color={colors.text.secondary} />
                <Text style={styles.languageText}>{room.language}</Text>
              </View>
            ) : null}
          </View>

          <Text numberOfLines={2} style={styles.roomTitle}>
            {room.title}
          </Text>

          <View style={styles.hostRow}>
            <View style={styles.hostIdentity}>
              <Image source={hostAvatar.image} style={styles.hostAvatar} />
              <View style={styles.hostCopy}>
                <Text style={styles.hostRoleLabel}>HOST</Text>
                <Text numberOfLines={1} style={styles.hostName}>
                  {room.host.displayName}
                </Text>
                <Text numberOfLines={1} style={styles.hostHandle}>
                  @{room.host.username}
                </Text>
              </View>
            </View>

            {(room.friendCountInRoom ?? 0) > 0 ? (
              <View style={styles.friendBadge}>
                <Users size={12} strokeWidth={2} color={colors.accent.highlight} />
                <Text style={[styles.friendBadgeText, tabularNums]}>
                  {room.friendCountInRoom} {room.friendCountInRoom === 1 ? 'friend' : 'friends'}
                </Text>
              </View>
            ) : null}
          </View>

          <View style={styles.bottomBar}>
            <View style={styles.metricsWrap}>
              <View style={styles.metricPill}>
                <Headphones size={14} strokeWidth={iconTokens.strokeWidth} color={colors.status.live} />
                <Text style={[styles.metricValue, tabularNums]}>
                  {room.participantCount}/{room.maxParticipants}
                </Text>
              </View>
              <View style={styles.metricPill}>
                <Mic size={14} strokeWidth={iconTokens.strokeWidth} color={colors.accent.primaryText} />
                <Text style={[styles.metricValue, tabularNums]}>
                  {room.speakerCount}/{room.maxSpeakers}
                </Text>
              </View>
              <Text
                numberOfLines={1}
                style={[
                  styles.availabilityCopy,
                  availability.isRoomFull && styles.availabilityFull,
                ]}
              >
                {availability.label}
              </Text>
            </View>

            <SoftGradientSurface
              colors={gradients.brandPulse.colors}
              start={gradients.brandPulse.start}
              end={gradients.brandPulse.end}
              borderRadius={radii.full}
              style={styles.ctaPill}
            >
              <Text style={styles.ctaText}>
                {availability.isRoomFull ? 'Preview' : 'Tune In'}
              </Text>
              <ArrowRight size={15} strokeWidth={2.2} color={colors.text.primary} />
            </SoftGradientSurface>
          </View>
        </SoftGradientSurface>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingBottom: spacing.compact,
    gap: spacing[1],
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  spotlightTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sectionEyebrow: {
    ...typography.overline,
    color: colors.accent.highlight,
  },
  card: {
    borderWidth: 1,
    padding: spacing[2],
    gap: spacing.compact,
    shadowColor: shadows.glowPurple.shadowColor,
    shadowOffset: shadows.glowPurple.shadowOffset,
    shadowOpacity: shadows.glowPurple.shadowOpacity,
    shadowRadius: shadows.glowPurple.shadowRadius,
    elevation: shadows.glowPurple.androidElevation,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  liveChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(11, 7, 21, 0.56)',
    borderWidth: 1,
    borderColor: colors.status.liveBorder,
    borderRadius: radii.full,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  liveChipText: {
    ...typography.micro,
    color: colors.status.live,
  },
  categoryBadge: {
    borderRadius: radii.full,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  categoryText: {
    ...typography.micro,
  },
  languagePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: radii.full,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  languageText: {
    ...typography.micro,
    color: colors.text.secondary,
  },
  roomTitle: {
    ...typography.h1,
    color: colors.text.primary,
  },
  hostRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.compact,
  },
  hostIdentity: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  hostAvatar: {
    width: 44,
    height: 44,
    borderRadius: radii.full,
    borderWidth: 2,
    borderColor: colors.accent.highlight,
    backgroundColor: colors.bg.elevated,
  },
  hostCopy: {
    flex: 1,
    gap: 1,
  },
  hostRoleLabel: {
    fontSize: 9,
    lineHeight: 12,
    fontWeight: fontWeights.extrabold,
    letterSpacing: 0.7,
    color: colors.accent.highlight,
  },
  hostName: {
    ...typography.label,
    color: colors.text.primary,
  },
  hostHandle: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  friendBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.accent.highlightSubtle,
    borderWidth: 1,
    borderColor: colors.accent.highlightBorder,
    borderRadius: radii.full,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  friendBadgeText: {
    ...typography.micro,
    color: colors.accent.highlight,
  },
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.compact,
    paddingTop: spacing[1],
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.12)',
  },
  metricsWrap: {
    flex: 1,
    gap: 4,
  },
  metricPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  metricValue: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  availabilityCopy: {
    ...typography.caption,
    color: colors.status.live,
    fontWeight: fontWeights.semibold,
  },
  availabilityFull: {
    color: colors.accent.highlight,
  },
  ctaPill: {
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing[2],
    borderRadius: radii.full,
  },
  ctaText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
    transform: [{ scale: motion.pressFeedback.scale }],
  },
});
