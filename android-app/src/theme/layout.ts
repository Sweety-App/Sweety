import { radii, spacing } from './spacing';

export const iconTokens = {
  family: 'lucide',
  strokeWidth: 1.85,
  strokeWidthRegular: 1.75,
  sizes: {
    xs: 14,
    sm: 18,
    md: 22,
    lg: 26,
    xl: 32,
  },
  touchTarget: {
    mobileMin: 48,
    tabletMin: 44,
  },
} as const;

export const layoutTokens = {
  mobile: {
    screenGutter: spacing[2],
    cardPadding: spacing[2],
    cardGap: spacing.compact,
    cardSpacing: spacing.compact,
    sectionGap: spacing[3],
    headerHeight: 56,
    topBarHeight: 56,
    tabBarHeight: 68,
    bottomNavHeight: 68,
    miniPlayerHeight: 64,
    tabScrollBottomClearance: 100,
    tabScrollWithMiniBarClearance: 168,
    minTouchTarget: 48,
    sheetRadius: radii.sheet,
  },
} as const;

export const mobileNavigation = [
  { key: 'index', label: 'Home', route: '/(tabs)', icon: 'home' },
  { key: 'party', label: 'Party', route: '/(tabs)/party', icon: 'sparkles' },
  { key: 'create', label: 'Create', route: 'create', icon: 'mic' },
  { key: 'chat', label: 'Chat', route: '/(tabs)/chat', icon: 'message-circle' },
  { key: 'profile', label: 'Profile', route: '/(tabs)/profile', icon: 'user' },
] as const;
