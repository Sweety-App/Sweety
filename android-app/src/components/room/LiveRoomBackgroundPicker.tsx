import React from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Image as ImageIcon, Lock } from 'lucide-react-native';
import { RoomBackgroundVisual } from '@/constants/backgrounds';
import { api, getErrorMessage } from '@/services/api';
import { brandColors, fontWeights, radii, stageColors } from '@/theme';
import type { RoomBackgroundCatalogItem } from '@/types/api';
import DiamondIcon from '../icons/DiamondIcon';

export function LiveRoomBackgroundPicker({
  sessionId,
  currentBackgroundCode,
  canManageBackground,
  onApplied,
  onError,
}: {
  sessionId: string;
  currentBackgroundCode?: string | null;
  canManageBackground: boolean;
  onApplied: (title: string) => void;
  onError: (msg: string) => void;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();

  const bgQuery = useQuery({
    queryKey: ['backgrounds', 'catalog'],
    queryFn: api.listBackgrounds,
    staleTime: 30_000,
  });

  const applyMutation = useMutation({
    mutationFn: (code: string) => api.selectSessionBackground(sessionId, code),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['session', sessionId] });
      onApplied(`Room background set to ${res.background.title}`);
    },
    onError: (err) => onError(getErrorMessage(err)),
  });

  const activeCode = currentBackgroundCode || 'bg_free_01';

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <View style={styles.labelRow}>
          <ImageIcon size={16} color="#F472B6" />
          <Text style={styles.title}>Room Background</Text>
        </View>
        <Pressable
          onPress={() => router.push({ pathname: '/backgrounds', params: { sessionId } })}
          style={styles.storeLink}
        >
          <DiamondIcon size={20} />
          <Text style={styles.storeLinkText}>Store / Unlock</Text>
        </Pressable>
      </View>

      {bgQuery.isPending ? (
        <ActivityIndicator color={brandColors.primary} style={{ marginVertical: 10 }} />
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
          {(bgQuery.data?.backgrounds ?? []).map((item: RoomBackgroundCatalogItem) => {
            const selected = item.code === activeCode;
            const locked = !item.owned;
            return (
              <Pressable
                key={item.code}
                disabled={applyMutation.isPending || !canManageBackground}
                onPress={() => {
                  if (locked) {
                    router.push({ pathname: '/backgrounds', params: { sessionId } });
                  } else {
                    applyMutation.mutate(item.code);
                  }
                }}
                style={({ pressed }) => [
                  styles.tile,
                  selected && styles.tileSelected,
                  !canManageBackground && { opacity: 0.65 },
                  pressed && { opacity: 0.85 },
                ]}
              >
                <View style={styles.previewBox}>
                  <RoomBackgroundVisual code={item.code} idSuffix={`picker_${item.code}`} />
                  {selected ? (
                    <View style={styles.badge}>
                      <Check size={11} color="#FFFFFF" />
                    </View>
                  ) : locked ? (
                    <View style={[styles.badge, styles.lockBadge]}>
                      <Lock size={10} color="#FDE047" />
                    </View>
                  ) : null}
                </View>
                <Text numberOfLines={1} style={styles.tileTitle}>
                  {item.title}
                </Text>
                <Text style={styles.tileSub}>
                  {locked ? `${item.priceDiamonds} ◆` : selected ? 'Active' : 'Ready'}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 8,
    paddingVertical: 4,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  title: {
    color: stageColors.textPrimary,
    fontSize: 13,
    fontWeight: fontWeights.bold,
  },
  storeLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.full,
    backgroundColor: 'rgba(14, 165, 233, 0.16)',
  },
  storeLinkText: {
    color: '#BAE6FD',
    fontSize: 11,
    fontWeight: fontWeights.bold,
  },
  row: {
    gap: 8,
  },
  tile: {
    width: 98,
    backgroundColor: stageColors.elevated,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: stageColors.border,
    padding: 6,
    gap: 4,
  },
  tileSelected: {
    borderColor: brandColors.primary,
    borderWidth: 1.5,
  },
  previewBox: {
    height: 46,
    borderRadius: 8,
    overflow: 'hidden',
    position: 'relative',
  },
  badge: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: brandColors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lockBadge: {
    backgroundColor: 'rgba(20, 11, 18, 0.78)',
  },
  tileTitle: {
    color: stageColors.textPrimary,
    fontSize: 10,
    fontWeight: fontWeights.bold,
  },
  tileSub: {
    color: stageColors.textSecondary,
    fontSize: 9,
    fontWeight: fontWeights.semibold,
  },
});
