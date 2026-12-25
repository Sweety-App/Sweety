import React from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Gamepad2, Heart, MessageCircle, Mic } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AvatarWithPresence, StateView } from '@/components/tweo';
import { api, getErrorMessage } from '@/services/api';
import { tabularNums } from '@/theme';
import type { CloseFriendRelationshipItem } from '@/types/api';
import DiamondIcon from '@/components/icons/DiamondIcon';

export default function CloseFriendsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const cfQuery = useQuery({
    queryKey: ['close-friends', 'list'],
    queryFn: () => api.listCloseFriends({ limit: 50 }),
  });

  const levels = cfQuery.data?.levels ?? [];
  const items = cfQuery.data?.closeFriends ?? [];

  const renderCard = ({ item }: { item: CloseFriendRelationshipItem }) => (
    <Pressable
      onPress={() => router.push({ pathname: '/users/[id]', params: { id: item.userId } })}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <View style={styles.cardTop}>
        <AvatarWithPresence
          name={item.displayName || item.username}
          avatarId={item.avatarId}
          size={52}
          online={item.isOnline}
        />
        <View style={styles.cardCopy}>
          <View style={styles.nameRow}>
            <Text style={styles.nameText} numberOfLines={1}>
              {item.displayName || item.username}
            </Text>
            <View style={[styles.levelPill, { backgroundColor: item.badgeColor }]}>
              <Heart size={11} color="#FFFFFF" />
              <Text style={styles.levelPillText}>{item.levelName}</Text>
            </View>
          </View>
          <Text style={styles.subText}>
            @{item.username} · {item.score} bond pts
            {item.nextLevelName && item.nextLevelMinScore
              ? ` · ${item.nextLevelMinScore - item.score} to ${item.nextLevelName}`
              : ' · Max Level'}
          </Text>
        </View>
      </View>

      <View style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: `${item.progressPercent}%`, backgroundColor: item.badgeColor }]} />
      </View>

      <View style={styles.signalsRow}>
        <View style={styles.sigPill}>
          <MessageCircle size={12} color="#38BDF8" />
          <Text style={[styles.sigText, tabularNums]}>{item.breakdown.chatPoints}</Text>
        </View>
        <View style={styles.sigPill}>
          <Mic size={12} color="#70DDB0" />
          <Text style={[styles.sigText, tabularNums]}>{item.breakdown.voicePoints}</Text>
        </View>
        <View style={styles.sigPill}>
          <Gamepad2 size={12} color="#C084FC" />
          <Text style={[styles.sigText, tabularNums]}>{item.breakdown.gamePoints}</Text>
        </View>
        <View style={styles.sigPill}>
          <DiamondIcon size={16} />
          <Text style={[styles.sigText, tabularNums]}>{item.breakdown.giftPoints}</Text>
        </View>
      </View>
    </Pressable>
  );

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <StatusBar style="light" />

      <View style={styles.header}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}
          style={styles.backBtn}
        >
          <ArrowLeft size={20} color="#FFF9FB" />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle}>Close Friends</Text>
          <Text style={styles.headerSub}>Grows organically via chat, voice rooms, games & gifts</Text>
        </View>
      </View>

      {levels.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.levelsRail}
          style={styles.levelsScroll}
        >
          {levels.map((lvl) => (
            <View key={lvl.level} style={styles.tierChip}>
              <View style={[styles.tierDot, { backgroundColor: lvl.badgeColor }]} />
              <Text style={styles.tierText}>
                Lv.{lvl.level} {lvl.levelName} ({lvl.minScore}+)
              </Text>
            </View>
          ))}
        </ScrollView>
      ) : null}

      {cfQuery.isPending ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#D9385A" />
        </View>
      ) : cfQuery.isError ? (
        <View style={styles.center}>
          <StateView
            kind="error"
            title="Could not load Close Friends"
            body={getErrorMessage(cfQuery.error)}
            actionLabel="Retry"
            onAction={() => void cfQuery.refetch()}
          />
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.userId}
          renderItem={renderCard}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 24 }]}
          refreshControl={
            <RefreshControl
              refreshing={cfQuery.isRefetching}
              onRefresh={() => void cfQuery.refetch()}
              tintColor="#D9385A"
            />
          }
          ListEmptyComponent={
            <StateView
              kind="empty"
              title="No close friend bonds yet"
              body="Chat in DMs, hang out together in voice rooms, or play multiplayer games with friends to level up!"
              actionLabel="Find Friends"
              onAction={() => router.push('/friends')}
            />
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#140B12' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, gap: 12 },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#22131E',
    borderWidth: 1,
    borderColor: '#3A2334',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: { flex: 1 },
  headerTitle: { fontSize: 20, fontWeight: '800', color: '#FFF9FB' },
  headerSub: { fontSize: 12, color: '#C9B6C3' },
  levelsScroll: { maxHeight: 44, marginBottom: 8 },
  levelsRail: { paddingHorizontal: 16, gap: 8, alignItems: 'center' },
  tierChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#22131E',
    borderWidth: 1,
    borderColor: '#3A2334',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  tierDot: { width: 8, height: 8, borderRadius: 4 },
  tierText: { fontSize: 11, fontWeight: '700', color: '#FFF9FB' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  list: { paddingHorizontal: 16, gap: 10 },
  card: {
    backgroundColor: '#22131E',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#3A2334',
    padding: 14,
    gap: 10,
  },
  pressed: { opacity: 0.85 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  cardCopy: { flex: 1, gap: 3 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  nameText: { fontSize: 15, fontWeight: '700', color: '#FFF9FB', flexShrink: 1 },
  levelPill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  levelPillText: { fontSize: 10, fontWeight: '800', color: '#FFFFFF' },
  subText: { fontSize: 12, color: '#C9B6C3' },
  progressTrack: { height: 6, borderRadius: 99, backgroundColor: '#2E1A29', overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 99 },
  signalsRow: { flexDirection: 'row', gap: 8 },
  sigPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: '#2E1A29',
    paddingVertical: 6,
    borderRadius: 10,
  },
  sigText: { fontSize: 12, fontWeight: '700', color: '#FFF9FB' },
});
