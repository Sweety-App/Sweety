import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Globe, Headphones, Lock, Mic, Sparkles } from 'lucide-react-native';
import Svg, { Circle, Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { AudioWaveform } from '@/components/foundation/AudioWaveform';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { getPresetRoomCover, type CoverImageId } from '@/constants/covers';
import { type RoomCategory } from '@/types/api';
import {
  categoryPalette,
  colors,
  fontWeights,
  gradients,
  iconTokens,
  radii,
  spacing,
  tabularNums,
  typography,
} from '@/theme';

export interface CreateRoomStudioHeroProps {
  title: string;
  category: RoomCategory;
  isPublic: boolean;
  coverImageId: CoverImageId | null;
  maxSpeakers: number;
  maxParticipants: number;
}

/**
 * Create Room visual header featuring a bespoke SVG microphone illustration, live animated waveform,
 * and an interactive preview badge showing how the room appears in discovery.
 */
export function CreateRoomStudioHero({
  title,
  category,
  isPublic,
  coverImageId,
  maxSpeakers,
  maxParticipants,
}: CreateRoomStudioHeroProps) {
  const cover = getPresetRoomCover(coverImageId);
  const palette = categoryPalette[category];
  const displayTitle = title.trim() || 'Your Voice Lounge Title';

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <View style={styles.micArtworkWrap}>
          <Svg width={64} height={64} viewBox="0 0 64 64">
            <Defs>
              <LinearGradient id="createMicBg" x1="0%" y1="0%" x2="100%" y2="100%">
                <Stop offset="0%" stopColor={colors.accent.primary} />
                <Stop offset="100%" stopColor={colors.accent.secondary} />
              </LinearGradient>
            </Defs>
            <Circle cx="32" cy="32" r="31" fill={colors.accent.subtle} stroke={colors.accent.border} strokeWidth="1" />
            <Circle cx="32" cy="32" r="24" fill="url(#createMicBg)" />
            <Rect x="27" y="18" width="10" height="16" rx="5" fill="#FFFFFF" />
            <Rect x="24" y="29" width="2" height="5" rx="1" fill="#FFFFFF" opacity="0.85" />
            <Rect x="38" y="29" width="2" height="5" rx="1" fill="#FFFFFF" opacity="0.85" />
            <Rect x="25" y="37" width="14" height="2.4" rx="1.2" fill={colors.accent.highlight} />
            <Rect x="30.8" y="34" width="2.4" height="10" rx="1.2" fill="#FFFFFF" />
          </Svg>
        </View>

        <View style={styles.headerCopy}>
          <View style={styles.eyebrowRow}>
            <Sparkles size={13} strokeWidth={2.1} color={colors.accent.highlight} />
            <Text style={styles.eyebrow}>OPEN YOUR MICROPHONE</Text>
          </View>
          <Text style={styles.heading}>Host a Voice Stage</Text>
          <Text style={styles.subheading}>
            Set the vibe, configure stage seats, and invite people in seconds.
          </Text>
        </View>
      </View>

      <SoftGradientSurface
        colors={cover?.gradient ?? gradients.stageAurora.colors}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        borderRadius={radii.lg}
        style={[
          styles.previewCard,
          { borderColor: cover?.borderColor ?? colors.border.glass },
        ]}
      >
        <View style={styles.previewTop}>
          <View style={styles.previewTagRow}>
            <View
              style={[
                styles.catBadge,
                { backgroundColor: palette.tint, borderColor: palette.border },
              ]}
            >
              <Text style={[styles.catBadgeText, { color: palette.accent }]}>
                {category.toUpperCase()}
              </Text>
            </View>
            <View style={styles.visBadge}>
              {isPublic ? (
                <Globe size={11} strokeWidth={iconTokens.strokeWidth} color={colors.status.live} />
              ) : (
                <Lock size={11} strokeWidth={iconTokens.strokeWidth} color={colors.accent.highlight} />
              )}
              <Text style={styles.visText}>{isPublic ? 'Public' : 'Private Invite'}</Text>
            </View>
          </View>

          <AudioWaveform
            active
            barCount={4}
            height={14}
            barWidth={2.5}
            gap={2}
            activeColor={colors.status.live}
          />
        </View>

        <Text
          numberOfLines={1}
          style={[styles.previewTitle, !title.trim() && styles.previewTitlePlaceholder]}
        >
          {displayTitle}
        </Text>

        <View style={styles.previewStats}>
          <View style={styles.previewStatItem}>
            <Mic size={13} strokeWidth={iconTokens.strokeWidth} color={colors.accent.primaryText} />
            <Text style={[styles.previewStatText, tabularNums]}>{maxSpeakers} speaker seats</Text>
          </View>
          <View style={styles.previewStatItem}>
            <Headphones size={13} strokeWidth={iconTokens.strokeWidth} color={colors.status.live} />
            <Text style={[styles.previewStatText, tabularNums]}>Up to {maxParticipants} total</Text>
          </View>
        </View>
      </SoftGradientSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: spacing.compact,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  micArtworkWrap: {
    width: 64,
    height: 64,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: {
    flex: 1,
    gap: 2,
  },
  eyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  eyebrow: {
    ...typography.overline,
    color: colors.accent.highlight,
  },
  heading: {
    ...typography.h1,
    color: colors.text.primary,
  },
  subheading: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  previewCard: {
    borderWidth: 1,
    padding: spacing[2],
    gap: spacing[1],
  },
  previewTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[1],
  },
  previewTagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  catBadge: {
    borderWidth: 1,
    borderRadius: radii.full,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  catBadgeText: {
    ...typography.micro,
  },
  visBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: radii.full,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  visText: {
    ...typography.micro,
    color: colors.text.secondary,
  },
  previewTitle: {
    ...typography.h3,
    color: colors.text.primary,
  },
  previewTitlePlaceholder: {
    color: colors.text.muted,
  },
  previewStats: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  previewStatItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  previewStatText: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.text.secondary,
  },
});
