import React from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ArrowLeft, Search, Users, X } from 'lucide-react-native';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import {
  colors,
  fontWeights,
  gradients,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  spacing,
  tabularNums,
  typography,
} from '@/theme';

export type ParticipantFilterTab = 'all' | 'speakers' | 'listeners';

export interface ParticipantsHeaderFilterProps {
  totalCount: number;
  speakersCount: number;
  listenersCount: number;
  activeTab: ParticipantFilterTab;
  searchQuery: string;
  onChangeTab: (tab: ParticipantFilterTab) => void;
  onChangeSearch: (value: string) => void;
  onClearSearch: () => void;
  onBack: () => void;
}

export function ParticipantsHeaderFilter({
  totalCount,
  speakersCount,
  listenersCount,
  activeTab,
  searchQuery,
  onChangeTab,
  onChangeSearch,
  onClearSearch,
  onBack,
}: ParticipantsHeaderFilterProps) {
  const tabs: readonly { key: ParticipantFilterTab; label: string; count: number }[] = [
    { key: 'all', label: 'All', count: totalCount },
    { key: 'speakers', label: 'Speakers', count: speakersCount },
    { key: 'listeners', label: 'Listeners', count: listenersCount },
  ];

  return (
    <View style={styles.wrap}>
      <View style={styles.topRow}>
        <Pressable
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel="Back to live room"
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
        </Pressable>

        <View style={styles.titleBlock}>
          <Text style={styles.title}>Participants</Text>
          <Text style={styles.subtitle}>Tap any member for profile or actions</Text>
        </View>

        <View style={styles.countPill}>
          <Users size={14} strokeWidth={iconTokens.strokeWidth} color={colors.status.live} />
          <Text style={[styles.countText, tabularNums]}>{totalCount}</Text>
        </View>
      </View>

      <View style={styles.searchShell}>
        <Search size={17} strokeWidth={iconTokens.strokeWidth} color={colors.accent.primaryText} />
        <TextInput
          value={searchQuery}
          onChangeText={onChangeSearch}
          placeholder="Search members by name or @handle..."
          placeholderTextColor={colors.text.muted}
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.searchInput}
          accessibilityLabel="Filter participants"
        />
        {searchQuery.length > 0 ? (
          <Pressable
            onPress={onClearSearch}
            accessibilityRole="button"
            accessibilityLabel="Clear participant filter"
            style={({ pressed }) => [styles.clearHit, pressed && styles.pressed]}
          >
            <View style={styles.clearDot}>
              <X size={13} strokeWidth={2.2} color={colors.text.primary} />
            </View>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.tabRail} accessibilityRole="tablist">
        {tabs.map((tab) => {
          const active = activeTab === tab.key;
          return (
            <Pressable
              key={tab.key}
              onPress={() => onChangeTab(tab.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={({ pressed }) => [styles.tabFlex, pressed && styles.pressed]}
            >
              {active ? (
                <SoftGradientSurface
                  colors={gradients.brandPulse.colors}
                  start={gradients.brandPulse.start}
                  end={gradients.brandPulse.end}
                  borderRadius={radii.md}
                  style={styles.tabActive}
                >
                  <Text style={styles.tabLabelActive}>
                    {tab.label} ({tab.count})
                  </Text>
                </SoftGradientSurface>
              ) : (
                <View style={styles.tabIdle}>
                  <Text style={[styles.tabLabelIdle, tabularNums]}>
                    {tab.label} ({tab.count})
                  </Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[1],
    paddingBottom: spacing.compact,
    gap: spacing.compact,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  backBtn: {
    width: layoutTokens.mobile.minTouchTarget,
    height: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.full,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleBlock: {
    flex: 1,
    gap: 1,
  },
  title: {
    ...typography.h2,
    color: colors.text.primary,
  },
  subtitle: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  countPill: {
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.compact,
    borderRadius: radii.full,
    backgroundColor: colors.status.liveSubtle,
    borderWidth: 1,
    borderColor: colors.status.liveBorder,
  },
  countText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.status.live,
  },
  searchShell: {
    minHeight: layoutTokens.mobile.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.bg.surface,
    borderWidth: 1.5,
    borderColor: colors.border.default,
    borderRadius: radii.lg,
    paddingLeft: spacing.compact,
    paddingRight: 4,
  },
  searchInput: {
    flex: 1,
    minHeight: 44,
    ...typography.body,
    color: colors.text.primary,
  },
  clearHit: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearDot: {
    width: 26,
    height: 26,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabRail: {
    flexDirection: 'row',
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.lg,
    padding: 4,
    gap: 4,
  },
  tabFlex: {
    flex: 1,
  },
  tabActive: {
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  tabIdle: {
    minHeight: 40,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  tabLabelActive: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  tabLabelIdle: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.text.muted,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
