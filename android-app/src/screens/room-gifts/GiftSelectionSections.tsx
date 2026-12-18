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
  ShieldCheck,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react-native';
import { Modal } from 'react-native';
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
  GiftCategory,
  GiftCategoryItem,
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
        <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.stage.textPrimary} />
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
        <Coins size={15} strokeWidth={2.1} color="#FCD34D" />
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
        <Gift size={22} strokeWidth={iconTokens.strokeWidth} color={colors.stage.textMuted} />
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
                  active && { borderColor: colors.brand.accent },
                ]}
              />
              {active ? (
                <View style={styles.recipientCheck}>
                  <Check size={10} strokeWidth={2.5} color={colors.brand.onPrimary} />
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

export function GiftCategoryTabs({
  categories,
  selectedCategory,
  onSelectCategory,
}: {
  categories: GiftCategoryItem[];
  selectedCategory: GiftCategory | 'all';
  onSelectCategory: (cat: GiftCategory | 'all') => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.categoryRow}
    >
      <Pressable
        onPress={() => onSelectCategory('all')}
        accessibilityRole="tab"
        accessibilityState={{ selected: selectedCategory === 'all' }}
        style={({ pressed }) => [
          styles.categoryPill,
          selectedCategory === 'all' && styles.categoryPillActive,
          pressed && styles.pressed,
        ]}
      >
        <Text
          style={[
            styles.categoryPillText,
            selectedCategory === 'all' && styles.categoryPillTextActive,
          ]}
        >
          All Gifts
        </Text>
      </Pressable>

      {categories.map((cat) => {
        const active = cat.category === selectedCategory;
        return (
          <Pressable
            key={cat.category}
            onPress={() => onSelectCategory(cat.category)}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            style={({ pressed }) => [
              styles.categoryPill,
              active && styles.categoryPillActive,
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.categoryPillText, active && styles.categoryPillTextActive]}>
              {cat.label} ({cat.giftCount})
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
        <Gift size={22} strokeWidth={iconTokens.strokeWidth} color={colors.stage.textMuted} />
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
                <Sparkles size={10} color="#FCD34D" />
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
              <Coins size={12} strokeWidth={2.1} color="#FCD34D" />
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
  const ctaLabel = selectedGift ? `Review & Send (${totalCost} demo coins)` : 'Select a Gift';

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
            <AlertCircle size={16} color="#FCD34D" />
            <Text style={styles.insufficientText}>
              Need {totalCost} demo coins, but you have {balance}.
            </Text>
          </View>
          <Pressable
            onPress={onOpenWallet}
            accessibilityRole="button"
            style={({ pressed }) => [styles.refillBtn, pressed && styles.pressed]}
          >
            <Wallet size={15} color={colors.stage.textPrimary} />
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
              ? [colors.stage.chip, colors.stage.elevated]
              : gradients.heroBerry.colors
          }
          start={gradients.heroBerry.start}
          end={gradients.heroBerry.end}
          borderRadius={radii.md}
          style={[styles.sendCta, !disabled && styles.sendCtaGlow]}
        >
          {sending ? (
            <ActivityIndicator size="small" color={colors.brand.onPrimary} />
          ) : (
            <>
              <Gift
                size={18}
                strokeWidth={2.2}
                color={disabled ? colors.stage.textMuted : colors.brand.onPrimary}
              />
              <Text style={[styles.sendCtaText, disabled && { color: colors.stage.textMuted }]}>
                {ctaLabel}
              </Text>
            </>
          )}
        </SoftGradientSurface>
      </Pressable>
    </View>
  );
}

export function GiftConfirmationModal({
  visible,
  gift,
  recipient,
  quantity,
  balance,
  totalCost,
  sending,
  errorMessage,
  onConfirm,
  onCancel,
}: {
  visible: boolean;
  gift: GiftCatalogItem | null;
  recipient: RoomParticipant | null;
  quantity: number;
  balance: number;
  totalCost: number;
  sending: boolean;
  errorMessage?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!gift || !recipient) return null;

  const recipientAvatar = getPresetAvatar(recipient.avatarId);
  const expectedRemaining = Math.max(0, balance - totalCost);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.confirmOverlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={sending ? undefined : onCancel} />
        <View style={styles.confirmCard}>
          <View style={styles.confirmHeader}>
            <View style={styles.confirmTitleRow}>
              <ShieldCheck size={18} color="#FCD34D" />
              <Text style={styles.confirmTitle}>Confirm Virtual Gift</Text>
            </View>
            <Pressable
              onPress={onCancel}
              disabled={sending}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Cancel confirmation"
              style={styles.confirmCloseBtn}
            >
              <X size={17} color={colors.stage.textSecondary} />
            </Pressable>
          </View>

          <View style={styles.confirmHero}>
            <GiftArtwork iconKey={gift.iconKey} tier={gift.tier} size={58} />
            <View style={styles.confirmGiftCopy}>
              <Text style={styles.confirmGiftName}>
                {quantity}x {gift.name}
              </Text>
              <Text style={styles.confirmGiftMeta}>
                {gift.category ? gift.category.toUpperCase() : 'GIFT'} · {gift.coinCost} coins each
              </Text>
            </View>
          </View>

          <View style={styles.confirmRecipientRow}>
            <Image source={recipientAvatar.image} style={styles.confirmRecipientAvatar} />
            <View style={styles.confirmRecipientCopy}>
              <Text style={styles.confirmRecipientLabel}>RECIPIENT</Text>
              <Text numberOfLines={1} style={styles.confirmRecipientName}>
                {recipient.displayName} (@{recipient.username || 'member'})
              </Text>
            </View>
            <View style={styles.confirmRoleChip}>
              <Text style={styles.confirmRoleText}>{recipient.role.toUpperCase()}</Text>
            </View>
          </View>

          <View style={styles.confirmLedgerBox}>
            <View style={styles.confirmLedgerRow}>
              <Text style={styles.confirmLedgerLabel}>Current Demo Balance</Text>
              <Text style={[styles.confirmLedgerVal, tabularNums]}>
                {balance.toLocaleString()} coins
              </Text>
            </View>
            <View style={styles.confirmLedgerRow}>
              <Text style={styles.confirmLedgerLabel}>Gift Price ({quantity}x)</Text>
              <Text style={[styles.confirmLedgerDebit, tabularNums]}>
                -{totalCost.toLocaleString()} coins
              </Text>
            </View>
            <View style={[styles.confirmLedgerRow, styles.confirmLedgerTotalRow]}>
              <Text style={styles.confirmLedgerTotalLabel}>Expected Remaining Balance</Text>
              <Text style={[styles.confirmLedgerTotalVal, tabularNums]}>
                {expectedRemaining.toLocaleString()} coins
              </Text>
            </View>
            <Text style={styles.confirmLedgerNote}>
              Expected balance is informational only; the server ledger confirms the authoritative
              balance atomically.
            </Text>
          </View>

          {errorMessage ? (
            <View style={styles.confirmErrorBox}>
              <AlertCircle size={15} color="#FCA5A5" />
              <Text style={styles.confirmErrorText}>{errorMessage}</Text>
            </View>
          ) : null}

          <View style={styles.confirmActions}>
            <Pressable
              onPress={onCancel}
              disabled={sending}
              accessibilityRole="button"
              style={({ pressed }) => [styles.cancelConfirmBtn, pressed && styles.pressed]}
            >
              <Text style={styles.cancelConfirmText}>Cancel</Text>
            </Pressable>

            <Pressable
              onPress={onConfirm}
              disabled={sending}
              accessibilityRole="button"
              accessibilityLabel={`Confirm sending ${quantity}x ${gift.name} for ${totalCost} demo coins`}
              style={({ pressed }) => [styles.confirmPrimaryWrap, pressed && !sending && styles.pressed]}
            >
              <SoftGradientSurface
                colors={gradients.heroBerry.colors}
                start={gradients.heroBerry.start}
                end={gradients.heroBerry.end}
                borderRadius={radii.md}
                style={styles.confirmPrimaryBtn}
              >
                {sending ? (
                  <ActivityIndicator size="small" color={colors.brand.onPrimary} />
                ) : (
                  <Text style={styles.confirmPrimaryText}>Confirm & Send</Text>
                )}
              </SoftGradientSurface>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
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
          <ActivityIndicator size="small" color={colors.brand.accent} />
        </View>
      ) : isError ? (
        <View style={styles.feedErrorBox}>
          <Text style={styles.feedErrorText}>
            {errorMessage || 'Unable to load recent gifts.'}
          </Text>
          <Pressable onPress={onRetry} style={styles.retryFeedBtn}>
            <RefreshCw size={13} color={colors.stage.textPrimary} />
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
    borderRadius: radii.md,
    backgroundColor: colors.stage.chip,
    borderWidth: 1,
    borderColor: colors.stage.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: {
    flex: 1,
    gap: 1,
  },
  headerTitle: {
    ...typography.h2,
    color: colors.stage.textPrimary,
  },
  headerSubtitle: {
    ...typography.caption,
    color: colors.stage.textSecondary,
  },
  balanceChip: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.compact,
    borderRadius: radii.md,
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(252, 211, 77, 0.42)',
  },
  balanceText: {
    ...typography.label,
    fontWeight: fontWeights.extrabold,
    color: '#FCD34D',
  },
  sectionLabel: {
    ...typography.overline,
    color: colors.stage.textSecondary,
  },
  emptyBox: {
    backgroundColor: colors.stage.elevated,
    borderWidth: 1,
    borderColor: colors.stage.border,
    borderRadius: radii.lg,
    padding: spacing[2],
    alignItems: 'center',
    gap: 6,
  },
  emptyTitle: {
    ...typography.label,
    color: colors.stage.textPrimary,
  },
  emptyBody: {
    ...typography.caption,
    color: colors.stage.textSecondary,
    textAlign: 'center',
  },
  recipientRow: {
    gap: spacing[1],
    paddingVertical: 2,
  },
  recipientCard: {
    width: 92,
    backgroundColor: colors.stage.elevated,
    borderWidth: 1,
    borderColor: colors.stage.border,
    borderRadius: radii.lg,
    padding: 10,
    alignItems: 'center',
    gap: 4,
  },
  recipientCardActive: {
    backgroundColor: 'rgba(184, 13, 72, 0.24)',
    borderColor: 'rgba(232, 106, 74, 0.6)',
  },
  recipientAvatarWrap: {
    position: 'relative',
  },
  recipientAvatar: {
    width: 44,
    height: 44,
    borderRadius: radii.md,
    borderWidth: 2,
    borderColor: colors.stage.border,
    backgroundColor: colors.stage.chip,
  },
  recipientCheck: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    width: 18,
    height: 18,
    borderRadius: radii.md,
    backgroundColor: colors.brand.primary,
    borderWidth: 1.5,
    borderColor: colors.stage.elevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recipientName: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.stage.textPrimary,
  },
  recipientRole: {
    fontSize: 9,
    lineHeight: 12,
    fontWeight: fontWeights.bold,
    color: colors.stage.textMuted,
  },
  catalogGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: spacing.compact,
  },
  giftCard: {
    width: '48%',
    backgroundColor: colors.stage.elevated,
    borderWidth: 1,
    borderColor: colors.stage.border,
    borderRadius: radii.lg,
    padding: spacing.compact,
    alignItems: 'center',
    gap: 8,
    position: 'relative',
  },
  giftCardFeatured: {
    borderColor: 'rgba(252, 211, 77, 0.4)',
  },
  giftCardSelected: {
    backgroundColor: 'rgba(184, 13, 72, 0.24)',
    borderColor: colors.brand.accent,
    borderWidth: 1.5,
  },
  featuredBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: 'rgba(245, 158, 11, 0.18)',
    borderRadius: radii.md,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
  },
  featuredText: {
    fontSize: 8,
    lineHeight: 11,
    fontWeight: fontWeights.extrabold,
    color: '#FCD34D',
  },
  giftInfo: {
    alignItems: 'center',
    gap: 2,
  },
  giftName: {
    ...typography.label,
    color: colors.stage.textPrimary,
    textAlign: 'center',
  },
  giftDesc: {
    ...typography.caption,
    fontSize: 11,
    color: colors.stage.textMuted,
    textAlign: 'center',
  },
  costPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.stage.chip,
    borderRadius: radii.md,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: 'rgba(252, 211, 77, 0.4)',
  },
  costText: {
    ...typography.micro,
    color: '#FCD34D',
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
    borderRadius: radii.md,
    backgroundColor: colors.stage.elevated,
    borderWidth: 1,
    borderColor: colors.stage.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qtyBtnActive: {
    backgroundColor: colors.brand.primary,
    borderColor: 'rgba(255, 255, 255, 0.3)',
  },
  qtyText: {
    ...typography.label,
    color: colors.stage.textSecondary,
  },
  qtyTextActive: {
    fontWeight: fontWeights.extrabold,
    color: colors.brand.onPrimary,
  },
  insufficientBox: {
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(252, 211, 77, 0.4)',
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
    color: '#FCD34D',
  },
  refillBtn: {
    minHeight: 40,
    borderRadius: radii.md,
    backgroundColor: colors.stage.chip,
    borderWidth: 1,
    borderColor: 'rgba(252, 211, 77, 0.4)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  refillText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.stage.textPrimary,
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
    shadowColor: shadows.glowBerry.shadowColor,
    shadowOffset: shadows.glowBerry.shadowOffset,
    shadowOpacity: shadows.glowBerry.shadowOpacity,
    shadowRadius: shadows.glowBerry.shadowRadius,
    elevation: shadows.glowBerry.androidElevation,
  },
  sendCtaText: {
    ...typography.label,
    fontSize: 16,
    fontWeight: fontWeights.extrabold,
    color: colors.brand.onPrimary,
  },
  feedSection: {
    gap: spacing[1],
  },
  feedEmptyBox: {
    backgroundColor: colors.stage.elevated,
    borderWidth: 1,
    borderColor: colors.stage.border,
    borderRadius: radii.md,
    padding: spacing[2],
    alignItems: 'center',
  },
  feedEmptyText: {
    ...typography.caption,
    color: colors.stage.textMuted,
  },
  feedErrorBox: {
    backgroundColor: 'rgba(185, 28, 28, 0.24)',
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.38)',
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
    color: '#FCA5A5',
  },
  retryFeedBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.md,
    backgroundColor: colors.stage.chip,
  },
  retryFeedText: {
    ...typography.micro,
    color: colors.stage.textPrimary,
  },
  feedList: {
    gap: spacing[1],
  },
  feedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    backgroundColor: colors.stage.elevated,
    borderWidth: 1,
    borderColor: colors.stage.border,
    borderRadius: radii.md,
    padding: spacing.compact,
  },
  feedAvatar: {
    width: 34,
    height: 34,
    borderRadius: radii.md,
    backgroundColor: colors.stage.chip,
  },
  feedCopy: {
    flex: 1,
    gap: 2,
  },
  feedTitle: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.stage.textPrimary,
  },
  feedMeta: {
    ...typography.caption,
    fontSize: 11,
    color: '#FCD34D',
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
  disabled: {
    opacity: 0.52,
  },
  categoryRow: {
    gap: 8,
    paddingBottom: 6,
  },
  categoryPill: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: radii.md,
    backgroundColor: colors.stage.elevated,
    borderWidth: 1,
    borderColor: colors.stage.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryPillActive: {
    backgroundColor: colors.brand.primary,
    borderColor: colors.brand.primary,
  },
  categoryPillText: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.stage.textSecondary,
  },
  categoryPillTextActive: {
    color: colors.brand.onPrimary,
    fontWeight: fontWeights.bold,
  },
  confirmOverlay: {
    flex: 1,
    backgroundColor: 'rgba(10, 4, 8, 0.80)',
    justifyContent: 'center',
    paddingHorizontal: layoutTokens.mobile.screenGutter,
  },
  confirmCard: {
    backgroundColor: colors.stage.elevated,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.stage.border,
    padding: spacing[2],
    gap: spacing.compact,
    ...shadows.sheet,
  },
  confirmHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  confirmTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  confirmTitle: {
    ...typography.h3,
    color: colors.stage.textPrimary,
  },
  confirmCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: radii.md,
    backgroundColor: colors.stage.chip,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmHero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    backgroundColor: colors.stage.chip,
    borderRadius: radii.lg,
    padding: spacing.compact,
    borderWidth: 1,
    borderColor: colors.stage.border,
  },
  confirmGiftCopy: {
    flex: 1,
    gap: 2,
  },
  confirmGiftName: {
    ...typography.label,
    fontSize: 16,
    color: colors.stage.textPrimary,
  },
  confirmGiftMeta: {
    ...typography.caption,
    color: '#FCD34D',
  },
  confirmRecipientRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.stage.chip,
    borderRadius: radii.lg,
    padding: spacing.compact,
    borderWidth: 1,
    borderColor: colors.stage.border,
  },
  confirmRecipientAvatar: {
    width: 38,
    height: 38,
    borderRadius: radii.md,
    backgroundColor: colors.stage.elevated,
  },
  confirmRecipientCopy: {
    flex: 1,
    gap: 1,
  },
  confirmRecipientLabel: {
    ...typography.micro,
    color: colors.stage.textMuted,
  },
  confirmRecipientName: {
    ...typography.label,
    color: colors.stage.textPrimary,
  },
  confirmRoleChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.md,
    backgroundColor: 'rgba(184, 13, 72, 0.24)',
    borderWidth: 1,
    borderColor: 'rgba(232, 106, 74, 0.45)',
  },
  confirmRoleText: {
    ...typography.micro,
    color: '#FDE68A',
  },
  confirmLedgerBox: {
    backgroundColor: 'rgba(20, 11, 18, 0.72)',
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.stage.border,
    padding: spacing.compact,
    gap: 6,
  },
  confirmLedgerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  confirmLedgerLabel: {
    ...typography.caption,
    color: colors.stage.textSecondary,
  },
  confirmLedgerVal: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.stage.textPrimary,
  },
  confirmLedgerDebit: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.brand.accent,
  },
  confirmLedgerTotalRow: {
    marginTop: 4,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: colors.stage.border,
  },
  confirmLedgerTotalLabel: {
    ...typography.label,
    color: colors.stage.textPrimary,
  },
  confirmLedgerTotalVal: {
    ...typography.label,
    color: '#6EE7B7',
  },
  confirmLedgerNote: {
    ...typography.caption,
    fontSize: 11,
    color: colors.stage.textMuted,
    marginTop: 2,
  },
  confirmErrorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(185, 28, 28, 0.24)',
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.38)',
    borderRadius: radii.md,
    padding: 10,
  },
  confirmErrorText: {
    flex: 1,
    ...typography.caption,
    color: '#FCA5A5',
  },
  confirmActions: {
    flexDirection: 'row',
    gap: spacing[1],
    marginTop: 2,
  },
  cancelConfirmBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: radii.md,
    backgroundColor: colors.stage.chip,
    borderWidth: 1,
    borderColor: colors.stage.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelConfirmText: {
    ...typography.label,
    color: colors.stage.textSecondary,
  },
  confirmPrimaryWrap: {
    flex: 1.5,
  },
  confirmPrimaryBtn: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing[2],
  },
  confirmPrimaryText: {
    ...typography.label,
    fontWeight: fontWeights.extrabold,
    color: colors.brand.onPrimary,
  },
});
