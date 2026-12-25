import type { Pool, PoolClient } from 'pg';
import { resolveAvatarId } from '../../types/contracts.js';
import { AppError, mapPgError } from '../../utils/errors.js';
import { type SqlExecutor, query, withTransaction } from '../../database/connection/pool.js';
import {
  type GameCode,
  type GameMoveInput,
  applyAuthoritativeGameMove,
  createInitialGameState,
  sanitizeGameStateForViewer,
} from './games.engines.js';
import { recordVerifiedActivityEventTx } from '../tasks/tasks.queries.js';
import { recordCloseFriendSignalTx } from '../social/close-friends.service.js';

export interface GameCatalogItem {
  code: GameCode;
  name: string;
  description: string;
  category: string;
  minPlayers: number;
  maxPlayers: number;
  defaultRounds: number;
  iconKey: string;
  accentColor: string;
  activeSessionCount: number;
  activePlayerCount: number;
}

export interface GameParticipantView {
  userId: string;
  username: string;
  displayName: string;
  avatarId: string;
  seatIndex: number;
  status: 'JOINED' | 'LEFT';
  score: number;
  roundsCompleted: number;
  isWinner: boolean;
}

export interface GameSessionView {
  id: string;
  gameCode: GameCode;
  gameName: string;
  creatorUserId: string;
  voiceSessionId: string | null;
  spaceId: string | null;
  title: string | null;
  status: 'WAITING' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
  visibility: 'PUBLIC' | 'FRIENDS' | 'PRIVATE';
  maxPlayers: number;
  currentTurnUserId: string | null;
  roundNumber: number;
  targetRounds: number;
  state: Record<string, unknown>;
  stateVersion: number;
  winnerUserId: string | null;
  participants: GameParticipantView[];
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
}

export async function listGamesCatalog(db: SqlExecutor, userId: string): Promise<{
  games: GameCatalogItem[];
  recentResults: Array<Record<string, unknown>>;
  achievements: Array<Record<string, unknown>>;
  stats: { matchesPlayed: number; wins: number };
}> {
  const [gamesRes, recentRes, achRes, statsRes] = await Promise.all([
    query<{
      code: GameCode;
      name: string;
      description: string;
      category: string;
      min_players: number;
      max_players: number;
      default_rounds: number;
      icon_key: string;
      accent_color: string;
      active_sessions: number;
      active_players: number;
    }>(
      db,
      `SELECT
         g.code, g.name, g.description, g.category, g.min_players, g.max_players,
         g.default_rounds, g.icon_key, g.accent_color,
         COUNT(DISTINCT gs.id) FILTER (WHERE gs.status IN ('WAITING', 'ACTIVE'))::INT AS active_sessions,
         COUNT(gp.id) FILTER (WHERE gs.status IN ('WAITING', 'ACTIVE') AND gp.status = 'JOINED')::INT AS active_players
       FROM games g
       LEFT JOIN game_sessions gs ON gs.game_code = g.code AND gs.status IN ('WAITING', 'ACTIVE')
       LEFT JOIN game_participants gp ON gp.game_session_id = gs.id AND gp.status = 'JOINED'
       WHERE g.active = TRUE
       GROUP BY g.code
       ORDER BY g.display_order ASC, g.name ASC`,
    ),
    query<{
      id: string;
      game_session_id: string;
      game_code: string;
      game_name: string;
      outcome: string;
      rank: number;
      score: number;
      rounds_completed: number;
      recorded_at: Date;
    }>(
      db,
      `SELECT gr.id, gr.game_session_id, gr.game_code, g.name AS game_name,
              gr.outcome, gr.rank, gr.score, gr.rounds_completed, gr.recorded_at
       FROM game_results gr
       JOIN games g ON g.code = gr.game_code
       WHERE gr.user_id = $1
       ORDER BY gr.recorded_at DESC
       LIMIT 15`,
      [userId],
    ),
    query<{
      code: string;
      title: string;
      description: string;
      game_code: string | null;
      icon_key: string;
      unlocked_at: Date | null;
    }>(
      db,
      `SELECT ga.code, ga.title, ga.description, ga.game_code, ga.icon_key, uga.unlocked_at
       FROM game_achievements ga
       LEFT JOIN user_game_achievements uga ON uga.achievement_code = ga.code AND uga.user_id = $1
       ORDER BY (uga.unlocked_at IS NOT NULL) DESC, ga.title ASC`,
      [userId],
    ),
    query<{ matches_played: number; wins: number }>(
      db,
      `SELECT COUNT(*)::INT AS matches_played,
              COUNT(*) FILTER (WHERE outcome = 'win')::INT AS wins
       FROM game_results WHERE user_id = $1`,
      [userId],
    ),
  ]);

  return {
    games: gamesRes.rows.map((r) => ({
      code: r.code,
      name: r.name,
      description: r.description,
      category: r.category,
      minPlayers: r.min_players,
      maxPlayers: r.max_players,
      defaultRounds: r.default_rounds,
      iconKey: r.icon_key,
      accentColor: r.accent_color,
      activeSessionCount: r.active_sessions,
      activePlayerCount: r.active_players,
    })),
    recentResults: recentRes.rows.map((r) => ({
      id: r.id,
      gameSessionId: r.game_session_id,
      gameCode: r.game_code,
      gameName: r.game_name,
      outcome: r.outcome,
      rank: r.rank,
      score: r.score,
      roundsCompleted: r.rounds_completed,
      recordedAt: r.recorded_at.toISOString(),
    })),
    achievements: achRes.rows.map((r) => ({
      code: r.code,
      title: r.title,
      description: r.description,
      gameCode: r.game_code,
      iconKey: r.icon_key,
      unlocked: Boolean(r.unlocked_at),
      unlockedAt: r.unlocked_at ? r.unlocked_at.toISOString() : null,
    })),
    stats: {
      matchesPlayed: statsRes.rows[0]?.matches_played ?? 0,
      wins: statsRes.rows[0]?.wins ?? 0,
    },
  };
}

