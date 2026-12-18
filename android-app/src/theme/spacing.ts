/**
 * Strict 4-point spacing system (4, 8, 12, 16, 20, 24, 32...) and radii tokens.
 */
export const spacing = {
  xs: 4,
  1: 8,
  sm: 8,
  compact: 12,
  2: 16,
  md: 20,
  3: 24,
  4: 32,
  5: 40,
  6: 48,
  8: 64,
} as const;

export const radii = {
  xs: 8,
  sm: 12,
  md: 16,
  lg: 20,
  xl: 24,
  sheet: 28,
  full: 9999,
} as const;
