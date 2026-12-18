import { type TextStyle } from 'react-native';

export const fontWeights = {
  regular: '400' as const,
  medium: '500' as const,
  semibold: '600' as const,
  bold: '700' as const,
  extrabold: '800' as const,
};

export const fontFamilies = {
  sans: 'System',
  display: 'System',
  mono: 'monospace',
} as const;

export const tabularNums: Pick<TextStyle, 'fontVariant'> = {
  fontVariant: ['tabular-nums'],
};

export const typography = {
  hero: {
    fontSize: 32,
    lineHeight: 38,
    fontWeight: fontWeights.extrabold,
    letterSpacing: -0.6,
  },
  display: {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: fontWeights.bold,
    letterSpacing: -0.4,
  },
  h1: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: fontWeights.bold,
    letterSpacing: -0.3,
  },
  h2: {
    fontSize: 20,
    lineHeight: 26,
    fontWeight: fontWeights.bold,
    letterSpacing: -0.2,
  },
  h3: {
    fontSize: 17,
    lineHeight: 24,
    fontWeight: fontWeights.semibold,
    letterSpacing: -0.1,
  },
  bodyLg: {
    fontSize: 15,
    lineHeight: 22,
    fontWeight: fontWeights.regular,
  },
  body: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: fontWeights.regular,
  },
  label: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: fontWeights.semibold,
  },
  caption: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: fontWeights.medium,
  },
  overline: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: fontWeights.bold,
    letterSpacing: 0.7,
    textTransform: 'uppercase' as const,
  },
  micro: {
    fontSize: 10,
    lineHeight: 12,
    fontWeight: fontWeights.bold,
    letterSpacing: 0.35,
  },
} as const satisfies Record<string, TextStyle>;
