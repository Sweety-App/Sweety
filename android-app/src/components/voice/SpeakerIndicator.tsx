import React from 'react';
import { StyleSheet, View } from 'react-native';
import { AudioWaveform } from '@/components/foundation/AudioWaveform';
import { colors, radii } from '@/theme';

export interface SpeakerIndicatorProps {
  active: boolean;
  muted?: boolean;
  audioLevel?: number;
}

/**
 * Live audio waveform indicator for active stage speakers powered by `AudioWaveform`.
 */
export const SpeakerIndicator = React.memo(function SpeakerIndicator({
  active,
  muted = false,
  audioLevel = 0.6,
}: SpeakerIndicatorProps) {
  if (!active || muted) {
    return null;
  }

  return (
    <View style={styles.wrap} accessibilityLabel="Speaking">
      <AudioWaveform
        active
        muted={false}
        barCount={3}
        height={12}
        barWidth={2.5}
        gap={2}
        activeColor={colors.status.live}
        audioLevel={audioLevel}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: radii.md,
    backgroundColor: 'rgba(20, 11, 18, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(232, 106, 74, 0.45)',
  },
});
