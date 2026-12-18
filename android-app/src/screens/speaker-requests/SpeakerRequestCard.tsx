import React from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Check, Clock, Hand, X } from 'lucide-react-native';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { getPresetAvatar } from '@/constants/avatars';
import {
  colors,
  fontWeights,
  gradients,
  iconTokens,
  motion,
  radii,
  spacing,
  tabularNums,
  typography,
} from '@/theme';
import type { SpeakerRequestItem } from '@/types/api';

function formatRequestTime(item: SpeakerRequestItem): string {
  const raw = item.requestedAt ?? item.createdAt;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return 'Just now';
  return parsed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const SpeakerRequestCard = React.memo(function SpeakerRequestCard({
  item,
  openSeats,
  isApprovingThis,
  isRejectingThis,
  isBusyAny,
  onOpenProfile,
  onApprove,
  onDecline,
}: {
  item: SpeakerRequestItem;
  openSeats: number;
  isApprovingThis: boolean;
  isRejectingThis: boolean;
  isBusyAny: boolean;
  onOpenProfile: (userId: string) => void;
  onApprove: (requestId: string) => void;
  onDecline: (requestId: string) => void;
}) {
  const avatar = getPresetAvatar(item.user.avatarId);
  const approveDisabled = openSeats <= 0 || isBusyAny;

  return (
    <View style={styles.card}>
      <Pressable
        onPress={() => onOpenProfile(item.user.id)}
        accessibilityRole="button"
        accessibilityLabel={`View profile of ${item.user.displayName}`}
        style={({ pressed }) => [styles.identityTrigger, pressed && styles.pressed]}
      >
        <View style={styles.avatarAnchor}>
          <Image source={avatar.image} style={styles.avatar} />
          <View style={styles.handPin}>
            <Hand size={10} strokeWidth={2.2} color={colors.brand.onPrimary} />
          </View>
        </View>

        <View style={styles.copyCol}>
          <Text numberOfLines={1} style={styles.name}>
            {item.user.displayName}
          </Text>
          <Text numberOfLines={1} style={styles.handle}>
            @{item.user.username}
          </Text>
          <View style={styles.timeRow}>
            <Clock size={11} strokeWidth={iconTokens.strokeWidth} color={colors.stage.textMuted} />
            <Text style={[styles.timeText, tabularNums]}>
              Requested at {formatRequestTime(item)}
            </Text>
          </View>
        </View>
      </Pressable>

      <View style={styles.actionsRow}>
        <Pressable
          onPress={() => onDecline(item.id)}
          disabled={isBusyAny}
          accessibilityRole="button"
          accessibilityLabel={`Decline speaker request from ${item.user.displayName}`}
          style={({ pressed }) => [
            styles.declineBtn,
            pressed && !isBusyAny && styles.pressed,
            isBusyAny && styles.disabled,
          ]}
        >
          {isRejectingThis ? (
            <ActivityIndicator size="small" color={colors.stage.textSecondary} />
          ) : (
            <>
              <X size={15} strokeWidth={2.1} color={colors.stage.textSecondary} />
              <Text style={styles.declineText}>Decline</Text>
            </>
          )}
        </Pressable>

        <Pressable
          onPress={() => onApprove(item.id)}
          disabled={approveDisabled}
          accessibilityRole="button"
          accessibilityLabel={`Approve speaker request from ${item.user.displayName}`}
          style={({ pressed }) => [
            styles.approveFlex,
            pressed && !approveDisabled && styles.pressed,
            approveDisabled && styles.disabled,
          ]}
        >
          <SoftGradientSurface
            colors={
              approveDisabled
                ? [colors.stage.chip, colors.stage.chip]
                : gradients.mintLive.colors
            }
            start={gradients.mintLive.start}
            end={gradients.mintLive.end}
            borderRadius={radii.md}
            style={styles.approveBtn}
          >
            {isApprovingThis ? (
              <ActivityIndicator size="small" color={colors.brand.onPrimary} />
            ) : (
              <>
                <Check
                  size={15}
                  strokeWidth={2.4}
                  color={approveDisabled ? colors.stage.textMuted : colors.brand.onPrimary}
                />
                <Text
                  style={[
                    styles.approveText,
                    approveDisabled && { color: colors.stage.textMuted },
                  ]}
                >
                  Approve
                </Text>
              </>
            )}
          </SoftGradientSurface>
        </Pressable>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.stage.elevated,
    borderWidth: 1,
    borderColor: colors.stage.border,
    borderRadius: radii.lg,
    padding: spacing[2],
    gap: spacing.compact,
  },
  identityTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  avatarAnchor: {
    position: 'relative',
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: radii.md,
    borderWidth: 2,
    borderColor: 'rgba(232, 106, 74, 0.5)',
    backgroundColor: colors.stage.chip,
  },
  handPin: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    width: 20,
    height: 20,
    borderRadius: radii.md,
    backgroundColor: colors.brand.primary,
    borderWidth: 2,
    borderColor: colors.stage.elevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copyCol: {
    flex: 1,
    gap: 2,
  },
  name: {
    ...typography.label,
    fontSize: 15,
    color: colors.stage.textPrimary,
  },
  handle: {
    ...typography.caption,
    color: colors.brand.accent,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
  },
  timeText: {
    ...typography.caption,
    fontSize: 11,
    color: colors.stage.textMuted,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  declineBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: radii.md,
    backgroundColor: colors.stage.chip,
    borderWidth: 1,
    borderColor: colors.stage.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  declineText: {
    ...typography.label,
    fontSize: 13,
    color: colors.stage.textSecondary,
  },
  approveFlex: {
    flex: 1,
  },
  approveBtn: {
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  approveText: {
    ...typography.label,
    fontSize: 13,
    fontWeight: fontWeights.extrabold,
    color: colors.brand.onPrimary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
  disabled: {
    opacity: 0.55,
  },
});
