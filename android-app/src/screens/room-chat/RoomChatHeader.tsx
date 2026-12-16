import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ArrowLeft, MessageSquare } from 'lucide-react-native';
import { AudioWaveform } from '@/components/foundation/AudioWaveform';
import {
  colors,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  spacing,
  tabularNums,
  typography,
} from '@/theme';

export function RoomChatHeader({
  messageCount,
  onBack,
}: {
  messageCount: number;
  onBack: () => void;
}) {
  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <Pressable
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel="Back to live room"
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
        </Pressable>

        <View style={styles.copyCol}>
          <View style={styles.titleLine}>
            <Text style={styles.title}>Room Chat</Text>
            <View style={styles.liveChip}>
              <AudioWaveform
                active
                barCount={3}
                height={10}
                barWidth={2}
                gap={1.5}
                activeColor={colors.status.live}
              />
              <Text style={styles.liveText}>LIVE</Text>
            </View>
          </View>
          <Text numberOfLines={1} style={styles.subtitle}>
            Tap any avatar for profile · Flag icon to report
          </Text>
        </View>

        <View style={styles.countPill}>
          <MessageSquare size={13} strokeWidth={iconTokens.strokeWidth} color={colors.accent.primaryText} />
          <Text style={[styles.countText, tabularNums]}>{messageCount}</Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[1],
    paddingBottom: spacing.compact,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    backgroundColor: colors.bg.surface,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  backBtn: {
    width: layoutTokens.mobile.minTouchTarget,
    height: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copyCol: {
    flex: 1,
    gap: 2,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    ...typography.h2,
    color: colors.text.primary,
  },
  liveChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.full,
    backgroundColor: colors.status.liveSubtle,
    borderWidth: 1,
    borderColor: colors.status.liveBorder,
  },
  liveText: {
    ...typography.micro,
    color: colors.status.live,
  },
  subtitle: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  countPill: {
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    borderRadius: radii.full,
    backgroundColor: colors.accent.subtle,
    borderWidth: 1,
    borderColor: colors.accent.border,
  },
  countText: {
    ...typography.micro,
    color: colors.accent.primaryText,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
