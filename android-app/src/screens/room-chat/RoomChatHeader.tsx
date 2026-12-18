import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ArrowLeft, MessageSquare, Wifi, WifiOff } from 'lucide-react-native';
import { AudioWaveform } from '@/components/foundation/AudioWaveform';
import type { MessagingSocketConnectionState } from '@/services/realtime/messagingSocket';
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
  connectionState = 'connected',
  onBack,
  onReconnect,
}: {
  messageCount: number;
  connectionState?: MessagingSocketConnectionState;
  onBack: () => void;
  onReconnect?: () => void;
}) {
  const isLive = connectionState === 'connected';
  const isConnecting = connectionState === 'connecting' || connectionState === 'reconnecting';

  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <Pressable
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel="Back to live room"
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.stage.textPrimary} />
        </Pressable>

        <View style={styles.copyCol}>
          <View style={styles.titleLine}>
            <Text style={styles.title}>Room Chat</Text>
            <Pressable
              onPress={!isLive ? onReconnect : undefined}
              disabled={isLive || !onReconnect}
              style={[
                styles.liveChip,
                !isLive && styles.offlineChip,
              ]}
            >
              {isLive ? (
                <AudioWaveform
                  active
                  barCount={3}
                  height={10}
                  barWidth={2}
                  gap={1.5}
                  activeColor="#6EE7B7"
                />
              ) : isConnecting ? (
                <Wifi size={11} color="#FCD34D" />
              ) : (
                <WifiOff size={11} color="#FCA5A5" />
              )}
              <Text
                style={[
                  styles.liveText,
                  !isLive && {
                    color: isConnecting ? '#FCD34D' : '#FCA5A5',
                  },
                ]}
              >
                {isLive ? 'LIVE' : isConnecting ? 'SYNC' : 'OFFLINE'}
              </Text>
            </Pressable>
          </View>
          <Text numberOfLines={1} style={styles.subtitle}>
            Tap any avatar for profile · Menu to report or block
          </Text>
        </View>

        <View style={styles.countPill}>
          <MessageSquare size={13} strokeWidth={iconTokens.strokeWidth} color={colors.brand.accent} />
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
    borderBottomColor: colors.stage.border,
    backgroundColor: colors.stage.elevated,
  },
  row: {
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
    color: colors.stage.textPrimary,
  },
  liveChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.md,
    backgroundColor: 'rgba(21, 128, 61, 0.24)',
    borderWidth: 1,
    borderColor: 'rgba(110, 231, 183, 0.4)',
  },
  offlineChip: {
    backgroundColor: colors.stage.chip,
    borderColor: colors.stage.border,
  },
  liveText: {
    ...typography.micro,
    color: '#6EE7B7',
  },
  subtitle: {
    ...typography.caption,
    color: colors.stage.textSecondary,
  },
  countPill: {
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    borderRadius: radii.md,
    backgroundColor: 'rgba(184, 13, 72, 0.24)',
    borderWidth: 1,
    borderColor: 'rgba(232, 106, 74, 0.45)',
  },
  countText: {
    ...typography.micro,
    color: '#FDE68A',
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
