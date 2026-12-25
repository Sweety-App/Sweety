import type { Pool, PoolClient } from 'pg';
import { resolveAvatarId } from '../../types/contracts.js';
import { AppError } from '../../utils/errors.js';
import {
  type SqlExecutor,
  decodeCursor,
  encodeCursor,
  lockUserPair,
  query,
} from '../../database/connection/pool.js';

export type CloseFriendSignalType =
  | 'dm_message'
  | 'voice_co_presence'
  | 'voice_interaction'
  | 'gift_sent'
  | 'game_played'
  | 'friend_milestone';

const SIGNAL_POINT_CONFIG: Record<
  CloseFriendSignalType,
  {
    defaultPoints: number;
    dailySignalCap: number;
    bucketColumn: 'chat_points' | 'voice_points' | 'gift_points' | 'game_points' | 'other_points';
  }
> = {
  dm_message: { defaultPoints: 4, dailySignalCap: 24, bucketColumn: 'chat_points' },
  voice_co_presence: { defaultPoints: 6, dailySignalCap: 36, bucketColumn: 'voice_points' },
  voice_interaction: { defaultPoints: 8, dailySignalCap: 24, bucketColumn: 'voice_points' },
  game_played: { defaultPoints: 15, dailySignalCap: 60, bucketColumn: 'game_points' },
  gift_sent: { defaultPoints: 10, dailySignalCap: 60, bucketColumn: 'gift_points' },
  friend_milestone: { defaultPoints: 20, dailySignalCap: 40, bucketColumn: 'other_points' },
};

export interface CloseFriendLevelInfo {
  level: number;
  levelName: string;
  minScore: number;
  badgeColor: string;
  perksDescription: string;
}

export interface CloseFriendRelationshipItem {
  userId: string;
  username: string;
  displayName: string;
  avatarId: string;
  score: number;
  level: number;
  levelName: string;
  badgeColor: string;
  nextLevelName: string | null;
  nextLevelMinScore: number | null;
  progressPercent: number;
  breakdown: {
    chatPoints: number;
    voicePoints: number;
    giftPoints: number;
    gamePoints: number;
    otherPoints: number;
  };
  isOnline: boolean;
  lastInteractionAt: string;
}

export function canonicalUserPair(userA: string, userB: string): [string, string] {
  return userA < userB ? [userA, userB] : [userB, userA];
}

