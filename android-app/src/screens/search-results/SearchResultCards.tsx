import React from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronRight, Clock, Globe, Headphones, Mic, UserCheck, UserPlus } from 'lucide-react-native';
import { AudioWaveform } from '@/components/foundation/AudioWaveform';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { getPresetAvatar } from '@/constants/avatars';
import { getPresetRoomCover } from '@/constants/covers';
import { getRoomAvailability, type RoomListItem, type UserSummary } from '@/types/api';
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
      <View style={styles.roomCard}>
        {cover ? (
          <SoftGradientSurface
            colors={cover.gradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            borderRadius={radii.sm}
            style={styles.coverStrip}
          >
            <View style={styles.coverLiveTag}>
              <AudioWaveform
                active
                barCount={3}
                height={11}
                barWidth={2}
                gap={2}
                activeColor={brandColors.accent}
              />
              <Text style={styles.coverLiveText}>LIVE · {room.category.toUpperCase()}</Text>
            </View>
            {room.language ? <Text style={styles.coverLang}>{room.language}</Text> : null}
          </SoftGradientSurface>
        ) : (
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
                <Globe size={11} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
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
        )}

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
                <Mic size={11} strokeWidth={iconTokens.strokeWidth} color={brandColors.primary} />
                <Text style={[styles.statText, tabularNums]}>
                  {room.speakerCount}/{room.maxSpeakers}
                </Text>
              </View>
              <View style={styles.statChip}>
                <Headphones size={11} strokeWidth={iconTokens.strokeWidth} color={brandColors.accent} />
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
      </View>
    </Pressable>
  );
});

export const SearchPersonCard = React.memo(function SearchPersonCard({
  person,
  onPress,
  onQuickAdd,
  quickAdding = false,
}: {
  person: UserSummary;
  onPress: () => void;
  onQuickAdd?: (person: UserSummary) => void;
  quickAdding?: boolean;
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

      {person.relationship === 'friends' ? (
        <View style={[styles.relPill, styles.relPillFriends]}>
          <UserCheck size={12} strokeWidth={2.2} color={colors.status.success} />
          <Text style={[styles.relPillText, styles.relPillFriendsText]}>Friends</Text>
        </View>
      ) : person.relationship === 'outgoing_pending' ? (
        <View style={[styles.relPill, styles.relPillPending]}>
          <Clock size={12} strokeWidth={2.2} color={brandColors.secondaryText} />
          <Text style={[styles.relPillText, styles.relPillPendingText]}>Sent</Text>
        </View>
      ) : person.relationship === 'incoming_pending' ? (
        <View style={[styles.relPill, styles.relPillIncoming]}>
          <UserPlus size={12} strokeWidth={2.2} color={colors.status.warning} />
          <Text style={[styles.relPillText, styles.relPillIncomingText]}>Respond</Text>
        </View>
      ) : person.relationship === 'none' && onQuickAdd ? (
        <Pressable
          onPress={(e) => {
            e.stopPropagation();
            if (!quickAdding) onQuickAdd(person);
          }}
          disabled={quickAdding}
          accessibilityRole="button"
          accessibilityLabel={`Add friend ${person.displayName}`}
          style={({ pressed }) => [
            styles.addFriendBtn,
            pressed && styles.pressed,
            quickAdding && styles.btnDisabled,
          ]}
        >
          {quickAdding ? (
            <ActivityIndicator size="small" color={brandColors.onPrimary} />
          ) : (
            <>
              <UserPlus size={13} strokeWidth={2.2} color={brandColors.onPrimary} />
              <Text style={styles.addFriendBtnText}>Add</Text>
            </>
          )}
        </Pressable>
      ) : (
        <View style={styles.viewPill}>
          <Text style={styles.viewPillText}>Profile</Text>
          <ChevronRight size={14} strokeWidth={2.2} color={colors.text.secondary} />
        </View>
      )}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  pressed: {
    opacity: motion.pressFeedback.opacity,
    transform: [{ scale: motion.pressFeedback.scale }],
  },
  roomCard: {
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
  coverLiveTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  coverLiveText: {
    ...typography.micro,
    color: '#FFF9FB',
  },
  coverLang: {
    ...typography.micro,
    color: 'rgba(255, 249, 251, 0.85)',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  catPill: {
    borderWidth: 1,
    borderRadius: radii.md,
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
    backgroundColor: colors.bg.subtle,
    borderRadius: radii.md,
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
    backgroundColor: colors.status.liveSubtle,
    borderWidth: 1,
    borderColor: colors.status.liveBorder,
    borderRadius: radii.md,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  liveTagText: {
    ...typography.micro,
    color: brandColors.accent,
  },
  roomTitle: {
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
  hostAvatar: {
    width: 34,
    height: 34,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: colors.border.subtle,
    backgroundColor: colors.bg.subtle,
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
    backgroundColor: colors.bg.subtle,
    borderRadius: radii.md,
    paddingHorizontal: 8,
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
    color: brandColors.primary,
  },
  availabilityFull: {
    color: colors.status.danger,
  },
  personCard: {
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    padding: spacing.compact,
    ...shadows.card,
  },
  personAvatar: {
    width: 48,
    height: 48,
    borderRadius: radii.md,
    borderWidth: 2,
    borderColor: brandColors.secondaryBorder,
    backgroundColor: colors.bg.subtle,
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
    color: brandColors.primary,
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
    backgroundColor: colors.bg.subtle,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    paddingHorizontal: spacing.compact,
  },
  viewPillText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  relPill: {
    minHeight: 30,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: 10,
  },
  relPillText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
  },
  relPillFriends: {
    backgroundColor: colors.status.successBg,
    borderColor: colors.status.successBorder,
  },
  relPillFriendsText: {
    color: colors.status.success,
  },
  relPillPending: {
    backgroundColor: brandColors.secondaryBg,
    borderColor: brandColors.secondaryBorder,
  },
  relPillPendingText: {
    color: brandColors.secondaryText,
  },
  relPillIncoming: {
    backgroundColor: colors.status.warningBg,
    borderColor: colors.status.warningBorder,
  },
  relPillIncomingText: {
    color: colors.status.warning,
  },
  addFriendBtn: {
    minHeight: 36,
    minWidth: 68,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: brandColors.primary,
    borderRadius: radii.md,
    paddingHorizontal: spacing.compact,
  },
  addFriendBtnText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: brandColors.onPrimary,
  },
  btnDisabled: {
    opacity: 0.6,
  },
});
