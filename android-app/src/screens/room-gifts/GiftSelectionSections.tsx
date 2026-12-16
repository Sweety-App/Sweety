import React from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Coins,
  Gift,
  RefreshCw,
  Sparkles,
  Wallet,
} from 'lucide-react-native';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { getPresetAvatar } from '@/constants/avatars';
import { GiftArtwork } from '@/screens/room-gifts/GiftArtwork';
import { GIFT_QUANTITIES } from '@/screens/room-gifts/constants';
import {
  colors,
  fontWeights,
  gradients,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  shadows,
  spacing,
  tabularNums,
  typography,
} from '@/theme';
import type {
  GiftCatalogItem,
  RoomGiftFeedItem,
  RoomParticipant,
} from '@/types/api';

export function GiftsHeader({
  balance,
  onBack,
  onOpenWallet,
}: {
  balance: number;
  onBack: () => void;
  onOpenWallet: () => void;
}) {
  return (
    <View style={styles.header}>
      <Pressable
        onPress={onBack}
        accessibilityRole="button"
        accessibilityLabel="Back to live room"
        style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
      >
        <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
      </Pressable>

      <View style={styles.headerCopy}>
        <Text style={styles.headerTitle}>Send a Gift</Text>
        <Text style={styles.headerSubtitle}>Show love to speakers & friends</Text>
      </View>

      <Pressable
        onPress={onOpenWallet}
        accessibilityRole="button"
        accessibilityLabel={`Wallet balance ${balance} demo coins`}
        style={({ pressed }) => [styles.balanceChip, pressed && styles.pressed]}
      >
        <Coins size={15} strokeWidth={2.1} color={colors.accent.highlight} />
        <Text style={[styles.balanceText, tabularNums]}>{balance.toLocaleString()}</Text>
      </Pressable>
    </View>
  );
}

