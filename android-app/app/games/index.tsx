import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Award,
  Check,
  Flame,
  Gamepad2,
  Grid2x2,
  Plus,
  Target,
  TrendingUp,
  Trophy,
  Users,
  X,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AvatarWithPresence, StateView } from '@/components/tweo';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
import { tabularNums } from '@/theme';
import type { GameCatalogItem, GameCode } from '@/types/api';

function gameIcon(code: GameCode, size = 22, color = '#FFFFFF') {
  switch (code) {
    case 'truth_or_dare':
      return <Flame size={size} color={color} />;
    case 'carrom':
      return <Target size={size} color={color} />;
    case 'dominoes':
      return <Grid2x2 size={size} color={color} />;
    case 'snakes_and_ladders':
      return <TrendingUp size={size} color={color} />;
    case 'ludo':
    default:
      return <Gamepad2 size={size} color={color} />;
  }
}

export default function GamesHubScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { game: queryGame, create: queryCreate } = useLocalSearchParams<{
    game?: string;
    create?: string;
  }>();
  const { activeRoom } = useSession();

  const [selectedFilter, setSelectedFilter] = useState<GameCode | 'all'>('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [newGameCode, setNewGameCode] = useState<GameCode>('ludo');
  const [newTitle, setNewTitle] = useState('');
  const [targetRounds, setTargetRounds] = useState(5);
  const [visibility, setVisibility] = useState<'PUBLIC' | 'FRIENDS' | 'PRIVATE'>('PUBLIC');
  const [linkVoiceRoom, setLinkVoiceRoom] = useState(Boolean(activeRoom));
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (
      queryGame === 'truth_or_dare' ||
      queryGame === 'ludo' ||
      queryGame === 'dominoes' ||
      queryGame === 'carrom' ||
      queryGame === 'snakes_and_ladders'
    ) {
      setSelectedFilter(queryGame);
      setNewGameCode(queryGame);
    }
    if (queryCreate === '1') {
      setCreateOpen(true);
    }
  }, [queryCreate, queryGame]);

  const gamesQuery = useQuery({
    queryKey: ['games', 'catalog'],
    queryFn: api.listGames,
  });

  const sessionsQuery = useQuery({
    queryKey: ['games', 'sessions', selectedFilter],
    queryFn: () =>
      api.listGameSessions({
        gameCode: selectedFilter === 'all' ? undefined : selectedFilter,
        limit: 25,
      }),
    refetchInterval: 10_000,
  });

  const invitationsQuery = useQuery({
    queryKey: ['games', 'invitations'],
    queryFn: api.listGameInvitations,
    staleTime: 15_000,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      api.createGameSession({
        gameCode: newGameCode,
        title: newTitle.trim() || undefined,
        visibility,
        targetRounds,
        ...(linkVoiceRoom && activeRoom?.apiMode === 'session'
          ? { voiceSessionId: activeRoom.id, spaceId: activeRoom.spaceId ?? undefined }
          : {}),
        idempotencyKey: `gs_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      }),
    onSuccess: ({ session }) => {
      setCreateOpen(false);
      setNewTitle('');
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['games'] });
      router.push({ pathname: '/games/[sessionId]', params: { sessionId: session.id } } as never);
    },
    onError: (err) => setActionError(getErrorMessage(err)),
  });

  const joinMutation = useMutation({
    mutationFn: (gameSessionId: string) => api.joinGameSession(gameSessionId),
    onSuccess: ({ session }) => {
      void queryClient.invalidateQueries({ queryKey: ['games'] });
      router.push({ pathname: '/games/[sessionId]', params: { sessionId: session.id } } as never);
    },
    onError: (err) => setActionError(getErrorMessage(err)),
  });

  const respondInviteMutation = useMutation({
    mutationFn: async (input: { id: string; accept: boolean }) => {
      if (input.accept) {
        const res = await api.acceptGameInvitation(input.id);
        return { accepted: true as const, sessionId: res.session.id };
      }
      await api.declineGameInvitation(input.id);
      return { accepted: false as const, sessionId: null };
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['games'] });
      if (res.accepted && res.sessionId) {
        router.push({ pathname: '/games/[sessionId]', params: { sessionId: res.sessionId } } as never);
      }
    },
    onError: (err) => setActionError(getErrorMessage(err)),
  });

  const games = gamesQuery.data?.games ?? [];
  const sessions = sessionsQuery.data?.sessions ?? [];
  const invitations = invitationsQuery.data?.invitations ?? [];
  const recentResults = gamesQuery.data?.recentResults ?? [];
  const achievements = gamesQuery.data?.achievements ?? [];
  const stats = gamesQuery.data?.stats ?? { matchesPlayed: 0, wins: 0 };

  const openCreateFor = (item: GameCatalogItem) => {
    setNewGameCode(item.code);
    setTargetRounds(item.defaultRounds);
    setCreateOpen(true);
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
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle}>Tweo Arcade</Text>
          <Text style={styles.headerSub}>Server-authoritative multiplayer games</Text>
        </View>
        <Pressable onPress={() => setCreateOpen(true)} style={styles.createBtn}>
          <Plus size={16} color="#FFFFFF" />
          <Text style={styles.createBtnText}>New Match</Text>
        </Pressable>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 28 }]}
        refreshControl={
          <RefreshControl
            refreshing={gamesQuery.isRefetching || sessionsQuery.isRefetching}
            onRefresh={() => {
              void gamesQuery.refetch();
              void sessionsQuery.refetch();
              void invitationsQuery.refetch();
            }}
            tintColor="#D9385A"
          />
        }
      >
        {actionError ? <Text style={styles.errorBanner}>{actionError}</Text> : null}

        <View style={styles.statsCard}>
          <View style={styles.statCol}>
            <Text style={[styles.statVal, tabularNums]}>{stats.matchesPlayed}</Text>
            <Text style={styles.statLbl}>Matches</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.statCol}>
            <Text style={[styles.statVal, tabularNums]}>{stats.wins}</Text>
            <Text style={styles.statLbl}>Wins</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.statCol}>
            <Text style={[styles.statVal, tabularNums]}>
              {achievements.filter((a) => a.unlocked).length}/{achievements.length}
            </Text>
            <Text style={styles.statLbl}>Badges</Text>
          </View>
        </View>

        {invitations.length > 0 ? (
          <View style={styles.sectionBox}>
            <Text style={styles.sectionTitle}>Game Invitations</Text>
            {invitations.map((inv) => (
              <View key={inv.id} style={styles.inviteRow}>
                <AvatarWithPresence name={inv.sender.displayName} avatarId={inv.sender.avatarId} size={38} />
                <View style={styles.inviteCopy}>
                  <Text style={styles.inviteTitle}>{inv.gameName}</Text>
                  <Text style={styles.inviteSub}>Invited by @{inv.sender.username}</Text>
                </View>
                <Pressable
                  onPress={() => respondInviteMutation.mutate({ id: inv.id, accept: true })}
                  style={styles.acceptBtn}
                >
                  <Check size={14} color="#FFFFFF" />
                  <Text style={styles.acceptBtnText}>Join</Text>
                </Pressable>
                <Pressable
                  onPress={() => respondInviteMutation.mutate({ id: inv.id, accept: false })}
                  style={styles.declineBtn}
                >
                  <X size={14} color="#FCA5A5" />
                </Pressable>
              </View>
            ))}
          </View>
        ) : null}

        <Text style={styles.sectionTitle}>Available Games</Text>
        <View style={styles.gamesGrid}>
          {gamesQuery.isPending ? (
            <ActivityIndicator color="#D9385A" />
          ) : (
            games.map((g) => (
              <Pressable key={g.code} onPress={() => openCreateFor(g)} style={styles.gameCard}>
                <View style={[styles.gameIconBox, { backgroundColor: g.accentColor }]}>
                  {gameIcon(g.code, 22, '#FFFFFF')}
                </View>
                <Text style={styles.gameName}>{g.name}</Text>
                <Text style={styles.gameMeta}>
                  {g.minPlayers}-{g.maxPlayers} players · {g.activePlayerCount} playing
                </Text>
                <View style={styles.playPill}>
                  <Text style={styles.playPillText}>Create Lobby</Text>
                </View>
              </Pressable>
            ))
          )}
        </View>

        <Text style={styles.sectionTitle}>Open Game Lobbies</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
          <Pressable
            onPress={() => setSelectedFilter('all')}
            style={[styles.filterChip, selectedFilter === 'all' && styles.filterChipActive]}
          >
            <Text style={styles.filterText}>All</Text>
          </Pressable>
          {games.map((g) => (
            <Pressable
              key={g.code}
              onPress={() => setSelectedFilter(g.code)}
              style={[styles.filterChip, selectedFilter === g.code && styles.filterChipActive]}
            >
              <Text style={styles.filterText}>{g.name}</Text>
            </Pressable>
          ))}
        </ScrollView>

        {sessionsQuery.isPending ? (
          <ActivityIndicator color="#D9385A" />
        ) : sessions.length === 0 ? (
          <StateView
            kind="empty"
            title="No open lobbies"
            body="Start a fresh match and invite friends or voice-room participants!"
            actionLabel="Start Match"
            onAction={() => setCreateOpen(true)}
          />
        ) : (
          <View style={styles.lobbyList}>
            {sessions.map((s) => (
              <View key={s.id} style={styles.lobbyCard}>
                <View style={styles.lobbyCopy}>
                  <Text style={styles.lobbyTitle}>{s.title || s.gameName}</Text>
                  <Text style={styles.lobbyMeta}>
                    {s.gameName} · <Users size={11} color="#C9B6C3" /> {s.participants.filter((p) => p.status === 'JOINED').length}/{s.maxPlayers} · {s.status}
                  </Text>
                </View>
                <Pressable
                  disabled={joinMutation.isPending}
                  onPress={() => joinMutation.mutate(s.id)}
                  style={styles.joinBtn}
                >
                  <Text style={styles.joinBtnText}>
                    {s.status === 'ACTIVE' ? 'Open' : 'Join'}
                  </Text>
                </Pressable>
              </View>
            ))}
          </View>
        )}

        {recentResults.length > 0 ? (
          <View style={styles.sectionBox}>
            <Text style={styles.sectionTitle}>Recent Results</Text>
            {recentResults.slice(0, 5).map((r) => (
              <View key={r.id} style={styles.resultRow}>
                <Trophy size={16} color={r.outcome === 'win' ? '#FACC15' : '#9C8894'} />
                <Text style={styles.resultTitle}>{r.gameName}</Text>
                <Text style={styles.resultMeta}>
                  {r.outcome.toUpperCase()} · {r.score} pts · #{r.rank}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        {achievements.length > 0 ? (
          <View style={styles.sectionBox}>
            <Text style={styles.sectionTitle}>Game Achievements</Text>
            <View style={styles.achGrid}>
              {achievements.map((a) => (
                <View key={a.code} style={[styles.achCard, a.unlocked && styles.achUnlocked]}>
                  <Award size={16} color={a.unlocked ? '#FACC15' : '#6D5A67'} />
                  <Text style={styles.achTitle}>{a.title}</Text>
                  <Text style={styles.achDesc}>{a.description}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}
      </ScrollView>

      <Modal visible={createOpen} transparent animationType="slide" onRequestClose={() => setCreateOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { paddingBottom: insets.bottom + 18 }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Create Game Session</Text>
              <Pressable onPress={() => setCreateOpen(false)}>
                <X size={20} color="#C9B6C3" />
              </Pressable>
            </View>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
              {games.map((g) => (
                <Pressable
                  key={g.code}
                  onPress={() => {
                    setNewGameCode(g.code);
                    setTargetRounds(g.defaultRounds);
                  }}
                  style={[styles.filterChip, newGameCode === g.code && styles.filterChipActive]}
                >
                  <Text style={styles.filterText}>{g.name}</Text>
                </Pressable>
              ))}
            </ScrollView>

            <TextInput
              value={newTitle}
              onChangeText={setNewTitle}
              placeholder="Optional lobby name..."
              placeholderTextColor="#8F7A89"
              style={styles.input}
            />

            <View style={styles.rowSpaced}>
              <Text style={styles.label}>Visibility:</Text>
              <View style={styles.pillsMini}>
                {(['PUBLIC', 'FRIENDS', 'PRIVATE'] as const).map((v) => (
                  <Pressable
                    key={v}
                    onPress={() => setVisibility(v)}
                    style={[styles.miniPill, visibility === v && styles.miniPillActive]}
                  >
                    <Text style={styles.miniPillText}>{v}</Text>
                  </Pressable>
                ))}
              </View>
            </View>

            <View style={styles.rowSpaced}>
              <Text style={styles.label}>Target Turns:</Text>
              <View style={styles.pillsMini}>
                {[2, 5, 10].map((r) => (
                  <Pressable
                    key={r}
                    onPress={() => setTargetRounds(r)}
                    style={[styles.miniPill, targetRounds === r && styles.miniPillActive]}
                  >
                    <Text style={styles.miniPillText}>{r}</Text>
                  </Pressable>
                ))}
              </View>
            </View>

            {activeRoom?.apiMode === 'session' ? (
              <Pressable
                onPress={() => setLinkVoiceRoom((v) => !v)}
                style={styles.linkVoiceToggle}
              >
                <Text style={styles.label}>Play with current Voice Room ({activeRoom.title})</Text>
                <Text style={{ color: linkVoiceRoom ? '#70DDB0' : '#8F7A89', fontWeight: '800' }}>
                  {linkVoiceRoom ? 'LINKED' : 'OFF'}
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              disabled={createMutation.isPending}
              onPress={() => createMutation.mutate()}
              style={styles.submitBtn}
            >
              {createMutation.isPending ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.submitBtnText}>Create Game Lobby</Text>
              )}
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#140B12' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, gap: 10 },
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
  createBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#B80D48',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
  },
  createBtnText: { fontSize: 12, fontWeight: '800', color: '#FFFFFF' },
  scroll: { paddingHorizontal: 16, gap: 14 },
  errorBanner: { backgroundColor: '#7F1D1D', color: '#FECACA', padding: 10, borderRadius: 10, fontSize: 12 },
  statsCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#22131E',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#3A2334',
    paddingVertical: 14,
  },
  statCol: { flex: 1, alignItems: 'center', gap: 2 },
  statVal: { fontSize: 19, fontWeight: '900', color: '#FFF9FB' },
  statLbl: { fontSize: 11, color: '#C9B6C3', fontWeight: '600' },
  statDivider: { width: 1, height: 28, backgroundColor: '#3A2334' },
  sectionBox: { gap: 8 },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: '#FFF9FB' },
  inviteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#22131E',
    padding: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#D9385A',
  },
  inviteCopy: { flex: 1 },
  inviteTitle: { fontSize: 14, fontWeight: '700', color: '#FFF9FB' },
  inviteSub: { fontSize: 12, color: '#C9B6C3' },
  acceptBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#B80D48',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
  },
  acceptBtnText: { fontSize: 12, fontWeight: '700', color: '#FFFFFF' },
  declineBtn: { padding: 8, borderRadius: 10, backgroundColor: '#2E1A29' },
  gamesGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  gameCard: {
    width: '48%',
    backgroundColor: '#22131E',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#3A2334',
    padding: 14,
    gap: 7,
  },
  gameIconBox: { width: 42, height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  gameName: { fontSize: 15, fontWeight: '800', color: '#FFF9FB' },
  gameMeta: { fontSize: 11, color: '#C9B6C3' },
  playPill: {
    alignSelf: 'flex-start',
    backgroundColor: '#2E1A29',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    marginTop: 2,
  },
  playPillText: { fontSize: 11, fontWeight: '700', color: '#F9A8D4' },
  filterRow: { gap: 8, paddingVertical: 2 },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#22131E',
    borderWidth: 1,
    borderColor: '#3A2334',
  },
  filterChipActive: { backgroundColor: '#B80D48', borderColor: '#D9385A' },
  filterText: { fontSize: 12, fontWeight: '700', color: '#FFF9FB' },
  lobbyList: { gap: 8 },
  lobbyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#22131E',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#3A2334',
    padding: 12,
    gap: 10,
  },
  lobbyCopy: { flex: 1, gap: 2 },
  lobbyTitle: { fontSize: 14, fontWeight: '700', color: '#FFF9FB' },
  lobbyMeta: { fontSize: 12, color: '#C9B6C3' },
  joinBtn: {
    backgroundColor: '#B80D48',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 10,
  },
  joinBtnText: { fontSize: 13, fontWeight: '800', color: '#FFFFFF' },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#22131E',
    padding: 10,
    borderRadius: 12,
  },
  resultTitle: { flex: 1, fontSize: 13, fontWeight: '700', color: '#FFF9FB' },
  resultMeta: { fontSize: 12, color: '#C9B6C3', fontWeight: '700' },
  achGrid: { gap: 8 },
  achCard: {
    backgroundColor: '#1B0E19',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#2E1A29',
    padding: 12,
    gap: 3,
    opacity: 0.65,
  },
  achUnlocked: { borderColor: '#FACC15', opacity: 1, backgroundColor: '#261423' },
  achTitle: { fontSize: 13, fontWeight: '800', color: '#FFF9FB' },
  achDesc: { fontSize: 11, color: '#C9B6C3' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.68)', justifyContent: 'flex-end' },
  modalCard: {
    backgroundColor: '#22131E',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 18,
    gap: 14,
  },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  modalTitle: { fontSize: 18, fontWeight: '800', color: '#FFF9FB' },
  input: {
    backgroundColor: '#140B12',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#3A2334',
    padding: 12,
    color: '#FFF9FB',
    fontSize: 14,
  },
  rowSpaced: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { fontSize: 13, fontWeight: '700', color: '#E2D4EA' },
  pillsMini: { flexDirection: 'row', gap: 6 },
  miniPill: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: '#140B12' },
  miniPillActive: { backgroundColor: '#B80D48' },
  miniPillText: { fontSize: 11, fontWeight: '700', color: '#FFFFFF' },
  linkVoiceToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#2E1A29',
  },
  submitBtn: {
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: '#B80D48',
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitBtnText: { fontSize: 15, fontWeight: '800', color: '#FFFFFF' },
});
