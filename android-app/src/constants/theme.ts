import { colors } from '@/theme/colors';
import { radii, spacing } from '@/theme/spacing';
import { typography } from '@/theme/typography';

export {
  categoryPalette,
  colors,
  fontFamilies,
  fontWeights,
  glass,
  gradients,
  type GradientPreset,
  iconTokens,
  layoutTokens,
  mobileNavigation,
  motion,
  radii,
  shadows,
  spacing,
  tabularNums,
  typography,
} from '@/theme';

/**
 * Legacy compatibility tokens for unmigrated callers in `src/components/ui.tsx`.
 * Screen-specific redesigned UI modules should consume `@/theme` directly without
 * routing visuals through global button/input token tables.
 */
export const buttonTokens = {
  sizes: {
    sm: { height: 36, paddingHorizontal: spacing.compact, fontSize: typography.caption.fontSize },
    md: { height: 44, paddingHorizontal: spacing[2], fontSize: typography.label.fontSize },
    lg: { height: 48, paddingHorizontal: spacing[3], fontSize: typography.bodyLg.fontSize },
  },
  variants: {
    primary: {
      bg: colors.accent.primary,
      bgPressed: colors.accent.primaryPressed,
      text: colors.accent.textOnAccent,
      border: colors.accent.primary,
    },
    secondary: {
      bg: colors.bg.elevated,
      bgPressed: colors.bg.surfaceAlt,
      text: colors.text.primary,
      border: colors.border.default,
    },
    subtle: {
      bg: colors.bg.subtle,
      bgPressed: colors.bg.elevated,
      text: colors.text.primary,
      border: 'transparent',
    },
    ghost: {
      bg: 'transparent',
      bgPressed: colors.bg.subtle,
      text: colors.accent.primaryText,
      border: 'transparent',
    },
    destructive: {
      bg: colors.status.danger,
      bgPressed: colors.status.dangerPressed,
      text: colors.text.primary,
      border: colors.status.danger,
    },
  },
} as const;

/**
 * Legacy compatibility tokens for unmigrated callers in `src/components/ui.tsx`.
 */
export const inputTokens = {
  heightMd: 44,
  heightLg: 48,
  textareaMinHeight: 96,
  paddingHorizontal: spacing.compact,
  borderRadius: radii.md,
  borderWidth: 1,
  focusBorderWidth: 1.5,
  bg: colors.bg.surface,
  searchBg: colors.bg.elevated,
  borderColor: colors.border.default,
  focusBorderColor: colors.accent.primary,
  errorBorderColor: colors.status.danger,
} as const;
