import { type ViewStyle } from 'react-native';

export type ShadowPreset = ViewStyle & { androidElevation: number };

const elevatedPreset: ShadowPreset = {
  shadowColor: '#1A1116',
  shadowOffset: { width: 0, height: 4 },
  shadowOpacity: 0.08,
  shadowRadius: 12,
  elevation: 4,
  androidElevation: 4,
};

/**
 * Restrained elevation shadows for Light Mode surfaces and Berry stage accents.
 */
export const shadows = {
  none: {
    shadowColor: 'transparent',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0,
    shadowRadius: 0,
    elevation: 0,
    androidElevation: 0,
  },
  card: {
    shadowColor: '#1A1116',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
    androidElevation: 2,
  },
  md: elevatedPreset,
  elevated: elevatedPreset,
  glowPurple: {
    shadowColor: '#B80D48',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.22,
    shadowRadius: 12,
    elevation: 4,
    androidElevation: 4,
  },
  glowBerry: {
    shadowColor: '#B80D48',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.22,
    shadowRadius: 12,
    elevation: 4,
    androidElevation: 4,
  },
  glowPink: {
    shadowColor: '#D9385A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.20,
    shadowRadius: 10,
    elevation: 3,
    androidElevation: 3,
  },
  glowMint: {
    shadowColor: '#E86A4A',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.22,
    shadowRadius: 8,
    elevation: 3,
    androidElevation: 3,
  },
  sheet: {
    shadowColor: '#140B12',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.12,
    shadowRadius: 14,
    elevation: 6,
    androidElevation: 6,
  },
} as const satisfies Record<string, ShadowPreset>;
