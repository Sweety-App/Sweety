import React from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ArrowLeft, ArrowRight, Search, X } from 'lucide-react-native';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import {
  colors,
  gradients,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  spacing,
  typography,
} from '@/theme';

export interface SearchInputHeroProps {
  query: string;
  validationError: string | null;
  onChangeQuery: (value: string) => void;
  onClearQuery: () => void;
  onSubmit: () => void;
  onBack: () => void;
}

/**
 * Custom expressive search header + oversized glowing voice-search bar with 48dp clear and go actions.
 */
export function SearchInputHero({
  query,
  validationError,
  onChangeQuery,
  onClearQuery,
  onSubmit,
  onBack,
}: SearchInputHeroProps) {
  const hasText = query.length > 0;

  return (
    <View style={styles.wrap}>
      <View style={styles.topRow}>
        <Pressable
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.eyebrow}>DISCOVER VOICES & PEOPLE</Text>
          <Text style={styles.title}>Search Studio</Text>
        </View>
      </View>

      <View
        style={[
          styles.searchBarShell,
          Boolean(validationError) && styles.searchBarShellError,
        ]}
      >
        <View style={styles.leadingIcon}>
          <Search
            size={19}
            strokeWidth={iconTokens.strokeWidth}
            color={hasText ? colors.accent.primaryText : colors.text.muted}
          />
        </View>

        <TextInput
          value={query}
          onChangeText={onChangeQuery}
          placeholder="Find rooms, vibes, or @usernames..."
          placeholderTextColor={colors.text.muted}
          returnKeyType="search"
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={80}
          onSubmitEditing={onSubmit}
          style={styles.input}
          accessibilityLabel="Search live rooms or people"
        />

        {hasText ? (
          <Pressable
            onPress={onClearQuery}
            accessibilityRole="button"
            accessibilityLabel="Clear search query"
            style={({ pressed }) => [styles.clearHitTarget, pressed && styles.pressed]}
          >
            <View style={styles.clearInner}>
              <X size={15} strokeWidth={2.2} color={colors.text.primary} />
            </View>
          </Pressable>
        ) : null}

        <Pressable
          onPress={onSubmit}
          accessibilityRole="button"
          accessibilityLabel="Search now"
          style={({ pressed }) => [pressed && styles.pressed]}
        >
          <SoftGradientSurface
            colors={gradients.brandPulse.colors}
            start={gradients.brandPulse.start}
            end={gradients.brandPulse.end}
            borderRadius={radii.md}
            style={styles.goBtn}
          >
            <ArrowRight size={18} strokeWidth={2.2} color={colors.text.primary} />
          </SoftGradientSurface>
        </Pressable>
      </View>

      {validationError ? (
        <View style={styles.errorRow}>
          <Text style={styles.errorText}>{validationError}</Text>
        </View>
      ) : (
        <Text style={styles.helperHint}>
          Enter at least 2 characters to search active public rooms and community profiles.
        </Text>
      )}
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
  headerCopy: {
    flex: 1,
    gap: 2,
  },
  eyebrow: {
    ...typography.overline,
    color: colors.accent.secondary,
  },
  title: {
    ...typography.h2,
    color: colors.text.primary,
  },
  searchBarShell: {
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.bg.surface,
    borderWidth: 1.5,
    borderColor: colors.accent.border,
    borderRadius: radii.xl,
    paddingLeft: spacing.compact,
    paddingRight: 8,
    gap: 6,
  },
  searchBarShellError: {
    borderColor: colors.status.dangerBorder,
  },
  leadingIcon: {
    width: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    flex: 1,
    minHeight: 46,
    ...typography.bodyLg,
    color: colors.text.primary,
    paddingVertical: 6,
  },
  clearHitTarget: {
    width: layoutTokens.mobile.minTouchTarget,
    height: layoutTokens.mobile.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearInner: {
    width: 28,
    height: 28,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.default,
    alignItems: 'center',
    justifyContent: 'center',
  },
  goBtn: {
    width: 42,
    height: 42,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorRow: {
    backgroundColor: colors.status.dangerSubtle,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
    borderRadius: radii.md,
    paddingHorizontal: spacing.compact,
    paddingVertical: 8,
  },
  errorText: {
    ...typography.caption,
    color: colors.status.danger,
  },
  helperHint: {
    ...typography.caption,
    color: colors.text.muted,
    paddingHorizontal: 4,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
