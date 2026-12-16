import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors, motion, radii } from '@/theme';

export interface AudioWaveformProps {
  active: boolean;
  muted?: boolean;
  barCount?: number;
  height?: number;
  barWidth?: number;
  gap?: number;
  activeColor?: string;
  inactiveColor?: string;
  audioLevel?: number;
  style?: StyleProp<ViewStyle>;
}

const DEFAULT_WEIGHTS = [0.45, 0.85, 1.0, 0.72, 0.55, 0.9, 0.5];

/**
 * Low-level animated audio waveform indicator using native-driver `scaleY` transforms
 * so voice-room stage tiles and mini-players never trigger layout thrashing during audio frames.
 */
export const AudioWaveform = React.memo(function AudioWaveform({
  active,
  muted = false,
  barCount = 5,
  height = 20,
  barWidth = 3,
  gap = 3,
  activeColor = colors.status.live,
  inactiveColor = colors.text.muted,
  audioLevel = 0.65,
  style,
}: AudioWaveformProps) {
  const clampedCount = Math.min(Math.max(barCount, 3), 9);
  const animValues = useRef<Animated.Value[]>(
    Array.from({ length: 9 }, (_, i) => new Animated.Value(DEFAULT_WEIGHTS[i % DEFAULT_WEIGHTS.length] ?? 0.5)),
  ).current;

  const activeBars = useMemo(() => animValues.slice(0, clampedCount), [animValues, clampedCount]);
  const isAnimating = active && !muted;

  useEffect(() => {
    if (!isAnimating) {
      activeBars.forEach((val, idx) => {
        val.setValue(0.28 + (idx % 2) * 0.12);
      });
      return;
    }

    const boost = Math.min(1, Math.max(0.45, audioLevel + 0.35));
    const animations = activeBars.map((val, idx) => {
      const low = 0.28;
      const high = Math.min(1, (DEFAULT_WEIGHTS[idx % DEFAULT_WEIGHTS.length] ?? 0.8) * boost + 0.15);
      return Animated.loop(
        Animated.sequence([
          Animated.delay(idx * 65),
          Animated.timing(val, {
            toValue: high,
            duration: motion.durations.waveformCycle * 0.5,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(val, {
            toValue: low,
            duration: motion.durations.waveformCycle * 0.5,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      );
    });

    animations.forEach((a) => a.start());
    return () => {
      animations.forEach((a) => a.stop());
    };
  }, [activeBars, audioLevel, isAnimating]);

  return (
    <View
      style={[styles.row, { height, gap }, style]}
      accessibilityLabel={isAnimating ? 'Live audio waveform active' : 'Audio waveform paused'}
    >
      {activeBars.map((scaleY, idx) => (
        <Animated.View
          key={idx}
          style={[
            styles.bar,
            {
              width: barWidth,
              height,
              backgroundColor: isAnimating ? activeColor : inactiveColor,
              opacity: isAnimating ? 1 : 0.45,
              transform: [{ scaleY }],
            },
          ]}
        />
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bar: {
    borderRadius: radii.full,
  },
});
