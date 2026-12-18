import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  AlertTriangle,
  ArrowLeft,
  Info,
  Radio,
  RefreshCw,
  WifiOff,
  X,
} from 'lucide-react-native';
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

export function LiveRoomLoadingView({ onBack }: { onBack: () => void }) {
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
    <View style={styles.stateRoot}>
      <View style={styles.topMinimalBar}>
        <Pressable
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          style={({ pressed }) => [styles.backOrb, pressed && styles.pressed]}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.stage.textPrimary} />
        </Pressable>
        <Text style={styles.loadingTitle}>Joining Live Stage...</Text>
      </View>

      <View style={styles.skeletonBody}>
        <Animated.View style={[styles.hostBone, { opacity: pulse }]} />
        <View style={styles.gridRow}>
          <Animated.View style={[styles.tileBone, { opacity: pulse }]} />
          <Animated.View style={[styles.tileBone, { opacity: pulse }]} />
        </View>
        <View style={styles.gridRow}>
          <Animated.View style={[styles.tileBone, { opacity: pulse }]} />
          <Animated.View style={[styles.tileBone, { opacity: pulse }]} />
        </View>
      </View>
    </View>
  );
}

export function LiveRoomUnavailableView({
  message,
  onDiscover,
  onRetry,
}: {
  message: string;
  onDiscover: () => void;
  onRetry: () => void;
}) {
  return (
    <View style={styles.stateRoot}>
      <View style={styles.topMinimalBar}>
        <Pressable
          onPress={onDiscover}
          accessibilityRole="button"
          accessibilityLabel="Back to Discover"
          style={({ pressed }) => [styles.backOrb, pressed && styles.pressed]}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.stage.textPrimary} />
        </Pressable>
        <Text style={styles.loadingTitle}>Room Unavailable</Text>
      </View>

      <View style={styles.errorCenter}>
        <View style={styles.errorCard}>
          <View style={styles.errorOrb}>
            <Radio size={26} strokeWidth={iconTokens.strokeWidth} color="#FCA5A5" />
          </View>
          <Text style={styles.errorHeadline}>Room unavailable</Text>
          <Text style={styles.errorBody}>{message}</Text>
          <View style={styles.errorActions}>
            <Pressable
              onPress={onDiscover}
              accessibilityRole="button"
              style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
            >
              <Text style={styles.secondaryBtnText}>Back to Discover</Text>
            </Pressable>
            <Pressable
              onPress={onRetry}
              accessibilityRole="button"
              style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
            >
              <RefreshCw size={15} strokeWidth={2} color={colors.brand.onPrimary} />
              <Text style={styles.primaryBtnText}>Retry</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );
}

export function LiveRoomNoticeBanner({
  tone,
  message,
  actionLabel,
  onAction,
  onDismiss,
}: {
  tone: 'info' | 'warning' | 'danger';
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss?: () => void;
}) {
  const palette =
    tone === 'danger'
      ? {
        bg: 'rgba(185, 28, 28, 0.24)',
        border: 'rgba(248, 113, 113, 0.42)',
        fg: '#FCA5A5',
      }
      : tone === 'warning'
        ? {
          bg: 'rgba(245, 158, 11, 0.16)',
          border: 'rgba(245, 158, 11, 0.36)',
          fg: '#FCD34D',
        }
        : {
          bg: 'rgba(184, 13, 72, 0.22)',
          border: 'rgba(217, 56, 90, 0.44)',
          fg: '#FFF9FB',
        };

  return (
    <View style={[styles.banner, { backgroundColor: palette.bg, borderColor: palette.border }]}>
      {tone === 'danger' ? (
        <WifiOff size={15} strokeWidth={iconTokens.strokeWidth} color={palette.fg} />
      ) : tone === 'warning' ? (
        <AlertTriangle size={15} strokeWidth={iconTokens.strokeWidth} color={palette.fg} />
      ) : (
        <Info size={15} strokeWidth={iconTokens.strokeWidth} color={palette.fg} />
      )}
      <Text style={[styles.bannerText, { color: palette.fg }]}>{message}</Text>

      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          accessibilityRole="button"
          style={({ pressed }) => [
            styles.bannerActionBtn,
            { borderColor: palette.border },
            pressed && styles.pressed,
          ]}
        >
          <Text style={[styles.bannerActionText, { color: palette.fg }]}>{actionLabel}</Text>
        </Pressable>
      ) : null}

      {onDismiss ? (
        <Pressable
          onPress={onDismiss}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Dismiss notice"
        >
          <X size={14} color={palette.fg} />
        </Pressable>
      ) : null}
    </View>
  );
}

