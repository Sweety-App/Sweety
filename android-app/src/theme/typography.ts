export const fontWeights = {
  regular: '400',
  medium: '500',
  semibold: '600',
  bold: '700',
  extrabold: '800',
} as const;

export const fontFamilies = {
  mobileSans: 'System',
  displaySans: 'System',
  mono: 'JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
} as const;

export const tabularNums = {
  fontVariant: ['tabular-nums'] as ('tabular-nums' | 'oldstyle-nums' | 'lining-nums' | 'proportional-nums')[],
};

export const typography = {
  hero: {
    fontSize: 32,
    lineHeight: 38,
    letterSpacing: -0.7,
    fontWeight: fontWeights.extrabold,
  },
  display: {
    fontSize: 28,
    lineHeight: 34,
    letterSpacing: -0.5,
    fontWeight: fontWeights.bold,
  },
  h1: {
    fontSize: 24,
    lineHeight: 30,
    letterSpacing: -0.4,
    fontWeight: fontWeights.bold,
  },
  h2: {
    fontSize: 20,
    lineHeight: 26,
    letterSpacing: -0.25,
    fontWeight: fontWeights.bold,
  },
  h3: {
    fontSize: 17,
    lineHeight: 23,
    letterSpacing: -0.15,
    fontWeight: fontWeights.semibold,
  },
  bodyLg: {
    fontSize: 16,
    lineHeight: 24,
    letterSpacing: -0.05,
    fontWeight: fontWeights.medium,
  },
  body: {
    fontSize: 14,
    lineHeight: 20,
    letterSpacing: 0,
    fontWeight: fontWeights.regular,
  },
  label: {
    fontSize: 14,
    lineHeight: 19,
    letterSpacing: 0.1,
    fontWeight: fontWeights.semibold,
  },
  caption: {
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.15,
    fontWeight: fontWeights.regular,
  },
  overline: {
    fontSize: 11,
    lineHeight: 15,
    letterSpacing: 0.8,
    fontWeight: fontWeights.bold,
  },
  micro: {
    fontSize: 10,
    lineHeight: 13,
    letterSpacing: 0.5,
    fontWeight: fontWeights.bold,
  },
} as const;
