export interface GradientPreset {
  colors: readonly [string, string, ...string[]];
  start: { x: number; y: number };
  end: { x: number; y: number };
}

export const gradients = {
  heroBerry: {
    colors: ['#B80D48', '#D9385A'] as const,
    start: { x: 0, y: 0 },
    end: { x: 1, y: 1 },
  },
  brandPulse: {
    colors: ['#B80D48', '#D9385A'] as const,
    start: { x: 0, y: 0 },
    end: { x: 1, y: 1 },
  },
  studioSurface: {
    colors: ['#FFFFFF', '#FAF7F8'] as const,
    start: { x: 0, y: 0 },
    end: { x: 0, y: 1 },
  },
  stagePlum: {
    colors: ['#2A0B1B', '#140B12'] as const,
    start: { x: 0.5, y: 0 },
    end: { x: 0.5, y: 1 },
  },
  stageAurora: {
    colors: ['#2A0B1B', '#140B12'] as const,
    start: { x: 0.5, y: 0 },
    end: { x: 0.5, y: 1 },
  },
  miniPlum: {
    colors: ['#3E1535', '#22131E'] as const,
    start: { x: 0, y: 0 },
    end: { x: 1, y: 1 },
  },
  mintLive: {
    colors: ['#E86A4A', '#D9385A'] as const,
    start: { x: 0, y: 0 },
    end: { x: 1, y: 0.5 },
  },
  coinGold: {
    colors: ['#F59E0B', '#D97706'] as const,
    start: { x: 0, y: 0 },
    end: { x: 1, y: 1 },
  },
  partyAura: {
    colors: ['#4A1942', '#B80D48'] as const,
    start: { x: 0, y: 0 },
    end: { x: 1, y: 1 },
  },
} as const satisfies Record<string, GradientPreset>;
