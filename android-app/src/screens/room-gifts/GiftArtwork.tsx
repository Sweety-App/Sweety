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
import { colors, radii } from '@/theme';

function getGiftPalette(iconKey: string, tier: 'standard' | 'featured'): {
  from: string;
  to: string;
  iconColor: string;
} {
  const key = iconKey.toLowerCase();
  if (key.includes('heart') || key.includes('rose')) {
    return { from: '#FF3B9D', to: '#9333FF', iconColor: '#FFFFFF' };
  }
  if (key.includes('crown') || key.includes('trophy') || key.includes('award') || tier === 'featured') {
    return { from: '#FFD84D', to: '#FF6B4A', iconColor: '#0B0715' };
  }
  if (key.includes('coffee') || key.includes('tea')) {
    return { from: '#D97706', to: '#78350F', iconColor: '#FFFBEB' };
  }
  if (key.includes('mic') || key.includes('music')) {
    return { from: '#24D6B5', to: '#0E7490', iconColor: '#0B0715' };
  }
  if (key.includes('sun') || key.includes('fire')) {
    return { from: '#F59E0B', to: '#EC4899', iconColor: '#FFFFFF' };
  }
  return { from: '#9333FF', to: '#5B21B6', iconColor: '#FFFFFF' };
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
 * Illustrated SVG gift medallion derived cleanly from each catalog item's `iconKey` and `tier`.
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
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg.elevated,
  },
});
