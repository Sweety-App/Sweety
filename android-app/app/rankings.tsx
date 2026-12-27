import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Award, Crown, Radio, Users } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AvatarWithPresence, StateView } from '@/components/tweo';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
import { openSpaceVoiceSession } from '@/services/directJoin';
import { tabularNums } from '@/theme';
import type { RankedRoomItem, RankedUserItem, RankingPeriod } from '@/types/api';
import DiamondIcon from '@/components/icons/DiamondIcon';

const PERIODS: Array<{ key: RankingPeriod; label: string }> = [
  { key: 'weekly', label: 'Weekly' },
  { key: 'monthly', label: 'Monthly' },
  { key: 'all_time', label: 'All-Time' },
];

export default function RankingsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { setActiveRoom } = useSession();
  const [board, setBoard] = useState<'users' | 'rooms'>('users');
  const [period, setPeriod] = useState<RankingPeriod>('weekly');
  const [busySpaceId, setBusySpaceId] = useState<string | null>(null);

  const userRankingsQuery = useQuery({
    queryKey: ['rankings', 'users', period],
    queryFn: () => api.listUserRankings(period, 30),
    enabled: board === 'users',
  });

  const roomRankingsQuery = useQuery({
    queryKey: ['rankings', 'rooms', period],
    queryFn: () => api.listRoomRankings(period, 30),
    enabled: board === 'rooms',
  });

  const activeQuery = board === 'users' ? userRankingsQuery : roomRankingsQuery;

  const renderRankBadge = (rank: number) => {
    const bg =
      rank === 1 ? '#FACC15' : rank === 2 ? '#CBD5E1' : rank === 3 ? '#F59E0B' : '#2E1A29';
    const color = rank <= 3 ? '#140B12' : '#FFF9FB';
    return (
      <View style={[styles.rankPill, { backgroundColor: bg }]}>
        {rank === 1 ? <Crown size={12} color={color} /> : null}
        <Text style={[styles.rankNum, tabularNums, { color }]}>#{rank}</Text>
      </View>
    );
  };

  const renderUserRow = ({ item }: { item: RankedUserItem }) => (
    <Pressable
      onPress={() => router.push({ pathname: '/users/[id]', params: { id: item.userId } })}
      style={({ pressed }) => [styles.rowCard, pressed && styles.pressed]}
    >
      {renderRankBadge(item.rank)}
      <AvatarWithPresence name={item.displayName || item.username} avatarId={item.avatarId} size={46} />
      <View style={styles.rowBody}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {item.displayName || item.username}
        </Text>
        <Text style={styles.rowSub} numberOfLines={1}>
          @{item.username} · {item.gamesWon} wins · {item.speakerMinutes}m live
        </Text>
      </View>
      <View style={styles.scoreBadge}>
        <Award size={13} color="#FDE047" />
        <Text style={[styles.scoreText, tabularNums]}>{item.score.toLocaleString()}</Text>
      </View>
    </Pressable>
  );

  const renderRoomRow = ({ item }: { item: RankedRoomItem }) => {
    const isBusy = busySpaceId === item.spaceId;
    return (
      <Pressable
        disabled={isBusy}
        onPress={() =>
          void openSpaceVoiceSession({
            spaceId: item.spaceId,
            activeSessionId: item.activeSessionId,
            hasActiveSession: item.hasActiveSession,
            router,
            queryClient,
            setActiveRoom,
            onBusyChange: (busy) =>
              setBusySpaceId((curr) => (busy ? item.spaceId : curr === item.spaceId ? null : curr)),
            onError: (msg) => Alert.alert('Unable to join room', msg),
          })
        }
        style={({ pressed }) => [styles.rowCard, pressed && styles.pressed, isBusy && { opacity: 0.72 }]}
      >
        {renderRankBadge(item.rank)}
        <AvatarWithPresence
          name={item.ownerDisplayName || item.name}
          avatarId={item.ownerAvatarId}
          size={46}
          online={item.hasActiveSession}
        />
        <View style={styles.rowBody}>
          <Text style={styles.rowTitle} numberOfLines={1}>
            {item.name}
          </Text>
          <Text style={styles.rowSub} numberOfLines={1}>
            Host @{item.ownerUsername} · <Users size={11} color="#C9B6C3" /> {item.activeParticipantCount} live · {item.category}
          </Text>
        </View>
        <View style={styles.scoreBadge}>
          {isBusy ? (
            <ActivityIndicator size="small" color="#FDE047" />
          ) : (
            <>
              <DiamondIcon size={20} />
              <Text style={[styles.scoreText, tabularNums]}>{item.score.toLocaleString()}</Text>
            </>
          )}
        </View>
      </Pressable>
    );
  };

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
        <Text style={styles.headerTitle}>Tweo Rankings</Text>
      </View>

      <View style={styles.toggleBar}>
        <Pressable
          onPress={() => setBoard('users')}
          style={[styles.toggleBtn, board === 'users' && styles.toggleBtnActive]}
        >
          <Users size={15} color="#FFFFFF" />
          <Text style={styles.toggleText}>Top Creators & Players</Text>
        </Pressable>
        <Pressable
          onPress={() => setBoard('rooms')}
          style={[styles.toggleBtn, board === 'rooms' && styles.toggleBtnActive]}
        >
          <Radio size={15} color="#FFFFFF" />
          <Text style={styles.toggleText}>Top Rooms</Text>
        </Pressable>
      </View>

      <View style={styles.periodBar}>
        {PERIODS.map((p) => (
          <Pressable
            key={p.key}
            onPress={() => setPeriod(p.key)}
            style={[styles.periodChip, period === p.key && styles.periodChipActive]}
          >
            <Text style={[styles.periodText, period === p.key && styles.periodTextActive]}>{p.label}</Text>
          </Pressable>
        ))}
      </View>

      {activeQuery.isPending ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#D9385A" />
        </View>
      ) : activeQuery.isError ? (
        <View style={styles.center}>
          <StateView
            kind="error"
            title="Rankings unavailable"
            body={getErrorMessage(activeQuery.error)}
            actionLabel="Retry"
            onAction={() => void activeQuery.refetch()}
          />
        </View>
      ) : board === 'users' ? (
        <FlatList
          data={userRankingsQuery.data?.rankings ?? []}
          keyExtractor={(item) => item.userId}
          renderItem={renderUserRow}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 24 }]}
          refreshControl={
            <RefreshControl
              refreshing={userRankingsQuery.isRefetching}
              onRefresh={() => void userRankingsQuery.refetch()}
              tintColor="#D9385A"
            />
          }
          ListEmptyComponent={
            <StateView
              kind="empty"
              title="No ranking activity yet"
              body="Send gifts, play multiplayer games, or take the mic in voice rooms to climb the board."
            />
          }
        />
      ) : (
        <FlatList
          data={roomRankingsQuery.data?.rankings ?? []}
          keyExtractor={(item) => item.spaceId}
          renderItem={renderRoomRow}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 24 }]}
          refreshControl={
            <RefreshControl
              refreshing={roomRankingsQuery.isRefetching}
              onRefresh={() => void roomRankingsQuery.refetch()}
              tintColor="#D9385A"
            />
          }
          ListEmptyComponent={
            <StateView
              kind="empty"
              title="No ranked rooms yet"
              body="Host active voice spaces and invite members to appear on the room leaderboard."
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
  headerTitle: { fontSize: 20, fontWeight: '800', color: '#FFF9FB' },
  toggleBar: { flexDirection: 'row', paddingHorizontal: 16, gap: 10 },
  toggleBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 12,
    backgroundColor: '#22131E',
    borderWidth: 1,
    borderColor: '#3A2334',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  toggleBtnActive: { backgroundColor: '#B80D48', borderColor: '#D9385A' },
  toggleText: { fontSize: 13, fontWeight: '700', color: '#FFFFFF' },
  periodBar: { flexDirection: 'row', paddingHorizontal: 16, paddingVertical: 12, gap: 8 },
  periodChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#22131E',
    borderWidth: 1,
    borderColor: '#3A2334',
  },
  periodChipActive: { backgroundColor: '#F7E6EC', borderColor: '#D9385A' },
  periodText: { fontSize: 12, fontWeight: '700', color: '#C9B6C3' },
  periodTextActive: { color: '#9C0A3D' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  list: { paddingHorizontal: 16, gap: 10 },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#22131E',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#3A2334',
    padding: 12,
    gap: 10,
  },
  pressed: { opacity: 0.85 },
  rankPill: {
    minWidth: 42,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  rankNum: { fontSize: 12, fontWeight: '900' },
  rowBody: { flex: 1, gap: 2 },
  rowTitle: { fontSize: 15, fontWeight: '700', color: '#FFF9FB' },
  rowSub: { fontSize: 12, color: '#C9B6C3' },
  scoreBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#2E1A29',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  scoreText: { fontSize: 12, fontWeight: '800', color: '#FDE047' },
});
