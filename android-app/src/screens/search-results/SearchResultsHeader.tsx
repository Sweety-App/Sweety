import React from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ArrowLeft, Radio, Search, Users, X } from 'lucide-react-native';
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

export type SearchResultsTab = 'rooms' | 'people';

export interface SearchResultsHeaderProps {
  query: string;
  activeTab: SearchResultsTab;
  roomsCount: number;
  peopleCount: number;
  roomsLoaded: boolean;
  peopleLoaded: boolean;
  validationMessage: string | null;
  onChangeQuery: (value: string) => void;
  onClearQuery: () => void;
  onSubmitQuery: () => void;
  onSelectTab: (tab: SearchResultsTab) => void;
  onBack: () => void;
}

/**
 * Search Results top header with debounced search input bar and custom screen-owned
 * Rooms / People selector tabs.
 */
export function SearchResultsHeader({
  query,
  activeTab,
  roomsCount,
  peopleCount,
  roomsLoaded,
  peopleLoaded,
  validationMessage,
  onChangeQuery,
  onClearQuery,
  onSubmitQuery,
  onSelectTab,
  onBack,
}: SearchResultsHeaderProps) {
  return (
    <View style={styles.wrap}>
      <View style={styles.barRow}>
        <Pressable
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
        </Pressable>

        <View
          style={[
            styles.inputShell,
            Boolean(validationMessage) && styles.inputShellWarn,
          ]}
        >
          <Search
            size={17}
            strokeWidth={iconTokens.strokeWidth}
            color={colors.accent.primaryText}
          />
          <TextInput
            value={query}
            onChangeText={onChangeQuery}
            placeholder="Search rooms or people..."
            placeholderTextColor={colors.text.muted}
            returnKeyType="search"
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={80}
            onSubmitEditing={onSubmitQuery}
            style={styles.input}
            accessibilityLabel="Refine search query"
          />
          {query.length > 0 ? (
            <Pressable
              onPress={onClearQuery}
              accessibilityRole="button"
              accessibilityLabel="Clear search text"
              style={({ pressed }) => [styles.clearHit, pressed && styles.pressed]}
            >
              <View style={styles.clearDot}>
                <X size={13} strokeWidth={2.2} color={colors.text.primary} />
              </View>
            </Pressable>
          ) : null}
        </View>
      </View>

      {validationMessage ? (
        <Text style={styles.validationText}>{validationMessage}</Text>
      ) : null}

      <View style={styles.tabRail} accessibilityRole="tablist">
        <Pressable
          onPress={() => onSelectTab('rooms')}
          accessibilityRole="tab"
          accessibilityState={{ selected: activeTab === 'rooms' }}
          accessibilityLabel="Live Rooms tab"
          style={({ pressed }) => [styles.tabFlex, pressed && styles.pressed]}
        >
          {activeTab === 'rooms' ? (
            <SoftGradientSurface
              colors={gradients.heroBerry.colors}
              start={gradients.heroBerry.start}
              end={gradients.heroBerry.end}
              borderRadius={radii.md}
              style={styles.tabBtnActive}
            >
              <Radio size={15} strokeWidth={2.1} color={colors.brand.onPrimary} />
              <Text style={styles.tabLabelActive}>Rooms</Text>
              {roomsLoaded ? (
                <View style={styles.countBadgeActive}>
                  <Text style={[styles.countTextActive, tabularNums]}>{roomsCount}</Text>
                </View>
              ) : null}
            </SoftGradientSurface>
          ) : (
            <View style={styles.tabBtnIdle}>
              <Radio size={15} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
              <Text style={styles.tabLabelIdle}>Rooms</Text>
              {roomsLoaded ? (
                <View style={styles.countBadgeIdle}>
                  <Text style={[styles.countTextIdle, tabularNums]}>{roomsCount}</Text>
                </View>
              ) : null}
            </View>
          )}
        </Pressable>

        <Pressable
          onPress={() => onSelectTab('people')}
          accessibilityRole="tab"
          accessibilityState={{ selected: activeTab === 'people' }}
          accessibilityLabel="People tab"
          style={({ pressed }) => [styles.tabFlex, pressed && styles.pressed]}
        >
          {activeTab === 'people' ? (
            <SoftGradientSurface
              colors={gradients.heroBerry.colors}
              start={gradients.heroBerry.start}
              end={gradients.heroBerry.end}
              borderRadius={radii.md}
              style={styles.tabBtnActive}
            >
              <Users size={15} strokeWidth={2.1} color={colors.brand.onPrimary} />
              <Text style={styles.tabLabelActive}>People</Text>
              {peopleLoaded ? (
                <View style={styles.countBadgeActive}>
                  <Text style={[styles.countTextActive, tabularNums]}>{peopleCount}</Text>
                </View>
              ) : null}
            </SoftGradientSurface>
          ) : (
            <View style={styles.tabBtnIdle}>
              <Users size={15} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
              <Text style={styles.tabLabelIdle}>People</Text>
              {peopleLoaded ? (
                <View style={styles.countBadgeIdle}>
                  <Text style={[styles.countTextIdle, tabularNums]}>{peopleCount}</Text>
                </View>
              ) : null}
            </View>
          )}
        </Pressable>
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
  barRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  backBtn: {
    width: layoutTokens.mobile.minTouchTarget,
    height: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.md,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inputShell: {
    flex: 1,
    minHeight: layoutTokens.mobile.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.bg.surface,
    borderWidth: 1.5,
    borderColor: colors.accent.border,
    borderRadius: radii.xl,
    paddingLeft: spacing.compact,
    paddingRight: 4,
  },
  inputShellWarn: {
    borderColor: colors.accent.highlightBorder,
  },
  input: {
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
    borderRadius: radii.md,
    backgroundColor: colors.bg.elevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  validationText: {
    ...typography.caption,
    color: colors.status.warning,
    paddingHorizontal: 4,
  },
  tabRail: {
    flexDirection: 'row',
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.lg,
    padding: 4,
    gap: 6,
  },
  tabFlex: {
    flex: 1,
  },
  tabBtnActive: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: spacing.compact,
  },
  tabBtnIdle: {
    minHeight: 44,
    borderRadius: radii.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: spacing.compact,
  },
  tabLabelActive: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.brand.onPrimary,
  },
  tabLabelIdle: {
    ...typography.label,
    color: colors.text.secondary,
  },
  countBadgeActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: radii.md,
    paddingHorizontal: 7,
    paddingVertical: 1,
  },
  countBadgeIdle: {
    backgroundColor: colors.bg.surface,
    borderRadius: radii.md,
    paddingHorizontal: 7,
    paddingVertical: 1,
  },
  countTextActive: {
    ...typography.micro,
    color: colors.brand.onPrimary,
  },
  countTextIdle: {
    ...typography.micro,
    color: colors.text.secondary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
