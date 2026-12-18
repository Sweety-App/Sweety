import { colors } from '@/theme/colors';
import { radii, spacing } from '@/theme/spacing';

export {
  brandColors,
  categoryPalette,
  colors,
  fontFamilies,
  fontWeights,
  glass,
  gradients,
  iconTokens,
  layoutTokens,
  mobileNavigation,
  motion,
  radii,
  shadows,
  spacing,
  stageColors,
  tabularNums,
  typography,
} from '@/theme';

export const buttonTokens = {
  sizes: {
    sm: { height: 40, minHeight: 40, paddingHorizontal: spacing.compact, paddingVertical: 8, fontSize: 13 },
    md: { height: 46, minHeight: 46, paddingHorizontal: spacing[2], paddingVertical: 10, fontSize: 15 },
    lg: { height: 52, minHeight: 52, paddingHorizontal: spacing[3], paddingVertical: 12, fontSize: 15 },
  },
  variants: {
    primary: {
      bg: colors.brand.primary,
      bgPressed: colors.brand.primaryPressed,
      text: colors.brand.onPrimary,
      border: colors.brand.primary,
    },
    secondary: {
      bg: colors.brand.secondaryBg,
      bgPressed: '#F1D4DF',
      text: colors.brand.secondaryText,
      border: colors.brand.secondaryBorder,
    },
    subtle: {
      bg: colors.bg.subtle,
      bgPressed: '#E9DFE3',
      text: colors.text.primary,
      border: colors.border.subtle,
    },
    ghost: {
      bg: 'transparent',
      bgPressed: colors.bg.subtle,
      text: colors.text.primary,
      border: colors.border.subtle,
    },
    danger: {
      bg: colors.status.dangerBg,
      bgPressed: '#FECACA',
      text: colors.status.danger,
      border: colors.status.dangerBorder,
    },
    destructive: {
      bg: colors.status.danger,
      bgPressed: colors.status.dangerPressed,
      text: colors.brand.onPrimary,
      border: colors.status.danger,
    },
    accent: {
      bg: colors.status.live,
      bgPressed: colors.status.livePressed,
      text: colors.brand.onPrimary,
      border: colors.status.live,
    },
  },
} as const;

export const inputTokens = {
  heightMd: 48,
  minHeight: 48,
  textareaMinHeight: 96,
  paddingHorizontal: spacing.compact,
  borderRadius: radii.sm,
  borderWidth: 1,
  focusBorderWidth: 1.5,
  bg: colors.bg.subtle,
  searchBg: colors.bg.subtle,
  borderColor: colors.border.subtle,
  focusBorderColor: colors.brand.primary,
  errorBorderColor: colors.status.danger,
} as const;