export function LiveRoomEndedOverlayCard({
  message,
  onReturnDiscover,
}: {
  message: string;
  onReturnDiscover: () => void;
}) {
  return (
    <SoftGradientSurface
      colors={gradients.stagePlum.colors}
      start={gradients.stagePlum.start}
      end={gradients.stagePlum.end}
      borderRadius={radii.lg}
      style={styles.endedCard}
    >
      <View style={styles.endedCopy}>
        <Text style={styles.endedTitle}>Stage Closed</Text>
        <Text style={styles.endedMessage}>{message}</Text>
      </View>
      <Pressable
        onPress={onReturnDiscover}
        accessibilityRole="button"
        style={({ pressed }) => [pressed && styles.pressed]}
      >
        <SoftGradientSurface
          colors={gradients.brandPulse.colors}
          start={gradients.brandPulse.start}
          end={gradients.brandPulse.end}
          borderRadius={radii.md}
          style={styles.endedBtn}
        >
          <Text style={styles.endedBtnText}>Return to Discover</Text>
        </SoftGradientSurface>
      </Pressable>
    </SoftGradientSurface>
  );
}

const styles = StyleSheet.create({
  stateRoot: {
    flex: 1,
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[1],
    gap: spacing[2],
  },
  topMinimalBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  backOrb: {
    width: layoutTokens.mobile.minTouchTarget,
    height: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.md,
    backgroundColor: colors.stage.chip,
    borderWidth: 1,
    borderColor: colors.stage.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingTitle: {
    ...typography.h3,
    color: colors.stage.textPrimary,
  },
  skeletonBody: {
    gap: spacing.compact,
  },
  hostBone: {
    height: 150,
    borderRadius: radii.lg,
    backgroundColor: colors.stage.elevated,
    borderWidth: 1,
    borderColor: colors.stage.border,
  },
  gridRow: {
    flexDirection: 'row',
    gap: spacing.compact,
  },
  tileBone: {
    flex: 1,
    height: 118,
    borderRadius: radii.lg,
    backgroundColor: colors.stage.elevated,
    borderWidth: 1,
    borderColor: colors.stage.border,
  },
  errorCenter: {
    paddingTop: spacing[3],
  },
  errorCard: {
    backgroundColor: colors.stage.elevated,
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.36)',
    borderRadius: radii.xl,
    padding: spacing[3],
    alignItems: 'center',
    gap: spacing.compact,
  },
  errorOrb: {
    width: 60,
    height: 60,
    borderRadius: radii.md,
    backgroundColor: 'rgba(185, 28, 28, 0.24)',
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.42)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorHeadline: {
    ...typography.h3,
    color: colors.stage.textPrimary,
  },
  errorBody: {
    ...typography.body,
    color: colors.stage.textSecondary,
    textAlign: 'center',
  },
  errorActions: {
    flexDirection: 'row',
    gap: spacing[1],
    marginTop: 4,
  },
  secondaryBtn: {
    minHeight: 44,
    paddingHorizontal: spacing[2],
    borderRadius: radii.md,
    backgroundColor: colors.stage.chip,
    borderWidth: 1,
    borderColor: colors.stage.border,
    justifyContent: 'center',
  },
  secondaryBtnText: {
    ...typography.label,
    color: colors.stage.textPrimary,
  },
  retryBtn: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: spacing[2],
    borderRadius: radii.md,
    backgroundColor: colors.brand.primary,
  },
  primaryBtnText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.brand.onPrimary,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.compact,
    paddingVertical: 9,
  },
  bannerText: {
    flex: 1,
    ...typography.caption,
    fontWeight: fontWeights.semibold,
  },
  bannerActionBtn: {
    minHeight: 30,
    paddingHorizontal: 10,
    borderRadius: radii.md,
    backgroundColor: colors.stage.background,
    borderWidth: 1,
    justifyContent: 'center',
  },
  bannerActionText: {
    ...typography.micro,
  },
  endedCard: {
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.36)',
    padding: spacing.compact,
    gap: spacing.compact,
  },
  endedCopy: {
    gap: 2,
  },
  endedTitle: {
    ...typography.label,
    color: '#FCD34D',
  },
  endedMessage: {
    ...typography.caption,
    color: colors.stage.textSecondary,
  },
  endedBtn: {
    minHeight: 42,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing[2],
  },
  endedBtnText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.brand.onPrimary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
