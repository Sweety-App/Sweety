import React, { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  CheckCircle2,
  Crown,
  Dices,
  Flame,
  LogOut,
  Play,
  Target,
  UserPlus,
  X,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AvatarWithPresence, StateView } from '@/components/tweo';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
import { tabularNums } from '@/theme';
import type { GameSessionView } from '@/types/api';

const SEAT_COLORS = ['#D9385A', '#38BDF8', '#70DDB0', '#FACC15', '#C084FC', '#F97316'] as const;

export default function GameMatchRoomScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { sessionId = '' } = useLocalSearchParams<{ sessionId: string }>();
  const { user } = useSession();

  const [inviteOpen, setInviteOpen] = useState(false);
  const [dominoSide, setDominoSide] = useState<'left' | 'right'>('right');
  const [carromPower, setCarromPower] = useState<number>(72);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const sessionQuery = useQuery({
    queryKey: ['games', 'session', sessionId],
    queryFn: () => api.getGameSession(sessionId),
    enabled: Boolean(sessionId),
    refetchInterval: (q) => (q.state.data?.session.status === 'COMPLETED' ? false : 3000),
  });

  const friendsQuery = useQuery({
    queryKey: ['friends', 'invite-game'],
    queryFn: () => api.listFriends({ limit: 30 }),
    enabled: inviteOpen,
  });

  const refreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['games', 'session', sessionId] });
    void queryClient.invalidateQueries({ queryKey: ['games'] });
    void queryClient.invalidateQueries({ queryKey: ['tasks'] });
  };

  const joinMutation = useMutation({
    mutationFn: () => api.joinGameSession(sessionId),
    onSuccess: refreshAll,
    onError: (err) => setErrorMsg(getErrorMessage(err)),
  });

  const startMutation = useMutation({
    mutationFn: () => api.startGameSession(sessionId),
    onSuccess: () => {
      setErrorMsg(null);
      refreshAll();
    },
    onError: (err) => setErrorMsg(getErrorMessage(err)),
  });

  const moveMutation = useMutation({
    mutationFn: (move: Parameters<typeof api.submitGameMove>[1]) => api.submitGameMove(sessionId, move),
    onSuccess: (res) => {
      setErrorMsg(null);
      setFeedback(res.summaryText);
      refreshAll();
    },
    onError: (err) => setErrorMsg(getErrorMessage(err)),
  });

  const leaveMutation = useMutation({
    mutationFn: () => api.leaveGameSession(sessionId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['games'] });
      router.replace('/games' as never);
    },
    onError: (err) => setErrorMsg(getErrorMessage(err)),
  });

  const inviteMutation = useMutation({
    mutationFn: (recipientUserId: string) => api.inviteToGameSession(sessionId, recipientUserId),
    onSuccess: () => {
      setFeedback('Invitation sent!');
      setInviteOpen(false);
    },
    onError: (err) => setErrorMsg(getErrorMessage(err)),
  });

  const session: GameSessionView | undefined = sessionQuery.data?.session;
  const activePlayers = (session?.participants ?? []).filter((p) => p.status === 'JOINED');
  const amJoined = Boolean(user?.id && activePlayers.some((p) => p.userId === user.id));
  const isMyTurn = Boolean(user?.id && session?.currentTurnUserId === user.id);

  const renderGameBoard = () => {
    if (!session || session.status === 'WAITING') {
      return (
        <View style={styles.waitingCard}>
          <Text style={styles.waitingTitle}>Lobby Waiting for Players</Text>
          <Text style={styles.waitingSub}>
            Share or invite friends. At least 2 players are needed to start the match.
          </Text>
          {!amJoined ? (
            <Pressable onPress={() => joinMutation.mutate()} style={styles.primaryActionBtn}>
              <Text style={styles.primaryActionText}>Join Lobby</Text>
            </Pressable>
          ) : session?.creatorUserId === user?.id ? (
            <Pressable
              disabled={startMutation.isPending || activePlayers.length < 2}
              onPress={() => startMutation.mutate()}
              style={[
                styles.primaryActionBtn,
                activePlayers.length < 2 && { opacity: 0.5 },
              ]}
            >
              <Play size={16} color="#FFFFFF" />
              <Text style={styles.primaryActionText}>
                {activePlayers.length < 2 ? 'Waiting for 2+ Players' : 'Start Match'}
              </Text>
            </Pressable>
          ) : (
            <Text style={styles.waitingSub}>Waiting for the host to press Start...</Text>
          )}
        </View>
      );
    }

    if (session.status === 'COMPLETED' || session.status === 'CANCELLED') {
      const winner = activePlayers.find((p) => p.userId === session.winnerUserId);
      return (
        <View style={styles.completeCard}>
          <Crown size={34} color="#FACC15" />
          <Text style={styles.completeTitle}>
            {session.status === 'CANCELLED'
              ? 'Match Cancelled'
              : winner
                ? `${winner.displayName} Wins!`
                : 'Match Complete!'}
          </Text>
          <Text style={styles.completeSub}>
            Server validated {session.roundNumber} turns. Task & Close Friend progress updated automatically.
          </Text>
          <View style={styles.completeActions}>
            <Pressable onPress={() => router.replace('/tasks' as never)} style={styles.goldBtn}>
              <Text style={styles.goldBtnText}>Check Task Center</Text>
            </Pressable>
            <Pressable onPress={() => router.replace('/games' as never)} style={styles.secondaryBtn}>
              <Text style={styles.secondaryBtnText}>Back to Arcade</Text>
            </Pressable>
          </View>
        </View>
      );
    }

    const st = session.state;

    switch (session.gameCode) {
      case 'truth_or_dare': {
        const phase = String(st.phase ?? 'awaiting_spin');
        const prompt = typeof st.prompt === 'string' ? st.prompt : null;
        const choice = typeof st.choice === 'string' ? st.choice : null;
        return (
          <View style={styles.boardBox}>
            <Flame size={28} color="#D9385A" />
            <Text style={styles.boardHeading}>Truth or Dare Stage</Text>
            {prompt ? (
              <View style={styles.promptCard}>
                <Text style={styles.promptBadge}>{choice?.toUpperCase()}</Text>
                <Text style={styles.promptText}>{prompt}</Text>
              </View>
            ) : (
              <Text style={styles.boardHint}>Pick Truth or Dare to draw an official card.</Text>
            )}
            {isMyTurn ? (
              phase === 'awaiting_complete' ? (
                <Pressable
                  disabled={moveMutation.isPending}
                  onPress={() => moveMutation.mutate({ action: 'complete_round' })}
                  style={styles.primaryActionBtn}
                >
                  <CheckCircle2 size={17} color="#FFFFFF" />
                  <Text style={styles.primaryActionText}>Complete Turn (+10 pts)</Text>
                </Pressable>
              ) : (
                <View style={styles.twoColBtns}>
                  <Pressable
                    disabled={moveMutation.isPending}
                    onPress={() => moveMutation.mutate({ action: 'choose', choice: 'truth' })}
                    style={[styles.primaryActionBtn, { flex: 1, backgroundColor: '#2563EB' }]}
                  >
                    <Text style={styles.primaryActionText}>Truth</Text>
                  </Pressable>
                  <Pressable
                    disabled={moveMutation.isPending}
                    onPress={() => moveMutation.mutate({ action: 'choose', choice: 'dare' })}
                    style={[styles.primaryActionBtn, { flex: 1 }]}
                  >
                    <Text style={styles.primaryActionText}>Dare</Text>
                  </Pressable>
                </View>
              )
            ) : null}
          </View>
        );
      }

      case 'ludo': {
        const tokens = (st.tokens as Record<string, number[]> | undefined) ?? {};
        const lastDice = typeof st.lastDice === 'number' ? st.lastDice : null;
        const awaitingMove = Boolean(st.awaitingMove);
        const movableIndices = Array.isArray(st.movableIndices) ? (st.movableIndices as number[]) : [];
        const myTokens = user?.id ? tokens[user.id] ?? [] : [];
        return (
          <View style={styles.boardBox}>
            <Text style={styles.boardHeading}>Ludo Track</Text>
            <Text style={styles.boardHint}>{String(st.lastEvent ?? '')}</Text>
            <View style={styles.ludoTracks}>
              {activePlayers.map((p, pIdx) => {
                const pTokens = tokens[p.userId] ?? [];
                const color = SEAT_COLORS[pIdx % SEAT_COLORS.length]!;
                return (
                  <View key={p.userId} style={styles.ludoRow}>
                    <Text style={[styles.ludoName, { color }]} numberOfLines={1}>
                      {p.displayName}
                    </Text>
                    <View style={styles.ludoPips}>
                      {pTokens.map((pos, tIdx) => (
                        <View key={tIdx} style={[styles.tokenChip, { borderColor: color }]}>
                          <Text style={[styles.tokenPosText, tabularNums]}>
                            {pos === -1 ? 'YARD' : pos >= 56 ? 'HOME' : `${pos}/56`}
                          </Text>
                        </View>
                      ))}
                    </View>
                  </View>
                );
              })}
            </View>
            {lastDice ? (
              <Text style={styles.diceReadout}>Last Dice: {lastDice}</Text>
            ) : null}
            {isMyTurn ? (
              awaitingMove ? (
                <View style={styles.twoColBtns}>
                  {myTokens.map((pos, idx) => {
                    const legal = movableIndices.includes(idx);
                    return (
                      <Pressable
                        key={idx}
                        disabled={!legal || moveMutation.isPending}
                        onPress={() => moveMutation.mutate({ action: 'move_token', tokenIndex: idx })}
                        style={[
                          styles.tokenMoveBtn,
                          legal ? styles.tokenMoveBtnReady : { opacity: 0.35 },
                        ]}
                      >
                        <Text style={styles.tokenMoveBtnText}>
                          Token #{idx + 1} ({pos === -1 ? 'Exit' : pos})
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : (
                <Pressable
                  disabled={moveMutation.isPending}
                  onPress={() => moveMutation.mutate({ action: 'roll' })}
                  style={styles.primaryActionBtn}
                >
                  <Dices size={18} color="#FFFFFF" />
                  <Text style={styles.primaryActionText}>Roll Dice</Text>
                </Pressable>
              )
            ) : null}
          </View>
        );
      }

      case 'dominoes': {
        const chain = (st.chain as Array<[number, number]> | undefined) ?? [];
        const myHand = (st.myHand as Array<[number, number]> | undefined) ?? [];
        return (
          <View style={styles.boardBox}>
            <Text style={styles.boardHeading}>
              Domino Chain · Ends [{String(st.leftEnd ?? '-')} | {String(st.rightEnd ?? '-')}]
            </Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dominoChain}>
              {chain.length === 0 ? (
                <Text style={styles.boardHint}>Empty table — play first tile</Text>
              ) : (
                chain.map((tile, i) => (
                  <View key={i} style={styles.dominoTile}>
                    <Text style={styles.dominoText}>{tile[0]} | {tile[1]}</Text>
                  </View>
                ))
              )}
            </ScrollView>
            <View style={styles.rowMini}>
              <Text style={styles.boardHint}>Place Side:</Text>
              {(['left', 'right'] as const).map((side) => (
                <Pressable
                  key={side}
                  onPress={() => setDominoSide(side)}
                  style={[styles.sidePill, dominoSide === side && styles.sidePillActive]}
                >
                  <Text style={styles.sidePillText}>{side.toUpperCase()}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.boardHint}>Your Hand ({myHand.length} tiles):</Text>
            <View style={styles.dominoHandGrid}>
              {myHand.map((tile, idx) => (
                <Pressable
                  key={`${tile[0]}-${tile[1]}-${idx}`}
                  disabled={!isMyTurn || moveMutation.isPending}
                  onPress={() =>
                    moveMutation.mutate({ action: 'play_tile', tileIndex: idx, side: dominoSide })
                  }
                  style={[styles.dominoHandBtn, !isMyTurn && { opacity: 0.45 }]}
                >
                  <Text style={styles.dominoHandText}>{tile[0]} | {tile[1]}</Text>
                </Pressable>
              ))}
            </View>
            {isMyTurn ? (
              <Pressable
                disabled={moveMutation.isPending}
                onPress={() => moveMutation.mutate({ action: 'draw' })}
                style={styles.secondaryBtn}
              >
                <Text style={styles.secondaryBtnText}>Draw / Pass ({String(st.boneyardCount ?? 0)})</Text>
              </Pressable>
            ) : null}
          </View>
        );
      }

      case 'carrom': {
        return (
          <View style={styles.boardBox}>
            <Target size={26} color="#E86A4A" />
            <Text style={styles.boardHeading}>Carrom Striker Board</Text>
            <Text style={styles.boardHint}>{String(st.lastEvent ?? '')}</Text>
            <View style={styles.carromCounts}>
              <Text style={styles.carromStat}>White: {String(st.whiteCoinsRemaining ?? 0)}</Text>
              <Text style={styles.carromStat}>Black: {String(st.blackCoinsRemaining ?? 0)}</Text>
              <Text style={[styles.carromStat, { color: '#FB7185' }]}>
                Queen: {st.queenAvailable ? 'On Board' : 'Claimed'}
              </Text>
            </View>
            <View style={styles.rowMini}>
              <Text style={styles.boardHint}>Power:</Text>
              {[55, 72, 90].map((pwr) => (
                <Pressable
                  key={pwr}
                  onPress={() => setCarromPower(pwr)}
                  style={[styles.sidePill, carromPower === pwr && styles.sidePillActive]}
                >
                  <Text style={styles.sidePillText}>{pwr}%</Text>
                </Pressable>
              ))}
            </View>
            {isMyTurn ? (
              <View style={styles.pocketsGrid}>
                {(['tl', 'tr', 'bl', 'br'] as const).map((pocket) => (
                  <Pressable
                    key={pocket}
                    disabled={moveMutation.isPending}
                    onPress={() => moveMutation.mutate({ action: 'strike', pocket, power: carromPower })}
                    style={styles.pocketBtn}
                  >
                    <Text style={styles.pocketBtnText}>Strike {pocket.toUpperCase()}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>
        );
      }

      case 'snakes_and_ladders': {
        const positions = (st.positions as Record<string, number> | undefined) ?? {};
        return (
          <View style={styles.boardBox}>
            <Text style={styles.boardHeading}>Snakes & Ladders (Goal: 100)</Text>
            <Text style={styles.boardHint}>{String(st.lastEvent ?? '')}</Text>
            <View style={styles.ludoTracks}>
              {activePlayers.map((p, idx) => {
                const pos = positions[p.userId] ?? 1;
                const color = SEAT_COLORS[idx % SEAT_COLORS.length]!;
                return (
                  <View key={p.userId} style={styles.ladderPlayerRow}>
                    <Text style={[styles.ludoName, { color }]}>{p.displayName}</Text>
                    <View style={styles.ladderTrack}>
                      <View style={[styles.ladderFill, { width: `${pos}%`, backgroundColor: color }]} />
                    </View>
                    <Text style={[styles.ladderPos, tabularNums]}>{pos}/100</Text>
                  </View>
                );
              })}
            </View>
            {isMyTurn ? (
              <Pressable
                disabled={moveMutation.isPending}
                onPress={() => moveMutation.mutate({ action: 'roll' })}
                style={styles.primaryActionBtn}
              >
                <Dices size={18} color="#FFFFFF" />
                <Text style={styles.primaryActionText}>Roll Dice</Text>
              </Pressable>
            ) : null}
          </View>
        );
      }
    }
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/games' as never))}
          style={styles.backBtn}
        >
          <ArrowLeft size={20} color="#FFF9FB" />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {session?.title || session?.gameName || 'Game Match'}
          </Text>
          {session ? (
            <Text style={styles.headerSub}>
              Turn {session.roundNumber}/{session.targetRounds} · {session.status}
            </Text>
          ) : null}
        </View>
        {session?.status === 'WAITING' && amJoined ? (
          <Pressable onPress={() => setInviteOpen(true)} style={styles.iconActionBtn}>
            <UserPlus size={18} color="#FFF9FB" />
          </Pressable>
        ) : null}
        {amJoined ? (
          <Pressable onPress={() => leaveMutation.mutate()} style={styles.leaveBtn}>
            <LogOut size={16} color="#FFFFFF" />
          </Pressable>
        ) : null}
      </View>

      {sessionQuery.isPending ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#D9385A" />
        </View>
      ) : sessionQuery.isError || !session ? (
        <View style={styles.center}>
          <StateView
            kind="error"
            title="Match unavailable"
            body={getErrorMessage(sessionQuery.error)}
            actionLabel="Back to Games"
            onAction={() => router.replace('/games' as never)}
          />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 24 }]}
          refreshControl={
            <RefreshControl
              refreshing={sessionQuery.isRefetching}
              onRefresh={() => void sessionQuery.refetch()}
              tintColor="#D9385A"
            />
          }
        >
          {feedback ? <Text style={styles.feedbackBanner}>{feedback}</Text> : null}
          {errorMsg ? <Text style={styles.errorBanner}>{errorMsg}</Text> : null}

          <View style={styles.rosterCard}>
            <Text style={styles.rosterHeading}>
              Players ({activePlayers.length}/{session.maxPlayers})
            </Text>
            <View style={styles.playersRow}>
              {activePlayers.map((p, idx) => {
                const isTurn = session.currentTurnUserId === p.userId;
                const color = SEAT_COLORS[idx % SEAT_COLORS.length]!;
                return (
                  <View
                    key={p.userId}
                    style={[styles.playerChip, isTurn && { borderColor: color, backgroundColor: '#2E1A29' }]}
                  >
                    <AvatarWithPresence name={p.displayName} avatarId={p.avatarId} size={34} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.playerName} numberOfLines={1}>
                        {p.displayName}
                      </Text>
                      <Text style={[styles.playerScore, tabularNums]}>
                        {p.score} pts {isTurn ? '· TURN' : ''}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </View>
          </View>

          {renderGameBoard()}
        </ScrollView>
      )}

      <Modal visible={inviteOpen} transparent animationType="slide" onRequestClose={() => setInviteOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { paddingBottom: insets.bottom + 18 }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.boardHeading}>Invite Friends to Play</Text>
              <Pressable onPress={() => setInviteOpen(false)}>
                <X size={20} color="#C9B6C3" />
              </Pressable>
            </View>
            <ScrollView style={{ maxHeight: 320 }} contentContainerStyle={{ gap: 8 }}>
              {(friendsQuery.data?.friends ?? []).map((f) => (
                <View key={f.id} style={styles.friendRow}>
                  <AvatarWithPresence name={f.displayName} avatarId={f.avatarId} size={36} online={f.isOnline} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.playerName}>{f.displayName}</Text>
                    <Text style={styles.playerScore}>@{f.username}</Text>
                  </View>
                  <Pressable onPress={() => inviteMutation.mutate(f.id)} style={styles.invitePillBtn}>
                    <Text style={styles.invitePillText}>Invite</Text>
                  </Pressable>
                </View>
              ))}
            </ScrollView>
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
  headerTitle: { fontSize: 18, fontWeight: '800', color: '#FFF9FB' },
  headerSub: { fontSize: 12, color: '#C9B6C3' },
  iconActionBtn: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#2E1A29',
    alignItems: 'center',
    justifyContent: 'center',
  },
  leaveBtn: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#991B1B',
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  scroll: { paddingHorizontal: 16, gap: 14 },
  feedbackBanner: { backgroundColor: '#14532D', color: '#BBF7D0', padding: 10, borderRadius: 10, fontSize: 12, fontWeight: '700' },
  errorBanner: { backgroundColor: '#7F1D1D', color: '#FECACA', padding: 10, borderRadius: 10, fontSize: 12 },
  rosterCard: {
    backgroundColor: '#22131E',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#3A2334',
    padding: 12,
    gap: 10,
  },
  rosterHeading: { fontSize: 13, fontWeight: '800', color: '#C9B6C3' },
  playersRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  playerChip: {
    width: '48%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#190E17',
    borderWidth: 1.5,
    borderColor: '#3A2334',
    borderRadius: 12,
    padding: 8,
  },
  playerName: { fontSize: 13, fontWeight: '700', color: '#FFF9FB' },
  playerScore: { fontSize: 11, color: '#C9B6C3' },
  waitingCard: {
    backgroundColor: '#22131E',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#3A2334',
    padding: 20,
    alignItems: 'center',
    gap: 12,
  },
  waitingTitle: { fontSize: 18, fontWeight: '800', color: '#FFF9FB' },
  waitingSub: { fontSize: 13, color: '#C9B6C3', textAlign: 'center' },
  completeCard: {
    backgroundColor: '#22131E',
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: '#FACC15',
    padding: 22,
    alignItems: 'center',
    gap: 10,
  },
  completeTitle: { fontSize: 22, fontWeight: '900', color: '#FDE047' },
  completeSub: { fontSize: 13, color: '#E2D4EA', textAlign: 'center' },
  completeActions: { width: '100%', gap: 8, marginTop: 8 },
  goldBtn: {
    minHeight: 46,
    borderRadius: 12,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
  },
  goldBtnText: { fontSize: 14, fontWeight: '900', color: '#140B12' },
  boardBox: {
    backgroundColor: '#22131E',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#3A2334',
    padding: 16,
    gap: 12,
  },
  boardHeading: { fontSize: 17, fontWeight: '800', color: '#FFF9FB' },
  boardHint: { fontSize: 13, color: '#C9B6C3' },
  promptCard: {
    backgroundColor: '#2E1A29',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#D9385A',
    gap: 6,
  },
  promptBadge: { fontSize: 11, fontWeight: '900', color: '#F9A8D4', letterSpacing: 1 },
  promptText: { fontSize: 16, fontWeight: '700', color: '#FFFFFF', lineHeight: 22 },
  twoColBtns: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  primaryActionBtn: {
    minHeight: 48,
    borderRadius: 12,
    backgroundColor: '#B80D48',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  primaryActionText: { fontSize: 14, fontWeight: '800', color: '#FFFFFF' },
  secondaryBtn: {
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: '#2E1A29',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  secondaryBtnText: { fontSize: 13, fontWeight: '700', color: '#FFF9FB' },
  ludoTracks: { gap: 10 },
  ludoRow: { gap: 4 },
  ludoName: { fontSize: 13, fontWeight: '800' },
  ludoPips: { flexDirection: 'row', gap: 6 },
  tokenChip: { flex: 1, borderWidth: 1.5, borderRadius: 8, paddingVertical: 6, alignItems: 'center' },
  tokenPosText: { fontSize: 11, fontWeight: '800', color: '#FFF9FB' },
  diceReadout: { fontSize: 16, fontWeight: '900', color: '#FACC15' },
  tokenMoveBtn: {
    width: '48%',
    minHeight: 42,
    borderRadius: 10,
    backgroundColor: '#2E1A29',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tokenMoveBtnReady: { backgroundColor: '#B80D48' },
  tokenMoveBtnText: { fontSize: 12, fontWeight: '700', color: '#FFFFFF' },
  dominoChain: { gap: 6, paddingVertical: 6 },
  dominoTile: {
    backgroundColor: '#FFF9FB',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 8,
  },
  dominoText: { fontSize: 14, fontWeight: '900', color: '#140B12' },
  rowMini: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sidePill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: '#2E1A29' },
  sidePillActive: { backgroundColor: '#B80D48' },
  sidePillText: { fontSize: 11, fontWeight: '800', color: '#FFFFFF' },
  dominoHandGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  dominoHandBtn: {
    backgroundColor: '#3A2334',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#D9385A',
  },
  dominoHandText: { fontSize: 13, fontWeight: '800', color: '#FFFFFF' },
  carromCounts: { flexDirection: 'row', gap: 14 },
  carromStat: { fontSize: 13, fontWeight: '800', color: '#FFF9FB' },
  pocketsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  pocketBtn: {
    width: '48%',
    minHeight: 46,
    borderRadius: 12,
    backgroundColor: '#B80D48',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pocketBtnText: { fontSize: 13, fontWeight: '800', color: '#FFFFFF' },
  ladderPlayerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  ladderTrack: { flex: 1, height: 10, borderRadius: 99, backgroundColor: '#140B12', overflow: 'hidden' },
  ladderFill: { height: '100%', borderRadius: 99 },
  ladderPos: { width: 52, textAlign: 'right', fontSize: 12, fontWeight: '800', color: '#FFF9FB' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.68)', justifyContent: 'flex-end' },
  modalCard: { backgroundColor: '#22131E', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 18, gap: 12 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  friendRow: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#140B12', padding: 10, borderRadius: 12 },
  invitePillBtn: { backgroundColor: '#B80D48', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8 },
  invitePillText: { fontSize: 12, fontWeight: '800', color: '#FFFFFF' },
});
