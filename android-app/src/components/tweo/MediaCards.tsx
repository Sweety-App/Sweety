import React from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Coins, Crown, Globe, Hand, Mic, MicOff, Shield, Users } from 'lucide-react-native';
import { AudioWaveform } from '@/components/foundation/AudioWaveform';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { getPresetRoomCover } from '@/constants/covers';
import {
  brandColors,
  categoryPalette,
  colors,
  fontWeights,
  radii,
  shadows,
  spacing,
  stageColors,
  tabularNums,
  typography,
} from '@/theme';
import {
  getRoomAvailability,
  type GiftCatalogItem,
  type RoomListItem,
  type RoomRole,
} from '@/types/api';
import { AvatarWithPresence } from './AvatarWithPresence';

export interface RoomCardProps {
  room: RoomListItem;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}

/**
 * Clean light-mode social room card with cover gradient header, live indicator, host identity, and seat availability.
 */
export const RoomCard = React.memo(function RoomCard({
  room,
  onPress,
  style,
}: RoomCardProps) {
  const catStyle = categoryPalette[room.category] ?? categoryPalette.general;
  const cover = getPresetRoomCover(room.coverImageId);
  const availability = getRoomAvailability(room);

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Open room ${room.title}`}
      style={({ pressed }) => [styles.roomCard, pressed && styles.roomCardPressed, style]}
    >
      {cover ? (
        <SoftGradientSurface
          colors={cover.gradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          borderRadius={radii.sm}
          style={styles.coverBanner}
        >
          <View style={styles.coverRow}>
            <View style={styles.liveChipLight}>
              <AudioWaveform
                active={room.speakerCount > 0}
                barCount={4}
                height={12}
                barWidth={2.5}
                gap={2}
                activeColor={brandColors.accent}
                inactiveColor="#FFF9FB"
              />
              <Text style={styles.liveChipText}>LIVE</Text>
            </View>
            <View style={[styles.catBadge, { backgroundColor: 'rgba(20, 11, 18, 0.45)' }]}>
              <Text style={styles.catBadgeOnCover}>{room.category.toUpperCase()}</Text>
            </View>
          </View>
        </SoftGradientSurface>
      ) : (
        <View style={styles.topTagRow}>
          <View style={styles.liveChipTint}>
            <View style={styles.liveDot} />
            <Text style={styles.liveTintText}>LIVE</Text>
          </View>
          <View style={[styles.catBadge, { backgroundColor: catStyle.tint, borderColor: catStyle.border, borderWidth: 1 }]}>
            <Text style={[styles.catBadgeText, { color: catStyle.accent }]}>
              {room.category.toUpperCase()}
            </Text>
          </View>
        </View>
      )}

      <Text numberOfLines={2} style={styles.roomTitle}>
        {room.title}
      </Text>

      <View style={styles.hostRow}>
        <AvatarWithPresence name={room.host.displayName} avatarId={room.host.avatarId} size="sm" />
        <View style={styles.hostCopy}>
          <Text numberOfLines={1} style={styles.hostName}>
            {room.host.displayName}
          </Text>
          <Text numberOfLines={1} style={styles.hostHandle}>
            @{room.host.username} · Host
          </Text>
        </View>

        {(room.friendCountInRoom ?? 0) > 0 ? (
          <View style={styles.friendsBadge}>
            <Text style={[styles.friendsBadgeText, tabularNums]}>
              {room.friendCountInRoom} friends
            </Text>
          </View>
        ) : null}
      </View>

      <View style={styles.roomFooter}>
        <View style={styles.statGroup}>
          <View style={styles.statItem}>
            <Users size={13} color={colors.text.secondary} />
            <Text style={[styles.statText, tabularNums]}>{room.participantCount}</Text>
          </View>
          <View style={styles.statItem}>
            <Mic size={13} color={brandColors.accent} />
            <Text style={[styles.statText, tabularNums]}>
              {room.speakerCount}/{room.maxSpeakers}
            </Text>
          </View>
          {room.language ? (
            <View style={styles.statItem}>
              <Globe size={12} color={colors.text.muted} />
              <Text style={styles.statText}>{room.language}</Text>
            </View>
          ) : null}
        </View>

        <View
          style={[
            styles.seatBadge,
            availability.isRoomFull
              ? styles.seatBadgeFull
              : availability.hasOpenSeats
                ? styles.seatBadgeOpen
                : styles.seatBadgeNeutral,
          ]}
        >
          <Text
            style={[
              styles.seatBadgeText,
              {
                color: availability.isRoomFull
                  ? colors.status.danger
                  : availability.hasOpenSeats
                    ? brandColors.primary
                    : colors.text.secondary,
              },
            ]}
          >
            {availability.isRoomFull
              ? 'Full'
              : availability.hasOpenSeats
                ? `${availability.openSeats} open`
                : 'Listeners'}
          </Text>
        </View>
      </View>
    </Pressable>
  );
});

export interface SeatTileProps {
  displayName: string;
  avatarId: string;
  role: RoomRole;
  isMuted: boolean;
  isSpeaking: boolean;
  hasRaisedHand?: boolean;
  isLocal?: boolean;
  featuredHost?: boolean;
  onPress?: () => void;
}

/**
 * Dark-stage speaker/host tile with speaking pulse halo, role badge, and mute glyph.
 */
export const SeatTile = React.memo(function SeatTile({
  displayName,
  avatarId,
  role,
  isMuted,
  isSpeaking,
  hasRaisedHand = false,
  isLocal = false,
  featuredHost = false,
  onPress,
}: SeatTileProps) {
  const roleColor =
    role === 'host'
      ? colors.status.coins
      : role === 'moderator'
        ? brandColors.accent
        : '#D8B4E2';

  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${displayName}, ${role}${isMuted ? ', muted' : isSpeaking ? ', speaking' : ''}`}
      style={({ pressed }) => [
        styles.seatTile,
        featuredHost && styles.seatTileHost,
        isSpeaking && !isMuted && styles.seatTileSpeaking,
        pressed && onPress && styles.seatPressed,
      ]}
    >
      <AvatarWithPresence
        name={displayName}
        avatarId={avatarId}
        size={featuredHost ? 'xl' : 'lg'}
        speaking={isSpeaking}
        muted={isMuted}
        roleBadge={role}
        tone="stage"
      />

      <Text numberOfLines={1} style={[styles.seatName, featuredHost && styles.seatNameHost]}>
        {displayName}
        {isLocal ? ' (You)' : ''}
      </Text>

      <View style={styles.seatMetaRow}>
        {role === 'host' ? (
          <View style={[styles.stageRolePill, { borderColor: 'rgba(245, 158, 11, 0.36)', backgroundColor: 'rgba(245, 158, 11, 0.14)' }]}>
            <Crown size={10} color={colors.status.coins} />
            <Text style={[styles.stageRoleText, { color: colors.status.coins }]}>HOST</Text>
          </View>
        ) : role === 'moderator' ? (
          <View style={[styles.stageRolePill, { borderColor: 'rgba(232, 106, 74, 0.38)', backgroundColor: 'rgba(232, 106, 74, 0.16)' }]}>
            <Shield size={10} color={brandColors.accent} />
            <Text style={[styles.stageRoleText, { color: brandColors.accent }]}>MOD</Text>
          </View>
        ) : hasRaisedHand ? (
          <View style={[styles.stageRolePill, { borderColor: brandColors.primary, backgroundColor: 'rgba(184, 13, 72, 0.25)' }]}>
            <Hand size={10} color="#FFF9FB" />
            <Text style={[styles.stageRoleText, { color: '#FFF9FB' }]}>RAISED</Text>
          </View>
        ) : isMuted ? (
          <View style={styles.mutedLine}>
            <MicOff size={10} color={stageColors.textMuted} />
            <Text style={[styles.stageSubText, { color: roleColor }]}>Muted</Text>
          </View>
        ) : (
          <Text style={[styles.stageSubText, { color: roleColor }]}>
            {role === 'speaker' ? 'On mic' : 'Listening'}
          </Text>
        )}
      </View>
    </Pressable>
  );
});

