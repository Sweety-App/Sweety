import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Image, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { Check, Crown, MicOff, Shield, User } from 'lucide-react-native';
import { AVATAR_IDS, PRESET_AVATARS, getPresetAvatar, type AvatarId } from '@/constants/avatars';
import {
  brandColors,
  colors,
  fontWeights,
  iconTokens,
  motion,
  radii,
  spacing,
  stageColors,
  typography,
} from '@/theme';
import type { RoomRole } from '@/types/api';

export type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

const SIZE_MAP: Record<AvatarSize, number> = {
  xs: 28,
  sm: 36,
  md: 44,
  lg: 56,
  xl: 76,
};

export interface AvatarWithPresenceProps {
  name: string;
  avatarId?: string | null;
  size?: AvatarSize | number;
  online?: boolean;
  speaking?: boolean;
  muted?: boolean;
  roleBadge?: RoomRole | null;
  tone?: 'light' | 'stage';
  ringColor?: string;
  style?: ViewStyle;
}

/**
 * Circular avatar with optional live speaking ring, online presence dot, mute chip, or host/mod mark.
 */
export const AvatarWithPresence = React.memo(function AvatarWithPresence({
  name,
  avatarId,
  size = 'md',
  online = false,
  speaking = false,
  muted = false,
  roleBadge = null,
  tone = 'light',
  ringColor,
  style,
}: AvatarWithPresenceProps) {
  const px = typeof size === 'number' ? size : SIZE_MAP[size];
  const preset = getPresetAvatar(avatarId);
  const surfaceBg = tone === 'stage' ? stageColors.elevated : colors.bg.surface;
  const ringBorder = ringColor ?? (speaking ? brandColors.accent : 'transparent');
  const pulseAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!speaking || muted) {
      pulseAnim.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: motion.durations.pulseHalo * 0.5,
          easing: Easing.out(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 0,
          duration: motion.durations.pulseHalo * 0.5,
          easing: Easing.in(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [muted, pulseAnim, speaking]);

  const pulseScale = pulseAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 1.14] });
  const pulseOpacity = pulseAnim.interpolate({ inputRange: [0, 1], outputRange: [0.65, 0.14] });
  const outerPx = px + (speaking || ringColor ? 8 : 0);

  return (
    <View
      style={[
        styles.outer,
        {
          width: outerPx,
          height: outerPx,
        },
        style,
      ]}
    >
      {speaking && !muted ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.halo,
            {
              width: outerPx,
              height: outerPx,
              borderRadius: radii.md,
              borderColor: brandColors.accent,
              transform: [{ scale: pulseScale }],
              opacity: pulseOpacity,
            },
          ]}
        />
      ) : null}

      <View
        style={[
          styles.frame,
          {
            width: outerPx,
            height: outerPx,
            borderRadius: radii.md,
            borderWidth: speaking && !muted ? 2.5 : ringColor ? 2 : 0,
            borderColor: ringBorder,
          },
        ]}
      >
        <View
          style={[
            styles.circle,
            {
              width: px,
              height: px,
              borderRadius: radii.md,
              backgroundColor: tone === 'stage' ? stageColors.chip : colors.bg.subtle,
            },
          ]}
        >
          <Image
            source={preset.image}
            resizeMode="cover"
            accessibilityLabel={`${name} avatar`}
            style={{ width: px, height: px, borderRadius: radii.md }}
          />
        </View>
      </View>

      {muted ? (
        <View style={[styles.cornerBadge, styles.mutedBg, { borderColor: surfaceBg }]}>
          <MicOff size={10} strokeWidth={2.2} color={brandColors.onPrimary} />
        </View>
      ) : online ? (
        <View style={[styles.onlineDot, { borderColor: surfaceBg }]} />
      ) : roleBadge === 'host' ? (
        <View style={[styles.cornerBadge, styles.hostBg, { borderColor: surfaceBg }]}>
          <Crown size={10} strokeWidth={2.2} color={brandColors.onPrimary} />
        </View>
      ) : roleBadge === 'moderator' ? (
        <View style={[styles.cornerBadge, styles.modBg, { borderColor: surfaceBg }]}>
          <Shield size={10} strokeWidth={2.2} color={brandColors.onPrimary} />
        </View>
      ) : null}
    </View>
  );
});

