import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Coins, Gift, ShoppingBag, Users, X } from 'lucide-react-native';
import { AvatarWithPresence, GiftArtwork } from '@/components/tweo';
import { api, getErrorMessage } from '@/services/api';
import { brandColors, colors, fontWeights, radii, shadows, spacing, tabularNums } from '@/theme';
import type { GiftCatalogItem, UserGiftInventoryItem } from '@/types/api';

function makeKey(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function GiftBagAndSendModal({
  initialRecipientId: propRecipientId,
  initialRecipientName: propRecipientName,
}: {
  initialRecipientId?: string;
  initialRecipientName?: string;
}) {
  const params = useLocalSearchParams<{ recipientId?: string; recipientName?: string }>();
  const initialRecipientId = propRecipientId ?? params.recipientId;
  const initialRecipientName = propRecipientName ?? params.recipientName;
  const queryClient = useQueryClient();
  const [bagModalOpen, setBagModalOpen] = useState(false);
  const [sendGiftTarget, setSendGiftTarget] = useState<GiftCatalogItem | null>(null);
  const [selectedFriendId, setSelectedFriendId] = useState<string>(initialRecipientId ?? '');
  const [quantity, setQuantity] = useState(1);
  const [paymentSource, setPaymentSource] = useState<'diamonds' | 'inventory'>('diamonds');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (initialRecipientId) {
      setSelectedFriendId(initialRecipientId);
      setBagModalOpen(true);
    }
  }, [initialRecipientId]);

  const inventoryQuery = useQuery({
    queryKey: ['wallet', 'gifts', 'inventory'],
    queryFn: api.listWalletGiftInventory,
    staleTime: 20_000,
  });

  const catalogQuery = useQuery({
    queryKey: ['wallet', 'gifts', 'catalog'],
    queryFn: () => api.listGiftCatalog(),
    staleTime: 30_000,
  });

  const friendsQuery = useQuery({
    queryKey: ['friends', 'gift-picker'],
    queryFn: () => api.listFriends({ limit: 50 }),
    enabled: bagModalOpen || Boolean(sendGiftTarget),
  });

  const buyToBagMutation = useMutation({
    mutationFn: (gift: GiftCatalogItem) =>
      api.purchaseGiftIntoInventory({
        giftId: gift.id,
        quantity: 1,
        idempotencyKey: makeKey('bag-buy'),
      }),
    onSuccess: (res) => {
      setStatusMessage(`Added 1x ${res.giftName} to your Gift Bag!`);
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
      void queryClient.invalidateQueries({ queryKey: ['me'] });
    },
    onError: (e) => setStatusMessage(getErrorMessage(e)),
  });

  const sendDirectGiftMutation = useMutation({
    mutationFn: () => {
      if (!sendGiftTarget || !selectedFriendId) {
        throw new Error('Select a friend first.');
      }
      return api.sendWalletGift({
        recipientUserId: selectedFriendId,
        giftId: sendGiftTarget.id,
        quantity,
        contextType: 'direct',
        paymentSource,
        idempotencyKey: makeKey('direct-gift'),
      });
    },
    onSuccess: (res) => {
      setStatusMessage(`Sent ${quantity}x ${res.giftName}!`);
      setSendGiftTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
      void queryClient.invalidateQueries({ queryKey: ['gifts'] });
      void queryClient.invalidateQueries({ queryKey: ['me'] });
      void queryClient.invalidateQueries({ queryKey: ['close-friends'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
    onError: (e) => setStatusMessage(getErrorMessage(e)),
  });

  const inventory = inventoryQuery.data?.inventory ?? [];
  const totalOwned = inventory.reduce((sum, item) => sum + item.ownedQuantity, 0);
  const ownedMap = new Map<string, UserGiftInventoryItem>(
    inventory.map((i) => [i.giftId, i]),
  );

  const openSendForItem = (gift: GiftCatalogItem) => {
    const owned = ownedMap.get(gift.id)?.ownedQuantity ?? 0;
    setSendGiftTarget(gift);
    setQuantity(1);
    setPaymentSource(owned > 0 ? 'inventory' : 'diamonds');
    setStatusMessage(null);
  };

  return (
    <View style={styles.container}>
      <Pressable
        onPress={() => setBagModalOpen(true)}
        accessibilityRole="button"
        accessibilityLabel="Open My Gift Bag and Send to Friend"
        style={({ pressed }) => [styles.bannerBtn, pressed && styles.pressed]}
      >
        <View style={styles.bannerIcon}>
          <ShoppingBag size={18} color={brandColors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.bannerTitle}>
            My Gift Bag ({totalOwned} owned)
          </Text>
          <Text style={styles.bannerSub}>
            {initialRecipientName
              ? `Ready to send a gift to ${initialRecipientName}`
              : 'Buy gifts with diamonds or send from your owned inventory'}
          </Text>
        </View>
        <View style={styles.managePill}>
          <Text style={styles.managePillText}>Open Bag</Text>
        </View>
      </Pressable>

      <Modal
        visible={bagModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setBagModalOpen(false)}
      >
        <View style={styles.overlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setBagModalOpen(false)} />
          <View style={styles.sheet}>
            <View style={styles.sheetHead}>
              <View>
                <Text style={styles.sheetTitle}>Gift Bag & Direct Send</Text>
                <Text style={styles.sheetSub}>Own gifts permanently or send to any friend</Text>
              </View>
              <Pressable onPress={() => setBagModalOpen(false)} style={styles.closeBtn}>
                <X size={18} color={colors.text.primary} />
              </Pressable>
            </View>

            {statusMessage ? (
              <View style={styles.noticePill}>
                <Text style={styles.noticeText}>{statusMessage}</Text>
              </View>
            ) : null}

            <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 8 }}>
              {catalogQuery.isPending ? (
                <ActivityIndicator color={brandColors.primary} style={{ marginVertical: 20 }} />
              ) : (
                (catalogQuery.data?.gifts ?? []).map((gift) => {
                  const ownedQty = ownedMap.get(gift.id)?.ownedQuantity ?? 0;
                  return (
                    <View key={gift.id} style={styles.itemRow}>
                      <GiftArtwork iconKey={gift.iconKey} tier={gift.tier} size={40} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.itemName}>{gift.name}</Text>
                        <Text style={[styles.itemMeta, tabularNums]}>
                          {gift.coinCost} diamonds · Owned: {ownedQty}
                        </Text>
                      </View>
                      <Pressable
                        disabled={buyToBagMutation.isPending}
                        onPress={() => buyToBagMutation.mutate(gift)}
                        style={styles.buyBtn}
                      >
                        <Coins size={12} color={brandColors.secondaryText} />
                        <Text style={styles.buyBtnText}>Buy +1</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => openSendForItem(gift)}
                        style={styles.sendBtn}
                      >
                        <Gift size={12} color="#FFFFFF" />
                        <Text style={styles.sendBtnText}>Send</Text>
                      </Pressable>
                    </View>
                  );
                })
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <Modal
        visible={Boolean(sendGiftTarget)}
        transparent
        animationType="slide"
        onRequestClose={() => setSendGiftTarget(null)}
      >
        <View style={styles.overlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setSendGiftTarget(null)} />
          <View style={styles.sheet}>
            <View style={styles.sheetHead}>
              <Text style={styles.sheetTitle}>
                Send {sendGiftTarget?.name ?? 'Gift'}
              </Text>
              <Pressable onPress={() => setSendGiftTarget(null)} style={styles.closeBtn}>
                <X size={18} color={colors.text.primary} />
              </Pressable>
            </View>

            <Text style={styles.fieldLabel}>Payment Source</Text>
            <View style={styles.sourceRow}>
              <Pressable
                onPress={() => setPaymentSource('inventory')}
                disabled={(ownedMap.get(sendGiftTarget?.id ?? '')?.ownedQuantity ?? 0) === 0}
                style={[
                  styles.sourceChip,
                  paymentSource === 'inventory' && styles.sourceChipActive,
                  (ownedMap.get(sendGiftTarget?.id ?? '')?.ownedQuantity ?? 0) === 0 && {
                    opacity: 0.45,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.sourceText,
                    paymentSource === 'inventory' && styles.sourceTextActive,
                  ]}
                >
                  Gift Bag ({ownedMap.get(sendGiftTarget?.id ?? '')?.ownedQuantity ?? 0} owned)
                </Text>
              </Pressable>

              <Pressable
                onPress={() => setPaymentSource('diamonds')}
                style={[
                  styles.sourceChip,
                  paymentSource === 'diamonds' && styles.sourceChipActive,
                ]}
              >
                <Text
                  style={[
                    styles.sourceText,
                    paymentSource === 'diamonds' && styles.sourceTextActive,
                  ]}
                >
                  Diamonds ({(sendGiftTarget?.coinCost ?? 0) * quantity})
                </Text>
              </Pressable>
            </View>

            <Text style={styles.fieldLabel}>Choose Friend</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {initialRecipientId && initialRecipientName ? (
                <Pressable
                  onPress={() => setSelectedFriendId(initialRecipientId)}
                  style={[
                    styles.friendChip,
                    selectedFriendId === initialRecipientId && styles.friendChipActive,
                  ]}
                >
                  <Check size={12} color="#FFFFFF" />
                  <Text style={styles.friendChipText}>{initialRecipientName}</Text>
                </Pressable>
              ) : null}
              {(friendsQuery.data?.friends ?? []).map((f) => {
                const selected = selectedFriendId === f.id;
                return (
                  <Pressable
                    key={f.id}
                    onPress={() => setSelectedFriendId(f.id)}
                    style={[styles.friendPick, selected && styles.friendPickActive]}
                  >
                    <AvatarWithPresence name={f.displayName} avatarId={f.avatarId} size="xs" />
                    <Text numberOfLines={1} style={styles.friendPickName}>
                      {f.displayName}
                    </Text>
                  </Pressable>
                );
              })}
              {(friendsQuery.data?.friends.length ?? 0) === 0 && !initialRecipientId ? (
                <View style={styles.noFriendsHint}>
                  <Users size={14} color={colors.text.muted} />
                  <Text style={styles.sheetSub}>Add a friend first to send direct gifts.</Text>
                </View>
              ) : null}
            </ScrollView>

            <View style={styles.qtyRow}>
              {[1, 5, 10].map((q) => (
                <Pressable
                  key={q}
                  onPress={() => setQuantity(q)}
                  style={[styles.qtyBtn, quantity === q && styles.qtyBtnActive]}
                >
                  <Text style={[styles.qtyText, quantity === q && styles.qtyTextActive]}>x{q}</Text>
                </Pressable>
              ))}
            </View>

            <Pressable
              disabled={!selectedFriendId || sendDirectGiftMutation.isPending}
              onPress={() => sendDirectGiftMutation.mutate()}
              style={[
                styles.confirmSendBtn,
                (!selectedFriendId || sendDirectGiftMutation.isPending) && { opacity: 0.45 },
              ]}
            >
              <Text style={styles.confirmSendText}>
                {sendDirectGiftMutation.isPending
                  ? 'Sending...'
                  : paymentSource === 'inventory'
                    ? `Send ${quantity}x from Gift Bag`
                    : `Send ${quantity}x (${(sendGiftTarget?.coinCost ?? 0) * quantity} Diamonds)`}
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: spacing[2],
    paddingBottom: spacing[1],
  },
  bannerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.bg.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: brandColors.secondaryBorder,
    padding: 12,
    ...shadows.card,
  },
  bannerIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: brandColors.secondaryBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerTitle: {
    fontSize: 13,
    fontWeight: fontWeights.extrabold,
    color: colors.text.primary,
  },
  bannerSub: {
    fontSize: 11,
    color: colors.text.secondary,
  },
  managePill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: radii.full,
    backgroundColor: brandColors.primary,
  },
  managePillText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: fontWeights.extrabold,
  },
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(18, 8, 15, 0.56)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.bg.surface,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    padding: 18,
    gap: 12,
  },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: fontWeights.extrabold,
    color: colors.text.primary,
  },
  sheetSub: {
    fontSize: 11,
    color: colors.text.secondary,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.bg.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noticePill: {
    backgroundColor: '#DCFCE7',
    borderRadius: 10,
    padding: 9,
  },
  noticeText: {
    color: '#15803D',
    fontSize: 12,
    fontWeight: fontWeights.bold,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 14,
    backgroundColor: colors.bg.canvas,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  itemName: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  itemMeta: {
    fontSize: 11,
    color: colors.text.secondary,
  },
  buyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: radii.full,
    backgroundColor: brandColors.secondaryBg,
  },
  buyBtnText: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: brandColors.secondaryText,
  },
  sendBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: radii.full,
    backgroundColor: brandColors.primary,
  },
  sendBtnText: {
    fontSize: 11,
    fontWeight: fontWeights.extrabold,
    color: '#FFFFFF',
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: fontWeights.bold,
    color: colors.text.secondary,
  },
  sourceRow: {
    flexDirection: 'row',
    gap: 8,
  },
  sourceChip: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: colors.bg.canvas,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
  },
  sourceChipActive: {
    backgroundColor: brandColors.secondaryBg,
    borderColor: brandColors.primary,
  },
  sourceText: {
    fontSize: 12,
    fontWeight: fontWeights.bold,
    color: colors.text.secondary,
  },
  sourceTextActive: {
    color: brandColors.secondaryText,
  },
  friendChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: radii.full,
    backgroundColor: brandColors.primary,
  },
  friendChipActive: {
    borderWidth: 2,
    borderColor: '#FDE047',
  },
  friendChipText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: fontWeights.bold,
  },
  friendPick: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: radii.full,
    backgroundColor: colors.bg.canvas,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  friendPickActive: {
    backgroundColor: brandColors.secondaryBg,
    borderColor: brandColors.primary,
  },
  friendPickName: {
    fontSize: 12,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
    maxWidth: 96,
  },
  noFriendsHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  qtyRow: {
    flexDirection: 'row',
    gap: 8,
  },
  qtyBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: colors.bg.canvas,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
  },
  qtyBtnActive: {
    backgroundColor: brandColors.primary,
    borderColor: brandColors.primary,
  },
  qtyText: {
    fontSize: 12,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  qtyTextActive: {
    color: '#FFFFFF',
  },
  confirmSendBtn: {
    height: 46,
    borderRadius: radii.lg,
    backgroundColor: brandColors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmSendText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: fontWeights.extrabold,
  },
  pressed: {
    opacity: 0.85,
  },
});
