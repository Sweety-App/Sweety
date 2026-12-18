import React, { useId } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { brandColors, colors, stageColors } from '@/theme';

export type StudioBackdropVariant = 'light' | 'stage' | 'splash';

export interface StudioBackdropProps {
  children: React.ReactNode;
  edges?: readonly Edge[];
  showAmbientGlow?: boolean;
  variant?: StudioBackdropVariant;
  style?: ViewStyle;
}

/**
 * Safe-area backdrop supporting Tweo Light Mode canvas (default),
 * Dark Plum/Obsidian Voice Stage (`variant="stage"`), and Berry Brand Splash (`variant="splash"`).
 */
export function StudioBackdrop({
  children,
  edges = ['top', 'left', 'right'],
  showAmbientGlow = true,
  variant = 'light',
  style,
}: StudioBackdropProps) {
  const rawId = useId();
  const safeToken = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const stageBaseId = `stageBase_${safeToken}`;
  const topAuraId = `topAura_${safeToken}`;
  const bottomAuraId = `botAura_${safeToken}`;

  const containerBg =
    variant === 'stage'
      ? stageColors.background
      : variant === 'splash'
        ? brandColors.primary
        : colors.bg.canvas;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: containerBg }, style]} edges={[...edges]}>
      {variant === 'stage' ? (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id={stageBaseId} x1="50%" y1="0%" x2="50%" y2="100%">
                <Stop offset="0%" stopColor={stageColors.gradientStart} />
                <Stop offset="65%" stopColor={stageColors.gradientEnd} />
                <Stop offset="100%" stopColor={stageColors.background} />
              </LinearGradient>
              <RadialGradient id={topAuraId} cx="50%" cy="22%" r="58%">
                <Stop offset="0%" stopColor={brandColors.primary} stopOpacity="0.18" />
                <Stop offset="100%" stopColor={stageColors.background} stopOpacity="0" />
              </RadialGradient>
            </Defs>
            <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${stageBaseId})`} />
            {showAmbientGlow ? (
              <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${topAuraId})`} />
            ) : null}
          </Svg>
        </View>
      ) : variant === 'splash' ? (
        showAmbientGlow ? (
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <Svg width="100%" height="100%">
              <Defs>
                <LinearGradient id={stageBaseId} x1="0%" y1="0%" x2="100%" y2="100%">
                  <Stop offset="0%" stopColor={brandColors.heroStart} />
                  <Stop offset="100%" stopColor="#9C0A3D" />
                </LinearGradient>
                <RadialGradient id={topAuraId} cx="50%" cy="38%" r="55%">
                  <Stop offset="0%" stopColor={brandColors.heroEnd} stopOpacity="0.34" />
                  <Stop offset="100%" stopColor={brandColors.primary} stopOpacity="0" />
                </RadialGradient>
              </Defs>
              <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${stageBaseId})`} />
              <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${topAuraId})`} />
            </Svg>
          </View>
        ) : null
      ) : showAmbientGlow ? (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Svg width="100%" height="100%">
            <Defs>
              <RadialGradient id={topAuraId} cx="88%" cy="4%" r="52%">
                <Stop offset="0%" stopColor={brandColors.primary} stopOpacity="0.045" />
                <Stop offset="100%" stopColor={colors.bg.canvas} stopOpacity="0" />
              </RadialGradient>
              <RadialGradient id={bottomAuraId} cx="10%" cy="86%" r="48%">
                <Stop offset="0%" stopColor={brandColors.secondary} stopOpacity="0.03" />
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
