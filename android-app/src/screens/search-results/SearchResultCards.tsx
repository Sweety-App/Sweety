import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronRight, Globe, Headphones, Mic } from 'lucide-react-native';
import { AudioWaveform } from '@/components/foundation/AudioWaveform';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { getPresetAvatar } from '@/constants/avatars';
import { getPresetRoomCover } from '@/constants/covers';
import { getRoomAvailability, type RoomListItem, type UserSummary } from '@/types/api';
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

export const SearchRoomCard = React.memo(function SearchRoomCard({
  room,
  onPress,
}: {
  room: RoomListItem;
  onPress: () => void;
}) {
  const palette = categoryPalette[room.category];
  const cover = getPresetRoomCover(room.coverImageId);
  const availability = getRoomAvailability(room);
  const hostAvatar = getPresetAvatar(room.host.avatarId);

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Open live room ${room.title}`}
      style={({ pressed }) => [pressed && styles.pressed]}
    >
      <SoftGradientSurface
        colors={cover?.gradient ?? gradients.studioSurface.colors}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        borderRadius={radii.lg}
        style={[styles.roomCard, cover ? { borderColor: cover.borderColor } : null]}
      >
        <View style={styles.topRow}>
          <View
            style={[
              styles.catPill,
              { backgroundColor: palette.tint, borderColor: palette.border },
            ]}
          >
            <Text style={[styles.catText, { color: palette.accent }]}>
              {room.category.toUpperCase()}
            </Text>
          </View>
          {room.language ? (
            <View style={styles.langPill}>
              <Globe size={11} strokeWidth={iconTokens.strokeWidth} color={colors.text.secondary} />
              <Text style={styles.langText}>{room.language}</Text>
            </View>
          ) : null}
          <View style={styles.liveTag}>
            <AudioWaveform
              active
              barCount={3}
              height={12}
              barWidth={2}
              gap={2}
              activeColor={colors.status.live}
            />
            <Text style={styles.liveTagText}>LIVE</Text>
          </View>
        </View>

        <Text numberOfLines={2} style={styles.roomTitle}>
          {room.title}
        </Text>

        <View style={styles.bottomRow}>
          <View style={styles.hostRow}>
            <Image source={hostAvatar.image} style={styles.hostAvatar} />
            <View style={styles.hostCopy}>
              <Text numberOfLines={1} style={styles.hostName}>
                {room.host.displayName}
              </Text>
              <Text numberOfLines={1} style={styles.hostUsername}>
                @{room.host.username}
              </Text>
            </View>
          </View>

          <View style={styles.statsBlock}>
            <View style={styles.statChips}>
              <View style={styles.statChip}>
                <Mic size={11} strokeWidth={iconTokens.strokeWidth} color={colors.accent.primaryText} />
                <Text style={[styles.statText, tabularNums]}>
                  {room.speakerCount}/{room.maxSpeakers}
                </Text>
              </View>
              <View style={styles.statChip}>
                <Headphones size={11} strokeWidth={iconTokens.strokeWidth} color={colors.status.live} />
                <Text style={[styles.statText, tabularNums]}>
                  {room.participantCount}/{room.maxParticipants}
                </Text>
              </View>
            </View>
            <Text
              numberOfLines={1}
              style={[
                styles.availabilityText,
                availability.isRoomFull && styles.availabilityFull,
              ]}
            >
              {availability.label}
            </Text>
          </View>
        </View>
      </SoftGradientSurface>
    </Pressable>
  );
});

export const SearchPersonCard = React.memo(function SearchPersonCard({
  person,
  onPress,
}: {
  person: UserSummary;
  onPress: () => void;
}) {
  const avatar = getPresetAvatar(person.avatarId);

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`View profile of ${person.displayName}`}
      style={({ pressed }) => [styles.personCard, pressed && styles.pressed]}
    >
      <Image source={avatar.image} style={styles.personAvatar} />
      <View style={styles.personCopy}>
        <Text numberOfLines={1} style={styles.personName}>
          {person.displayName}
        </Text>
        <Text numberOfLines={1} style={styles.personHandle}>
          @{person.username}
        </Text>
        {person.bio ? (
          <Text numberOfLines={1} style={styles.personBio}>
            {person.bio}
          </Text>
        ) : null}
      </View>
      <View style={styles.viewPill}>
        <Text style={styles.viewPillText}>Profile</Text>
        <ChevronRight size={14} strokeWidth={2.2} color={colors.text.primary} />
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  pressed: {
    opacity: motion.pressFeedback.opacity,
    transform: [{ scale: motion.pressFeedback.scale }],
  },
  roomCard: {
    borderWidth: 1,
    borderColor: colors.border.glass,
    padding: spacing[2],
    gap: spacing.compact,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  catPill: {
    borderWidth: 1,
    borderRadius: radii.full,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  catText: {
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
  liveTag: {
    marginLeft: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(11, 7, 21, 0.52)',
    borderWidth: 1,
    borderColor: colors.status.liveBorder,
    borderRadius: radii.full,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  liveTagText: {
    ...typography.micro,
    color: colors.status.live,
  },
  roomTitle: {
    ...typography.h3,
    color: colors.text.primary,
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.compact,
  },
  hostRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  hostAvatar: {
    width: 34,
    height: 34,
    borderRadius: radii.full,
    borderWidth: 1.5,
    borderColor: colors.border.default,
    backgroundColor: colors.bg.elevated,
  },
  hostCopy: {
    flex: 1,
  },
  hostName: {
    ...typography.label,
    fontSize: 13,
    color: colors.text.primary,
  },
  hostUsername: {
    ...typography.caption,
    color: colors.text.muted,
  },
  statsBlock: {
    alignItems: 'flex-end',
    gap: 4,
  },
  statChips: {
    flexDirection: 'row',
    gap: 6,
  },
  statChip: {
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
  availabilityText: {
    ...typography.caption,
    fontSize: 11,
    fontWeight: fontWeights.semibold,
    color: colors.status.live,
  },
  availabilityFull: {
    color: colors.accent.highlight,
  },
  personCard: {
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.lg,
    padding: spacing.compact,
  },
  personAvatar: {
    width: 48,
    height: 48,
    borderRadius: radii.full,
    borderWidth: 2,
    borderColor: colors.accent.border,
    backgroundColor: colors.bg.elevated,
  },
  personCopy: {
    flex: 1,
    gap: 2,
  },
  personName: {
    ...typography.label,
    color: colors.text.primary,
  },
  personHandle: {
    ...typography.caption,
    color: colors.accent.primaryText,
  },
  personBio: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  viewPill: {
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: radii.full,
    paddingHorizontal: spacing.compact,
  },
  viewPillText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
});
