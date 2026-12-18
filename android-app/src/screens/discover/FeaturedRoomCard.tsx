import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { ArrowRight, Globe, Headphones, Mic, Sparkles, Users } from 'lucide-react-native';
import { AudioWaveform } from '@/components/foundation/AudioWaveform';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { getPresetAvatar } from '@/constants/avatars';
import { getPresetRoomCover } from '@/constants/covers';
import { getRoomAvailability, type RoomListItem } from '@/types/api';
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
  const availability = getRoomAvailability(room);
  const heroColors = cover?.gradient ?? gradients.heroBerry.colors;
  const hostAvatar = getPresetAvatar(room.host.avatarId);

  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <View style={styles.spotlightTitleRow}>
          <Sparkles size={14} strokeWidth={2.1} color={colors.brand.primary} />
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
                activeColor={colors.brand.accent}
              />
              <Text style={styles.liveChipText}>LIVE STAGE</Text>
            </View>

            <View style={styles.categoryBadge}>
              <Text style={styles.categoryText}>{room.category.toUpperCase()}</Text>
            </View>

            {room.language ? (
              <View style={styles.languagePill}>
                <Globe size={11} strokeWidth={iconTokens.strokeWidth} color={colors.stage.textSecondary} />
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
                <Users size={12} strokeWidth={2} color="#FDE68A" />
                <Text style={[styles.friendBadgeText, tabularNums]}>
                  {room.friendCountInRoom} {room.friendCountInRoom === 1 ? 'friend' : 'friends'}
                </Text>
              </View>
            ) : null}
          </View>

          <View style={styles.bottomBar}>
            <View style={styles.metricsWrap}>
              <View style={styles.metricPill}>
                <Headphones size={14} strokeWidth={iconTokens.strokeWidth} color={colors.brand.accent} />
                <Text style={[styles.metricValue, tabularNums]}>
                  {room.participantCount}/{room.maxParticipants}
                </Text>
              </View>
              <View style={styles.metricPill}>
                <Mic size={14} strokeWidth={iconTokens.strokeWidth} color={colors.stage.textPrimary} />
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

            <View style={styles.ctaPill}>
              <Text style={styles.ctaText}>
                {availability.isRoomFull ? 'Preview' : 'Tune In'}
              </Text>
              <ArrowRight size={15} strokeWidth={2.2} color={colors.brand.primary} />
            </View>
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
    color: colors.brand.primary,
  },
  card: {
    borderWidth: 1,
    padding: spacing[2],
    gap: spacing.compact,
    ...shadows.elevated,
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
    backgroundColor: 'rgba(20, 11, 18, 0.45)',
    borderWidth: 1,
    borderColor: 'rgba(232, 106, 74, 0.48)',
    borderRadius: radii.md,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  liveChipText: {
    ...typography.micro,
    color: '#FFF9FB',
  },
  categoryBadge: {
    borderRadius: radii.md,
    borderWidth: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderColor: 'rgba(255, 255, 255, 0.24)',
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  categoryText: {
    ...typography.micro,
    color: colors.stage.textPrimary,
  },
  languagePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: radii.md,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  languageText: {
    ...typography.micro,
    color: colors.stage.textSecondary,
  },
  roomTitle: {
    ...typography.h1,
    color: colors.stage.textPrimary,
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
    borderRadius: radii.md,
    borderWidth: 2,
    borderColor: 'rgba(255, 249, 251, 0.72)',
    backgroundColor: colors.stage.elevated,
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
    color: '#FDE68A',
  },
  hostName: {
    ...typography.label,
    color: colors.stage.textPrimary,
  },
  hostHandle: {
    ...typography.caption,
    color: colors.stage.textSecondary,
  },
  friendBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(245, 158, 11, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(253, 230, 138, 0.42)',
    borderRadius: radii.md,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  friendBadgeText: {
    ...typography.micro,
    color: '#FEF3C7',
  },
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.compact,
    paddingTop: spacing[1],
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.16)',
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
    color: colors.stage.textPrimary,
  },
  availabilityCopy: {
    ...typography.caption,
    color: '#A7F3D0',
    fontWeight: fontWeights.semibold,
  },
  availabilityFull: {
    color: '#FDE68A',
  },
  ctaPill: {
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing[2],
    borderRadius: radii.md,
    backgroundColor: '#FFFFFF',
  },
  ctaText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.brand.primary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
    transform: [{ scale: motion.pressFeedback.scale }],
  },
});
