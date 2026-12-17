import React, { useEffect, useRef } from 'react';
import { Animated, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Sparkles, X } from 'lucide-react-native';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { getPresetAvatar } from '@/constants/avatars';
import { GiftArtwork } from '@/screens/room-gifts/GiftArtwork';
import {
  colors,
  fontWeights,
  gradients,
  motion,
  radii,
  shadows,
  spacing,
  tabularNums,
  typography,
} from '@/theme';
import type { RoomGiftDeliveredEvent } from '@/types/api';

const DISPLAY_DURATION_MS = 4200;

export interface LiveRoomGiftToastProps {
  gift: RoomGiftDeliveredEvent | null;
  onDismiss: (giftTransactionId: string) => void;
  onPressGift?: () => void;
}

/**
 * Floating real-time gift celebration banner rendered over the Live Voice Room stage
 * upon `room.gift.delivered` WebSocket commit events (deduplicated by `giftTransactionId`).
 */
export function LiveRoomGiftToast({
  gift,
  onDismiss,
  onPressGift,
}: LiveRoomGiftToastProps) {
  const translateY = useRef(new Animated.Value(-20)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(0.94)).current;

  useEffect(() => {
    if (!gift) return;

    translateY.setValue(-18);
    opacity.setValue(0);
    scale.setValue(0.94);

    Animated.parallel([
      Animated.spring(translateY, {
        toValue: 0,
        useNativeDriver: true,
        speed: 18,
        bounciness: 7,
      }),
      Animated.spring(scale, {
        toValue: 1,
        useNativeDriver: true,
        speed: 18,
        bounciness: 8,
      }),
      Animated.timing(opacity, {
        toValue: 1,
        duration: motion.durations.fast,
        useNativeDriver: true,
      }),
    ]).start();

    const timer = setTimeout(() => {
      Animated.timing(opacity, {
        toValue: 0,
        duration: 220,
        useNativeDriver: true,
      }).start(() => {
        onDismiss(gift.giftTransactionId);
      });
    }, DISPLAY_DURATION_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [gift, onDismiss, opacity, scale, translateY]);

  if (!gift) return null;

  const senderAvatar = getPresetAvatar(gift.sender.avatarId);

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        styles.container,
        {
          opacity,
          transform: [{ translateY }, { scale }],
        },
      ]}
    >
      <Pressable
        onPress={() => {
          onDismiss(gift.giftTransactionId);
          onPressGift?.();
        }}
        accessibilityRole="button"
        accessibilityLabel={`${gift.sender.displayName} sent ${gift.quantity}x ${gift.giftName} to ${gift.recipient.displayName}`}
        style={({ pressed }) => [styles.pressWrap, pressed && styles.pressed]}
      >
        <SoftGradientSurface
          colors={gradients.stageAurora.colors}
          start={gradients.stageAurora.start}
          end={gradients.stageAurora.end}
          borderRadius={radii.xl}
          style={styles.card}
        >
          <View style={styles.leftArtwork}>
            <GiftArtwork
              iconKey={gift.iconKey}
              tier={gift.category === 'vip' || gift.category === 'spotlight' ? 'featured' : 'standard'}
              size={44}
            />
          </View>

          <View style={styles.copy}>
            <View style={styles.badgeRow}>
              <Sparkles size={11} color={colors.accent.highlight} />
              <Text style={styles.eyebrow}>LIVE GIFT DELIVERED</Text>
            </View>
            <View style={styles.senderRow}>
              <Image source={senderAvatar.image} style={styles.senderAvatar} />
              <Text numberOfLines={1} style={styles.headline}>
                {gift.sender.displayName}{' '}
                <Text style={styles.qtyAccent}>sent {gift.quantity}x {gift.giftName}</Text>
              </Text>
            </View>
            <Text numberOfLines={1} style={[styles.subline, tabularNums]}>
              To {gift.recipient.displayName} · {gift.totalCoinCost.toLocaleString()} demo coins
            </Text>
          </View>

          <Pressable
            onPress={(e) => {
              e.stopPropagation?.();
              onDismiss(gift.giftTransactionId);
            }}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Dismiss gift notification"
            style={styles.closeBtn}
          >
            <X size={15} color={colors.text.secondary} />
          </Pressable>
        </SoftGradientSurface>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginTop: 4,
  },
  pressWrap: {
    borderRadius: radii.xl,
    ...shadows.glowPurple,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.compact,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: colors.accent.highlightBorder,
    gap: 10,
  },
  leftArtwork: {
    flexShrink: 0,
  },
  copy: {
    flex: 1,
    gap: 2,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  eyebrow: {
    ...typography.micro,
    fontWeight: fontWeights.bold,
    color: colors.accent.highlight,
    letterSpacing: 0.7,
  },
  senderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  senderAvatar: {
    width: 18,
    height: 18,
    borderRadius: radii.full,
  },
  headline: {
    flex: 1,
    ...typography.caption,
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  qtyAccent: {
    color: colors.accent.highlight,
  },
  subline: {
    ...typography.caption,
    fontSize: 11,
    color: colors.text.secondary,
  },
  closeBtn: {
    width: 28,
    height: 28,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(11, 7, 21, 0.35)',
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