async function buildGameSessionView(
  db: SqlExecutor,
  gameSessionId: string,
  viewerUserId: string,
): Promise<GameSessionView | null> {
  const sRes = await query<{
    id: string;
    game_code: GameCode;
    game_name: string;
    creator_user_id: string;
    voice_session_id: string | null;
    space_id: string | null;
    title: string | null;
    status: GameSessionView['status'];
    visibility: GameSessionView['visibility'];
    max_players: number;
    current_turn_user_id: string | null;
    round_number: number;
    target_rounds: number;
    state_json: Record<string, unknown>;
    state_version: number;
    winner_user_id: string | null;
    started_at: Date | null;
    ended_at: Date | null;
    created_at: Date;
  }>(
    db,
    `SELECT gs.id, gs.game_code, g.name AS game_name, gs.creator_user_id,
            gs.voice_session_id, gs.space_id, gs.title, gs.status, gs.visibility,
            gs.max_players, gs.current_turn_user_id, gs.round_number, gs.target_rounds,
            gs.state_json, gs.state_version, gs.winner_user_id,
            gs.started_at, gs.ended_at, gs.created_at
     FROM game_sessions gs
     JOIN games g ON g.code = gs.game_code
     WHERE gs.id = $1`,
    [gameSessionId],
  );
  const s = sRes.rows[0];
  if (!s) return null;

  const pRes = await query<{
    user_id: string;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
    seat_index: number;
    status: 'JOINED' | 'LEFT';
    score: number;
    rounds_completed: number;
    is_winner: boolean;
  }>(
    db,
    `SELECT gp.user_id, u.username, up.display_name, up.avatar_id,
            gp.seat_index, gp.status, gp.score, gp.rounds_completed, gp.is_winner
     FROM game_participants gp
     JOIN users u ON u.id = gp.user_id
     JOIN user_profiles up ON up.user_id = u.id
     WHERE gp.game_session_id = $1
     ORDER BY gp.seat_index ASC`,
    [gameSessionId],
  );

  return {
    id: s.id,
    gameCode: s.game_code,
    gameName: s.game_name,
    creatorUserId: s.creator_user_id,
    voiceSessionId: s.voice_session_id,
    spaceId: s.space_id,
    title: s.title,
    status: s.status,
    visibility: s.visibility,
    maxPlayers: s.max_players,
    currentTurnUserId: s.current_turn_user_id,
    roundNumber: s.round_number,
    targetRounds: s.target_rounds,
    state: sanitizeGameStateForViewer(s.game_code, s.state_json ?? {}, viewerUserId),
    stateVersion: s.state_version,
    winnerUserId: s.winner_user_id,
    participants: pRes.rows.map((p) => ({
      userId: p.user_id,
      username: p.username ?? '',
      displayName: p.display_name,
      avatarId: resolveAvatarId(p.avatar_id),
      seatIndex: p.seat_index,
      status: p.status,
      score: p.score,
      roundsCompleted: p.rounds_completed,
      isWinner: p.is_winner,
    })),
    startedAt: s.started_at ? s.started_at.toISOString() : null,
    endedAt: s.ended_at ? s.ended_at.toISOString() : null,
    createdAt: s.created_at.toISOString(),
  };
}

