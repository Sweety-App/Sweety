import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  Clock,
  Coffee,
  Cpu,
  Gamepad2,
  HeartHandshake,
  Languages,
  Music2,
  Sparkles,
  Trash2,
} from 'lucide-react-native';
import Svg, { Circle } from 'react-native-svg';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { ROOM_CATEGORIES, type RoomCategory } from '@/types/api';
import {
  categoryPalette,
  colors,
  fontWeights,
  gradients,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  spacing,
  typography,
} from '@/theme';

export interface PopularTopicsSectionProps {
  recentSearches: string[];
  onSelectSearchTerm: (term: string) => void;
  onClearRecentSearches: () => void;
}

const FEATURED_TILES: readonly {
  category: RoomCategory;
  title: string;
  tagline: string;
  gradientColors: readonly [string, string];
}[] = [
  {
    category: 'music',
    title: 'Music & Jam',
    tagline: 'Late-night sessions',
    gradientColors: ['#341463', '#190E33'],
  },
  {
    category: 'friendship',
    title: 'Friendship',
    tagline: 'Meet warm voices',
    gradientColors: ['#4B123F', '#1B0E2E'],
  },
  {
    category: 'tech',
    title: 'Tech & Builders',
    tagline: 'Code, AI & ship',
    gradientColors: ['#103554', '#130F2E'],
  },
  {
    category: 'gaming',
    title: 'Gaming Squad',
    tagline: 'Co-op & comms',
    gradientColors: ['#4D1437', '#1C0D2C'],
  },
];

const QUICK_CHIPS: readonly { category: RoomCategory; label: string }[] = ROOM_CATEGORIES.map(
  (category) => ({
    category,
    label: category.charAt(0).toUpperCase() + category.slice(1),
  }),
);

function renderTopicIcon(category: RoomCategory, color: string, size: number) {
  switch (category) {
    case 'friendship':
      return <HeartHandshake size={size} strokeWidth={iconTokens.strokeWidth} color={color} />;
    case 'tech':
      return <Cpu size={size} strokeWidth={iconTokens.strokeWidth} color={color} />;
    case 'music':
      return <Music2 size={size} strokeWidth={iconTokens.strokeWidth} color={color} />;
    case 'languages':
      return <Languages size={size} strokeWidth={iconTokens.strokeWidth} color={color} />;
    case 'gaming':
      return <Gamepad2 size={size} strokeWidth={iconTokens.strokeWidth} color={color} />;
    case 'chill':
      return <Coffee size={size} strokeWidth={iconTokens.strokeWidth} color={color} />;
    case 'general':
    default:
      return <Sparkles size={size} strokeWidth={iconTokens.strokeWidth} color={color} />;
  }
}

/**
 * Custom Search home sections: Recent searches (with friendly empty prompt),
 * illustrated category topic tiles, and quick topic chips.
 */
