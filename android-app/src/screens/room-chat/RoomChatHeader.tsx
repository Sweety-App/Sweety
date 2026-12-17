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
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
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
                  activeColor={colors.status.live}
                />
              ) : isConnecting ? (
                <Wifi size={11} color={colors.accent.highlight} />
              ) : (
                <WifiOff size={11} color={colors.status.danger} />
              )}
              <Text
                style={[
                  styles.liveText,
                  !isLive && {
                    color: isConnecting ? colors.accent.highlight : colors.status.danger,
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
  offlineChip: {
    backgroundColor: colors.bg.elevated,
    borderColor: colors.border.default,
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
