import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Hand, RefreshCw, WifiOff } from 'lucide-react-native';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { colors, fontWeights, gradients, iconTokens, motion, radii, spacing, typography } from '@/theme';

export function SpeakerRequestsEmptyIllustration() {
  return (
    <SoftGradientSurface
      colors={gradients.studioSurface.colors}
      start={gradients.studioSurface.start}
      end={gradients.studioSurface.end}
      borderRadius={radii.xl}
      style={styles.emptyCard}
    >
      <View style={styles.illustrationBox}>
        <Svg width={104} height={104} viewBox="0 0 104 104" style={StyleSheet.absoluteFill}>
          <Defs>
            <RadialGradient id="reqHalo" cx="50%" cy="50%" r="50%">
              <Stop offset="0%" stopColor={colors.accent.primary} stopOpacity="0.35" />
              <Stop offset="100%" stopColor={colors.bg.surface} stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Circle cx="52" cy="52" r="50" fill="url(#reqHalo)" />
          <Circle cx="52" cy="52" r="36" stroke={colors.accent.border} strokeWidth="1.5" strokeDasharray="4 4" fill="none" />
        </Svg>
        <View style={styles.handOrb}>
          <Hand size={28} strokeWidth={iconTokens.strokeWidth} color={colors.accent.primaryText} />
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
        <WifiOff size={24} strokeWidth={iconTokens.strokeWidth} color={colors.status.danger} />
      </View>
      <Text style={styles.title}>Could not load speaker requests</Text>
      <Text style={styles.body}>{message}</Text>
      <Pressable
        onPress={onRetry}
        accessibilityRole="button"
        style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
      >
        <RefreshCw size={15} strokeWidth={2} color={colors.text.primary} />
        <Text style={styles.retryText}>Retry</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  emptyCard: {
    borderWidth: 1,
    borderColor: colors.border.glass,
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
    borderRadius: radii.full,
    backgroundColor: colors.accent.subtle,
    borderWidth: 1.5,
    borderColor: colors.accent.border,
    alignItems: 'center',
    justifyContent: 'center',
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
  errorOrb: {
    width: 56,
    height: 56,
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
  retryBtn: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: spacing[2],
    borderRadius: radii.full,
    backgroundColor: colors.accent.primary,
  },
  retryText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
