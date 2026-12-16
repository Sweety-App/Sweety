export interface GradientPreset {
  id: string;
  colors: readonly [string, string, ...string[]];
  start: { x: number; y: number };
  end: { x: number; y: number };
}

export const gradients = {
  brandPulse: {
    id: 'brandPulse',
    colors: ['#9333FF', '#FF3B9D'],
    start: { x: 0, y: 0 },
    end: { x: 1, y: 1 },
  },
  studioSurface: {
    id: 'studioSurface',
    colors: ['#21143B', '#160D2B'],
    start: { x: 0, y: 0 },
    end: { x: 0, y: 1 },
  },
  stageAurora: {
    id: 'stageAurora',
    colors: ['#2D1259', '#160D2B', '#0B0715'],
    start: { x: 0, y: 0 },
    end: { x: 1, y: 1 },
  },
  mintLive: {
    id: 'mintLive',
    colors: ['#24D6B5', '#159E9A'],
    start: { x: 0, y: 0 },
    end: { x: 1, y: 0.8 },
  },
  coinGold: {
    id: 'coinGold',
    colors: ['#FFD84D', '#FF7A45'],
    start: { x: 0, y: 0 },
    end: { x: 1, y: 1 },
  },
  partyAura: {
    id: 'partyAura',
    colors: ['#9333FF', '#FF3B9D', '#FFD84D'],
    start: { x: 0, y: 0.2 },
    end: { x: 1, y: 0.9 },
  },
} as const satisfies Record<string, GradientPreset>;
