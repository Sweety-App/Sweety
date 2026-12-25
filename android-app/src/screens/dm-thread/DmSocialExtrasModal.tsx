import React, { useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Flame, Gamepad2, Gift, Grid2x2, Target, TrendingUp, X } from 'lucide-react-native';
import { GiftArtwork } from '@/components/tweo';
import { api, getErrorMessage } from '@/services/api';
import { brandColors, colors, fontWeights, radii, tabularNums } from '@/theme';
import type { GameCode, GiftCatalogItem } from '@/types/api';
import DiamondIcon from '@/components/icons/DiamondIcon';

function makeKey(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const GAME_CHOICES: Array<{ code: GameCode; label: string; desc: string }> = [
  { code: 'ludo', label: 'Ludo', desc: '2-token race duel' },
  { code: 'truth_or_dare', label: 'Truth or Dare', desc: 'Fun social prompts' },
  { code: 'dominoes', label: 'Dominoes', desc: 'Classic tile matching' },
  { code: 'carrom', label: 'Carrom', desc: 'Pocket strike board' },
  { code: 'snakes_and_ladders', label: 'Snakes & Ladders', desc: 'Race to square 36' },
];

export function DmSocialExtrasModal({
  mode,
  peerId,
  peerName,
  onClose,
}: {
  mode: 'gift' | 'game' | null;
  peerId: string;
  peerName: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [feedback, setFeedback] = useState<string | null>(null);

  const giftsQuery = useQuery({
    queryKey: ['wallet', 'gifts', 'catalog'],
    queryFn: () => api.listGiftCatalog(),
    enabled: mode === 'gift',
  });

  const inventoryQuery = useQuery({
    queryKey: ['wallet', 'gifts', 'inventory'],
    queryFn: api.listWalletGiftInventory,
    enabled: mode === 'gift',
  });

  const sendGiftMutation = useMutation({
    mutationFn: ({
      gift,
      useInventory,
    }: {
      gift: GiftCatalogItem;
      useInventory: boolean;
    }) =>
      api.sendWalletGift({
        recipientUserId: peerId,
        giftId: gift.id,
        quantity: 1,
        contextType: 'direct',
        paymentSource: useInventory ? 'inventory' : 'diamonds',
        idempotencyKey: makeKey('dm-gift'),
      }),
    onSuccess: (res) => {
      setFeedback(`Sent ${res.giftName} to ${peerName}!`);
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
      void queryClient.invalidateQueries({ queryKey: ['me'] });
      void queryClient.invalidateQueries({ queryKey: ['close-friends'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
    onError: (e) => setFeedback(getErrorMessage(e)),
  });

  const inviteGameMutation = useMutation({
    mutationFn: async (gameCode: GameCode) => {
      const created = await api.createGameSession({
        gameCode,
        visibility: 'FRIENDS',
        maxPlayers: 2,
        targetRounds: 5,
      });
      await api.inviteToGameSession(created.session.id, peerId);
      return created.session.id;
    },
    onSuccess: (sessionId) => {
      void queryClient.invalidateQueries({ queryKey: ['games'] });
      onClose();
      router.push({ pathname: '/games/[sessionId]', params: { sessionId } });
    },
    onError: (e) => setFeedback(getErrorMessage(e)),
  });

  const ownedMap = new Map(
    (inventoryQuery.data?.inventory ?? []).map((i) => [i.giftId, i.ownedQuantity]),
  );

  return (
    <Modal visible={mode !== null} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View>
              <Text style={styles.title}>
                {mode === 'gift' ? `Send Gift to ${peerName}` : `Play with ${peerName}`}
              </Text>
              <Text style={styles.sub}>
                {mode === 'gift'
                  ? 'Builds Close Friend bond · uses Gift Bag first when owned'
                  : 'Create a 2-player session & send a direct invite'}
              </Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <X size={18} color={colors.text.primary} />
            </Pressable>
          </View>

          {feedback ? (
            <View style={styles.feedbackBox}>
              <Text style={styles.feedbackText}>{feedback}</Text>
            </View>
          ) : null}

          {mode === 'gift' ? (
            giftsQuery.isPending ? (
              <ActivityIndicator color={brandColors.primary} style={{ marginVertical: 20 }} />
            ) : (
              <FlatList
                data={giftsQuery.data?.gifts ?? []}
                keyExtractor={(item) => item.id}
                style={{ maxHeight: 340 }}
                contentContainerStyle={{ gap: 8 }}
                renderItem={({ item }) => {
                  const ownedQty = ownedMap.get(item.id) ?? 0;
                  return (
                    <View style={styles.rowCard}>
                      <GiftArtwork iconKey={item.iconKey} tier={item.tier} size={38} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.rowTitle}>{item.name}</Text>
                        <Text style={[styles.rowSub, tabularNums]}>
                          {ownedQty > 0
                            ? `${ownedQty} in Gift Bag · Send free`
                            : `${item.coinCost} Diamonds`}
                        </Text>
                      </View>
                      <Pressable
                        disabled={sendGiftMutation.isPending}
                        onPress={() =>
                          sendGiftMutation.mutate({
                            gift: item,
                            useInventory: ownedQty > 0,
                          })
                        }
                        style={({ pressed }) => [styles.sendBtn, pressed && { opacity: 0.85 }]}
                      >
                        <Gift size={13} color="#FFFFFF" />
                        <Text style={styles.sendText}>Send</Text>
                      </Pressable>
                    </View>
                  );
                }}
              />
            )
          ) : mode === 'game' ? (
            <View style={{ gap: 8 }}>
              {GAME_CHOICES.map((g) => (
                <Pressable
                  key={g.code}
                  disabled={inviteGameMutation.isPending}
                  onPress={() => inviteGameMutation.mutate(g.code)}
                  style={({ pressed }) => [styles.rowCard, pressed && { opacity: 0.85 }]}
                >
                  <View style={styles.gameIcon}>
                    {g.code === 'truth_or_dare' ? (
                      <Flame size={17} color="#FFFFFF" />
                    ) : g.code === 'carrom' ? (
                      <Target size={17} color="#FFFFFF" />
                    ) : g.code === 'dominoes' ? (
                      <Grid2x2 size={17} color="#FFFFFF" />
                    ) : g.code === 'snakes_and_ladders' ? (
                      <TrendingUp size={17} color="#FFFFFF" />
                    ) : (
                      <Gamepad2 size={17} color="#FFFFFF" />
                    )}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{g.label}</Text>
                    <Text style={styles.rowSub}>{g.desc}</Text>
                  </View>
                  <View style={styles.sendBtn}>
                    <DiamondIcon size={20} />
                    <Text style={styles.sendText}>Invite</Text>
                  </View>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(18, 8, 15, 0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.bg.surface,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    padding: 18,
    gap: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  title: {
    fontSize: 17,
    fontWeight: fontWeights.extrabold,
    color: colors.text.primary,
  },
  sub: {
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
  feedbackBox: {
    backgroundColor: '#DCFCE7',
    borderRadius: 12,
    padding: 10,
  },
  feedbackText: {
    color: '#15803D',
    fontSize: 12,
    fontWeight: fontWeights.bold,
  },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 14,
    backgroundColor: colors.bg.canvas,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  gameIcon: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: brandColors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTitle: {
    fontSize: 14,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  rowSub: {
    fontSize: 11,
    color: colors.text.secondary,
  },
  sendBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radii.full,
    backgroundColor: brandColors.primary,
  },
  sendText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: fontWeights.extrabold,
  },
});
