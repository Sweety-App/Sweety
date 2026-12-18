import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { AlertTriangle, ArrowLeft, Mic } from 'lucide-react-native';
import {
  colors,
  fontWeights,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  spacing,
  tabularNums,
  typography,
} from '@/theme';

export interface SpeakerRequestsHeaderProps {
  openSeats: number;
  maxSpeakers: number;
  queueCount: number;
  onBack: () => void;
}

export function SpeakerRequestsHeader({
  openSeats,
  maxSpeakers,
  queueCount,
  onBack,
}: SpeakerRequestsHeaderProps) {
  const occupiedSeats = Math.max(0, maxSpeakers - openSeats);
  const ratio = maxSpeakers > 0 ? Math.min(1, occupiedSeats / maxSpeakers) : 1;
  const stageFull = openSeats <= 0;

  return (
    <View style={styles.wrap}>
      <View style={styles.topRow}>
        <Pressable
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel="Back to live room"
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.stage.textPrimary} />
        </Pressable>

        <View style={styles.titleCol}>
          <Text style={styles.title}>Speaker Requests</Text>
          <Text style={styles.subtitle}>Manage listeners raising hands for stage seats</Text>
        </View>

        <View style={styles.queueBadge}>
          <Text style={[styles.queueText, tabularNums]}>{queueCount} waiting</Text>
        </View>
      </View>

      <View style={styles.gaugeCard}>
        <View style={styles.gaugeTop}>
          <View style={styles.gaugeLabelRow}>
            <Mic
              size={14}
              strokeWidth={iconTokens.strokeWidth}
              color={stageFull ? '#FCD34D' : colors.brand.accent}
            />
            <Text style={[styles.gaugeTitle, tabularNums]}>
              {openSeats} of {maxSpeakers} stage {openSeats === 1 ? 'seat' : 'seats'} open
            </Text>
          </View>
          <Text
            style={[
              styles.gaugeStatus,
              { color: stageFull ? '#FCD34D' : colors.brand.accent },
            ]}
          >
            {stageFull ? 'STAGE FULL' : 'OPEN'}
          </Text>
        </View>

        <View style={styles.track}>
          <View
            style={[
              styles.fill,
              {
                width: `${Math.round(ratio * 100)}%`,
                backgroundColor: stageFull ? '#FCD34D' : colors.brand.accent,
              },
            ]}
          />
        </View>
      </View>

      {stageFull && queueCount > 0 ? (
        <View style={styles.fullBanner}>
          <AlertTriangle size={16} strokeWidth={iconTokens.strokeWidth} color="#FCD34D" />
          <Text style={styles.fullText}>
            All speaker seats are occupied. Move a current speaker to the audience before approving.
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[1],
    paddingBottom: spacing.compact,
    gap: spacing.compact,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  backBtn: {
    width: layoutTokens.mobile.minTouchTarget,
    height: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.md,
    backgroundColor: colors.stage.chip,
    borderWidth: 1,
    borderColor: colors.stage.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleCol: {
    flex: 1,
    gap: 1,
  },
  title: {
    ...typography.h2,
    color: colors.stage.textPrimary,
  },
  subtitle: {
    ...typography.caption,
    color: colors.stage.textSecondary,
  },
  queueBadge: {
    backgroundColor: 'rgba(184, 13, 72, 0.24)',
    borderWidth: 1,
    borderColor: 'rgba(232, 106, 74, 0.45)',
    borderRadius: radii.md,
    paddingHorizontal: spacing.compact,
    paddingVertical: 5,
  },
  queueText: {
    ...typography.micro,
    color: '#FDE68A',
  },
  gaugeCard: {
    backgroundColor: colors.stage.elevated,
    borderWidth: 1,
    borderColor: colors.stage.border,
    borderRadius: radii.lg,
    padding: spacing.compact,
    gap: 8,
  },
  gaugeTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[1],
  },
  gaugeLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  gaugeTitle: {
    ...typography.label,
    fontSize: 13,
    color: colors.stage.textPrimary,
  },
  gaugeStatus: {
    ...typography.micro,
  },
  track: {
    height: 6,
    borderRadius: radii.md,
    backgroundColor: colors.stage.chip,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: radii.md,
  },
  fullBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(252, 211, 77, 0.42)',
    borderRadius: radii.md,
    paddingHorizontal: spacing.compact,
    paddingVertical: 10,
  },
  fullText: {
    flex: 1,
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: '#FCD34D',
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
