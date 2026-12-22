import React from 'react';
import { StyleSheet, View } from 'react-native';
import {
  Award,
  Coffee,
  Crown,
  Flame,
  Gift,
  Heart,
  Mic,
  Sparkles,
  Star,
  Sun,
} from 'lucide-react-native';
import Svg, { Circle, Defs, LinearGradient, Stop } from 'react-native-svg';
import { brandColors, colors, radii } from '@/theme';

function getGiftPalette(iconKey: string, tier: 'standard' | 'featured'): {
  from: string;
  to: string;
  iconColor: string;
} {
  const key = iconKey.toLowerCase();
  if (key.includes('heart') || key.includes('rose')) {
    return { from: brandColors.primary, to: brandColors.heroEnd, iconColor: brandColors.onPrimary };
  }
  if (key.includes('crown') || key.includes('trophy') || key.includes('award') || tier === 'featured') {
    return { from: colors.status.coins, to: brandColors.accent, iconColor: colors.text.primary };
  }
  if (key.includes('coffee') || key.includes('tea')) {
    return { from: colors.status.warning, to: brandColors.secondary, iconColor: '#FFFBEB' };
  }
  if (key.includes('mic') || key.includes('music')) {
    return { from: colors.status.success, to: brandColors.secondary, iconColor: brandColors.onPrimary };
  }
  if (key.includes('sun') || key.includes('fire')) {
    return { from: brandColors.accent, to: brandColors.primary, iconColor: brandColors.onPrimary };
  }
  return { from: brandColors.secondary, to: brandColors.primary, iconColor: brandColors.onPrimary };
}

function renderGiftGlyph(iconKey: string, color: string, size: number) {
  const key = iconKey.toLowerCase();
  if (key.includes('heart') || key.includes('rose')) return <Heart size={size} strokeWidth={2.1} color={color} />;
  if (key.includes('crown')) return <Crown size={size} strokeWidth={2.1} color={color} />;
  if (key.includes('award') || key.includes('trophy')) return <Award size={size} strokeWidth={2.1} color={color} />;
  if (key.includes('coffee')) return <Coffee size={size} strokeWidth={2.1} color={color} />;
  if (key.includes('mic')) return <Mic size={size} strokeWidth={2.1} color={color} />;
  if (key.includes('sun')) return <Sun size={size} strokeWidth={2.1} color={color} />;
  if (key.includes('fire') || key.includes('flame')) return <Flame size={size} strokeWidth={2.1} color={color} />;
  if (key.includes('star')) return <Star size={size} strokeWidth={2.1} color={color} />;
  if (key.includes('sparkle')) return <Sparkles size={size} strokeWidth={2.1} color={color} />;
  return <Gift size={size} strokeWidth={2.1} color={color} />;
}

/**
 * Illustrated SVG gift medallion derived from each catalog item's `iconKey` and `tier`.
 */
export function GiftArtwork({
  iconKey,
  tier,
  size = 52,
}: {
  iconKey: string;
  tier: 'standard' | 'featured';
  size?: number;
}) {
  const palette = getGiftPalette(iconKey, tier);
  const safeId = `giftGrad_${iconKey.replace(/[^a-zA-Z0-9_-]/g, '')}_${tier}`;

  return (
    <View style={[styles.wrap, { width: size, height: size }]}>
      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id={safeId} x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor={palette.from} />
            <Stop offset="100%" stopColor={palette.to} />
          </LinearGradient>
        </Defs>
        <Circle cx={size / 2} cy={size / 2} r={size / 2} fill={`url(#${safeId})`} />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={size / 2 - 2}
          stroke="rgba(255,255,255,0.28)"
          strokeWidth="1.2"
          fill="none"
        />
      </Svg>
      {renderGiftGlyph(iconKey, palette.iconColor, Math.round(size * 0.46))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg.elevated,
  },
});
