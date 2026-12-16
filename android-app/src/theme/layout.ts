import { spacing } from './spacing';

export const iconTokens = {
  family: 'lucide',
  strokeWidth: 1.85,
  sizes: {
    xs: 14,
    sm: 16,
    md: 20,
    lg: 24,
    xl: 28,
  },
  touchTarget: {
    mobileMin: 48,
    webMin: 40,
  },
} as const;

export const layoutTokens = {
  mobile: {
    screenGutter: spacing[2],
    cardGap: spacing.compact,
    sectionGap: spacing[3],
    topBarHeight: 58,
    bottomNavHeight: 68,
    miniPlayerHeight: 64,
    minTouchTarget: 48,
    tabScrollBottomClearance: 96,
    tabScrollWithMiniBarClearance: 164,
    maxSpeakersPerRow: 4,
    compactScreenBreakpoint: 360,
  },
} as const;

export const mobileNavigation = [
  { key: 'discover', label: 'Discover', route: '/(tabs)/discover', icon: 'compass' },
  { key: 'messages', label: 'Messages', route: '/(tabs)/messages', icon: 'message-square' },
  { key: 'create-room', label: 'Create Room', route: '/(tabs)/create-room', icon: 'plus-circle' },
  { key: 'activity', label: 'Activity', route: '/(tabs)/activity', icon: 'bell' },
  { key: 'profile', label: 'Profile', route: '/(tabs)/profile', icon: 'user' },
] as const;