export function PopularTopicsSection({
  recentSearches,
  onSelectSearchTerm,
  onClearRecentSearches,
}: PopularTopicsSectionProps) {
  return (
    <View style={styles.container}>
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionEyebrow}>RECENT SEARCHES</Text>
          {recentSearches.length > 0 ? (
            <Pressable
              onPress={onClearRecentSearches}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Clear recent searches"
              style={({ pressed }) => [styles.clearAllBtn, pressed && styles.pressed]}
            >
              <Trash2 size={13} strokeWidth={2} color={colors.text.muted} />
              <Text style={styles.clearAllText}>Clear</Text>
            </Pressable>
          ) : null}
        </View>

        {recentSearches.length > 0 ? (
          <View style={styles.recentWrap}>
            {recentSearches.map((term) => (
              <Pressable
                key={term}
                onPress={() => onSelectSearchTerm(term)}
                accessibilityRole="button"
                accessibilityLabel={`Search again for ${term}`}
                style={({ pressed }) => [styles.recentPill, pressed && styles.pressed]}
              >
                <Clock size={13} strokeWidth={iconTokens.strokeWidth} color={colors.accent.primaryText} />
                <Text numberOfLines={1} style={styles.recentText}>
                  {term}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : (
          <SoftGradientSurface
            colors={gradients.studioSurface.colors}
            start={gradients.studioSurface.start}
            end={gradients.studioSurface.end}
            borderRadius={radii.lg}
            style={styles.emptyRecentCard}
          >
            <View style={styles.emptyOrb}>
              <Sparkles size={20} strokeWidth={iconTokens.strokeWidth} color={colors.accent.highlight} />
            </View>
            <View style={styles.emptyCopy}>
              <Text style={styles.emptyTitle}>Nothing searched yet</Text>
              <Text style={styles.emptyBody}>
                Tap a lounge vibe below or type a room title or friend username above.
              </Text>
            </View>
          </SoftGradientSurface>
        )}
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionEyebrow}>POPULAR TOPIC TILES</Text>
        <View style={styles.tileGrid}>
          {FEATURED_TILES.map((tile) => {
            const palette = categoryPalette[tile.category];
            return (
              <Pressable
                key={tile.category}
                onPress={() => onSelectSearchTerm(tile.category)}
                accessibilityRole="button"
                accessibilityLabel={`Browse ${tile.title} rooms`}
                style={({ pressed }) => [styles.tilePressable, pressed && styles.pressed]}
              >
                <SoftGradientSurface
                  colors={tile.gradientColors}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  borderRadius={radii.lg}
                  style={[styles.topicTile, { borderColor: palette.border }]}
                >
                  <Svg width={68} height={68} style={styles.tileBackdropArt} pointerEvents="none">
                    <Circle cx="52" cy="18" r="28" fill={palette.tint} />
                    <Circle cx="52" cy="18" r="16" stroke={palette.accent} strokeOpacity="0.4" strokeWidth="1.5" fill="none" />
                  </Svg>
                  <View
                    style={[
                      styles.tileIconOrb,
                      { backgroundColor: palette.tint, borderColor: palette.border },
                    ]}
                  >
                    {renderTopicIcon(tile.category, palette.accent, 20)}
                  </View>
                  <View style={styles.tileTextGroup}>
                    <Text style={styles.tileTitle}>{tile.title}</Text>
                    <Text style={styles.tileTagline}>{tile.tagline}</Text>
                  </View>
                </SoftGradientSurface>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionEyebrow}>ALL ROOM TOPICS</Text>
        <View style={styles.chipsWrap}>
          {QUICK_CHIPS.map((chip) => {
            const palette = categoryPalette[chip.category];
            return (
              <Pressable
                key={chip.category}
                onPress={() => onSelectSearchTerm(chip.category)}
                accessibilityRole="button"
                accessibilityLabel={`Search topic ${chip.label}`}
                style={({ pressed }) => [
                  styles.topicChip,
                  { backgroundColor: palette.tint, borderColor: palette.border },
                  pressed && styles.pressed,
                ]}
              >
                {renderTopicIcon(chip.category, palette.accent, 14)}
                <Text style={styles.topicChipText}>{chip.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    gap: spacing[3],
    paddingBottom: spacing[5],
  },
  section: {
    gap: spacing.compact,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionEyebrow: {
    ...typography.overline,
    color: colors.text.secondary,
  },
  clearAllBtn: {
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
  },
  clearAllText: {
    ...typography.caption,
    color: colors.text.muted,
    fontWeight: fontWeights.semibold,
  },
  recentWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1],
  },
  recentPill: {
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.full,
    paddingHorizontal: spacing.compact,
    paddingVertical: 6,
    maxWidth: '100%',
  },
  recentText: {
    ...typography.caption,
    color: colors.text.primary,
    fontWeight: fontWeights.semibold,
  },
  emptyRecentCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: spacing[2],
  },
  emptyOrb: {
    width: 42,
    height: 42,
    borderRadius: radii.full,
    backgroundColor: colors.accent.highlightSubtle,
    borderWidth: 1,
    borderColor: colors.accent.highlightBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyCopy: {
    flex: 1,
    gap: 2,
  },
  emptyTitle: {
    ...typography.label,
    color: colors.text.primary,
  },
  emptyBody: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  tileGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: spacing.compact,
  },
  tilePressable: {
    width: '48%',
  },
  topicTile: {
    minHeight: 118,
    borderWidth: 1,
    padding: spacing.compact,
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  tileBackdropArt: {
    position: 'absolute',
    top: -6,
    right: -6,
  },
  tileIconOrb: {
    width: 38,
    height: 38,
    borderRadius: radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileTextGroup: {
    gap: 2,
  },
  tileTitle: {
    ...typography.label,
    color: colors.text.primary,
  },
  tileTagline: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1],
  },
  topicChip: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: radii.full,
    paddingHorizontal: spacing.compact,
    paddingVertical: 7,
  },
  topicChipText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
    transform: [{ scale: motion.pressFeedback.scale }],
  },
});