export function RecipientCarousel({
  recipients,
  selectedId,
  onSelect,
}: {
  recipients: RoomParticipant[];
  selectedId: string;
  onSelect: (userId: string) => void;
}) {
  if (recipients.length === 0) {
    return (
      <View style={styles.emptyBox}>
        <Gift size={22} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
        <Text style={styles.emptyTitle}>No eligible recipients</Text>
        <Text style={styles.emptyBody}>
          Another participant must be in the room to receive a virtual gift.
        </Text>
      </View>
    );
  }

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.recipientRow}
    >
      {recipients.map((person) => {
        const active = person.userId === selectedId;
        const avatar = getPresetAvatar(person.avatarId);
        return (
          <Pressable
            key={person.userId}
            onPress={() => onSelect(person.userId)}
            accessibilityRole="radio"
            accessibilityState={{ checked: active }}
            accessibilityLabel={`Select gift recipient ${person.displayName}`}
            style={({ pressed }) => [
              styles.recipientCard,
              active && styles.recipientCardActive,
              pressed && styles.pressed,
            ]}
          >
            <View style={styles.recipientAvatarWrap}>
              <Image
                source={avatar.image}
                style={[
                  styles.recipientAvatar,
                  active && { borderColor: colors.accent.secondary },
                ]}
              />
              {active ? (
                <View style={styles.recipientCheck}>
                  <Check size={10} strokeWidth={2.5} color={colors.text.primary} />
                </View>
              ) : null}
            </View>
            <Text numberOfLines={1} style={styles.recipientName}>
              {person.displayName}
            </Text>
            <Text numberOfLines={1} style={styles.recipientRole}>
              {person.role.toUpperCase()}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function GiftCatalogGrid({
  gifts,
  selectedGiftId,
  onSelectGift,
}: {
  gifts: GiftCatalogItem[];
  selectedGiftId: string;
  onSelectGift: (giftId: string) => void;
}) {
  if (gifts.length === 0) {
    return (
      <View style={styles.emptyBox}>
        <Gift size={22} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
        <Text style={styles.emptyTitle}>No gifts available</Text>
        <Text style={styles.emptyBody}>No active virtual gifts are currently configured.</Text>
      </View>
    );
  }

  return (
    <View style={styles.catalogGrid}>
      {gifts.map((gift) => {
        const selected = gift.id === selectedGiftId;
        const featured = gift.tier === 'featured';
        return (
          <Pressable
            key={gift.id}
            onPress={() => onSelectGift(gift.id)}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            accessibilityLabel={`${gift.name}, ${gift.coinCost} coins`}
            style={({ pressed }) => [
              styles.giftCard,
              featured && styles.giftCardFeatured,
              selected && styles.giftCardSelected,
              pressed && styles.pressed,
            ]}
          >
            {featured ? (
              <View style={styles.featuredBadge}>
                <Sparkles size={10} color={colors.accent.highlight} />
                <Text style={styles.featuredText}>FEATURED</Text>
              </View>
            ) : null}

            <GiftArtwork iconKey={gift.iconKey} tier={gift.tier} size={50} />

            <View style={styles.giftInfo}>
              <Text numberOfLines={1} style={styles.giftName}>
                {gift.name}
              </Text>
              {gift.description ? (
                <Text numberOfLines={2} style={styles.giftDesc}>
                  {gift.description}
                </Text>
              ) : null}
            </View>

            <View style={styles.costPill}>
              <Coins size={12} strokeWidth={2.1} color={colors.accent.highlight} />
              <Text style={[styles.costText, tabularNums]}>{gift.coinCost} coins</Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

export function GiftSendControls({
  quantity,
  selectedGift,
  balance,
  totalCost,
  insufficient,
  hasRecipient,
  sending,
  onSelectQuantity,
  onOpenWallet,
  onSendGift,
}: {
  quantity: number;
  selectedGift: GiftCatalogItem | null;
  balance: number;
  totalCost: number;
  insufficient: boolean;
  hasRecipient: boolean;
  sending: boolean;
  onSelectQuantity: (qty: number) => void;
  onOpenWallet: () => void;
  onSendGift: () => void;
}) {
  const disabled = !hasRecipient || !selectedGift || insufficient || sending;
  const ctaLabel = selectedGift ? `Send Gift (${totalCost} demo coins)` : 'Select a Gift';

  return (
    <View style={styles.sendPanel}>
      <Text style={styles.sectionLabel}>3. SELECT QUANTITY</Text>

      <View style={styles.qtyRow}>
        {GIFT_QUANTITIES.map((qty) => {
          const active = qty === quantity;
          return (
            <Pressable
              key={qty}
              onPress={() => onSelectQuantity(qty)}
              accessibilityRole="radio"
              accessibilityState={{ checked: active }}
              style={({ pressed }) => [
                styles.qtyBtn,
                active && styles.qtyBtnActive,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.qtyText, tabularNums, active && styles.qtyTextActive]}>
                x{qty}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {insufficient ? (
        <View style={styles.insufficientBox}>
          <View style={styles.insufficientTop}>
            <AlertCircle size={16} color={colors.accent.highlight} />
            <Text style={styles.insufficientText}>
              Need {totalCost} demo coins, but you have {balance}.
            </Text>
          </View>
          <Pressable
            onPress={onOpenWallet}
            accessibilityRole="button"
            style={({ pressed }) => [styles.refillBtn, pressed && styles.pressed]}
          >
            <Wallet size={15} color={colors.text.primary} />
            <Text style={styles.refillText}>Open Demo Wallet to Refill</Text>
          </Pressable>
        </View>
      ) : null}

      <Pressable
        onPress={onSendGift}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={ctaLabel}
        accessibilityState={{ disabled }}
        style={({ pressed }) => [
          pressed && !disabled && styles.pressed,
          disabled && styles.disabled,
        ]}
      >
        <SoftGradientSurface
          colors={
            disabled
              ? [colors.bg.elevated, colors.bg.surface]
              : gradients.brandPulse.colors
          }
          start={gradients.brandPulse.start}
          end={gradients.brandPulse.end}
          borderRadius={radii.full}
          style={[styles.sendCta, !disabled && styles.sendCtaGlow]}
        >
          {sending ? (
            <ActivityIndicator size="small" color={colors.text.primary} />
          ) : (
            <>
              <Gift size={18} strokeWidth={2.2} color={colors.text.primary} />
              <Text style={styles.sendCtaText}>{ctaLabel}</Text>
            </>
          )}
        </SoftGradientSurface>
      </Pressable>
    </View>
  );
}

export function RoomGiftFeedSection({
  gifts,
  isPending,
  isError,
  errorMessage,
  onRetry,
}: {
  gifts: RoomGiftFeedItem[];
  isPending: boolean;
  isError: boolean;
  errorMessage?: string;
  onRetry: () => void;
}) {
  return (
    <View style={styles.feedSection}>
      <Text style={styles.sectionLabel}>ROOM GIFT FEED</Text>

      {isPending ? (
        <View style={styles.feedEmptyBox}>
          <ActivityIndicator size="small" color={colors.accent.primaryText} />
        </View>
      ) : isError ? (
        <View style={styles.feedErrorBox}>
          <Text style={styles.feedErrorText}>
            {errorMessage || 'Unable to load recent gifts.'}
          </Text>
          <Pressable onPress={onRetry} style={styles.retryFeedBtn}>
            <RefreshCw size={13} color={colors.text.primary} />
            <Text style={styles.retryFeedText}>Retry</Text>
          </Pressable>
        </View>
      ) : gifts.length === 0 ? (
        <View style={styles.feedEmptyBox}>
          <Text style={styles.feedEmptyText}>No gifts sent in this room yet.</Text>
        </View>
      ) : (
        <View style={styles.feedList}>
          {gifts.map((entry) => {
            const senderAvatar = getPresetAvatar(entry.sender.avatarId);
            return (
              <View key={entry.id} style={styles.feedRow}>
                <Image source={senderAvatar.image} style={styles.feedAvatar} />
                <View style={styles.feedCopy}>
                  <Text style={styles.feedTitle}>
                    {entry.sender.displayName} sent {entry.quantity}x {entry.giftName} to{' '}
                    {entry.recipient.displayName}
                  </Text>
                  <Text style={[styles.feedMeta, tabularNums]}>
                    {entry.totalCoinCost} demo coins ·{' '}
                    {new Date(entry.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </Text>
                </View>
                <GiftArtwork iconKey={entry.iconKey} tier="standard" size={32} />
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[1],
    paddingBottom: spacing.compact,
    gap: spacing.compact,
  },
  backBtn: {
    width: layoutTokens.mobile.minTouchTarget,
    height: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.full,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: {
    flex: 1,
    gap: 1,
  },
  headerTitle: {
    ...typography.h2,
    color: colors.text.primary,
  },
  headerSubtitle: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  balanceChip: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.compact,
    borderRadius: radii.full,
    backgroundColor: colors.accent.highlightSubtle,
    borderWidth: 1,
    borderColor: colors.accent.highlightBorder,
  },
  balanceText: {
    ...typography.label,
    fontWeight: fontWeights.extrabold,
    color: colors.accent.highlight,
  },
  sectionLabel: {
    ...typography.overline,
    color: colors.text.secondary,
  },
  emptyBox: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.lg,
    padding: spacing[2],
    alignItems: 'center',
    gap: 6,
  },
  emptyTitle: {
    ...typography.label,
    color: colors.text.primary,
  },
  emptyBody: {
    ...typography.caption,
    color: colors.text.secondary,
    textAlign: 'center',
  },
  recipientRow: {
    gap: spacing[1],
    paddingVertical: 2,
  },
  recipientCard: {
    width: 92,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.lg,
    padding: 10,
    alignItems: 'center',
    gap: 4,
  },
  recipientCardActive: {
    backgroundColor: colors.accent.secondarySubtle,
    borderColor: colors.accent.secondaryBorder,
  },
  recipientAvatarWrap: {
    position: 'relative',
  },
  recipientAvatar: {
    width: 44,
    height: 44,
    borderRadius: radii.full,
    borderWidth: 2,
    borderColor: colors.border.default,
    backgroundColor: colors.bg.elevated,
  },
  recipientCheck: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    width: 18,
    height: 18,
    borderRadius: radii.full,
    backgroundColor: colors.accent.secondary,
    borderWidth: 1.5,
    borderColor: colors.bg.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recipientName: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  recipientRole: {
    fontSize: 9,
    lineHeight: 12,
    fontWeight: fontWeights.bold,
    color: colors.text.muted,
  },
  catalogGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: spacing.compact,
  },
  giftCard: {
    width: '48%',
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.lg,
    padding: spacing.compact,
    alignItems: 'center',
    gap: 8,
    position: 'relative',
  },
  giftCardFeatured: {
    borderColor: colors.accent.highlightBorder,
  },
  giftCardSelected: {
    backgroundColor: colors.accent.subtle,
    borderColor: colors.accent.primary,
    borderWidth: 1.5,
  },
  featuredBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: colors.accent.highlightSubtle,
    borderRadius: radii.full,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
  },
  featuredText: {
    fontSize: 8,
    lineHeight: 11,
    fontWeight: fontWeights.extrabold,
    color: colors.accent.highlight,
  },
  giftInfo: {
    alignItems: 'center',
    gap: 2,
  },
  giftName: {
    ...typography.label,
    color: colors.text.primary,
    textAlign: 'center',
  },
  giftDesc: {
    ...typography.caption,
    fontSize: 11,
    color: colors.text.muted,
    textAlign: 'center',
  },
  costPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.bg.elevated,
    borderRadius: radii.full,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: colors.accent.highlightBorder,
  },
  costText: {
    ...typography.micro,
    color: colors.accent.highlight,
  },
  sendPanel: {
    gap: spacing.compact,
  },
  qtyRow: {
    flexDirection: 'row',
    gap: spacing[1],
  },
  qtyBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: radii.full,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qtyBtnActive: {
    backgroundColor: colors.accent.primary,
    borderColor: 'rgba(255, 255, 255, 0.35)',
  },
  qtyText: {
    ...typography.label,
    color: colors.text.secondary,
  },
  qtyTextActive: {
    fontWeight: fontWeights.extrabold,
    color: colors.text.primary,
  },
  insufficientBox: {
    backgroundColor: colors.status.warningSubtle,
    borderWidth: 1,
    borderColor: colors.status.warningBorder,
    borderRadius: radii.lg,
    padding: spacing.compact,
    gap: 8,
  },
  insufficientTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  insufficientText: {
    flex: 1,
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.accent.highlight,
  },
  refillBtn: {
    minHeight: 40,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.accent.highlightBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  refillText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  sendCta: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: spacing[3],
  },
  sendCtaGlow: {
    shadowColor: shadows.glowPink.shadowColor,
    shadowOffset: shadows.glowPink.shadowOffset,
    shadowOpacity: shadows.glowPink.shadowOpacity,
    shadowRadius: shadows.glowPink.shadowRadius,
    elevation: shadows.glowPink.androidElevation,
  },
  sendCtaText: {
    ...typography.label,
    fontSize: 16,
    fontWeight: fontWeights.extrabold,
    color: colors.text.primary,
  },
  feedSection: {
    gap: spacing[1],
  },
  feedEmptyBox: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    padding: spacing[2],
    alignItems: 'center',
  },
  feedEmptyText: {
    ...typography.caption,
    color: colors.text.muted,
  },
  feedErrorBox: {
    backgroundColor: colors.status.dangerSubtle,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
    borderRadius: radii.md,
    padding: spacing.compact,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[1],
  },
  feedErrorText: {
    flex: 1,
    ...typography.caption,
    color: colors.status.danger,
  },
  retryFeedBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
  },
  retryFeedText: {
    ...typography.micro,
    color: colors.text.primary,
  },
  feedList: {
    gap: spacing[1],
  },
  feedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    padding: spacing.compact,
  },
  feedAvatar: {
    width: 34,
    height: 34,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
  },
  feedCopy: {
    flex: 1,
    gap: 2,
  },
  feedTitle: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  feedMeta: {
    ...typography.caption,
    fontSize: 11,
    color: colors.accent.highlight,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
  disabled: {
    opacity: 0.52,
  },
});
