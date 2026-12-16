export const motion = {
  durations: {
    instant: 90,
    fast: 150,
    normal: 240,
    slow: 380,
    waveformCycle: 620,
    pulseHalo: 1400,
    shimmer: 1100,
  },
  spring: {
    snappy: { tension: 260, friction: 22, useNativeDriver: true },
    gentle: { tension: 140, friction: 18, useNativeDriver: true },
  },
  pressFeedback: {
    scale: 0.97,
    opacity: 0.92,
  },
} as const;
