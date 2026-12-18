import React from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { ArrowDownLeft, ArrowUpRight, ChevronRight, Sparkles } from 'lucide-react-native';
import {
  brandColors,
  colors,
  fontWeights,
  iconTokens,
  radii,
  spacing,
  tabularNums,
  typography,
} from '@/theme';
import type { WalletTransaction } from '@/types/api';
import { AvatarWithPresence } from './AvatarWithPresence';

export interface UserListItemProps {
  displayName: string;
  username: string;
  avatarId?: string | null;
  online?: boolean;
  subtitle?: string | null;
  badgeLabel?: string | null;
  onPress?: () => void;
  rightSlot?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

/**
 * Reusable social person row with crisp avatar presence, handle, optional status tag, and action slot.
 */
export const UserListItem = React.memo(function UserListItem({
  displayName,
  username,
  avatarId,
  online = false,
  subtitle,
  badgeLabel,
  onPress,
  rightSlot,
  style,
}: UserListItemProps) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      style={({ pressed }) => [
        styles.userRow,
        pressed && onPress && styles.rowPressed,
        style,
      ]}
    >
      <AvatarWithPresence name={displayName} avatarId={avatarId} size="md" online={online} />
      <View style={styles.copyCol}>
        <View style={styles.titleRow}>
          <Text numberOfLines={1} style={styles.displayName}>
            {displayName}
          </Text>
          {badgeLabel ? (
            <View style={styles.badgePill}>
              <Text style={styles.badgePillText}>{badgeLabel}</Text>
            </View>
          ) : null}
        </View>
        <Text numberOfLines={1} style={styles.subtitle}>
          {subtitle ?? `@${username}`}
        </Text>
      </View>
      {rightSlot ?? (onPress ? <ChevronRight size={18} color={colors.text.muted} /> : null)}
    </Pressable>
  );
});

export interface TransactionRowProps {
  item: WalletTransaction;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
}

/**
 * Tabular wallet ledger entry displaying credit/debit tone, amount delta, and balance after.
 */
export const TransactionRow = React.memo(function TransactionRow({
  item,
  onPress,
  style,
}: TransactionRowProps) {
  const isCredit = item.delta >= 0;
  const formattedDelta = `${isCredit ? '+' : ''}${item.delta.toLocaleString()}`;
  const isGift = item.entryType === 'gift_sent';
  const dateLabel = new Date(item.createdAt).toLocaleDateString();

  const iconPalette = isGift
    ? {
      bg: brandColors.secondaryBg,
      fg: brandColors.primary,
      Icon: ArrowUpRight,
    }
    : isCredit
      ? {
        bg: colors.status.successBg,
        fg: colors.status.success,
        Icon: ArrowDownLeft,
      }
      : {
        bg: colors.status.warningBg,
        fg: colors.status.warning,
        Icon: Sparkles,
      };

  const Icon = iconPalette.Icon;

  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      style={({ pressed }) => [
        styles.txRow,
        pressed && onPress && styles.rowPressed,
        style,
      ]}
    >
      <View style={[styles.txIconOrb, { backgroundColor: iconPalette.bg }]}>
        <Icon size={17} strokeWidth={iconTokens.strokeWidth} color={iconPalette.fg} />
      </View>

      <View style={styles.copyCol}>
        <Text numberOfLines={1} style={styles.txDesc}>
          {item.description}
        </Text>
        <Text numberOfLines={1} style={styles.txMeta}>
          {item.entryType.replace(/_/g, ' ')} · {dateLabel}
        </Text>
      </View>

      <View style={styles.txAmountCol}>
        <Text
          style={[
            styles.txDelta,
            tabularNums,
            { color: isCredit ? colors.status.success : brandColors.primary },
          ]}
        >
          {formattedDelta}
        </Text>
        <Text style={[styles.txBalAfter, tabularNums]}>
          Bal {item.balanceAfter.toLocaleString()}
        </Text>
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  userRow: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing.compact,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  rowPressed: {
    backgroundColor: colors.bg.subtle,
  },
  copyCol: {
    flex: 1,
    gap: 2,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  displayName: {
    ...typography.label,
    color: colors.text.primary,
    flexShrink: 1,
  },
  badgePill: {
    backgroundColor: colors.status.successBg,
    borderRadius: radii.md,
    paddingHorizontal: 7,
    paddingVertical: 1.5,
  },
  badgePillText: {
    ...typography.micro,
    color: colors.status.success,
  },
  subtitle: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  txRow: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing.compact,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  txIconOrb: {
    width: 38,
    height: 38,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  txDesc: {
    ...typography.label,
    color: colors.text.primary,
  },
  txMeta: {
    ...typography.caption,
    color: colors.text.muted,
    textTransform: 'capitalize',
  },
  txAmountCol: {
    alignItems: 'flex-end',
    gap: 2,
  },
  txDelta: {
    ...typography.label,
    fontWeight: fontWeights.bold,
  },
  txBalAfter: {
    ...typography.micro,
    color: colors.text.muted,
  },
});
