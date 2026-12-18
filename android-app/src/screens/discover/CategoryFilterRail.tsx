import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  Coffee,
  Compass,
  Flame,
  Gamepad2,
  HeartHandshake,
  Languages,
  Music2,
  Sparkles,
  Users,
} from 'lucide-react-native';
import { ROOM_CATEGORIES, type RoomCategory, type RoomCategoryStatsItem } from '@/types/api';
import {
  categoryPalette,
  colors,
  fontWeights,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  spacing,
  tabularNums,
  typography,
} from '@/theme';

export type DiscoverSortOption = 'popular' | 'trending' | 'recent';

export interface CategoryFilterRailProps {
  selectedCategory: RoomCategory | 'all';
  onSelectCategory: (category: RoomCategory | 'all') => void;
  sortBy: DiscoverSortOption;
  onChangeSort: (sort: DiscoverSortOption) => void;
  friendsActiveOnly: boolean;
  onToggleFriendsActive: () => void;
  categoryStats?: RoomCategoryStatsItem[];
}

const SORT_ITEMS: readonly { key: DiscoverSortOption; label: string }[] = [
  { key: 'popular', label: 'Popular' },
  { key: 'trending', label: 'Trending' },
  { key: 'recent', label: 'Recent' },
];

const CATEGORY_LABELS: Record<RoomCategory | 'all', string> = {
  all: 'All Stages',
  general: 'General',
  friendship: 'Friendship',
  music: 'Music',
  languages: 'Languages',
  gaming: 'Gaming',
  chill: 'Chill',
};

function renderCategoryIcon(category: RoomCategory | 'all', active: boolean, accent: string) {
  const color = active ? colors.brand.onPrimary : accent;
  const size = 14;
  switch (category) {
    case 'general':
      return <Sparkles size={size} strokeWidth={iconTokens.strokeWidth} color={color} />;
    case 'friendship':
      return <HeartHandshake size={size} strokeWidth={iconTokens.strokeWidth} color={color} />;
    case 'music':
      return <Music2 size={size} strokeWidth={iconTokens.strokeWidth} color={color} />;
    case 'languages':
      return <Languages size={size} strokeWidth={iconTokens.strokeWidth} color={color} />;
    case 'gaming':
      return <Gamepad2 size={size} strokeWidth={iconTokens.strokeWidth} color={color} />;
    case 'chill':
      return <Coffee size={size} strokeWidth={iconTokens.strokeWidth} color={color} />;
    case 'all':
    default:
      return <Compass size={size} strokeWidth={iconTokens.strokeWidth} color={color} />;
  }
}

/**
 * Discover-owned horizontal category selector with per-topic color accents + sort & Friends toggle strip.
 */
export function CategoryFilterRail({
  selectedCategory,
  onSelectCategory,
  sortBy,
  onChangeSort,
  friendsActiveOnly,
  onToggleFriendsActive,
  categoryStats = [],
}: CategoryFilterRailProps) {
  const statsMap = new Map(categoryStats.map((item) => [item.category, item]));
  const totalActiveRooms = categoryStats.reduce((sum, item) => sum + item.activeRoomCount, 0);
  const categories: readonly (RoomCategory | 'all')[] = ['all', ...ROOM_CATEGORIES];

  return (
    <View style={styles.wrap}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.categoryScroll}
      >
        {categories.map((cat) => {
          const isSelected = selectedCategory === cat;
          const palette = cat === 'all' ? null : categoryPalette[cat];
          const accent = palette?.accent ?? colors.accent.primaryText;
          const stat = cat === 'all' ? totalActiveRooms : statsMap.get(cat)?.activeRoomCount ?? 0;

          return (
            <Pressable
              key={cat}
              onPress={() => onSelectCategory(cat)}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              accessibilityLabel={`Filter by ${CATEGORY_LABELS[cat]}`}
              style={({ pressed }) => [
                styles.categoryPill,
                isSelected
                  ? {
                    backgroundColor: palette?.accent ?? colors.brand.primary,
                    borderColor: palette?.accent ?? colors.brand.primary,
                  }
                  : {
                    backgroundColor: colors.bg.surface,
                    borderColor: colors.border.subtle,
                  },
                pressed && styles.pressed,
              ]}
            >
              {renderCategoryIcon(cat, isSelected, accent)}
              <Text style={[styles.categoryText, isSelected && styles.categoryTextSelected]}>
                {CATEGORY_LABELS[cat]}
              </Text>
              {stat > 0 ? (
                <View style={[styles.countChip, isSelected && styles.countChipSelected]}>
                  <Text
                    style={[
                      styles.countText,
                      tabularNums,
                      isSelected && styles.countTextSelected,
                    ]}
                  >
                    {stat}
                  </Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={styles.controlsRow}>
        <View style={styles.sortGroup} accessibilityRole="tablist">
          {SORT_ITEMS.map((item) => {
            const active = sortBy === item.key;
            return (
              <Pressable
                key={item.key}
                onPress={() => onChangeSort(item.key)}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                style={({ pressed }) => [
                  styles.sortTab,
                  active && styles.sortTabActive,
                  pressed && styles.pressed,
                ]}
              >
                {item.key === 'trending' && active ? (
                  <Flame size={13} strokeWidth={2.1} color={colors.accent.highlight} />
                ) : null}
                <Text style={[styles.sortText, active && styles.sortTextActive]}>
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Pressable
          onPress={onToggleFriendsActive}
          accessibilityRole="switch"
          accessibilityState={{ checked: friendsActiveOnly }}
          accessibilityLabel="Show rooms where friends are active"
          style={({ pressed }) => [
            styles.friendsPill,
            friendsActiveOnly && styles.friendsPillActive,
            pressed && styles.pressed,
          ]}
        >
          <Users
            size={14}
            strokeWidth={iconTokens.strokeWidth}
            color={friendsActiveOnly ? colors.brand.onPrimary : colors.brand.secondaryText}
          />
          <Text style={[styles.friendsText, friendsActiveOnly && styles.friendsTextActive]}>
            Friends
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: spacing.compact,
    paddingBottom: spacing.compact,
  },
  categoryScroll: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    gap: spacing[1],
  },
  categoryPill: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.compact,
    borderRadius: radii.md,
    borderWidth: 1,
  },
  categoryText: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.text.secondary,
  },
  categoryTextSelected: {
    fontWeight: fontWeights.bold,
    color: colors.brand.onPrimary,
  },
  countChip: {
    backgroundColor: colors.bg.subtle,
    borderRadius: radii.md,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  countChipSelected: {
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
  },
  countText: {
    ...typography.micro,
    color: colors.text.secondary,
  },
  countTextSelected: {
    color: colors.brand.onPrimary,
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    gap: spacing[1],
  },
  sortGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    padding: 3,
    gap: 3,
  },
  sortTab: {
    flex: 1,
    minHeight: 36,
    borderRadius: radii.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  sortTabActive: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.brand.secondaryBorder,
  },
  sortText: {
    ...typography.caption,
    fontWeight: fontWeights.medium,
    color: colors.text.muted,
  },
  sortTextActive: {
    fontWeight: fontWeights.bold,
    color: colors.brand.primary,
  },
  friendsPill: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.compact,
    borderRadius: radii.md,
    backgroundColor: colors.brand.secondaryBg,
    borderWidth: 1,
    borderColor: colors.brand.secondaryBorder,
  },
  friendsPillActive: {
    backgroundColor: colors.brand.secondary,
    borderColor: colors.brand.secondary,
  },
  friendsText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.brand.secondaryText,
  },
  friendsTextActive: {
    color: colors.brand.onPrimary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