export async function listGameSessions(
  db: SqlExecutor,
  viewerUserId: string,
  options: { gameCode?: GameCode; voiceSessionId?: string; mine?: boolean; limit?: number } = {},
): Promise<GameSessionView[]> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 50);
  const res = await query<{ id: string }>(
    db,
    `SELECT gs.id
     FROM game_sessions gs
     WHERE gs.status IN ('WAITING', 'ACTIVE')
       AND ($2::TEXT IS NULL OR gs.game_code = $2)
       AND ($3::UUID IS NULL OR gs.voice_session_id = $3)
       AND (
         NOT $4::BOOLEAN OR EXISTS (
           SELECT 1 FROM game_participants gp WHERE gp.game_session_id = gs.id AND gp.user_id = $1 AND gp.status = 'JOINED'
         )
       )
       AND (
         gs.visibility = 'PUBLIC'
         OR gs.creator_user_id = $1
         OR EXISTS (
           SELECT 1 FROM game_participants gp WHERE gp.game_session_id = gs.id AND gp.user_id = $1 AND gp.status = 'JOINED'
         )
         OR EXISTS (
           SELECT 1 FROM game_invitations gi WHERE gi.game_session_id = gs.id AND gi.recipient_user_id = $1 AND gi.status = 'PENDING'
         )
         OR (
           gs.visibility = 'FRIENDS' AND EXISTS (
             SELECT 1 FROM friendships f
             WHERE f.user_low_id = LEAST($1::UUID, gs.creator_user_id)
               AND f.user_high_id = GREATEST($1::UUID, gs.creator_user_id)
           )
         )
       )
     ORDER BY gs.created_at DESC
     LIMIT $5`,
    [viewerUserId, options.gameCode ?? null, options.voiceSessionId ?? null, Boolean(options.mine), limit],
  );

  const views: GameSessionView[] = [];
  for (const row of res.rows) {
    const view = await buildGameSessionView(db, row.id, viewerUserId);
    if (view) views.push(view);
  }
  return views;
}

export async function getGameSession(db: SqlExecutor, gameSessionId: string, viewerUserId: string): Promise<GameSessionView> {
  const view = await buildGameSessionView(db, gameSessionId, viewerUserId);
  if (!view) throw new AppError(404, 'GAME_SESSION_NOT_FOUND', 'Game session not found.');
  return view;
}

