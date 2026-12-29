import { resolveAvatarId } from '../../types/contracts.js';
import {
  type SqlExecutor,
  decodeCursor,
  encodeCursor,
  escapeLikePattern,
  query,
} from '../../database/connection/pool.js';
import { listSpacesForDiscovery } from '../../database/queries/spaces.queries.js';
import type { RedisProvider } from '../../providers/redis.provider.js';
import { unlockedSeatsForLevel } from '../room2/capacity.js';

export interface UnifiedLiveRoomItem {
  sessionId: string;
  spaceId: string;
  legacyRoomId: string | null;
  title: string;
  spaceName: string;
  category: string;
  activityType: string;
  language: string | null;
  coverImageId: string | null;
  backgroundCode: string;
  spaceType: string;
  visibility: string;
  status: string;
  participantCount: number;
  maxParticipants: number;
  speakerCount: number;
  maxSpeakers: number;
  spaceLevel: number;
  unlockedSeats: number;
  owner: {
    id: string;
    username: string;
    displayName: string;
    avatarId: string;
  };
  host: {
    id: string;
    username: string;
    displayName: string;
    avatarId: string;
  };
  gameSession: {
    id: string;
    gameCode: string;
    gameName: string;
    status: string;
  } | null;
  startedAt: string | null;
  lastActivityAt: string;
}

/**
 * Shared live-session discovery query for Home, Discover, Party, Search & Activity screens.
 * Strictly returns active, joinable voice_sessions inside ACTIVE non-archived Spaces,
 * eliminating N+1 queries and hiding offline/ended/suspended/archived rooms consistently.
 */
