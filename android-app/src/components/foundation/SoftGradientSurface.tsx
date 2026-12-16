import React, { useId } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import type { GradientPreset } from '@/theme';

export interface SoftGradientSurfaceProps {
  colors: readonly [string, string, ...string[]] | GradientPreset['colors'];
  start?: { x: number; y: number };
  end?: { x: number; y: number };
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}

/**
 * Low-level SVG linear-gradient surface background helper.
 * Imposes no button, card, input, or padding opinion so every screen owns its own layout.
 */
export const SoftGradientSurface = React.memo(function SoftGradientSurface({
  colors: gradientColors,
  start = { x: 0, y: 0 },
  end = { x: 1, y: 1 },
  borderRadius = 0,
  style,
  children,
}: SoftGradientSurfaceProps) {
  const rawId = useId();
  const safeId = `grad_${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const lastIdx = Math.max(gradientColors.length - 1, 1);

  return (
    <View style={[styles.container, borderRadius > 0 && { borderRadius }, style]}>
      <Svg
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, borderRadius > 0 && { borderRadius }]}
      >
        <Defs>
          <LinearGradient
            id={safeId}
            x1={`${start.x * 100}%`}
            y1={`${start.y * 100}%`}
            x2={`${end.x * 100}%`}
            y2={`${end.y * 100}%`}
          >
            {gradientColors.map((hex, index) => (
              <Stop key={`${safeId}-${index}`} offset={`${(index / lastIdx) * 100}%`} stopColor={hex} />
            ))}
          </LinearGradient>
        </Defs>
        <Rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          rx={borderRadius}
          ry={borderRadius}
          fill={`url(#${safeId})`}
        />
      </Svg>
      {children}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
    position: 'relative',
  },
});
