import React from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { AlertCircle, CheckCircle2, Coins, Info, X } from 'lucide-react-native';
import {
  brandColors,
  colors,
  fontWeights,
  iconTokens,
  radii,
  spacing,
  stageColors,
  tabularNums,
  typography,
} from '@/theme';

export interface CoinBalancePillProps {
  balance: number;
  onPress?: () => void;
  tone?: 'light' | 'stage';
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Tabular amber coin balance pill navigating cleanly to Wallet.
 */
export const CoinBalancePill = React.memo(function CoinBalancePill({
  balance,
  onPress,
  tone = 'light',
  compact = false,
  style,
}: CoinBalancePillProps) {
  const isStage = tone === 'stage';
  const body = (
    <View
      style={[
        styles.coinPill,
        compact && styles.coinPillCompact,
        {
          backgroundColor: isStage ? 'rgba(245, 158, 11, 0.16)' : colors.status.warningBg,
          borderColor: isStage ? 'rgba(245, 158, 11, 0.36)' : colors.status.warningBorder,
        },
        style,
      ]}
    >
      <Coins size={compact ? 14 : 16} strokeWidth={2} color={colors.status.coins} />
      <Text
        style={[
          styles.coinText,
          tabularNums,
          { color: isStage ? '#FCD34D' : colors.status.warning },
        ]}
      >
        {balance.toLocaleString()}
      </Text>
    </View>
  );

  if (!onPress) return body;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Wallet coin balance ${balance}`}
      style={({ pressed }) => [pressed && styles.pressed]}
    >
      {body}
    </Pressable>
  );
});

/**
 * Compact numeric unread badge pill clamped to 99+.
 */
export function NotificationBadge({
  count,
  style,
}: {
  count: number;
  style?: StyleProp<ViewStyle>;
}) {
  if (count <= 0) return null;
  return (
    <View style={[styles.badge, style]}>
      <Text style={[styles.badgeText, tabularNums]}>{count > 99 ? '99+' : count}</Text>
    </View>
  );
}

export interface FilterChipProps {
  label: string;
  selected: boolean;
  onPress: () => void;
  icon?: React.ReactNode;
  count?: number;
  tone?: 'light' | 'stage';
  style?: StyleProp<ViewStyle>;
}

/**
 * Category/status filter pill with high contrast selected vs resting states.
 */
export const FilterChip = React.memo(function FilterChip({
  label,
  selected,
  onPress,
  icon,
  count,
  tone = 'light',
  style,
}: FilterChipProps) {
  const isStage = tone === 'stage';

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={({ pressed }) => [
        styles.chip,
        {
          backgroundColor: selected
            ? brandColors.primary
            : isStage
              ? stageColors.chip
              : colors.bg.surface,
          borderColor: selected
            ? brandColors.primary
            : isStage
              ? stageColors.border
              : colors.border.subtle,
        },
        pressed && !selected && styles.pressed,
        style,
      ]}
    >
      {icon}
      <Text
        numberOfLines={1}
        style={[
          styles.chipText,
          {
            color: selected
              ? brandColors.onPrimary
              : isStage
                ? stageColors.textSecondary
                : colors.text.secondary,
            fontWeight: selected ? fontWeights.bold : fontWeights.semibold,
          },
        ]}
      >
        {label}
      </Text>
      {typeof count === 'number' ? (
        <View
          style={[
            styles.chipCountPill,
            {
              backgroundColor: selected
                ? 'rgba(255, 255, 255, 0.22)'
                : isStage
                  ? stageColors.elevated
                  : colors.bg.subtle,
            },
          ]}
        >
          <Text
            style={[
              styles.chipCountText,
              tabularNums,
              {
                color: selected
                  ? brandColors.onPrimary
                  : isStage
                    ? stageColors.textPrimary
                    : colors.text.primary,
              },
            ]}
          >
            {count}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
});

export interface SectionHeaderProps {
  title: string;
  subtitle?: string;
  actionLabel?: string;
  onActionPress?: () => void;
  tone?: 'light' | 'stage';
  style?: StyleProp<ViewStyle>;
}

/**
 * Clean editorial section heading with optional inline link action.
 */
export function SectionHeader({
  title,
  subtitle,
  actionLabel,
  onActionPress,
  tone = 'light',
  style,
}: SectionHeaderProps) {
  const isStage = tone === 'stage';

  return (
    <View style={[styles.sectionHeader, style]}>
      <View style={styles.sectionCopy}>
        <Text style={[styles.sectionTitle, isStage && { color: stageColors.textPrimary }]}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={[styles.sectionSub, isStage && { color: stageColors.textMuted }]}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {actionLabel && onActionPress ? (
        <Pressable
          onPress={onActionPress}
          hitSlop={8}
          accessibilityRole="button"
          style={({ pressed }) => [styles.sectionAction, pressed && styles.pressed]}
        >
          <Text style={[styles.sectionActionText, isStage && { color: brandColors.accent }]}>
            {actionLabel}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export interface ToastProps {
  tone?: 'success' | 'error' | 'warning' | 'info';
  surface?: 'light' | 'stage';
  message: string;
  onDismiss?: () => void;
  style?: StyleProp<ViewStyle>;
}

/**
 * Semantic inline status toast banner with clear contrast on both Light Mode and Dark Stage.
 */
export function Toast({
  tone = 'info',
  surface = 'light',
  message,
  onDismiss,
  style,
}: ToastProps) {
  const isStage = surface === 'stage';
  const palette = {
    success: {
      bg: isStage ? 'rgba(21, 128, 61, 0.22)' : colors.status.successBg,
      border: isStage ? 'rgba(74, 222, 128, 0.35)' : colors.status.successBorder,
      fg: isStage ? '#86EFAC' : colors.status.success,
      Icon: CheckCircle2,
    },
    error: {
      bg: isStage ? 'rgba(185, 28, 28, 0.24)' : colors.status.dangerBg,
      border: isStage ? 'rgba(248, 113, 113, 0.38)' : colors.status.dangerBorder,
      fg: isStage ? '#FCA5A5' : colors.status.danger,
      Icon: AlertCircle,
    },
    warning: {
      bg: isStage ? 'rgba(180, 83, 9, 0.24)' : colors.status.warningBg,
      border: isStage ? 'rgba(251, 191, 36, 0.38)' : colors.status.warningBorder,
      fg: isStage ? '#FCD34D' : colors.status.warning,
      Icon: AlertCircle,
    },
    info: {
      bg: isStage ? stageColors.chip : brandColors.secondaryBg,
      border: isStage ? stageColors.border : brandColors.secondaryBorder,
      fg: isStage ? stageColors.textPrimary : brandColors.secondaryText,
      Icon: Info,
    },
  }[tone];

  const Icon = palette.Icon;

  return (
    <View
      style={[
        styles.toast,
        { backgroundColor: palette.bg, borderColor: palette.border },
        style,
      ]}
    >
      <Icon size={16} strokeWidth={iconTokens.strokeWidth} color={palette.fg} />
      <Text style={[styles.toastText, { color: palette.fg }]}>{message}</Text>
      {onDismiss ? (
        <Pressable
          onPress={onDismiss}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Dismiss message"
          style={styles.toastClose}
        >
          <X size={14} color={palette.fg} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  coinPill: {
    minHeight: 34,
    paddingHorizontal: spacing.compact,
    paddingVertical: 5,
    borderRadius: radii.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  coinPillCompact: {
    minHeight: 30,
    paddingHorizontal: 10,
  },
  coinText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
  },
  badge: {
    minWidth: 18,
    height: 18,
    borderRadius: radii.md,
    backgroundColor: brandColors.primary,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    color: brandColors.onPrimary,
    fontSize: 10,
    lineHeight: 12,
    fontWeight: fontWeights.extrabold,
  },
  chip: {
    minHeight: 38,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: radii.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  chipText: {
    ...typography.caption,
    fontSize: 13,
  },
  chipCountPill: {
    borderRadius: radii.md,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  chipCountText: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[1],
  },
  sectionCopy: {
    flex: 1,
    gap: 2,
  },
  sectionTitle: {
    ...typography.h3,
    color: colors.text.primary,
    fontWeight: fontWeights.bold,
  },
  sectionSub: {
    ...typography.caption,
    color: colors.text.muted,
  },
  sectionAction: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  sectionActionText: {
    ...typography.caption,
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: brandColors.primary,
  },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.compact,
    paddingVertical: 10,
  },
  toastText: {
    flex: 1,
    ...typography.caption,
    fontSize: 13,
    fontWeight: fontWeights.medium,
  },
  toastClose: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.78,
  },
});
