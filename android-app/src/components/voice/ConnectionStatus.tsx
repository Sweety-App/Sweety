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
    bg: 'rgba(232, 106, 74, 0.16)',
    border: 'rgba(232, 106, 74, 0.42)',
    text: '#E86A4A',
  },
  connecting: {
    label: 'Connecting...',
    bg: 'rgba(184, 13, 72, 0.22)',
    border: 'rgba(217, 56, 90, 0.44)',
    text: '#FFF9FB',
  },
  reconnecting: {
    label: 'Reconnecting...',
    bg: 'rgba(245, 158, 11, 0.16)',
    border: 'rgba(245, 158, 11, 0.40)',
    text: '#FCD34D',
  },
  ended: {
    label: 'Room Ended',
    bg: colors.stage.chip,
    border: colors.stage.border,
    text: colors.stage.textSecondary,
  },
  failed: {
    label: 'Audio Disconnected',
    bg: 'rgba(185, 28, 28, 0.24)',
    border: 'rgba(248, 113, 113, 0.42)',
    text: '#FCA5A5',
  },
  disconnected: {
    label: 'Disconnected',
    bg: colors.stage.chip,
    border: colors.stage.border,
    text: colors.stage.textMuted,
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
          <RefreshCw size={12} strokeWidth={2} color="#FFF9FB" />
          <Text style={[styles.pillText, { color: '#FFF9FB' }]}>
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
          <RouteIcon size={12} strokeWidth={iconTokens.strokeWidth} color={colors.stage.textSecondary} />
          <Text style={[styles.pillText, { color: colors.stage.textSecondary }]}>{routeLabel}</Text>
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
    borderRadius: radii.md,
    borderWidth: 1,
  },
  retryPill: {
    backgroundColor: colors.brand.primary,
    borderColor: colors.brand.heroEnd,
  },
  routePill: {
    backgroundColor: colors.stage.chip,
    borderColor: colors.stage.border,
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
