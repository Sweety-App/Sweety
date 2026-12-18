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
  { key: 'discover', label: 'Discover', route: '/(tabs)/discover', icon: 'compass' },
  { key: 'messages', label: 'Messages', route: '/(tabs)/messages', icon: 'message-circle' },
  { key: 'create-room', label: 'Create Room', route: '/(tabs)/create-room', icon: 'plus-circle' },
  { key: 'activity', label: 'Activity', route: '/(tabs)/activity', icon: 'bell' },
  { key: 'profile', label: 'Profile', route: '/(tabs)/profile', icon: 'user' },
] as const;