export async function createGameSession(
  pool: Pool,
  input: {
    creatorUserId: string;
    gameCode: GameCode;
    title?: string;
    visibility?: 'PUBLIC' | 'FRIENDS' | 'PRIVATE';
    maxPlayers?: number;
    targetRounds?: number;
    voiceSessionId?: string | null;
    spaceId?: string | null;
    idempotencyKey?: string;
  },
): Promise<GameSessionView> {
  try {
    return await withTransaction(pool, async (client) => {
      const gameRes = await client.query<{
        code: GameCode;
        name: string;
        min_players: number;
        max_players: number;
        default_rounds: number;
        active: boolean;
      }>(`SELECT code, name, min_players, max_players, default_rounds, active FROM games WHERE code = $1`, [input.gameCode]);
      const game = gameRes.rows[0];
      if (!game?.active) throw new AppError(404, 'GAME_NOT_FOUND', 'Game is unavailable.');

      if (input.idempotencyKey) {
        const prev = await client.query<{ id: string }>(
          `SELECT id FROM game_sessions WHERE creator_user_id = $1 AND idempotency_key = $2`,
          [input.creatorUserId, input.idempotencyKey],
        );
        if (prev.rows[0]) {
          return (await buildGameSessionView(client, prev.rows[0].id, input.creatorUserId))!;
        }
      }

      let resolvedSpaceId = input.spaceId ?? null;
      if (input.voiceSessionId) {
        const vsRes = await client.query<{ space_id: string; status: string }>(
          `SELECT space_id, status FROM voice_sessions WHERE id = $1`,
          [input.voiceSessionId],
        );
        const vs = vsRes.rows[0];
        if (!vs || vs.status === 'CLOSED') throw new AppError(404, 'SESSION_NOT_FOUND', 'Active voice session not found.');
        const memberRes = await client.query<{ exists: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM session_participants
             WHERE session_id = $1 AND user_id = $2 AND left_at IS NULL AND status IN ('PENDING','JOINED','DISCONNECTED')
           ) AS exists`,
          [input.voiceSessionId, input.creatorUserId],
        );
        if (!memberRes.rows[0]?.exists) {
          throw new AppError(403, 'NOT_SESSION_PARTICIPANT', 'Join the voice room before launching a room game.');
        }
        resolvedSpaceId = vs.space_id;
      }

      const maxPlayers = Math.min(game.max_players, Math.max(game.min_players, input.maxPlayers ?? game.max_players));
      const targetRounds = Math.min(20, Math.max(1, input.targetRounds ?? game.default_rounds));

      const ins = await client.query<{ id: string }>(
        `INSERT INTO game_sessions (
           game_code, creator_user_id, voice_session_id, space_id, title,
           status, visibility, max_players, target_rounds, state_json, idempotency_key
         )
         VALUES ($1, $2, $3, $4, $5, 'WAITING', $6, $7, $8, '{}'::jsonb, $9)
         RETURNING id`,
        [
          game.code,
          input.creatorUserId,
          input.voiceSessionId ?? null,
          resolvedSpaceId,
          input.title?.trim() || `${game.name} Lobby`,
          input.visibility ?? 'PUBLIC',
          maxPlayers,
          targetRounds,
          input.idempotencyKey ?? null,
        ],
      );
      const gsId = ins.rows[0]!.id;

      await client.query(
        `INSERT INTO game_participants (game_session_id, user_id, seat_index, status)
         VALUES ($1, $2, 0, 'JOINED')`,
        [gsId, input.creatorUserId],
      );

      return (await buildGameSessionView(client, gsId, input.creatorUserId))!;
    });
  } catch (error) {
    mapPgError(error, {
      game_sessions_creator_user_id_idempotency_key_key: {
        code: 'IDEMPOTENCY_CONFLICT',
        message: 'Game session already created.',
      },
    });
  }
}

export async function joinGameSession(pool: Pool, gameSessionId: string, userId: string): Promise<GameSessionView> {
  return withTransaction(pool, async (client) => {
    const gsRes = await client.query<{
      id: string;
      status: string;
      max_players: number;
    }>(`SELECT id, status, max_players FROM game_sessions WHERE id = $1 FOR UPDATE`, [gameSessionId]);
    const gs = gsRes.rows[0];
    if (!gs) throw new AppError(404, 'GAME_SESSION_NOT_FOUND', 'Game session not found.');
    if (gs.status !== 'WAITING') {
      const existing = await client.query<{ status: string }>(
        `SELECT status FROM game_participants WHERE game_session_id = $1 AND user_id = $2`,
        [gameSessionId, userId],
      );
      if (existing.rows[0]?.status === 'JOINED') {
        return (await buildGameSessionView(client, gameSessionId, userId))!;
      }
      throw new AppError(409, 'GAME_ALREADY_STARTED', 'This game session has already started or ended.');
    }

    const existing = await client.query<{ status: string }>(
      `SELECT status FROM game_participants WHERE game_session_id = $1 AND user_id = $2`,
      [gameSessionId, userId],
    );
    if (existing.rows[0]?.status === 'JOINED') {
      return (await buildGameSessionView(client, gameSessionId, userId))!;
    }

    const seatsRes = await client.query<{ seat_index: number }>(
      `SELECT seat_index FROM game_participants WHERE game_session_id = $1 AND status = 'JOINED' ORDER BY seat_index ASC`,
      [gameSessionId],
    );
    if (seatsRes.rows.length >= gs.max_players) {
      throw new AppError(409, 'GAME_FULL', 'This game session is already full.');
    }
    const taken = new Set(seatsRes.rows.map((r) => r.seat_index));
    let nextSeat = 0;
    while (taken.has(nextSeat)) nextSeat += 1;

    await client.query(
      `INSERT INTO game_participants (game_session_id, user_id, seat_index, status, joined_at, left_at)
       VALUES ($1, $2, $3, 'JOINED', now(), NULL)
       ON CONFLICT (game_session_id, user_id) DO UPDATE SET
         seat_index = $3, status = 'JOINED', joined_at = now(), left_at = NULL`,
      [gameSessionId, userId, nextSeat],
    );

    await client.query(
      `UPDATE game_invitations SET status = 'ACCEPTED', responded_at = now()
       WHERE game_session_id = $1 AND recipient_user_id = $2 AND status = 'PENDING'`,
      [gameSessionId, userId],
    );

    return (await buildGameSessionView(client, gameSessionId, userId))!;
  });
}

export async function leaveGameSession(pool: Pool, gameSessionId: string, userId: string): Promise<GameSessionView> {
  return withTransaction(pool, async (client) => {
    const gsRes = await client.query<{
      id: string;
      status: string;
      current_turn_user_id: string | null;
      round_number: number;
    }>(`SELECT id, status, current_turn_user_id, round_number FROM game_sessions WHERE id = $1 FOR UPDATE`, [gameSessionId]);
    const gs = gsRes.rows[0];
    if (!gs) throw new AppError(404, 'GAME_SESSION_NOT_FOUND', 'Game session not found.');

    await client.query(
      `UPDATE game_participants SET status = 'LEFT', left_at = now()
       WHERE game_session_id = $1 AND user_id = $2 AND status = 'JOINED'`,
      [gameSessionId, userId],
    );

    const remainingRes = await client.query<{ user_id: string }>(
      `SELECT user_id FROM game_participants WHERE game_session_id = $1 AND status = 'JOINED' ORDER BY seat_index ASC`,
      [gameSessionId],
    );
    const remainingIds = remainingRes.rows.map((r) => r.user_id);

    if (gs.status === 'WAITING' && remainingIds.length === 0) {
      await client.query(
        `UPDATE game_sessions SET status = 'CANCELLED', ended_at = now(), updated_at = now() WHERE id = $1`,
        [gameSessionId],
      );
    } else if (gs.status === 'ACTIVE') {
      if (remainingIds.length < 2) {
        if (remainingIds.length === 1 && gs.round_number >= 1) {
          await finalizeGameSessionTx(client, {
            gameSessionId,
            winnerUserId: remainingIds[0]!,
            roundsCompleted: gs.round_number,
          });
        } else {
          await client.query(
            `UPDATE game_sessions SET status = 'CANCELLED', current_turn_user_id = NULL, ended_at = now(), updated_at = now()
             WHERE id = $1`,
            [gameSessionId],
          );
        }
      } else if (gs.current_turn_user_id === userId) {
        await client.query(
          `UPDATE game_sessions SET current_turn_user_id = $1, state_version = state_version + 1, updated_at = now()
           WHERE id = $2`,
          [remainingIds[0]!, gameSessionId],
        );
      }
    }

    return (await buildGameSessionView(client, gameSessionId, userId))!;
  });
}

export async function startGameSession(pool: Pool, gameSessionId: string, actorUserId: string): Promise<GameSessionView> {
  return withTransaction(pool, async (client) => {
    const gsRes = await client.query<{
      id: string;
      game_code: GameCode;
      creator_user_id: string;
      status: string;
      target_rounds: number;
      min_players: number;
    }>(
      `SELECT gs.id, gs.game_code, gs.creator_user_id, gs.status, gs.target_rounds, g.min_players
       FROM game_sessions gs JOIN games g ON g.code = gs.game_code
       WHERE gs.id = $1 FOR UPDATE OF gs`,
      [gameSessionId],
    );
    const gs = gsRes.rows[0];
    if (!gs) throw new AppError(404, 'GAME_SESSION_NOT_FOUND', 'Game session not found.');
    if (gs.creator_user_id !== actorUserId) {
      throw new AppError(403, 'NOT_GAME_CREATOR', 'Only the host who created the lobby can start the match.');
    }
    if (gs.status !== 'WAITING') {
      throw new AppError(409, 'INVALID_GAME_STATE', 'Game session has already started.');
    }

    const pRes = await client.query<{ user_id: string }>(
      `SELECT user_id FROM game_participants
       WHERE game_session_id = $1 AND status = 'JOINED'
       ORDER BY seat_index ASC`,
      [gameSessionId],
    );
    const playerIds = pRes.rows.map((r) => r.user_id);
    if (playerIds.length < gs.min_players) {
      throw new AppError(409, 'NOT_ENOUGH_PLAYERS', `At least ${gs.min_players} joined players are required to start.`);
    }

    const initial = createInitialGameState(gs.game_code, playerIds, gs.target_rounds);
    await client.query(
      `UPDATE game_sessions
       SET status = 'ACTIVE',
           current_turn_user_id = $1,
           round_number = 0,
           state_json = $2::jsonb,
           state_version = state_version + 1,
           started_at = now(),
           updated_at = now()
       WHERE id = $3`,
      [initial.firstTurnUserId, JSON.stringify(initial.state), gameSessionId],
    );

    return (await buildGameSessionView(client, gameSessionId, actorUserId))!;
  });
}

async function finalizeGameSessionTx(
  client: PoolClient,
  input: {
    gameSessionId: string;
    winnerUserId: string | null;
    roundsCompleted: number;
  },
): Promise<void> {
  const gsMeta = await client.query<{ game_code: GameCode }>(
    `SELECT game_code FROM game_sessions WHERE id = $1`,
    [input.gameSessionId],
  );
  const gameCode = gsMeta.rows[0]!.game_code;

  await client.query(
    `UPDATE game_sessions
     SET status = 'COMPLETED',
         current_turn_user_id = NULL,
         winner_user_id = $2,
         ended_at = now(),
         updated_at = now()
     WHERE id = $1`,
    [input.gameSessionId, input.winnerUserId],
  );

  const pRes = await client.query<{ user_id: string; score: number }>(
    `SELECT user_id, score
     FROM game_participants
     WHERE game_session_id = $1 AND status = 'JOINED'
     ORDER BY score DESC, seat_index ASC`,
    [input.gameSessionId],
  );

  const players = pRes.rows;
  let rank = 1;
  for (const p of players) {
    const isWin = input.winnerUserId !== null && p.user_id === input.winnerUserId;
    const outcome = isWin ? 'win' : input.winnerUserId === null ? 'draw' : 'loss';
    await client.query(
      `UPDATE game_participants SET is_winner = $1, rounds_completed = $2
       WHERE game_session_id = $3 AND user_id = $4`,
      [isWin, input.roundsCompleted, input.gameSessionId, p.user_id],
    );
    await client.query(
      `INSERT INTO game_results (game_session_id, game_code, user_id, outcome, rank, score, rounds_completed)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (game_session_id, user_id) DO NOTHING`,
      [input.gameSessionId, gameCode, p.user_id, outcome, rank, p.score, input.roundsCompleted],
    );
    rank += 1;

    // Emit server-verified match completion to Task Engine (1 completed match = 1 progress step)
    await recordVerifiedActivityEventTx(client, {
      userId: p.user_id,
      eventType: 'GAME_COMPLETED',
      idempotencyKey: `game:${input.gameSessionId}`,
      payload: {
        gameSessionId: input.gameSessionId,
        gameCode,
        roundsCompleted: 1,
        outcome,
      },
    });
    await recordVerifiedActivityEventTx(client, {
      userId: p.user_id,
      eventType: 'FIRST_DAY_COMPLETED',
      idempotencyKey: `first_day:${p.user_id}`,
      payload: { source: 'game_completed', gameCode },
    });

    // Unlock matching Game Achievements automatically
    const statsRes = await client.query<{ total: number; wins: number; game_wins: number; game_total: number }>(
      `SELECT
         COUNT(*)::INT AS total,
         COUNT(*) FILTER (WHERE outcome = 'win')::INT AS wins,
         COUNT(*) FILTER (WHERE game_code = $2 AND outcome = 'win')::INT AS game_wins,
         COUNT(*) FILTER (WHERE game_code = $2)::INT AS game_total
       FROM game_results WHERE user_id = $1`,
      [p.user_id, gameCode],
    );
    const st = statsRes.rows[0]!;
    const unlocks: string[] = [];
    if (st.wins >= 1) unlocks.push('first_match_win');
    if (st.total >= 5) unlocks.push('five_matches_played');
    if (gameCode === 'truth_or_dare' && st.game_total >= 3) unlocks.push('truth_dare_star');
    if (gameCode === 'ludo' && st.game_wins >= 3) unlocks.push('ludo_champion');
    if (gameCode === 'carrom' && st.game_wins >= 3) unlocks.push('carrom_striker');

    for (const achCode of unlocks) {
      await client.query(
        `INSERT INTO user_game_achievements (user_id, achievement_code)
         VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [p.user_id, achCode],
      );
    }
  }

  // Record Close Friends mutual game_played signal for every pair of participants
  for (let i = 0; i < players.length; i += 1) {
    for (let j = i + 1; j < players.length; j += 1) {
      await recordCloseFriendSignalTx(client, {
        actorUserId: players[i]!.user_id,
        targetUserId: players[j]!.user_id,
        signalType: 'game_played',
        dedupKey: `game:${input.gameSessionId}`,
        metadata: { gameCode },
      });
    }
  }
}

export async function submitGameMove(
  pool: Pool,
  input: {
    gameSessionId: string;
    actorUserId: string;
    move: GameMoveInput;
  },
): Promise<{ session: GameSessionView; summaryText: string; finished: boolean }> {
  return withTransaction(pool, async (client) => {
    const gsRes = await client.query<{
      id: string;
      game_code: GameCode;
      status: string;
      current_turn_user_id: string | null;
      round_number: number;
      target_rounds: number;
      state_json: Record<string, unknown>;
    }>(
      `SELECT id, game_code, status, current_turn_user_id, round_number, target_rounds, state_json
       FROM game_sessions
       WHERE id = $1
       FOR UPDATE`,
      [input.gameSessionId],
    );
    const gs = gsRes.rows[0];
    if (!gs) throw new AppError(404, 'GAME_SESSION_NOT_FOUND', 'Game session not found.');
    if (gs.status !== 'ACTIVE' || !gs.current_turn_user_id) {
      throw new AppError(409, 'GAME_NOT_ACTIVE', 'This game match is not currently active.');
    }

    const pRes = await client.query<{ user_id: string; score: number }>(
      `SELECT user_id, score FROM game_participants
       WHERE game_session_id = $1 AND status = 'JOINED'
       ORDER BY seat_index ASC
       FOR UPDATE`,
      [input.gameSessionId],
    );
    const playerIds = pRes.rows.map((r) => r.user_id);
    const scores: Record<string, number> = {};
    for (const r of pRes.rows) scores[r.user_id] = r.score;

    const outcome = applyAuthoritativeGameMove({
      gameCode: gs.game_code,
      state: gs.state_json ?? {},
      playerIds,
      scores,
      currentTurnUserId: gs.current_turn_user_id,
      actorUserId: input.actorUserId,
      roundNumber: gs.round_number,
      targetRounds: gs.target_rounds,
      move: input.move,
    });

    for (const [uid, delta] of Object.entries(outcome.scoreDeltas)) {
      if (delta !== 0) {
        await client.query(
          `UPDATE game_participants SET score = GREATEST(0, score + $1)
           WHERE game_session_id = $2 AND user_id = $3`,
          [delta, input.gameSessionId, uid],
        );
      }
    }

    const nextRoundNumber = gs.round_number + outcome.roundsIncrement;
    await client.query(
      `UPDATE game_sessions
       SET state_json = $1::jsonb,
           current_turn_user_id = $2,
           round_number = $3,
           state_version = state_version + 1,
           updated_at = now()
       WHERE id = $4`,
      [JSON.stringify(outcome.nextState), outcome.nextTurnUserId, nextRoundNumber, input.gameSessionId],
    );

    if (outcome.finished) {
      await finalizeGameSessionTx(client, {
        gameSessionId: input.gameSessionId,
        winnerUserId: outcome.winnerUserId,
        roundsCompleted: nextRoundNumber,
      });
    }

    const session = (await buildGameSessionView(client, input.gameSessionId, input.actorUserId))!;
    return { session, summaryText: outcome.summaryText, finished: outcome.finished };
  });
}

export async function inviteToGameSession(
  pool: Pool,
  input: {
    gameSessionId: string;
    senderUserId: string;
    recipientUserId: string;
  },
): Promise<{ invitationId: string }> {
  if (input.senderUserId === input.recipientUserId) {
    throw new AppError(400, 'SELF_INVITE', 'Cannot invite yourself.');
  }

  return withTransaction(pool, async (client) => {
    const gsRes = await client.query<{ id: string; game_code: GameCode; game_name: string; status: string }>(
      `SELECT gs.id, gs.game_code, g.name AS game_name, gs.status
       FROM game_sessions gs JOIN games g ON g.code = gs.game_code
       WHERE gs.id = $1`,
      [input.gameSessionId],
    );
    const gs = gsRes.rows[0];
    if (!gs || gs.status !== 'WAITING') {
      throw new AppError(409, 'GAME_NOT_JOINABLE', 'Invitations can only be sent to waiting game lobbies.');
    }

    const checkRes = await client.query<{ sender_joined: boolean; blocked: boolean; recipient_active: boolean }>(
      `SELECT
         EXISTS (SELECT 1 FROM game_participants WHERE game_session_id = $1 AND user_id = $2 AND status = 'JOINED') AS sender_joined,
         EXISTS (
           SELECT 1 FROM user_blocks
           WHERE (blocker_user_id = $2 AND blocked_user_id = $3)
              OR (blocker_user_id = $3 AND blocked_user_id = $2)
         ) AS blocked,
         EXISTS (SELECT 1 FROM users WHERE id = $3 AND status = 'active') AS recipient_active`,
      [input.gameSessionId, input.senderUserId, input.recipientUserId],
    );
    const flags = checkRes.rows[0]!;
    if (!flags.sender_joined) throw new AppError(403, 'NOT_GAME_PLAYER', 'Join the lobby before inviting others.');
    if (!flags.recipient_active) throw new AppError(404, 'USER_NOT_FOUND', 'Invited user not found.');
    if (flags.blocked) throw new AppError(403, 'USER_BLOCKED', 'Cannot invite a blocked user.');

    const ins = await client.query<{ id: string }>(
      `INSERT INTO game_invitations (game_session_id, sender_user_id, recipient_user_id, status)
       VALUES ($1, $2, $3, 'PENDING')
       ON CONFLICT (game_session_id, recipient_user_id) DO UPDATE SET
         sender_user_id = EXCLUDED.sender_user_id,
         status = 'PENDING',
         created_at = now(),
         responded_at = NULL
       RETURNING id`,
      [input.gameSessionId, input.senderUserId, input.recipientUserId],
    );

    const senderRes = await client.query<{ display_name: string }>(
      `SELECT display_name FROM user_profiles WHERE user_id = $1`,
      [input.senderUserId],
    );
    const senderName = senderRes.rows[0]?.display_name ?? 'A friend';
    await client.query(
      `INSERT INTO notifications (user_id, type, title, body, target_route)
       VALUES ($1, 'game_invitation', $2, $3, $4)`,
      [
        input.recipientUserId,
        `${gs.game_name} Invite`,
        `${senderName} invited you to play ${gs.game_name}!`,
        `/games/${input.gameSessionId}`,
      ],
    );

    return { invitationId: ins.rows[0]!.id };
  });
}

export async function listMyGameInvitations(db: SqlExecutor, userId: string) {
  const res = await query<{
    id: string;
    game_session_id: string;
    game_code: GameCode;
    game_name: string;
    sender_id: string;
    sender_username: string | null;
    sender_display_name: string;
    sender_avatar_id: string | null;
    session_status: string;
    created_at: Date;
  }>(
    db,
    `SELECT gi.id, gi.game_session_id, gs.game_code, g.name AS game_name,
            u.id AS sender_id, u.username AS sender_username,
            up.display_name AS sender_display_name, up.avatar_id AS sender_avatar_id,
            gs.status AS session_status, gi.created_at
     FROM game_invitations gi
     JOIN game_sessions gs ON gs.id = gi.game_session_id
     JOIN games g ON g.code = gs.game_code
     JOIN users u ON u.id = gi.sender_user_id
     JOIN user_profiles up ON up.user_id = u.id
     WHERE gi.recipient_user_id = $1
       AND gi.status = 'PENDING'
       AND gs.status = 'WAITING'
     ORDER BY gi.created_at DESC`,
    [userId],
  );
  return res.rows.map((r) => ({
    id: r.id,
    gameSessionId: r.game_session_id,
    gameCode: r.game_code,
    gameName: r.game_name,
    sessionStatus: r.session_status,
    sender: {
      id: r.sender_id,
      username: r.sender_username ?? '',
      displayName: r.sender_display_name,
      avatarId: resolveAvatarId(r.sender_avatar_id),
    },
    createdAt: r.created_at.toISOString(),
  }));
}

export async function respondToGameInvitation(
  pool: Pool,
  invitationId: string,
  userId: string,
  action: 'accept' | 'decline',
) {
  return withTransaction(pool, async (client) => {
    const invRes = await client.query<{ id: string; game_session_id: string; status: string }>(
      `SELECT id, game_session_id, status
       FROM game_invitations
       WHERE id = $1 AND recipient_user_id = $2
       FOR UPDATE`,
      [invitationId, userId],
    );
    const inv = invRes.rows[0];
    if (!inv || inv.status !== 'PENDING') {
      throw new AppError(404, 'GAME_INVITATION_NOT_FOUND', 'Pending game invitation not found.');
    }

    await client.query(
      `UPDATE game_invitations SET status = $1, responded_at = now() WHERE id = $2`,
      [action === 'accept' ? 'ACCEPTED' : 'DECLINED', invitationId],
    );

    return { invitationId, gameSessionId: inv.game_session_id, action };
  });
}
