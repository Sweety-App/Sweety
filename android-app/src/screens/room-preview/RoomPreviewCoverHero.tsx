import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  ArrowLeft,
  Flag,
  Globe,
  Headphones,
  Lock,
  Mic,
  Share2,
} from 'lucide-react-native';
import Svg, { Circle } from 'react-native-svg';
import { AudioWaveform } from '@/components/foundation/AudioWaveform';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { getPresetRoomCover } from '@/constants/covers';
import { getRoomAvailability, type RoomDetail } from '@/types/api';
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

export interface RoomPreviewTopBarProps {
  canShare: boolean;
  canReport: boolean;
  onBack: () => void;
  onShare: () => void;
  onReport: () => void;
}

export function RoomPreviewTopBar({
  canShare,
  canReport,
  onBack,
  onShare,
  onReport,
}: RoomPreviewTopBarProps) {
  return (
    <View style={styles.topBar}>
      <Pressable
        onPress={onBack}
        accessibilityRole="button"
        accessibilityLabel="Go back"
        style={({ pressed }) => [styles.orbBtn, pressed && styles.pressed]}
      >
        <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
      </Pressable>

      <Text numberOfLines={1} style={styles.headerTitle}>
        Room Preview
      </Text>

      <View style={styles.rightActions}>
        {canShare ? (
          <Pressable
            onPress={onShare}
            accessibilityRole="button"
            accessibilityLabel="Share voice room"
            style={({ pressed }) => [styles.orbBtn, pressed && styles.pressed]}
          >
            <Share2 size={18} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
          </Pressable>
        ) : null}

        {canReport ? (
          <Pressable
            onPress={onReport}
            accessibilityRole="button"
            accessibilityLabel="Report voice room"
            style={({ pressed }) => [styles.orbBtn, pressed && styles.pressed]}
          >
            <Flag size={18} strokeWidth={iconTokens.strokeWidth} color={colors.text.secondary} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

export function RoomPreviewCoverHero({ room }: { room: RoomDetail }) {
  const cover = getPresetRoomCover(room.coverImageId);
  const availability = getRoomAvailability(room);
  const isLive = room.status === 'live';
  const isDraft = room.status === 'created';
  const descriptionText = room.description ?? room.topicNote ?? null;
  const capacityRatio =
    room.maxParticipants > 0
      ? Math.min(1, Math.max(0, room.participantCount / room.maxParticipants))
      : 0;
  const availableSpots = Math.max(0, room.maxParticipants - room.participantCount);

  return (
    <SoftGradientSurface
      colors={cover?.gradient ?? gradients.heroBerry.colors}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      borderRadius={radii.xl}
      style={[
        styles.heroCard,
        { borderColor: cover?.borderColor ?? colors.border.glowPrimary },
      ]}
    >
      <Svg width={150} height={150} style={styles.heroArtworkDecor} pointerEvents="none">
        <Circle cx="115" cy="36" r="56" fill="rgba(255, 255, 255, 0.10)" />
        <Circle
          cx="115"
          cy="36"
          r="38"
          stroke="#FFFFFF"
          strokeOpacity="0.28"
          strokeWidth="1.5"
          fill="none"
        />
        <Circle cx="115" cy="36" r="14" stroke="#FFFFFF" strokeOpacity="0.22" strokeWidth="1" fill="none" />
      </Svg>

      <View style={styles.badgeRow}>
        <View
          style={[
            styles.statusBadge,
            isLive
              ? styles.statusLive
              : isDraft
                ? styles.statusDraft
                : styles.statusEnded,
          ]}
        >
          {isLive ? (
            <AudioWaveform
              active
              barCount={4}
              height={13}
              barWidth={2.5}
              gap={2}
              activeColor={colors.brand.accent}
            />
          ) : null}
          <Text style={styles.statusBadgeText}>
            {isLive
              ? 'LIVE ROOM'
              : isDraft
                ? 'DRAFT STAGE'
                : room.status.toUpperCase()}
          </Text>
        </View>

        <View style={styles.catPill}>
          <Text style={styles.catText}>{room.category.toUpperCase()}</Text>
        </View>

        <View style={styles.visibilityPill}>
          {room.isPublic ? (
            <Globe size={12} strokeWidth={iconTokens.strokeWidth} color={colors.stage.textSecondary} />
          ) : (
            <Lock size={12} strokeWidth={iconTokens.strokeWidth} color="#FDE68A" />
          )}
          <Text style={styles.visibilityText}>{room.isPublic ? 'Public' : 'Private'}</Text>
        </View>

        {room.language ? (
          <View style={styles.visibilityPill}>
            <Text style={styles.visibilityText}>{room.language}</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.titleBlock}>
        {cover ? (
          <Text style={styles.coverTag}>{cover.label.toUpperCase()} STAGE</Text>
        ) : null}
        <Text style={styles.title}>{room.title}</Text>
        {descriptionText ? <Text style={styles.description}>{descriptionText}</Text> : null}
      </View>

      <View style={styles.metricsPanel}>
        <View style={styles.metricsRow}>
          <View style={styles.metricTile}>
            <View style={styles.metricTop}>
              <Mic size={15} strokeWidth={iconTokens.strokeWidth} color="#FFF9FB" />
              <Text style={styles.metricLabel}>SPEAKER SEATS</Text>
            </View>
            <Text style={[styles.metricValue, tabularNums]}>
              {room.speakerCount}/{room.maxSpeakers}
            </Text>
            <Text style={styles.metricSub}>
              {availability.hasOpenSeats
                ? `${availability.openSeats} ${availability.openSeats === 1 ? 'seat' : 'seats'} open`
                : 'Stage full'}
            </Text>
          </View>

          <View style={styles.metricDivider} />

          <View style={styles.metricTile}>
            <View style={styles.metricTop}>
              <Headphones size={15} strokeWidth={iconTokens.strokeWidth} color={colors.brand.accent} />
              <Text style={styles.metricLabel}>CAPACITY</Text>
            </View>
            <Text style={[styles.metricValue, tabularNums]}>
              {room.participantCount}/{room.maxParticipants}
            </Text>
            <Text
              style={[
                styles.metricSub,
                availability.isRoomFull && { color: '#FDE68A' },
              ]}
            >
              {availableSpots} {availableSpots === 1 ? 'spot' : 'spots'} available
            </Text>
          </View>
        </View>

        <View style={styles.capacityTrack}>
          <View
            style={[
              styles.capacityFill,
              {
                width: `${Math.round(capacityRatio * 100)}%`,
                backgroundColor: availability.isRoomFull
                  ? '#FDE68A'
                  : colors.brand.accent,
              },
            ]}
          />
        </View>
      </View>
    </SoftGradientSurface>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingVertical: spacing[1],
    gap: spacing.compact,
  },
  orbBtn: {
    width: layoutTokens.mobile.minTouchTarget,
    height: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.md,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    flex: 1,
    ...typography.h3,
    color: colors.text.primary,
  },
  rightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  heroCard: {
    borderWidth: 1,
    padding: spacing[2],
    gap: spacing.compact,
    overflow: 'hidden',
    shadowColor: shadows.glowPurple.shadowColor,
    shadowOffset: shadows.glowPurple.shadowOffset,
    shadowOpacity: shadows.glowPurple.shadowOpacity,
    shadowRadius: shadows.glowPurple.shadowRadius,
    elevation: shadows.glowPurple.androidElevation,
  },
  heroArtworkDecor: {
    position: 'absolute',
    top: -12,
    right: -12,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusLive: {
    backgroundColor: 'rgba(20, 11, 18, 0.56)',
    borderColor: 'rgba(232, 106, 74, 0.45)',
  },
  statusDraft: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderColor: 'rgba(255, 255, 255, 0.25)',
  },
  statusEnded: {
    backgroundColor: 'rgba(245, 158, 11, 0.20)',
    borderColor: 'rgba(253, 230, 138, 0.42)',
  },
  statusBadgeText: {
    ...typography.micro,
    color: colors.stage.textPrimary,
  },
  catPill: {
    borderWidth: 1,
    borderRadius: radii.md,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderColor: 'rgba(255, 255, 255, 0.24)',
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  catText: {
    ...typography.micro,
    color: colors.stage.textPrimary,
  },
  visibilityPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: radii.md,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  visibilityText: {
    ...typography.micro,
    color: colors.stage.textSecondary,
  },
  titleBlock: {
    gap: 6,
  },
  coverTag: {
    ...typography.overline,
    color: '#FDE68A',
  },
  title: {
    ...typography.h1,
    color: colors.stage.textPrimary,
  },
  description: {
    ...typography.body,
    color: colors.stage.textSecondary,
  },
  metricsPanel: {
    backgroundColor: 'rgba(20, 11, 18, 0.48)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: radii.lg,
    padding: spacing.compact,
    gap: spacing.compact,
  },
  metricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  metricTile: {
    flex: 1,
    gap: 3,
  },
  metricDivider: {
    width: 1,
    alignSelf: 'stretch',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    marginHorizontal: spacing.compact,
  },
  metricTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  metricLabel: {
    ...typography.micro,
    color: colors.stage.textMuted,
  },
  metricValue: {
    ...typography.h2,
    fontWeight: fontWeights.extrabold,
    color: colors.stage.textPrimary,
  },
  metricSub: {
    ...typography.caption,
    color: '#A7F3D0',
    fontWeight: fontWeights.semibold,
  },
  capacityTrack: {
    height: 6,
    borderRadius: radii.md,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    overflow: 'hidden',
  },
  capacityFill: {
    height: '100%',
    borderRadius: radii.md,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
