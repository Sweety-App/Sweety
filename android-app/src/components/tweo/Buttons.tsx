import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import {
  brandColors,
  colors,
  fontWeights,
  gradients,
  layoutTokens,
  motion,
  radii,
  spacing,
  stageColors,
  typography,
} from '@/theme';

export type TweoButtonSize = 'sm' | 'md' | 'lg';

interface BaseBtnProps {
  label: string;
  onPress: () => void;
  size?: TweoButtonSize;
  disabled?: boolean;
  loading?: boolean;
  icon?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

const SIZE_HEIGHT: Record<TweoButtonSize, number> = {
  sm: 40,
  md: layoutTokens.mobile.minTouchTarget,
  lg: 52,
};

const SIZE_PADDING: Record<TweoButtonSize, number> = {
  sm: spacing.compact,
  md: spacing[2],
  lg: spacing[3],
};

export interface PrimaryButtonProps extends BaseBtnProps {
  gradient?: boolean;
  tone?: 'berry' | 'danger' | 'live';
}

/**
 * Primary brand CTA (#B80D48, pressed #8F0736, optional 135deg berry gradient for hero actions).
 */
export const PrimaryButton = React.memo(function PrimaryButton({
  label,
  onPress,
  size = 'md',
  disabled = false,
  loading = false,
  gradient = false,
  tone = 'berry',
  icon,
  style,
  accessibilityLabel,
}: PrimaryButtonProps) {
  const isBlocked = disabled || loading;
  const minHeight = SIZE_HEIGHT[size];
  const paddingHorizontal = SIZE_PADDING[size];

  const solidBg =
    tone === 'danger'
      ? colors.status.danger
      : tone === 'live'
        ? brandColors.accent
        : brandColors.primary;
  const pressedBg =
    tone === 'danger'
      ? colors.status.dangerPressed
      : tone === 'live'
        ? brandColors.accentPressed
        : brandColors.primaryPressed;

  const content = loading ? (
    <ActivityIndicator size="small" color={brandColors.onPrimary} />
  ) : (
    <View style={styles.contentRow}>
      {icon}
      <Text
        numberOfLines={1}
        style={[
          styles.primaryText,
          size === 'sm' ? styles.textSm : size === 'lg' ? styles.textLg : styles.textMd,
        ]}
      >
        {label}
      </Text>
    </View>
  );

  if (gradient && tone === 'berry') {
    return (
      <Pressable
        onPress={onPress}
        disabled={isBlocked}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityState={{ disabled: isBlocked, busy: loading }}
        style={({ pressed }) => [
          isBlocked && styles.disabled,
          pressed && !isBlocked && styles.pressedTransform,
          style,
        ]}
      >
        <SoftGradientSurface
          colors={gradients.heroBerry.colors}
          start={gradients.heroBerry.start}
          end={gradients.heroBerry.end}
          borderRadius={radii.sm}
          style={[styles.base, { minHeight, paddingHorizontal }]}
        >
          {content}
        </SoftGradientSurface>
      </Pressable>
    );
  }

  return (
    <Pressable
      onPress={onPress}
      disabled={isBlocked}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: isBlocked, busy: loading }}
      style={({ pressed }) => [
        styles.base,
        {
          minHeight,
          paddingHorizontal,
          borderRadius: radii.sm,
          backgroundColor: pressed && !isBlocked ? pressedBg : solidBg,
        },
        isBlocked && styles.disabled,
        pressed && !isBlocked && styles.pressedTransform,
        style,
      ]}
    >
      {content}
    </Pressable>
  );
});

export interface SecondaryButtonProps extends BaseBtnProps {
  surface?: 'light' | 'stage';
  tone?: 'plum' | 'danger';
}

/**
 * Secondary soft berry surface button (#F7E6EC fill, #9C0A3D text, #E8C2D0 border).
 */
