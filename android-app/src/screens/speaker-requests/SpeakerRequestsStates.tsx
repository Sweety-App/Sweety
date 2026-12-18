import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Hand, RefreshCw, WifiOff } from 'lucide-react-native';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { colors, fontWeights, gradients, iconTokens, motion, radii, spacing, typography } from '@/theme';

export function SpeakerRequestsEmptyIllustration() {
  return (
    <SoftGradientSurface
      colors={gradients.stagePlum.colors}
      start={gradients.stagePlum.start}
      end={gradients.stagePlum.end}
      borderRadius={radii.xl}
      style={styles.emptyCard}
    >
      <View style={styles.illustrationBox}>
        <Svg width={104} height={104} viewBox="0 0 104 104" style={StyleSheet.absoluteFill}>
          <Defs>
            <RadialGradient id="reqHalo" cx="50%" cy="50%" r="50%">
              <Stop offset="0%" stopColor={colors.brand.primary} stopOpacity="0.42" />
              <Stop offset="100%" stopColor={colors.stage.elevated} stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Circle cx="52" cy="52" r="50" fill="url(#reqHalo)" />
          <Circle cx="52" cy="52" r="36" stroke="rgba(232, 106, 74, 0.45)" strokeWidth="1.5" strokeDasharray="4 4" fill="none" />
        </Svg>
        <View style={styles.handOrb}>
          <Hand size={28} strokeWidth={iconTokens.strokeWidth} color={colors.brand.accent} />
        </View>
      </View>

      <Text style={styles.title}>No pending speaker requests</Text>
      <Text style={styles.body}>
        When listeners raise their hand to speak, they will appear right here for quick approval.
      </Text>
    </SoftGradientSurface>
  );
}

export function SpeakerRequestsErrorCard({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <View style={styles.errorCard}>
      <View style={styles.errorOrb}>
        <WifiOff size={24} strokeWidth={iconTokens.strokeWidth} color="#FCA5A5" />
      </View>
      <Text style={styles.title}>Could not load speaker requests</Text>
      <Text style={styles.body}>{message}</Text>
      <Pressable
        onPress={onRetry}
        accessibilityRole="button"
        style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
      >
        <RefreshCw size={15} strokeWidth={2} color={colors.brand.onPrimary} />
        <Text style={styles.retryText}>Retry</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  emptyCard: {
    borderWidth: 1,
    borderColor: colors.stage.border,
    padding: spacing[3],
    alignItems: 'center',
    gap: spacing.compact,
  },
  illustrationBox: {
    width: 104,
    height: 104,
    alignItems: 'center',
    justifyContent: 'center',
  },
  handOrb: {
    width: 58,
    height: 58,
    borderRadius: radii.md,
    backgroundColor: 'rgba(184, 13, 72, 0.24)',
    borderWidth: 1.5,
    borderColor: 'rgba(232, 106, 74, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorCard: {
    backgroundColor: colors.stage.elevated,
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.38)',
    borderRadius: radii.xl,
    padding: spacing[3],
    alignItems: 'center',
    gap: spacing.compact,
  },
  errorOrb: {
    width: 56,
    height: 56,
    borderRadius: radii.md,
    backgroundColor: 'rgba(185, 28, 28, 0.24)',
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.38)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    ...typography.h3,
    color: colors.stage.textPrimary,
    textAlign: 'center',
  },
  body: {
    ...typography.body,
    color: colors.stage.textSecondary,
    textAlign: 'center',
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
  retryText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.brand.onPrimary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
