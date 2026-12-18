import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { ArrowUpRight, Globe, Headphones, Mic, Users } from 'lucide-react-native';
import { AudioWaveform } from '@/components/foundation/AudioWaveform';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { getPresetAvatar } from '@/constants/avatars';
import { getPresetRoomCover } from '@/constants/covers';
import { getRoomAvailability, type RoomListItem } from '@/types/api';
import {
  brandColors,
  categoryPalette,
  colors,
  fontWeights,
  iconTokens,
  motion,
  radii,
  shadows,
  spacing,
  tabularNums,
  typography,
} from '@/theme';

export interface DiscoverRoomCardProps {
  room: RoomListItem;
  onPress: () => void;
}

/**
 * Light-mode Tweo Discover room card with crisp white container, optional cover banner,
 * live audio indicator, host identity, metrics, and seat availability.
 */
export const DiscoverRoomCard = React.memo(function DiscoverRoomCard({
  room,
  onPress,
}: DiscoverRoomCardProps) {
  const palette = categoryPalette[room.category];
  const cover = getPresetRoomCover(room.coverImageId);
  const availability = getRoomAvailability(room);
  const hostAvatar = getPresetAvatar(room.host.avatarId);

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Preview live room ${room.title} hosted by ${room.host.displayName}`}
      style={({ pressed }) => [styles.outer, pressed && styles.pressed]}
    >
      <View style={styles.card}>
        {cover ? (
          <SoftGradientSurface
            colors={cover.gradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            borderRadius={radii.sm}
            style={styles.coverStrip}
          >
            <View style={styles.coverLeft}>
              <View style={styles.coverLivePill}>
                <AudioWaveform
                  active
                  barCount={3}
                  height={11}
                  barWidth={2.5}
                  gap={2}
                  activeColor={brandColors.accent}
                />
                <Text style={styles.coverLiveText}>LIVE</Text>
              </View>
              <Text style={styles.coverCatText}>{room.category.toUpperCase()}</Text>
            </View>
            {room.language ? <Text style={styles.coverLangText}>{room.language}</Text> : null}
          </SoftGradientSurface>
        ) : (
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
                  <Globe size={11} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
                  <Text style={styles.langText}>{room.language}</Text>
                </View>
              ) : null}

              {(room.friendCountInRoom ?? 0) > 0 ? (
                <View style={styles.friendPill}>
                  <Users size={11} strokeWidth={2} color={brandColors.secondaryText} />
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
        )}

        <Text numberOfLines={2} style={styles.title}>
          {room.title}
        </Text>

        {cover && (room.friendCountInRoom ?? 0) > 0 ? (
          <View style={[styles.friendPill, styles.friendPillInline]}>
            <Users size={11} strokeWidth={2} color={brandColors.secondaryText} />
            <Text style={[styles.friendText, tabularNums]}>
              {room.friendCountInRoom} {room.friendCountInRoom === 1 ? 'friend' : 'friends'} inside
            </Text>
          </View>
        ) : null}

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
                <Mic size={12} strokeWidth={iconTokens.strokeWidth} color={brandColors.primary} />
                <Text style={[styles.statText, tabularNums]}>
                  {room.speakerCount}/{room.maxSpeakers}
                </Text>
              </View>
              <View style={styles.statBadge}>
                <Headphones size={12} strokeWidth={iconTokens.strokeWidth} color={brandColors.accent} />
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
              <ArrowUpRight size={13} strokeWidth={2.2} color={colors.text.muted} />
            </View>
          </View>
        </View>
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  outer: {
    borderRadius: radii.md,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
    transform: [{ scale: motion.pressFeedback.scale }],
  },
  card: {
    backgroundColor: colors.bg.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: spacing[2],
    gap: spacing.compact,
    ...shadows.card,
  },
  coverStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.compact,
    paddingVertical: 7,
  },
  coverLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  coverLivePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(20, 11, 18, 0.56)',
    borderRadius: radii.md,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  coverLiveText: {
    ...typography.micro,
    color: '#FFF9FB',
  },
  coverCatText: {
    ...typography.micro,
    color: '#FFF9FB',
  },
  coverLangText: {
    ...typography.micro,
    color: 'rgba(255, 249, 251, 0.85)',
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
    borderRadius: radii.md,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  categoryText: {
    ...typography.micro,
  },
  langPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.bg.subtle,
    borderRadius: radii.md,
    paddingHorizontal: 8,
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
    backgroundColor: brandColors.secondaryBg,
    borderWidth: 1,
    borderColor: brandColors.secondaryBorder,
    borderRadius: radii.md,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  friendPillInline: {
    alignSelf: 'flex-start',
  },
  friendText: {
    ...typography.micro,
    color: brandColors.secondaryText,
  },
  liveMeter: {
    width: 30,
    height: 24,
    borderRadius: radii.md,
    backgroundColor: colors.status.liveSubtle,
    borderWidth: 1,
    borderColor: colors.status.liveBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    ...typography.h3,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.compact,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: colors.border.subtle,
  },
  hostRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: colors.border.subtle,
    backgroundColor: colors.bg.subtle,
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
    backgroundColor: colors.bg.subtle,
    borderRadius: radii.md,
    paddingHorizontal: 8,
    paddingVertical: 3,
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
    color: brandColors.primary,
  },
  availabilityFull: {
    color: colors.status.danger,
  },
});
