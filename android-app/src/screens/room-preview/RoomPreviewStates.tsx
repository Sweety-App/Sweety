import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { Lock, Radio, RefreshCw, WifiOff } from 'lucide-react-native';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import {
  colors,
  fontWeights,
  gradients,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  spacing,
  typography,
} from '@/theme';

export function RoomPreviewSkeleton() {
  const pulse = useRef(new Animated.Value(0.45)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.9,
          duration: motion.durations.shimmer * 0.5,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.45,
          duration: motion.durations.shimmer * 0.5,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  return (
    <View style={styles.wrap}>
      <Animated.View style={[styles.heroBone, { opacity: pulse }]} />
      <Animated.View style={[styles.rowBone, { opacity: pulse }]} />
      <Animated.View style={[styles.rowBoneTall, { opacity: pulse }]} />
    </View>
  );
}

export function RoomPreviewBlockedState({
  title,
  body,
  variant = 'locked',
  onBackToDiscover,
}: {
  title: string;
  body: string;
  variant?: 'locked' | 'unavailable';
  onBackToDiscover: () => void;
}) {
  return (
    <View style={styles.centerWrap}>
      <SoftGradientSurface
        colors={gradients.studioSurface.colors}
        start={gradients.studioSurface.start}
        end={gradients.studioSurface.end}
        borderRadius={radii.xl}
        style={styles.card}
      >
        <View style={styles.orb}>
          {variant === 'locked' ? (
            <Lock size={26} strokeWidth={iconTokens.strokeWidth} color={colors.accent.highlight} />
          ) : (
            <Radio size={26} strokeWidth={iconTokens.strokeWidth} color={colors.accent.primaryText} />
          )}
        </View>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.body}>{body}</Text>
        <Pressable
          onPress={onBackToDiscover}
          accessibilityRole="button"
          style={({ pressed }) => [pressed && styles.pressed]}
        >
          <SoftGradientSurface
            colors={gradients.brandPulse.colors}
            start={gradients.brandPulse.start}
            end={gradients.brandPulse.end}
            borderRadius={radii.full}
            style={styles.actionBtn}
          >
            <Text style={styles.actionText}>Back to Discover</Text>
          </SoftGradientSurface>
        </Pressable>
      </SoftGradientSurface>
    </View>
  );
}

export function RoomPreviewErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <View style={styles.centerWrap}>
      <View style={styles.errorCard}>
        <View style={styles.errorOrb}>
          <WifiOff size={24} strokeWidth={iconTokens.strokeWidth} color={colors.status.danger} />
        </View>
        <Text style={styles.title}>Room unavailable</Text>
        <Text style={styles.body}>{message}</Text>
        <Pressable
          onPress={onRetry}
          accessibilityRole="button"
          style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
        >
          <RefreshCw size={15} strokeWidth={2} color={colors.text.primary} />
          <Text style={styles.actionText}>Retry</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    padding: layoutTokens.mobile.screenGutter,
    gap: spacing.compact,
  },
  heroBone: {
    height: 220,
    borderRadius: radii.xl,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  rowBone: {
    height: 76,
    borderRadius: radii.lg,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  rowBoneTall: {
    height: 132,
    borderRadius: radii.lg,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  centerWrap: {
    padding: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[3],
  },
  card: {
    borderWidth: 1,
    borderColor: colors.border.glass,
    padding: spacing[3],
    alignItems: 'center',
    gap: spacing.compact,
  },
  errorCard: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
    borderRadius: radii.xl,
    padding: spacing[3],
    alignItems: 'center',
    gap: spacing.compact,
  },
  orb: {
    width: 60,
    height: 60,
    borderRadius: radii.full,
    backgroundColor: colors.accent.subtle,
    borderWidth: 1,
    borderColor: colors.accent.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorOrb: {
    width: 60,
    height: 60,
    borderRadius: radii.full,
    backgroundColor: colors.status.dangerSubtle,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    ...typography.h3,
    color: colors.text.primary,
    textAlign: 'center',
  },
  body: {
    ...typography.body,
    color: colors.text.secondary,
    textAlign: 'center',
  },
  actionBtn: {
    minHeight: 46,
    justifyContent: 'center',
    paddingHorizontal: spacing[3],
  },
  retryBtn: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: spacing[3],
    borderRadius: radii.full,
    backgroundColor: colors.accent.primary,
  },
  actionText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