export interface AvatarPickerGridProps {
  value: AvatarId | null;
  onChange: (avatarId: AvatarId) => void;
  previewName?: string;
  helperText?: string;
}

/**
 * Clean 5-avatar selection card with live preview for onboarding and profile editing.
 */
export function AvatarPickerGrid({
  value,
  onChange,
  previewName = 'Your profile',
  helperText = 'Choose one of Tweo’s five studio portraits',
}: AvatarPickerGridProps) {
  const selectedPreset = value && (AVATAR_IDS as readonly string[]).includes(value)
    ? getPresetAvatar(value)
    : null;

  return (
    <View style={styles.pickerCard}>
      <View style={styles.previewRow}>
        {selectedPreset ? (
          <View style={styles.previewRing}>
            <Image
              source={selectedPreset.image}
              resizeMode="cover"
              accessibilityLabel={`${previewName} ${selectedPreset.label}`}
              style={styles.previewImg}
            />
          </View>
        ) : (
          <View style={styles.previewEmpty}>
            <User size={28} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
          </View>
        )}
        <View style={styles.previewCopy}>
          <Text style={styles.previewTitle}>
            {selectedPreset ? `${selectedPreset.label} selected` : 'Pick your portrait'}
          </Text>
          <Text style={styles.previewSub}>{helperText}</Text>
        </View>
      </View>

      <View style={styles.optionRow} accessibilityRole="radiogroup">
        {PRESET_AVATARS.map((item) => {
          const isSelected = item.id === value;
          return (
            <Pressable
              key={item.id}
              onPress={() => onChange(item.id)}
              accessibilityRole="radio"
              accessibilityState={{ selected: isSelected }}
              accessibilityLabel={`Select ${item.label}`}
              style={({ pressed }) => [
                styles.optionTile,
                isSelected && styles.optionTileSelected,
                pressed && !isSelected && styles.pressed,
              ]}
            >
              <Image source={item.image} resizeMode="cover" style={styles.optionImg} />
              {isSelected ? (
                <View style={styles.checkBadge}>
                  <Check size={11} strokeWidth={2.8} color={brandColors.onPrimary} />
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  halo: {
    position: 'absolute',
    borderWidth: 2,
  },
  frame: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  circle: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  onlineDot: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 12,
    height: 12,
    borderRadius: radii.md,
    backgroundColor: '#16A34A',
    borderWidth: 2,
  },
  cornerBadge: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    width: 18,
    height: 18,
    borderRadius: radii.md,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mutedBg: {
    backgroundColor: colors.status.danger,
  },
  hostBg: {
    backgroundColor: colors.status.coins,
  },
  modBg: {
    backgroundColor: brandColors.accent,
  },
  pickerCard: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    padding: spacing[2],
    gap: spacing[2],
  },
  previewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  previewRing: {
    width: 72,
    height: 72,
    borderRadius: radii.md,
    borderWidth: 2.5,
    borderColor: brandColors.primary,
    padding: 3,
    backgroundColor: brandColors.secondaryBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewImg: {
    width: 62,
    height: 62,
    borderRadius: radii.md,
  },
  previewEmpty: {
    width: 72,
    height: 72,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.border.strong,
    backgroundColor: colors.bg.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewCopy: {
    flex: 1,
    gap: 2,
  },
  previewTitle: {
    ...typography.label,
    color: colors.text.primary,
    fontWeight: fontWeights.bold,
  },
  previewSub: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  optionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing[1],
  },
  optionTile: {
    position: 'relative',
    width: 54,
    height: 54,
    borderRadius: radii.md,
    borderWidth: 2,
    borderColor: colors.border.subtle,
    backgroundColor: colors.bg.subtle,
    padding: 2,
  },
  optionTileSelected: {
    borderColor: brandColors.primary,
    backgroundColor: brandColors.secondaryBg,
  },
  optionImg: {
    width: '100%',
    height: '100%',
    borderRadius: radii.md,
  },
  checkBadge: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    width: 19,
    height: 19,
    borderRadius: radii.md,
    backgroundColor: brandColors.primary,
    borderWidth: 2,
    borderColor: colors.bg.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.78,
  },
});