export async function listUnifiedLiveRooms(
  db: SqlExecutor,
  viewerUserId: string,
  options: {
    activityType?: string;
    category?: string;
    q?: string;
    cursor?: string | null;
    limit?: number;
  } = {},
): Promise<{ rooms: UnifiedLiveRoomItem[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 30);
  const cursor = decodeCursor(options.cursor);
  const params: unknown[] = [viewerUserId, limit + 1];
  const conditions: string[] = [
    `s.status = 'ACTIVE'`,
    `vs.status = 'LIVE'`,
    `EXISTS (
       SELECT 1 FROM session_participants manager
       LEFT JOIN space_members manager_member
         ON manager_member.space_id = manager.space_id
        AND manager_member.user_id = manager.user_id AND manager_member.status = 'ACTIVE'
       WHERE manager.session_id = vs.id AND manager.left_at IS NULL
         AND manager.status IN ('JOINED', 'DISCONNECTED')
         AND ((manager.status = 'JOINED' AND manager.last_seen_at > now() - interval '90 seconds')
           OR (manager.status = 'DISCONNECTED' AND manager.reconnect_grace_expires_at > now()))
         AND (manager.user_id = s.owner_user_id OR manager_member.role = 'ADMIN')
     )`,
    `ou.status = 'active'`,
    `hu.status = 'active'`,
    `(
       (s.visibility = 'PUBLIC' AND COALESCE((s.settings->>'discoverable')::boolean, TRUE) = TRUE)
       OR s.owner_user_id = $1
       OR EXISTS (
         SELECT 1 FROM space_members sm
         WHERE sm.space_id = s.id AND sm.user_id = $1 AND sm.status = 'ACTIVE'
       )
     )`,
    `NOT EXISTS (
       SELECT 1 FROM space_members sm_ban
       WHERE sm_ban.space_id = s.id AND sm_ban.user_id = $1 AND sm_ban.status = 'BANNED'
         AND (sm_ban.ban_expires_at IS NULL OR sm_ban.ban_expires_at > now())
     )`,
    `NOT EXISTS (
       SELECT 1 FROM user_blocks b
       WHERE (b.blocker_user_id = $1 AND b.blocked_user_id IN (s.owner_user_id, vs.host_user_id))
          OR (b.blocker_user_id IN (s.owner_user_id, vs.host_user_id) AND b.blocked_user_id = $1)
     )`,
  ];

  if (options.activityType && options.activityType !== 'all') {
    params.push(options.activityType.trim().toLowerCase());
    const idx = params.length;
    conditions.push(`(CASE WHEN gs.id IS NOT NULL THEN 'game' ELSE vs.activity_type END) = $${idx}`);
  }
  if (options.category && options.category !== 'all') {
    params.push(options.category.trim().toLowerCase());
    conditions.push(`s.category = $${params.length}`);
  }
  if (options.q?.trim()) {
    params.push(`%${escapeLikePattern(options.q.trim())}%`);
    const idx = params.length;
    conditions.push(
      `(COALESCE(vs.title, s.name) ILIKE $${idx} ESCAPE '\\' OR s.name ILIKE $${idx} ESCAPE '\\' OR COALESCE(s.description, '') ILIKE $${idx} ESCAPE '\\' OR COALESCE(s.language, '') ILIKE $${idx} ESCAPE '\\')`,
    );
  }
  if (cursor) {
    params.push(new Date(cursor.ts), cursor.id);
    conditions.push(`(vs.last_activity_at, vs.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
  }

  const res = await query<{
    session_id: string;
    space_id: string;
    legacy_room_id: string | null;
    session_title: string | null;
    space_name: string;
    category: string;
    activity_type: string;
    language: string | null;
    cover_image_id: string | null;
    background_code: string;
    space_type: string;
    visibility: string;
    session_status: string;
    participant_count: number;
    max_participants: number;
    max_speakers: number;
    space_level: number;
    speaker_count: number;
    owner_id: string;
    owner_username: string | null;
    owner_display_name: string;
    owner_avatar_id: string | null;
    host_id: string;
    host_username: string | null;
    host_display_name: string;
    host_avatar_id: string | null;
    game_session_id: string | null;
    game_code: string | null;
    game_name: string | null;
    game_status: string | null;
    started_at: Date | null;
    last_activity_at: Date;
  }>(
    db,
    `SELECT
       vs.id AS session_id,
       vs.space_id,
       vs.legacy_room_id,
       vs.title AS session_title,
       s.name AS space_name,
       s.category,
       CASE WHEN gs.id IS NOT NULL THEN 'game' ELSE vs.activity_type END AS activity_type,
       s.language,
       s.cover_image_id,
       COALESCE(vs.background_code, s.background_code, 'bg_free_01') AS background_code,
       s.space_type,
       s.visibility,
       vs.status AS session_status,
       vs.participant_count,
       vs.max_participants,
       vs.max_speakers,
       s.level AS space_level,
       (SELECT COUNT(*)::INT FROM session_seats ss WHERE ss.session_id = vs.id AND ss.occupant_user_id IS NOT NULL) AS speaker_count,
       ou.id AS owner_id,
       ou.username AS owner_username,
       COALESCE(oup.display_name, ou.username, 'Host') AS owner_display_name,
       oup.avatar_id AS owner_avatar_id,
       hu.id AS host_id,
       hu.username AS host_username,
       COALESCE(hup.display_name, hu.username, 'Host') AS host_display_name,
       hup.avatar_id AS host_avatar_id,
       gs.id AS game_session_id,
       gs.game_code,
       gm.name AS game_name,
       gs.status AS game_status,
       vs.started_at,
       vs.last_activity_at
     FROM voice_sessions vs
     JOIN spaces s ON s.id = vs.space_id
     JOIN users ou ON ou.id = s.owner_user_id
     LEFT JOIN user_profiles oup ON oup.user_id = ou.id
     JOIN users hu ON hu.id = vs.host_user_id
     LEFT JOIN user_profiles hup ON hup.user_id = hu.id
     LEFT JOIN LATERAL (
       SELECT gsi.id, gsi.game_code, gsi.status
       FROM game_sessions gsi
       WHERE gsi.voice_session_id = vs.id AND gsi.status IN ('WAITING', 'ACTIVE')
       ORDER BY gsi.created_at DESC
       LIMIT 1
     ) gs ON TRUE
     LEFT JOIN games gm ON gm.code = gs.game_code
     WHERE ${conditions.join(' AND ')}
     ORDER BY vs.participant_count DESC, vs.last_activity_at DESC, vs.id DESC
     LIMIT $2`,
    params,
  );

  const hasMore = res.rows.length > limit;
  const slice = hasMore ? res.rows.slice(0, limit) : res.rows;
  const last = slice.at(-1);

  return {
    rooms: slice.map((r) => ({
      sessionId: r.session_id,
      spaceId: r.space_id,
      legacyRoomId: r.legacy_room_id,
      title: r.session_title || r.space_name,
      spaceName: r.space_name,
      category: r.category,
      activityType: r.activity_type,
      language: r.language,
      coverImageId: r.cover_image_id,
      backgroundCode: r.background_code,
      spaceType: r.space_type,
      visibility: r.visibility,
      status: r.session_status,
      participantCount: r.participant_count,
      maxParticipants: r.max_participants,
      speakerCount: r.speaker_count,
      maxSpeakers: r.max_speakers,
      spaceLevel: r.space_level ?? 1,
      unlockedSeats: unlockedSeatsForLevel(r.space_level ?? 1),
      owner: {
        id: r.owner_id,
        username: r.owner_username ?? '',
        displayName: r.owner_display_name,
        avatarId: resolveAvatarId(r.owner_avatar_id),
      },
      host: {
        id: r.host_id,
        username: r.host_username ?? '',
        displayName: r.host_display_name,
        avatarId: resolveAvatarId(r.host_avatar_id),
      },
      gameSession: r.game_session_id
        ? {
            id: r.game_session_id,
            gameCode: r.game_code!,
            gameName: r.game_name ?? r.game_code!,
            status: r.game_status ?? 'ACTIVE',
          }
        : null,
      startedAt: r.started_at ? r.started_at.toISOString() : null,
      lastActivityAt: r.last_activity_at.toISOString(),
    })),
    nextCursor:
      hasMore && last
        ? encodeCursor({ ts: last.last_activity_at.toISOString(), id: last.session_id })
        : null,
  };
}

export type RankingPeriod = 'weekly' | 'monthly' | 'all_time';

export interface RankedUserItem {
  rank: number;
  userId: string;
  username: string;
  displayName: string;
  avatarId: string;
  score: number;
  giftsDiamonds: number;
  gamesWon: number;
  speakerMinutes: number;
}

export interface RankedRoomItem {
  rank: number;
  spaceId: string;
  name: string;
  category: string;
  backgroundCode: string;
  ownerUsername: string;
  ownerDisplayName: string;
  ownerAvatarId: string;
  score: number;
  giftDiamonds: number;
  memberCount: number;
  hasActiveSession: boolean;
  activeSessionId: string | null;
  activeParticipantCount: number;
}

function periodCutoffClause(period: RankingPeriod): string {
  switch (period) {
    case 'weekly':
      return `>= now() - interval '7 days'`;
    case 'monthly':
      return `>= now() - interval '30 days'`;
    case 'all_time':
      return `>= TIMESTAMPTZ '2020-01-01T00:00:00Z'`;
  }
}

export async function listUserRankings(
  db: SqlExecutor,
  viewerUserId: string,
  period: RankingPeriod,
  limit = 25,
  redis?: RedisProvider,
): Promise<{ period: RankingPeriod; rankings: RankedUserItem[] }> {
  const safeLimit = Math.min(Math.max(limit, 1), 50);
  const cacheKey = redis ? `${redis.keyPrefix}:rankings:users:${period}:${safeLimit}` : null;
  if (redis && redis.enabled && redis.isReady() && cacheKey) {
    const cached = await redis.get(cacheKey).catch(() => null);
    if (cached) {
      try {
        const parsed = JSON.parse(cached) as { period: RankingPeriod; rankings: RankedUserItem[] };
        if (Array.isArray(parsed.rankings)) return parsed;
      } catch {
        // Ignore stale cache
      }
    }
  }

  const cutoff = periodCutoffClause(period);
  const res = await query<{
    id: string;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
    gifts_diamonds: number;
    games_won: number;
    speaker_minutes: number;
    score: number;
  }>(
    db,
    `WITH
     gift_stats AS (
       SELECT recipient_user_id AS uid, SUM(total_coin_cost)::INT AS diamonds
       FROM gift_transactions
       WHERE delivery_status = 'delivered' AND created_at ${cutoff}
       GROUP BY recipient_user_id
     ),
     game_stats AS (
       SELECT user_id AS uid, COUNT(*) FILTER (WHERE outcome = 'win')::INT AS wins,
              COUNT(*)::INT AS matches
       FROM game_results
       WHERE recorded_at ${cutoff}
       GROUP BY user_id
     ),
     speaker_stats AS (
       SELECT user_id AS uid, (COALESCE(SUM(counted_seconds), 0) / 60)::INT AS mins
       FROM speaker_time_segments
       WHERE started_at ${cutoff}
       GROUP BY user_id
     )
     SELECT
       u.id,
       u.username,
       up.display_name,
       up.avatar_id,
       COALESCE(gs.diamonds, 0)::INT AS gifts_diamonds,
       COALESCE(gms.wins, 0)::INT AS games_won,
       COALESCE(ss.mins, 0)::INT AS speaker_minutes,
       (COALESCE(gs.diamonds, 0) + (COALESCE(gms.wins, 0) * 50) + (COALESCE(gms.matches, 0) * 10) + (COALESCE(ss.mins, 0) * 5))::INT AS score
     FROM users u
     JOIN user_profiles up ON up.user_id = u.id
     LEFT JOIN gift_stats gs ON gs.uid = u.id
     LEFT JOIN game_stats gms ON gms.uid = u.id
     LEFT JOIN speaker_stats ss ON ss.uid = u.id
     WHERE u.status = 'active'
       AND u.profile_completed = TRUE
       AND NOT EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = u.id)
            OR (b.blocker_user_id = u.id AND b.blocked_user_id = $1)
       )
     ORDER BY score DESC, gifts_diamonds DESC, u.created_at ASC
     LIMIT $2`,
    [viewerUserId, safeLimit],
  );

  const payload = {
    period,
    rankings: res.rows.map((r, index) => ({
      rank: index + 1,
      userId: r.id,
      username: r.username ?? '',
      displayName: r.display_name,
      avatarId: resolveAvatarId(r.avatar_id),
      score: r.score,
      giftsDiamonds: r.gifts_diamonds,
      gamesWon: r.games_won,
      speakerMinutes: r.speaker_minutes,
    })),
  };

  if (redis && redis.enabled && redis.isReady() && cacheKey) {
    await redis.setEx(cacheKey, JSON.stringify(payload), 60).catch(() => {});
  }
  return payload;
}

export async function listRoomRankings(
  db: SqlExecutor,
  viewerUserId: string,
  period: RankingPeriod,
  limit = 25,
  redis?: RedisProvider,
): Promise<{ period: RankingPeriod; rankings: RankedRoomItem[] }> {
  const safeLimit = Math.min(Math.max(limit, 1), 50);
  const cacheKey = redis ? `${redis.keyPrefix}:rankings:rooms:${period}:${safeLimit}` : null;
  if (redis && redis.enabled && redis.isReady() && cacheKey) {
    const cached = await redis.get(cacheKey).catch(() => null);
    if (cached) {
      try {
        const parsed = JSON.parse(cached) as { period: RankingPeriod; rankings: RankedRoomItem[] };
        if (Array.isArray(parsed.rankings)) return parsed;
      } catch {
        // Ignore stale cache
      }
    }
  }

  const cutoff = periodCutoffClause(period);
  const res = await query<{
    id: string;
    name: string;
    category: string;
    background_code: string;
    owner_username: string | null;
    owner_display_name: string;
    owner_avatar_id: string | null;
    gift_diamonds: number;
    member_count: number;
    active_session_id: string | null;
    active_participant_count: number;
    score: number;
  }>(
    db,
    `WITH space_gifts AS (
       SELECT space_id, SUM(total_coin_cost)::INT AS diamonds
       FROM gift_transactions
       WHERE space_id IS NOT NULL AND delivery_status = 'delivered' AND created_at ${cutoff}
       GROUP BY space_id
     )
     SELECT
       s.id,
       s.name,
       s.category,
       s.background_code,
       ou.username AS owner_username,
       oup.display_name AS owner_display_name,
       oup.avatar_id AS owner_avatar_id,
       COALESCE(sg.diamonds, 0)::INT AS gift_diamonds,
       s.member_count,
       vs.id AS active_session_id,
       COALESCE(vs.participant_count, 0)::INT AS active_participant_count,
       (COALESCE(sg.diamonds, 0) + (COALESCE(vs.participant_count, 0) * 30) + (s.member_count * 10))::INT AS score
     FROM spaces s
     JOIN users ou ON ou.id = s.owner_user_id
     JOIN user_profiles oup ON oup.user_id = ou.id
     LEFT JOIN space_gifts sg ON sg.space_id = s.id
     LEFT JOIN voice_sessions vs ON vs.space_id = s.id AND vs.status = 'LIVE'
       AND EXISTS (
         SELECT 1 FROM session_participants manager
         LEFT JOIN space_members manager_member
           ON manager_member.space_id = manager.space_id
          AND manager_member.user_id = manager.user_id AND manager_member.status = 'ACTIVE'
         WHERE manager.session_id = vs.id AND manager.left_at IS NULL
           AND manager.status IN ('JOINED', 'DISCONNECTED')
           AND ((manager.status = 'JOINED' AND manager.last_seen_at > now() - interval '90 seconds')
             OR (manager.status = 'DISCONNECTED' AND manager.reconnect_grace_expires_at > now()))
           AND (manager.user_id = s.owner_user_id OR manager_member.role = 'ADMIN')
       )
     WHERE s.status = 'ACTIVE'
       AND s.visibility = 'PUBLIC'
       AND NOT EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = s.owner_user_id)
            OR (b.blocker_user_id = s.owner_user_id AND b.blocked_user_id = $1)
       )
     ORDER BY score DESC, active_participant_count DESC, s.updated_at DESC
     LIMIT $2`,
    [viewerUserId, safeLimit],
  );

  const payload = {
    period,
    rankings: res.rows.map((r, index) => ({
      rank: index + 1,
      spaceId: r.id,
      name: r.name,
      category: r.category,
      backgroundCode: r.background_code,
      ownerUsername: r.owner_username ?? '',
      ownerDisplayName: r.owner_display_name,
      ownerAvatarId: resolveAvatarId(r.owner_avatar_id),
      score: r.score,
      giftDiamonds: r.gift_diamonds,
      memberCount: r.member_count,
      hasActiveSession: Boolean(r.active_session_id),
      activeSessionId: r.active_session_id,
      activeParticipantCount: r.active_participant_count,
    })),
  };

  if (redis && redis.enabled && redis.isReady() && cacheKey) {
    await redis.setEx(cacheKey, JSON.stringify(payload), 60).catch(() => {});
  }
  return payload;
}

export async function listFriendsActiveRooms(
  db: SqlExecutor,
  viewerUserId: string,
  options: { cursor?: string | null; limit?: number } = {},
) {
  const limit = Math.min(Math.max(options.limit ?? 15, 1), 30);
  const cursor = decodeCursor(options.cursor);

  const res = await query<{
    space_id: string;
    space_name: string;
    category: string;
    language: string | null;
    cover_image_id: string | null;
    background_code: string;
    space_type: string;
    visibility: string;
    owner_id: string;
    owner_username: string | null;
    owner_display_name: string;
    owner_avatar_id: string | null;
    member_count: number;
    session_id: string;
    session_status: string;
    participant_count: number;
    last_activity_at: Date;
    active_friend_name: string;
  }>(
    db,
    `SELECT DISTINCT ON (vs.id)
       s.id AS space_id,
       s.name AS space_name,
       s.category,
       s.language,
       s.cover_image_id,
       s.background_code,
       s.space_type,
       s.visibility,
       ou.id AS owner_id,
       ou.username AS owner_username,
       oup.display_name AS owner_display_name,
       oup.avatar_id AS owner_avatar_id,
       s.member_count,
       vs.id AS session_id,
       vs.status AS session_status,
       vs.participant_count,
       vs.last_activity_at,
       fp.display_name AS active_friend_name
     FROM voice_sessions vs
     JOIN spaces s ON s.id = vs.space_id
     JOIN users ou ON ou.id = s.owner_user_id
     JOIN user_profiles oup ON oup.user_id = ou.id
     JOIN session_participants sp ON sp.session_id = vs.id AND sp.left_at IS NULL AND sp.status IN ('PENDING', 'JOINED', 'DISCONNECTED')
     JOIN user_profiles fp ON fp.user_id = sp.user_id
     WHERE s.status = 'ACTIVE'
       AND vs.status IN ('OPEN', 'LIVE', 'EMPTY')
       AND sp.user_id <> $1
       AND (
         EXISTS (
           SELECT 1 FROM friendships f
           WHERE f.user_low_id = LEAST($1::UUID, sp.user_id)
             AND f.user_high_id = GREATEST($1::UUID, sp.user_id)
         )
         OR EXISTS (
           SELECT 1 FROM user_follows uf
           WHERE uf.follower_user_id = $1 AND uf.followed_user_id = sp.user_id
         )
       )
       AND (
         s.visibility = 'PUBLIC'
         OR s.owner_user_id = $1
         OR EXISTS (
           SELECT 1 FROM space_members sm
           WHERE sm.space_id = s.id AND sm.user_id = $1 AND sm.status = 'ACTIVE'
         )
       )
       AND NOT EXISTS (
         SELECT 1 FROM space_members sm_ban
         WHERE sm_ban.space_id = s.id AND sm_ban.user_id = $1 AND sm_ban.status = 'BANNED'
           AND (sm_ban.ban_expires_at IS NULL OR sm_ban.ban_expires_at > now())
       )
       AND NOT EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = s.owner_user_id)
            OR (b.blocker_user_id = s.owner_user_id AND b.blocked_user_id = $1)
       )
       AND ($2::TIMESTAMPTZ IS NULL OR (vs.last_activity_at, vs.id) < ($2::TIMESTAMPTZ, $3::UUID))
     ORDER BY vs.id, vs.last_activity_at DESC
     LIMIT $4`,
    [viewerUserId, cursor?.ts ?? null, cursor?.id ?? null, limit + 1],
  );

  const sorted = res.rows.sort(
    (a, b) => b.last_activity_at.getTime() - a.last_activity_at.getTime() || b.session_id.localeCompare(a.session_id),
  );
  const hasMore = sorted.length > limit;
  const slice = hasMore ? sorted.slice(0, limit) : sorted;
  const last = slice.at(-1);

  return {
    rooms: slice.map((r) => ({
      spaceId: r.space_id,
      sessionId: r.session_id,
      name: r.space_name,
      category: r.category,
      language: r.language,
      coverImageId: r.cover_image_id,
      backgroundCode: r.background_code,
      spaceType: r.space_type,
      visibility: r.visibility,
      status: r.session_status,
      participantCount: r.participant_count,
      memberCount: r.member_count,
      activeFriendName: r.active_friend_name,
      owner: {
        id: r.owner_id,
        username: r.owner_username ?? '',
        displayName: r.owner_display_name,
        avatarId: resolveAvatarId(r.owner_avatar_id),
      },
      lastActivityAt: r.last_activity_at.toISOString(),
    })),
    nextCursor: hasMore && last ? encodeCursor({ ts: last.last_activity_at.toISOString(), id: last.session_id }) : null,
  };
}

export async function listRecentlyActiveRooms(
  db: SqlExecutor,
  viewerUserId: string,
  options: { cursor?: string | null; limit?: number } = {},
) {
  return listSpacesForDiscovery(db, viewerUserId, {
    hasActiveSession: true,
    sort: 'recent',
    cursor: options.cursor ?? undefined,
    limit: options.limit ?? 15,
  });
}

export async function listPopularRooms(
  db: SqlExecutor,
  viewerUserId: string,
  options: { category?: string; q?: string; hasActiveSession?: boolean; cursor?: string | null; limit?: number } = {},
) {
  return listSpacesForDiscovery(db, viewerUserId, {
    category: options.category,
    q: options.q,
    hasActiveSession: options.hasActiveSession ?? true,
    sort: 'active',
    cursor: options.cursor ?? undefined,
    limit: options.limit ?? 15,
  });
}