export async function recordCloseFriendSignalTx(
  client: PoolClient,
  input: {
    actorUserId: string;
    targetUserId: string;
    signalType: CloseFriendSignalType;
    dedupKey: string;
    points?: number;
    metadata?: Record<string, unknown>;
  },
): Promise<{
  awardedPoints: number;
  newScore: number;
  newLevel: number;
  leveledUp: boolean;
  levelName: string;
} | null> {
  if (!input.actorUserId || !input.targetUserId || input.actorUserId === input.targetUserId) {
    return null;
  }

  const [lowId, highId] = canonicalUserPair(input.actorUserId, input.targetUserId);
  await lockUserPair(client, lowId, highId);

  // Respect blocking: blocked users never accumulate close-friend score
  const blockRes = await client.query<{ blocked: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM user_blocks
       WHERE (blocker_user_id = $1 AND blocked_user_id = $2)
          OR (blocker_user_id = $2 AND blocked_user_id = $1)
     ) AS blocked`,
    [lowId, highId],
  );
  if (blockRes.rows[0]?.blocked) {
    return null;
  }

  const cfg = SIGNAL_POINT_CONFIG[input.signalType];
  const requestedPoints = Math.max(1, Math.min(cfg.dailySignalCap, Math.floor(input.points ?? cfg.defaultPoints)));
  const periodDay = new Date().toISOString().slice(0, 10);

  const settingsRes = await client.query<{ close_friend_daily_cap: number }>(
    `SELECT close_friend_daily_cap FROM platform_settings WHERE id = 1`,
  );
  const pairDailyCap = settingsRes.rows[0]?.close_friend_daily_cap ?? 150;

  const dayTotalsRes = await client.query<{ total_day: number; signal_day: number }>(
    `SELECT
       COALESCE(SUM(points), 0)::INT AS total_day,
       COALESCE(SUM(points) FILTER (WHERE signal_type = $4), 0)::INT AS signal_day
     FROM close_friend_events
     WHERE user_low_id = $1 AND user_high_id = $2 AND period_day = $3`,
    [lowId, highId, periodDay, input.signalType],
  );
  const totalDay = dayTotalsRes.rows[0]?.total_day ?? 0;
  const signalDay = dayTotalsRes.rows[0]?.signal_day ?? 0;

  const remainingPairBudget = Math.max(0, pairDailyCap - totalDay);
  const remainingSignalBudget = Math.max(0, cfg.dailySignalCap - signalDay);
  const pointsToAward = Math.min(requestedPoints, remainingPairBudget, remainingSignalBudget);
  if (pointsToAward <= 0) {
    return null;
  }

  const insertEvent = await client.query<{ id: string }>(
    `INSERT INTO close_friend_events (
       user_low_id, user_high_id, actor_user_id, target_user_id,
       signal_type, points, dedup_key, period_day, metadata
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
     ON CONFLICT (user_low_id, user_high_id, signal_type, dedup_key) DO NOTHING
     RETURNING id`,
    [
      lowId,
      highId,
      input.actorUserId,
      input.targetUserId,
      input.signalType,
      pointsToAward,
      input.dedupKey,
      periodDay,
      JSON.stringify(input.metadata ?? {}),
    ],
  );
  if (!insertEvent.rows[0]) {
    return null;
  }

  const prevRowRes = await client.query<{ score: number; level: number }>(
    `SELECT score, level FROM close_friend_scores WHERE user_low_id = $1 AND user_high_id = $2 FOR UPDATE`,
    [lowId, highId],
  );
  const prevScore = prevRowRes.rows[0]?.score ?? 0;
  const prevLevel = prevRowRes.rows[0]?.level ?? 1;
  const nextScore = prevScore + pointsToAward;

  const levelRes = await client.query<{ level: number; level_name: string }>(
    `SELECT level, level_name
     FROM close_friend_levels
     WHERE min_score <= $1
     ORDER BY min_score DESC, level DESC
     LIMIT 1`,
    [nextScore],
  );
  const resolvedLevel = levelRes.rows[0]?.level ?? 1;
  const resolvedLevelName = levelRes.rows[0]?.level_name ?? 'New Connection';

  const chatInc = cfg.bucketColumn === 'chat_points' ? pointsToAward : 0;
  const voiceInc = cfg.bucketColumn === 'voice_points' ? pointsToAward : 0;
  const giftInc = cfg.bucketColumn === 'gift_points' ? pointsToAward : 0;
  const gameInc = cfg.bucketColumn === 'game_points' ? pointsToAward : 0;
  const otherInc = cfg.bucketColumn === 'other_points' ? pointsToAward : 0;

  await client.query(
    `INSERT INTO close_friend_scores (
       user_low_id, user_high_id, score, level,
       chat_points, voice_points, gift_points, game_points, other_points,
       last_interaction_at, updated_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now(), now())
     ON CONFLICT (user_low_id, user_high_id) DO UPDATE SET
       score = close_friend_scores.score + EXCLUDED.chat_points + EXCLUDED.voice_points + EXCLUDED.gift_points + EXCLUDED.game_points + EXCLUDED.other_points,
       level = $4,
       chat_points = close_friend_scores.chat_points + EXCLUDED.chat_points,
       voice_points = close_friend_scores.voice_points + EXCLUDED.voice_points,
       gift_points = close_friend_scores.gift_points + EXCLUDED.gift_points,
       game_points = close_friend_scores.game_points + EXCLUDED.game_points,
       other_points = close_friend_scores.other_points + EXCLUDED.other_points,
       last_interaction_at = now(),
       updated_at = now()`,
    [lowId, highId, nextScore, resolvedLevel, chatInc, voiceInc, giftInc, gameInc, otherInc],
  );

  const leveledUp = resolvedLevel > prevLevel;
  if (leveledUp) {
    const namesRes = await client.query<{ id: string; display_name: string }>(
      `SELECT u.id, up.display_name
       FROM users u JOIN user_profiles up ON up.user_id = u.id
       WHERE u.id IN ($1, $2)`,
      [lowId, highId],
    );
    const nameMap = new Map(namesRes.rows.map((r) => [r.id, r.display_name]));
    const lowName = nameMap.get(lowId) ?? 'Friend';
    const highName = nameMap.get(highId) ?? 'Friend';

    await client.query(
      `INSERT INTO notifications (user_id, type, title, body, target_route)
       VALUES
         ($1, 'close_friend_level_up', 'Close Friend Level Up!', $2, $3),
         ($4, 'close_friend_level_up', 'Close Friend Level Up!', $5, $6)`,
      [
        lowId,
        `You and ${highName} reached ${resolvedLevelName}!`,
        `/users/${highId}`,
        highId,
        `You and ${lowName} reached ${resolvedLevelName}!`,
        `/users/${lowId}`,
      ],
    );
  }

  return {
    awardedPoints: pointsToAward,
    newScore: nextScore,
    newLevel: resolvedLevel,
    leveledUp,
    levelName: resolvedLevelName,
  };
}

export async function recordCloseFriendSignal(
  pool: Pool,
  input: Parameters<typeof recordCloseFriendSignalTx>[1],
) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await recordCloseFriendSignalTx(client, input);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function listCloseFriendLevels(db: SqlExecutor): Promise<CloseFriendLevelInfo[]> {
  const res = await query<{
    level: number;
    level_name: string;
    min_score: number;
    badge_color: string;
    perks_description: string;
  }>(
    db,
    `SELECT level, level_name, min_score, badge_color, perks_description
     FROM close_friend_levels
     ORDER BY level ASC`,
  );
  return res.rows.map((r) => ({
    level: r.level,
    levelName: r.level_name,
    minScore: r.min_score,
    badgeColor: r.badge_color,
    perksDescription: r.perks_description,
  }));
}

function buildProgressMetrics(
  score: number,
  currentLevel: { level: number; level_name: string; min_score: number; badge_color: string },
  levels: CloseFriendLevelInfo[],
) {
  const nextLevel = levels.find((l) => l.level > currentLevel.level) ?? null;
  if (!nextLevel) {
    return {
      nextLevelName: null,
      nextLevelMinScore: null,
      progressPercent: 100,
    };
  }
  const span = Math.max(1, nextLevel.minScore - currentLevel.min_score);
  const gained = Math.max(0, score - currentLevel.min_score);
  return {
    nextLevelName: nextLevel.levelName,
    nextLevelMinScore: nextLevel.minScore,
    progressPercent: Math.min(100, Math.round((gained / span) * 100)),
  };
}

export async function listMyCloseFriends(
  db: SqlExecutor,
  userId: string,
  options: { cursor?: string | null; limit?: number; minLevel?: number } = {},
): Promise<{ closeFriends: CloseFriendRelationshipItem[]; levels: CloseFriendLevelInfo[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 100);
  const cursor = decodeCursor(options.cursor);
  const levels = await listCloseFriendLevels(db);

  const res = await query<{
    peer_id: string;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
    score: number;
    level: number;
    level_name: string;
    min_score: number;
    badge_color: string;
    chat_points: number;
    voice_points: number;
    gift_points: number;
    game_points: number;
    other_points: number;
    last_interaction_at: Date;
    is_online: boolean;
  }>(
    db,
    `SELECT
       u.id AS peer_id,
       u.username,
       up.display_name,
       up.avatar_id,
       cfs.score,
       cfs.level,
       cfl.level_name,
       cfl.min_score,
       cfl.badge_color,
       cfs.chat_points,
       cfs.voice_points,
       cfs.gift_points,
       cfs.game_points,
       cfs.other_points,
       cfs.last_interaction_at,
       (
         up.show_active_status AND (
           EXISTS (
             SELECT 1 FROM session_participants sp
             JOIN voice_sessions vs ON vs.id = sp.session_id
             WHERE sp.user_id = u.id AND sp.left_at IS NULL
               AND sp.status IN ('PENDING', 'JOINED', 'DISCONNECTED')
               AND vs.status IN ('OPEN', 'LIVE', 'EMPTY')
           )
         )
       ) AS is_online
     FROM close_friend_scores cfs
     JOIN close_friend_levels cfl ON cfl.level = cfs.level
     JOIN users u ON u.id = CASE WHEN cfs.user_low_id = $1 THEN cfs.user_high_id ELSE cfs.user_low_id END
     JOIN user_profiles up ON up.user_id = u.id
     WHERE (cfs.user_low_id = $1 OR cfs.user_high_id = $1)
       AND u.status = 'active'
       AND ($2::INT IS NULL OR cfs.level >= $2)
       AND NOT EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = u.id)
            OR (b.blocker_user_id = u.id AND b.blocked_user_id = $1)
       )
       AND ($3::TIMESTAMPTZ IS NULL OR (cfs.last_interaction_at, u.id) < ($3::TIMESTAMPTZ, $4::UUID))
     ORDER BY cfs.score DESC, cfs.last_interaction_at DESC, u.id DESC
     LIMIT $5`,
    [userId, options.minLevel ?? null, cursor?.ts ?? null, cursor?.id ?? null, limit + 1],
  );

  const hasMore = res.rows.length > limit;
  const slice = hasMore ? res.rows.slice(0, limit) : res.rows;
  const last = slice.at(-1);

  return {
    closeFriends: slice.map((r) => {
      const progress = buildProgressMetrics(
        r.score,
        { level: r.level, level_name: r.level_name, min_score: r.min_score, badge_color: r.badge_color },
        levels,
      );
      return {
        userId: r.peer_id,
        username: r.username ?? '',
        displayName: r.display_name,
        avatarId: resolveAvatarId(r.avatar_id),
        score: r.score,
        level: r.level,
        levelName: r.level_name,
        badgeColor: r.badge_color,
        ...progress,
        breakdown: {
          chatPoints: r.chat_points,
          voicePoints: r.voice_points,
          giftPoints: r.gift_points,
          gamePoints: r.game_points,
          otherPoints: r.other_points,
        },
        isOnline: Boolean(r.is_online),
        lastInteractionAt: r.last_interaction_at.toISOString(),
      };
    }),
    levels,
    nextCursor:
      hasMore && last
        ? encodeCursor({ ts: last.last_interaction_at.toISOString(), id: last.peer_id })
        : null,
  };
}

export async function getCloseFriendRelationship(
  db: SqlExecutor,
  viewerId: string,
  targetUserId: string,
): Promise<CloseFriendRelationshipItem & { levels: CloseFriendLevelInfo[] }> {
  if (viewerId === targetUserId) {
    throw new AppError(400, 'INVALID_TARGET', 'Cannot query close friend progress with yourself.');
  }
  const [lowId, highId] = canonicalUserPair(viewerId, targetUserId);
  const levels = await listCloseFriendLevels(db);

  const targetRes = await query<{
    id: string;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
  }>(
    db,
    `SELECT u.id, u.username, up.display_name, up.avatar_id
     FROM users u JOIN user_profiles up ON up.user_id = u.id
     WHERE u.id = $1 AND u.status = 'active'`,
    [targetUserId],
  );
  const target = targetRes.rows[0];
  if (!target) {
    throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
  }

  const rowRes = await query<{
    score: number;
    level: number;
    level_name: string;
    min_score: number;
    badge_color: string;
    chat_points: number;
    voice_points: number;
    gift_points: number;
    game_points: number;
    other_points: number;
    last_interaction_at: Date;
  }>(
    db,
    `SELECT cfs.score, cfs.level, cfl.level_name, cfl.min_score, cfl.badge_color,
            cfs.chat_points, cfs.voice_points, cfs.gift_points, cfs.game_points, cfs.other_points,
            cfs.last_interaction_at
     FROM close_friend_scores cfs
     JOIN close_friend_levels cfl ON cfl.level = cfs.level
     WHERE cfs.user_low_id = $1 AND cfs.user_high_id = $2`,
    [lowId, highId],
  );

  const row = rowRes.rows[0];
  const baseLevel = levels[0] ?? {
    level: 1,
    levelName: 'New Connection',
    minScore: 0,
    badgeColor: '#9C8894',
    perksDescription: '',
  };

  if (!row) {
    const next = levels[1] ?? null;
    return {
      userId: target.id,
      username: target.username ?? '',
      displayName: target.display_name,
      avatarId: resolveAvatarId(target.avatar_id),
      score: 0,
      level: baseLevel.level,
      levelName: baseLevel.levelName,
      badgeColor: baseLevel.badgeColor,
      nextLevelName: next?.levelName ?? null,
      nextLevelMinScore: next?.minScore ?? null,
      progressPercent: 0,
      breakdown: {
        chatPoints: 0,
        voicePoints: 0,
        giftPoints: 0,
        gamePoints: 0,
        otherPoints: 0,
      },
      isOnline: false,
      lastInteractionAt: new Date(0).toISOString(),
      levels,
    };
  }

  const progress = buildProgressMetrics(row.score, row, levels);
  return {
    userId: target.id,
    username: target.username ?? '',
    displayName: target.display_name,
    avatarId: resolveAvatarId(target.avatar_id),
    score: row.score,
    level: row.level,
    levelName: row.level_name,
    badgeColor: row.badge_color,
    ...progress,
    breakdown: {
      chatPoints: row.chat_points,
      voicePoints: row.voice_points,
      giftPoints: row.gift_points,
      gamePoints: row.game_points,
      otherPoints: row.other_points,
    },
    isOnline: false,
    lastInteractionAt: row.last_interaction_at.toISOString(),
    levels,
  };
}