export interface GiftChipProps {
  gift: GiftCatalogItem;
  selected: boolean;
  artwork?: React.ReactNode;
  tone?: 'light' | 'stage';
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}

/**
 * Compact virtual gift selection tile with price pill and crisp active berry outline.
 */
export const GiftChip = React.memo(function GiftChip({
  gift,
  selected,
  artwork,
  tone = 'stage',
  onPress,
  style,
}: GiftChipProps) {
  const isStage = tone === 'stage';

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={({ pressed }) => [
        styles.giftChip,
        {
          backgroundColor: selected
            ? isStage
              ? 'rgba(184, 13, 72, 0.24)'
              : brandColors.secondaryBg
            : isStage
              ? stageColors.elevated
              : colors.bg.surface,
          borderColor: selected
            ? brandColors.primary
            : isStage
              ? stageColors.border
              : colors.border.subtle,
        },
        pressed && styles.seatPressed,
        style,
      ]}
    >
      {artwork}
      <Text
        numberOfLines={1}
        style={[styles.giftName, isStage && { color: stageColors.textPrimary }]}
      >
        {gift.name}
      </Text>
      <View
        style={[
          styles.giftPricePill,
          {
            backgroundColor: isStage ? 'rgba(245, 158, 11, 0.16)' : colors.status.warningBg,
          },
        ]}
      >
        <Coins size={12} color={colors.status.coins} />
        <Text
          style={[
            styles.giftPriceText,
            tabularNums,
            { color: isStage ? '#FCD34D' : colors.status.warning },
          ]}
        >
          {gift.coinCost}
        </Text>
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  roomCard: {
    backgroundColor: colors.bg.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: spacing[2],
    gap: spacing.compact,
    ...shadows.card,
  },
  roomCardPressed: {
    backgroundColor: colors.bg.surfaceAlt,
  },
  coverBanner: {
    paddingHorizontal: spacing.compact,
    paddingVertical: 8,
  },
  coverRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  topTagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  liveChipLight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(20, 11, 18, 0.56)',
    borderRadius: radii.md,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  liveChipText: {
    ...typography.micro,
    color: '#FFF9FB',
  },
  liveChipTint: {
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
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: radii.md,
    backgroundColor: brandColors.accent,
  },
  liveTintText: {
    ...typography.micro,
    color: brandColors.accent,
  },
  catBadge: {
    borderRadius: radii.md,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  catBadgeOnCover: {
    ...typography.micro,
    color: '#FFF9FB',
  },
  catBadgeText: {
    ...typography.micro,
  },
  roomTitle: {
    ...typography.h3,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  hostRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  hostCopy: {
    flex: 1,
    gap: 1,
  },
  hostName: {
    ...typography.label,
    color: colors.text.primary,
  },
  hostHandle: {
    ...typography.caption,
    color: colors.text.muted,
  },
  friendsBadge: {
    backgroundColor: brandColors.secondaryBg,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: brandColors.secondaryBorder,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  friendsBadgeText: {
    ...typography.micro,
    color: brandColors.secondaryText,
  },
  roomFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: spacing[1],
    borderTopWidth: 1,
    borderTopColor: colors.border.subtle,
    gap: spacing[1],
  },
  statGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    flex: 1,
  },
  statItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  statText: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  seatBadge: {
    borderRadius: radii.md,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  seatBadgeOpen: {
    backgroundColor: brandColors.secondaryBg,
  },
  seatBadgeFull: {
    backgroundColor: colors.status.dangerBg,
  },
  seatBadgeNeutral: {
    backgroundColor: colors.bg.subtle,
  },
  seatBadgeText: {
    ...typography.micro,
  },
  seatTile: {
    backgroundColor: stageColors.elevated,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: stageColors.border,
    paddingVertical: spacing.compact,
    paddingHorizontal: spacing[1],
    alignItems: 'center',
    gap: 6,
  },
  seatTileHost: {
    backgroundColor: '#291322',
    borderColor: 'rgba(184, 13, 72, 0.45)',
    paddingVertical: spacing[2],
  },
  seatTileSpeaking: {
    borderColor: brandColors.accent,
  },
  seatPressed: {
    opacity: 0.8,
    transform: [{ scale: 0.97 }],
  },
  seatName: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: stageColors.textPrimary,
    maxWidth: '96%',
  },
  seatNameHost: {
    ...typography.label,
    fontWeight: fontWeights.bold,
  },
  seatMetaRow: {
    minHeight: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stageRolePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: 7,
    paddingVertical: 1.5,
  },
  stageRoleText: {
    ...typography.micro,
  },
  mutedLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  stageSubText: {
    ...typography.micro,
    fontWeight: fontWeights.medium,
  },
  giftChip: {
    borderRadius: radii.md,
    borderWidth: 1.5,
    padding: spacing.compact,
    alignItems: 'center',
    gap: 6,
  },
  giftName: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  giftPricePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: radii.md,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  giftPriceText: {
    ...typography.micro,
    fontWeight: fontWeights.bold,
  },
});
