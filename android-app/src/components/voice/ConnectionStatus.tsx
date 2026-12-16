import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Bluetooth, Headphones, Radio, RefreshCw, Volume2, WifiOff } from 'lucide-react-native';
import {
  colors,
  fontWeights,
  iconTokens,
  motion,
  radii,
  spacing,
  typography,
} from '@/theme';
import type {
  VoiceAudioOutputRoute,
  VoiceConnectionState,
  VoiceNetworkQuality,
} from '@/services/voice/voice.types';

export interface ConnectionStatusProps {
  state: VoiceConnectionState;
  networkQuality?: VoiceNetworkQuality;
  audioOutput?: VoiceAudioOutputRoute;
  onCycleAudioOutput?: () => void;
  onRetryConnect?: () => void;
}

const STATE_CONFIG: Record<
  VoiceConnectionState,
  { label: string; bg: string; border: string; text: string }
> = {
  connected: {
    label: 'Live Audio',
    bg: colors.status.liveSubtle,
    border: colors.status.liveBorder,
    text: colors.status.live,
  },
  connecting: {
    label: 'Connecting...',
    bg: colors.accent.subtle,
    border: colors.accent.border,
    text: colors.accent.primaryText,
  },
  reconnecting: {
    label: 'Reconnecting...',
    bg: colors.status.warningSubtle,
    border: colors.status.warningBorder,
    text: colors.accent.highlight,
  },
  ended: {
    label: 'Room Ended',
    bg: colors.bg.subtle,
    border: colors.border.subtle,
    text: colors.text.secondary,
  },
  failed: {
    label: 'Audio Disconnected',
    bg: colors.status.dangerSubtle,
    border: colors.status.dangerBorder,
    text: colors.status.danger,
  },
  disconnected: {
    label: 'Disconnected',
    bg: colors.bg.subtle,
    border: colors.border.subtle,
    text: colors.text.muted,
  },
};

function renderRouteLabel(route: VoiceAudioOutputRoute): {
  label: string;
  Icon: typeof Volume2;
} {
  switch (route) {
    case 'bluetooth':
      return { label: 'Bluetooth', Icon: Bluetooth };
    case 'headset':
      return { label: 'Headset', Icon: Headphones };
    case 'earpiece':
      return { label: 'Earpiece', Icon: Volume2 };
    case 'speaker':
    default:
      return { label: 'Speaker', Icon: Volume2 };
  }
}

export const ConnectionStatus = React.memo(function ConnectionStatus({
  state,
  networkQuality = 'unknown',
  audioOutput = 'speaker',
  onCycleAudioOutput,
  onRetryConnect,
}: ConnectionStatusProps) {
  const cfg = STATE_CONFIG[state];
  const { label: routeLabel, Icon: RouteIcon } = renderRouteLabel(audioOutput);

  return (
    <View style={styles.row}>
      <View
        style={[
          styles.pill,
          {
            backgroundColor: cfg.bg,
            borderColor: cfg.border,
          },
        ]}
      >
        {state === 'reconnecting' ? (
          <RefreshCw size={12} strokeWidth={iconTokens.strokeWidth} color={cfg.text} />
        ) : state === 'failed' || state === 'ended' ? (
          <WifiOff size={12} strokeWidth={iconTokens.strokeWidth} color={cfg.text} />
        ) : (
          <Radio size={12} strokeWidth={iconTokens.strokeWidth} color={cfg.text} />
        )}
        <Text style={[styles.pillText, { color: cfg.text }]}>{cfg.label}</Text>
        {state === 'connected' && networkQuality === 'poor' ? (
          <Text style={[styles.qualityHint, { color: colors.accent.highlight }]}>· Weak network</Text>
        ) : null}
      </View>

      {(state === 'failed' || state === 'disconnected') && onRetryConnect ? (
        <Pressable
          onPress={onRetryConnect}
          style={({ pressed }) => [styles.pill, styles.retryPill, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel="Retry audio connection"
        >
          <RefreshCw size={12} strokeWidth={2} color={colors.accent.primaryText} />
          <Text style={[styles.pillText, { color: colors.accent.primaryText }]}>
            {state === 'failed' ? 'Retry' : 'Connect'}
          </Text>
        </Pressable>
      ) : null}

      {onCycleAudioOutput ? (
        <Pressable
          onPress={onCycleAudioOutput}
          style={({ pressed }) => [styles.pill, styles.routePill, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={`Audio output ${routeLabel}, tap to switch`}
        >
          <RouteIcon size={12} strokeWidth={iconTokens.strokeWidth} color={colors.text.secondary} />
          <Text style={[styles.pillText, { color: colors.text.secondary }]}>{routeLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  pill: {
    minHeight: 28,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing[1],
    paddingVertical: 4,
    borderRadius: radii.full,
    borderWidth: 1,
  },
  retryPill: {
    backgroundColor: colors.accent.subtle,
    borderColor: colors.accent.border,
  },
  routePill: {
    backgroundColor: colors.bg.elevated,
    borderColor: colors.border.subtle,
  },
  pillText: {
    ...typography.micro,
    fontWeight: fontWeights.bold,
  },
  qualityHint: {
    ...typography.micro,
    fontWeight: fontWeights.bold,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
