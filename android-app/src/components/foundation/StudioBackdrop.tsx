import React, { useId } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { colors } from '@/theme';

export interface StudioBackdropProps {
  children: React.ReactNode;
  edges?: readonly Edge[];
  showAmbientGlow?: boolean;
  style?: ViewStyle;
}

/**
 * Low-level safe-area studio backdrop with optional soft radial midnight-purple / hot-pink aura.
 * Keeps screen layout, scrolling, and controls cleanly owned by each route.
 */
export function StudioBackdrop({
  children,
  edges = ['top', 'left', 'right'],
  showAmbientGlow = true,
  style,
}: StudioBackdropProps) {
  const rawId = useId();
  const topAuraId = `topAura_${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const bottomAuraId = `botAura_${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  return (
    <SafeAreaView style={[styles.safe, style]} edges={[...edges]}>
      {showAmbientGlow ? (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Svg width="100%" height="100%">
            <Defs>
              <RadialGradient id={topAuraId} cx="15%" cy="10%" r="60%">
                <Stop offset="0%" stopColor={colors.accent.primary} stopOpacity="0.24" />
                <Stop offset="100%" stopColor={colors.bg.canvas} stopOpacity="0" />
              </RadialGradient>
              <RadialGradient id={bottomAuraId} cx="90%" cy="78%" r="55%">
                <Stop offset="0%" stopColor={colors.accent.secondary} stopOpacity="0.16" />
                <Stop offset="100%" stopColor={colors.bg.canvas} stopOpacity="0" />
              </RadialGradient>
            </Defs>
            <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${topAuraId})`} />
            <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${bottomAuraId})`} />
          </Svg>
        </View>
      ) : null}
      {children}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.bg.canvas,
  },
});