export const SecondaryButton = React.memo(function SecondaryButton({
  label,
  onPress,
  size = 'md',
  disabled = false,
  loading = false,
  surface = 'light',
  tone = 'plum',
  icon,
  style,
  accessibilityLabel,
}: SecondaryButtonProps) {
  const isBlocked = disabled || loading;
  const minHeight = SIZE_HEIGHT[size];
  const paddingHorizontal = SIZE_PADDING[size];

  const palette =
    tone === 'danger'
      ? {
          bg: surface === 'stage' ? 'rgba(185, 28, 28, 0.22)' : colors.status.dangerBg,
          bgPressed: surface === 'stage' ? 'rgba(185, 28, 28, 0.34)' : '#FECACA',
          border: surface === 'stage' ? 'rgba(248, 113, 113, 0.36)' : colors.status.dangerBorder,
          text: surface === 'stage' ? '#FCA5A5' : colors.status.danger,
        }
      : surface === 'stage'
        ? {
            bg: stageColors.chip,
            bgPressed: '#3D2437',
            border: stageColors.border,
            text: stageColors.textPrimary,
          }
        : {
            bg: brandColors.secondaryBg,
            bgPressed: '#F1D4DF',
            border: brandColors.secondaryBorder,
            text: brandColors.secondaryText,
          };

  return (
    <Pressable
      onPress={onPress}
      disabled={isBlocked}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: isBlocked, busy: loading }}
      style={({ pressed }) => [
        styles.base,
        {
          minHeight,
          paddingHorizontal,
          borderRadius: radii.sm,
          borderWidth: 1,
          borderColor: palette.border,
          backgroundColor: pressed && !isBlocked ? palette.bgPressed : palette.bg,
        },
        isBlocked && styles.disabled,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={palette.text} />
      ) : (
        <View style={styles.contentRow}>
          {icon}
          <Text
            numberOfLines={1}
            style={[
              styles.secondaryText,
              { color: palette.text },
              size === 'sm' ? styles.textSm : size === 'lg' ? styles.textLg : styles.textMd,
            ]}
          >
            {label}
          </Text>
        </View>
      )}
    </Pressable>
  );
});

export interface GhostButtonProps extends BaseBtnProps {
  surface?: 'light' | 'stage';
}

/**
 * Hairline outline button (transparent fill, #E7DCE1 light border / #3A2334 stage border).
 */
export const GhostButton = React.memo(function GhostButton({
  label,
  onPress,
  size = 'md',
  disabled = false,
  loading = false,
  surface = 'light',
  icon,
  style,
  accessibilityLabel,
}: GhostButtonProps) {
  const isBlocked = disabled || loading;
  const minHeight = SIZE_HEIGHT[size];
  const paddingHorizontal = SIZE_PADDING[size];
  const textColor = surface === 'stage' ? stageColors.textPrimary : colors.text.primary;
  const borderColor = surface === 'stage' ? stageColors.border : colors.border.subtle;
  const pressedBg = surface === 'stage' ? stageColors.chip : colors.bg.subtle;

  return (
    <Pressable
      onPress={onPress}
      disabled={isBlocked}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: isBlocked, busy: loading }}
      style={({ pressed }) => [
        styles.base,
        {
          minHeight,
          paddingHorizontal,
          borderRadius: radii.sm,
          borderWidth: 1,
          borderColor,
          backgroundColor: pressed && !isBlocked ? pressedBg : 'transparent',
        },
        isBlocked && styles.disabled,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={textColor} />
      ) : (
        <View style={styles.contentRow}>
          {icon}
          <Text
            numberOfLines={1}
            style={[
              styles.ghostText,
              { color: textColor },
              size === 'sm' ? styles.textSm : size === 'lg' ? styles.textLg : styles.textMd,
            ]}
          >
            {label}
          </Text>
        </View>
      )}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  contentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[1],
  },
  primaryText: {
    color: brandColors.onPrimary,
    fontWeight: fontWeights.bold,
  },
  secondaryText: {
    fontWeight: fontWeights.semibold,
  },
  ghostText: {
    fontWeight: fontWeights.semibold,
  },
  textSm: {
    fontSize: 13,
    lineHeight: 18,
  },
  textMd: {
    fontSize: typography.bodyLg.fontSize,
    lineHeight: typography.bodyLg.lineHeight,
  },
  textLg: {
    fontSize: typography.bodyLg.fontSize,
    lineHeight: 22,
  },
  pressedTransform: {
    opacity: motion.pressFeedback.opacity,
    transform: [{ scale: motion.pressFeedback.scale }],
  },
  disabled: {
    opacity: 0.5,
  },
});
