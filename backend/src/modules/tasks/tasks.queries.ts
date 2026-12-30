import type { Pool, PoolClient } from 'pg';
import { AppError } from '../../utils/errors.js';
import { type SqlExecutor, query, withTransaction } from '../../database/connection/pool.js';
import { getDiamondWallet, type DiamondWalletSummary } from '../../database/queries/diamond-wallet.queries.js';

export type TaskState = 'IN_PROGRESS' | 'CLAIMABLE' | 'CLAIMED';

export type TrustedActivityEventType =
  | 'GAME_COMPLETED'
  | 'GIFT_SENT'
  | 'GIFT_RECEIVED'
  | 'USER_FOLLOWED'
  | 'FOLLOWER_GAINED'
  | 'POST_LIKED'
  | 'POST_LIKE_RECEIVED'
  | 'ROOM_CREATED'
  | 'ROOM_SPEAKER_TIME_RECORDED'
  | 'VALID_SHARE_COMPLETED'
  | 'USER_JOINED_ROOM'
  | 'USER_LEFT_ROOM'
  | 'FIRST_DAY_COMPLETED';

export interface TaskCenterItem {
  id: string;
  code: string;
  kind: 'daily' | 'milestone';
  category: string;
  title: string;
  description: string;
  progress: number;
  targetCount: number;
  state: TaskState;
  rewardDiamonds: number;
  rewardGiftQty: number;
  rewardGiftName: string | null;
  rewardGiftIconKey: string | null;
  goRoute: string;
  iconKey: string;
  periodKey: string | null;
  claimsToday: number;
  dailyLimit: number;
  completed: boolean;
}

export async function getConfiguredDailyPeriodKey(db: SqlExecutor, now = new Date()): Promise<{
  periodKey: string;
  timezone: string;
  dayStartIso: string;
  nextResetAt: string;
}> {
  const res = await query<{ daily_task_reset_timezone: string }>(
    db,
    `SELECT daily_task_reset_timezone FROM platform_settings WHERE id = 1`,
  );
  const timezone = res.rows[0]?.daily_task_reset_timezone || 'UTC';
  let periodKey: string;
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    periodKey = fmt.format(now);
  } catch {
    periodKey = now.toISOString().slice(0, 10);
  }
  const dayStart = new Date(`${periodKey}T00:00:00.000Z`);
  const nextReset = new Date(dayStart.getTime() + 86_400_000);
  return {
    periodKey,
    timezone,
    dayStartIso: dayStart.toISOString(),
    nextResetAt: nextReset.toISOString(),
  };
}

async function upsertDailyProgressTx(
  client: PoolClient,
  input: {
    userId: string;
    metricType: string;
    periodKey: string;
    mode: 'increment' | 'set_absolute';
    value: number;
  },
): Promise<Array<{ taskId: string; taskCode: string; title: string; newlyClaimable: boolean }>> {
  const tasksRes = await client.query<{
    id: string;
    task_code: string;
    title: string;
    target_count: number;
    daily_limit: number;
  }>(
    `SELECT id, task_code, title, target_count, daily_limit
     FROM reward_tasks
     WHERE active = TRUE
       AND metric_type = $1
       AND (expires_at IS NULL OR expires_at > now())
     FOR SHARE`,
    [input.metricType],
  );

  const updates: Array<{ taskId: string; taskCode: string; title: string; newlyClaimable: boolean }> = [];

  for (const task of tasksRes.rows) {
    const existingClaim = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::INT AS cnt
       FROM reward_claims
       WHERE user_id = $1 AND task_id = $2 AND period_key = $3`,
      [input.userId, task.id, input.periodKey],
    );
    const alreadyClaimed = (existingClaim.rows[0]?.cnt ?? 0) >= task.daily_limit;

    const prevRes = await client.query<{ progress: number; state: TaskState }>(
      `SELECT progress, state
       FROM user_task_progress
       WHERE user_id = $1 AND task_id = $2 AND period_key = $3
       FOR UPDATE`,
      [input.userId, task.id, input.periodKey],
    );
    const prev = prevRes.rows[0];
    const currentProgress = prev?.progress ?? 0;
    const rawNext =
      input.mode === 'set_absolute'
        ? Math.max(currentProgress, input.value)
        : currentProgress + input.value;
    const clampedNext = Math.min(task.target_count, Math.max(0, rawNext));

    const nextState: TaskState = alreadyClaimed || prev?.state === 'CLAIMED'
      ? 'CLAIMED'
      : clampedNext >= task.target_count
        ? 'CLAIMABLE'
        : 'IN_PROGRESS';

    const newlyClaimable = nextState === 'CLAIMABLE' && prev?.state !== 'CLAIMABLE' && prev?.state !== 'CLAIMED';

    await client.query(
      `INSERT INTO user_task_progress (
         user_id, task_id, progress, period_key, state, completed_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, CASE WHEN $5 = 'CLAIMABLE' THEN now() ELSE NULL END, now())
       ON CONFLICT (user_id, task_id, period_key) DO UPDATE SET
         progress = GREATEST(user_task_progress.progress, EXCLUDED.progress),
         state = CASE
           WHEN user_task_progress.state = 'CLAIMED' THEN 'CLAIMED'
           ELSE EXCLUDED.state
         END,
         completed_at = COALESCE(user_task_progress.completed_at, EXCLUDED.completed_at),
         updated_at = now()`,
      [input.userId, task.id, clampedNext, input.periodKey, nextState],
    );

    if (newlyClaimable) {
      await client.query(
        `INSERT INTO notifications (user_id, type, title, body, target_route)
         VALUES ($1, 'task_reward_ready', 'Daily reward ready!', $2, '/tasks')`,
        [input.userId, `You completed "${task.title}". Tap Get to claim your reward!`],
      );
    }

    updates.push({
      taskId: task.id,
      taskCode: task.task_code,
      title: task.title,
      newlyClaimable,
    });
  }

  return updates;
}

async function upsertMilestoneProgressTx(
  client: PoolClient,
  input: {
    userId: string;
    metricType: string;
    mode: 'increment' | 'set_absolute';
    value: number;
  },
): Promise<Array<{ milestoneId: string; milestoneCode: string; title: string; newlyClaimable: boolean }>> {
  const milestonesRes = await client.query<{
    id: string;
    milestone_code: string;
    title: string;
    target_count: number;
    is_repeatable: boolean;
  }>(
    `SELECT id, milestone_code, title, target_count, is_repeatable
     FROM milestones
     WHERE active = TRUE AND metric_type = $1
     FOR SHARE`,
    [input.metricType],
  );

  const updates: Array<{ milestoneId: string; milestoneCode: string; title: string; newlyClaimable: boolean }> = [];

  for (const ms of milestonesRes.rows) {
    const claimedRes = await client.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM milestone_claims WHERE user_id = $1 AND milestone_id = $2
       ) AS exists`,
      [input.userId, ms.id],
    );
    const alreadyClaimed = !ms.is_repeatable && Boolean(claimedRes.rows[0]?.exists);

    const prevRes = await client.query<{ progress: number; state: TaskState }>(
      `SELECT progress, state
       FROM user_milestone_progress
       WHERE user_id = $1 AND milestone_id = $2
       FOR UPDATE`,
      [input.userId, ms.id],
    );
    const prev = prevRes.rows[0];
    const currentProgress = prev?.progress ?? 0;
    const rawNext =
      input.mode === 'set_absolute'
        ? Math.max(currentProgress, input.value)
        : currentProgress + input.value;
    const clampedNext = Math.min(ms.target_count, Math.max(0, rawNext));

    const nextState: TaskState = alreadyClaimed || prev?.state === 'CLAIMED'
      ? 'CLAIMED'
      : clampedNext >= ms.target_count
        ? 'CLAIMABLE'
        : 'IN_PROGRESS';
    const newlyClaimable = nextState === 'CLAIMABLE' && prev?.state !== 'CLAIMABLE' && prev?.state !== 'CLAIMED';

    await client.query(
      `INSERT INTO user_milestone_progress (
         user_id, milestone_id, progress, state, completed_at, updated_at
       )
       VALUES ($1, $2, $3, $4, CASE WHEN $4 = 'CLAIMABLE' THEN now() ELSE NULL END, now())
       ON CONFLICT (user_id, milestone_id) DO UPDATE SET
         progress = GREATEST(user_milestone_progress.progress, EXCLUDED.progress),
         state = CASE
           WHEN user_milestone_progress.state = 'CLAIMED' THEN 'CLAIMED'
           ELSE EXCLUDED.state
         END,
         completed_at = COALESCE(user_milestone_progress.completed_at, EXCLUDED.completed_at),
         updated_at = now()`,
      [input.userId, ms.id, clampedNext, nextState],
    );

    if (newlyClaimable) {
      await client.query(
        `INSERT INTO notifications (user_id, type, title, body, target_route)
         VALUES ($1, 'task_reward_ready', 'Milestone unlocked!', $2, '/tasks')`,
        [input.userId, `Milestone "${ms.title}" is complete. Claim your reward now!`],
      );
    }

    updates.push({
      milestoneId: ms.id,
      milestoneCode: ms.milestone_code,
      title: ms.title,
      newlyClaimable,
    });
  }

  return updates;
}

/**
 * Central idempotent activity event processor invoked strictly from trusted backend flows.
 * Frontend callbacks must NEVER increment task progress directly.
 */
export async function recordVerifiedActivityEventTx(
  client: PoolClient,
  input: {
    userId: string;
    eventType: TrustedActivityEventType;
    idempotencyKey: string;
    payload?: Record<string, unknown>;
  },
): Promise<{
  accepted: boolean;
  newlyClaimableTitles: string[];
}> {
  const ins = await client.query<{ id: string }>(
    `INSERT INTO task_activity_events (user_id, event_type, idempotency_key, payload)
     VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (user_id, event_type, idempotency_key) DO NOTHING
     RETURNING id`,
    [input.userId, input.eventType, input.idempotencyKey, JSON.stringify(input.payload ?? {})],
  );
  if (!ins.rows[0]) {
    return { accepted: false, newlyClaimableTitles: [] };
  }

  const { periodKey, dayStartIso } = await getConfiguredDailyPeriodKey(client);
  const payload = input.payload ?? {};
  const newlyClaimableTitles: string[] = [];

  const collect = (
    items: Array<{ title: string; newlyClaimable: boolean }>,
  ) => {
    for (const item of items) {
      if (item.newlyClaimable) newlyClaimableTitles.push(item.title);
    }
  };

  switch (input.eventType) {
    case 'GAME_COMPLETED': {
      const gameCode = typeof payload.gameCode === 'string' ? payload.gameCode : '';
      const rounds = typeof payload.roundsCompleted === 'number' && payload.roundsCompleted >= 1
        ? Math.floor(payload.roundsCompleted)
        : 1;
      if (gameCode) {
        collect(
          await upsertDailyProgressTx(client, {
            userId: input.userId,
            metricType: `game_rounds_${gameCode}`,
            periodKey,
            mode: 'increment',
            value: rounds,
          }),
        );
      }
      break;
    }

    case 'GIFT_SENT': {
      const contextType = typeof payload.contextType === 'string' ? payload.contextType : '';
      if (contextType === 'room' || contextType === 'session') {
        collect(
          await upsertDailyProgressTx(client, {
            userId: input.userId,
            metricType: 'send_gift_in_room',
            periodKey,
            mode: 'increment',
            value: 1,
          }),
        );
      }
      // Count strictly DISTINCT eligible friend recipients for Send Gifts to Friends (3/3)
      const distinctFriendsRes = await client.query<{ cnt: number }>(
        `SELECT COUNT(DISTINCT gt.recipient_user_id)::INT AS cnt
         FROM gift_transactions gt
         JOIN friendships f
           ON f.user_low_id = LEAST($1::UUID, gt.recipient_user_id)
          AND f.user_high_id = GREATEST($1::UUID, gt.recipient_user_id)
         WHERE gt.sender_user_id = $1
           AND gt.delivery_status = 'delivered'
           AND gt.created_at >= $2::TIMESTAMPTZ`,
        [input.userId, dayStartIso],
      );
      collect(
        await upsertDailyProgressTx(client, {
          userId: input.userId,
          metricType: 'send_gifts_distinct_friends',
          periodKey,
          mode: 'set_absolute',
          value: distinctFriendsRes.rows[0]?.cnt ?? 0,
        }),
      );
      break;
    }

    case 'GIFT_RECEIVED': {
      const diamondCost = typeof payload.totalCoinCost === 'number' ? payload.totalCoinCost : 1;
      if (diamondCost > 0) {
        collect(
          await upsertDailyProgressTx(client, {
            userId: input.userId,
            metricType: 'receive_diamond_gifts',
            periodKey,
            mode: 'increment',
            value: 1,
          }),
        );
      }
      break;
    }

    case 'ROOM_SPEAKER_TIME_RECORDED': {
      const speakerSecondsRes = await client.query<{ total_seconds: number }>(
        `SELECT COALESCE(SUM(counted_seconds), 0)::INT AS total_seconds
         FROM speaker_time_segments
         WHERE user_id = $1 AND started_at >= $2::TIMESTAMPTZ`,
        [input.userId, dayStartIso],
      );
      collect(
        await upsertDailyProgressTx(client, {
          userId: input.userId,
          metricType: 'speaker_seconds',
          periodKey,
          mode: 'set_absolute',
          value: speakerSecondsRes.rows[0]?.total_seconds ?? 0,
        }),
      );
      break;
    }

    case 'POST_LIKED': {
      collect(
        await upsertDailyProgressTx(client, {
          userId: input.userId,
          metricType: 'like_moment',
          periodKey,
          mode: 'increment',
          value: 1,
        }),
      );
      break;
    }

    case 'POST_LIKE_RECEIVED': {
      const likesRes = await client.query<{ cnt: number }>(
        `SELECT COUNT(*)::INT AS cnt
         FROM moment_likes ml
         JOIN moments m ON m.id = ml.moment_id
         WHERE m.author_user_id = $1
           AND m.status = 'active'
           AND ml.user_id <> $1`,
        [input.userId],
      );
      collect(
        await upsertMilestoneProgressTx(client, {
          userId: input.userId,
          metricType: 'moment_likes_received',
          mode: 'set_absolute',
          value: likesRes.rows[0]?.cnt ?? 0,
        }),
      );
      break;
    }

    case 'ROOM_CREATED': {
      collect(
        await upsertMilestoneProgressTx(client, {
          userId: input.userId,
          metricType: 'room_created',
          mode: 'increment',
          value: 1,
        }),
      );
      break;
    }

    case 'USER_FOLLOWED': {
      const followingRes = await client.query<{ cnt: number }>(
        `SELECT (
           SELECT COUNT(*)::INT FROM (
             SELECT followed_user_id AS uid FROM user_follows WHERE follower_user_id = $1
             UNION
             SELECT CASE WHEN f.user_low_id = $1 THEN f.user_high_id ELSE f.user_low_id END AS uid
             FROM friendships f WHERE f.user_low_id = $1 OR f.user_high_id = $1
           ) combined
         ) AS cnt`,
        [input.userId],
      );
      collect(
        await upsertMilestoneProgressTx(client, {
          userId: input.userId,
          metricType: 'users_followed',
          mode: 'set_absolute',
          value: followingRes.rows[0]?.cnt ?? 0,
        }),
      );
      break;
    }

    case 'FOLLOWER_GAINED': {
      const followersRes = await client.query<{ cnt: number }>(
        `SELECT COUNT(*)::INT AS cnt FROM user_follows WHERE followed_user_id = $1`,
        [input.userId],
      );
      collect(
        await upsertMilestoneProgressTx(client, {
          userId: input.userId,
          metricType: 'followers_gained',
          mode: 'set_absolute',
          value: followersRes.rows[0]?.cnt ?? 0,
        }),
      );
      break;
    }

    case 'VALID_SHARE_COMPLETED': {
      collect(
        await upsertDailyProgressTx(client, {
          userId: input.userId,
          metricType: 'valid_share',
          periodKey,
          mode: 'increment',
          value: 1,
        }),
      );
      break;
    }

    case 'FIRST_DAY_COMPLETED': {
      collect(
        await upsertMilestoneProgressTx(client, {
          userId: input.userId,
          metricType: 'first_day_completed',
          mode: 'set_absolute',
          value: 1,
        }),
      );
      break;
    }

    case 'USER_JOINED_ROOM':
    case 'USER_LEFT_ROOM':
      break;
  }

  return { accepted: true, newlyClaimableTitles };
}

/**
 * Authoritative active speaker time accumulator.
 * Prevents listener time, muted/disconnected time, and overlapping multi-session double-counting.
 */
export async function syncSpeakerSegmentStateTx(
  client: PoolClient,
  input: {
    sessionId: string;
    userId: string;
    role: string;
    shouldCountActiveSpeaker: boolean;
    creditElapsedOnClose?: boolean;
  },
): Promise<{ recordedDeltaSeconds: number }> {
  const isSpeakerRole = input.role === 'SPEAKER';
  const creditElapsedOnClose = input.creditElapsedOnClose !== false;

  const existingRes = await client.query<{
    id: string;
    last_recorded_at: Date;
    counted_seconds: number;
  }>(
    `SELECT id, last_recorded_at, counted_seconds
     FROM speaker_time_segments
     WHERE user_id = $1 AND session_id = $2 AND status = 'active'
     FOR UPDATE`,
    [input.userId, input.sessionId],
  );
  const existing = existingRes.rows[0];
  const nowRes = await client.query<{ now: Date }>(`SELECT now() AS now`);
  const now = nowRes.rows[0]!.now;

  let recordedDelta = 0;

  if (existing) {
    if (input.shouldCountActiveSpeaker && isSpeakerRole) {
      // Cap a single unheartbeat interval to 180s to avoid stale idle jumps
      const rawElapsed = Math.max(0, Math.floor((now.getTime() - existing.last_recorded_at.getTime()) / 1000));
      recordedDelta = Math.min(rawElapsed, 180);

      await client.query(
        `UPDATE speaker_time_segments
         SET counted_seconds = counted_seconds + $1,
             last_recorded_at = now(),
             role_at_segment = $2
         WHERE id = $3`,
        [recordedDelta, input.role, existing.id],
      );
    } else if (creditElapsedOnClose) {
      const rawElapsed = Math.max(0, Math.floor((now.getTime() - existing.last_recorded_at.getTime()) / 1000));
      recordedDelta = Math.min(rawElapsed, 180);

      await client.query(
        `UPDATE speaker_time_segments
         SET counted_seconds = counted_seconds + $1,
             last_recorded_at = now(),
             ended_at = now(),
             status = 'closed'
         WHERE id = $2`,
        [recordedDelta, existing.id],
      );
    } else {
      await client.query(
        `UPDATE speaker_time_segments
         SET ended_at = now(),
             status = 'closed'
         WHERE id = $1`,
        [existing.id],
      );
    }
  } else if (input.shouldCountActiveSpeaker && isSpeakerRole) {
    // Close any stray active segments on OTHER sessions so user never double-counts overlapping rooms
    await client.query(
      `UPDATE speaker_time_segments
       SET ended_at = now(), status = 'closed'
       WHERE user_id = $1 AND status = 'active' AND session_id <> $2`,
      [input.userId, input.sessionId],
    );

    await client.query(
      `INSERT INTO speaker_time_segments (session_id, user_id, role_at_segment, started_at, last_recorded_at, status)
       VALUES ($1, $2, $3, now(), now(), 'active')`,
      [input.sessionId, input.userId, input.role],
    );
  }

  if (recordedDelta > 0) {
    await recordVerifiedActivityEventTx(client, {
      userId: input.userId,
      eventType: 'ROOM_SPEAKER_TIME_RECORDED',
      idempotencyKey: `spk:${input.sessionId}:${Math.floor(now.getTime() / 1000)}:${recordedDelta}`,
      payload: { sessionId: input.sessionId, deltaSeconds: recordedDelta },
    });
  }

  return { recordedDeltaSeconds: recordedDelta };
}

export async function recordSessionSpeakerHeartbeat(
  pool: Pool,
  sessionId: string,
  userId: string,
): Promise<{
  countedTotalTodaySeconds: number;
  deltaSeconds: number;
  targetSeconds: number;
  skippedReason?: string;
}> {
  type HeartbeatResult =
    | {
        ok: true;
        payload: {
          countedTotalTodaySeconds: number;
          deltaSeconds: number;
          targetSeconds: number;
          skippedReason?: string;
        };
      }
    | {
        ok: false;
        statusCode: number;
        code: 'SESSION_NOT_OPEN' | 'PARTICIPANT_NOT_FOUND' | 'PARTICIPANT_NOT_JOINED';
        message: string;
        diagReason: string;
        meta?: Record<string, unknown>;
      };

  const result = await withTransaction<HeartbeatResult>(pool, async (client) => {
    const sessionRes = await client.query<{
      id: string;
      status: string;
      space_id: string;
    }>(
      `SELECT id, status, space_id
       FROM voice_sessions
       WHERE id = $1
       FOR SHARE`,
      [sessionId],
    );
    const session = sessionRes.rows[0];
    if (!session) {
      return {
        ok: false,
        statusCode: 404,
        code: 'SESSION_NOT_OPEN',
        message: 'This voice session is not open.',
        diagReason: 'SESSION_NOT_FOUND',
      };
    }

    const isSessionOpen = session.status === 'LIVE' || session.status === 'OPEN';
    if (!isSessionOpen) {
      await syncSpeakerSegmentStateTx(client, {
        sessionId,
        userId,
        role: 'LISTENER',
        shouldCountActiveSpeaker: false,
        creditElapsedOnClose: false,
      });
      return {
        ok: false,
        statusCode: 409,
        code: 'SESSION_NOT_OPEN',
        message: 'This voice session is not open.',
        diagReason: 'SESSION_NOT_OPEN',
        meta: { sessionStatus: session.status },
      };
    }

    const seatRes = await client.query<{ seat_number: number }>(
      `SELECT seat_number
       FROM session_seats
       WHERE session_id = $1
         AND occupant_user_id = $2
         AND is_locked = FALSE
       ORDER BY seat_number ASC
       LIMIT 1
       FOR UPDATE`,
      [sessionId, userId],
    );
    const occupiedSeat = seatRes.rows[0] ?? null;

    const partRes = await client.query<{
      id: string;
      role: string;
      stage_position: string | null;
      status: string;
      left_at: Date | null;
      is_muted: boolean;
      is_backgrounded: boolean;
    }>(
      `SELECT sp.id, sp.role, sp.stage_position, sp.status, sp.left_at, sp.is_muted,
              COALESCE(sp.is_backgrounded, FALSE) AS is_backgrounded
       FROM session_participants sp
       WHERE sp.session_id = $1 AND sp.user_id = $2
       ORDER BY (sp.left_at IS NULL) DESC,
                (sp.status = 'JOINED') DESC,
                sp.joined_at DESC NULLS LAST,
                sp.updated_at DESC NULLS LAST
       LIMIT 1
       FOR UPDATE OF sp`,
      [sessionId, userId],
    );
    const part = partRes.rows[0];
    if (!part) {
      await syncSpeakerSegmentStateTx(client, {
        sessionId,
        userId,
        role: 'LISTENER',
        shouldCountActiveSpeaker: false,
        creditElapsedOnClose: false,
      });
      return {
        ok: false,
        statusCode: 403,
        code: 'PARTICIPANT_NOT_FOUND',
        message: 'You must be an active participant in an open session.',
        diagReason: 'PARTICIPANT_NOT_FOUND',
      };
    }

    if (part.left_at !== null || part.status !== 'JOINED') {
      await syncSpeakerSegmentStateTx(client, {
        sessionId,
        userId,
        role: 'LISTENER',
        shouldCountActiveSpeaker: false,
        creditElapsedOnClose: false,
      });
      return {
        ok: false,
        statusCode: 403,
        code: 'PARTICIPANT_NOT_JOINED',
        message: 'You must be an active participant in an open session.',
        diagReason: 'PARTICIPANT_NOT_JOINED',
        meta: { participantStatus: part.status, hasLeftAt: part.left_at !== null },
      };
    }

    const hasSeat = occupiedSeat !== null;
    if (!hasSeat) {
      if (part.role !== 'LISTENER' || part.stage_position !== 'LISTENER') {
        await client.query(
          `UPDATE session_participants
           SET role = 'LISTENER',
               stage_position = 'LISTENER',
               is_muted = TRUE,
               updated_at = now()
           WHERE id = $1`,
          [part.id],
        );
      }

      await syncSpeakerSegmentStateTx(client, {
        sessionId,
        userId,
        role: 'LISTENER',
        shouldCountActiveSpeaker: false,
        creditElapsedOnClose: false,
      });

      const { dayStartIso } = await getConfiguredDailyPeriodKey(client);
      const totalRes = await client.query<{ total_seconds: number }>(
        `SELECT COALESCE(SUM(counted_seconds), 0)::INT AS total_seconds
         FROM speaker_time_segments
         WHERE user_id = $1 AND started_at >= $2::TIMESTAMPTZ`,
        [userId, dayStartIso],
      );

      console.info('[SPEAKER_HEARTBEAT_SKIPPED]', {
        reason: 'SPEAKER_SEAT_NOT_OCCUPIED',
        sessionId,
        userId,
        participantRole: part.role,
      });

      return {
        ok: true,
        payload: {
          countedTotalTodaySeconds: totalRes.rows[0]?.total_seconds ?? 0,
          deltaSeconds: 0,
          targetSeconds: 900,
          skippedReason: 'SPEAKER_SEAT_NOT_OCCUPIED',
        },
      };
    }

    if (part.role !== 'SPEAKER' || part.stage_position !== 'SPEAKER') {
      await client.query(
        `UPDATE session_participants
         SET role = 'SPEAKER',
             stage_position = 'SPEAKER',
             updated_at = now()
         WHERE id = $1`,
        [part.id],
      );
    }

    const shouldCount = !part.is_muted && !part.is_backgrounded;
    const skippedReason = !shouldCount
      ? part.is_backgrounded
        ? 'PARTICIPANT_BACKGROUNDED'
        : 'PARTICIPANT_MUTED'
      : undefined;

    const { recordedDeltaSeconds } = await syncSpeakerSegmentStateTx(client, {
      sessionId,
      userId,
      role: 'SPEAKER',
      shouldCountActiveSpeaker: shouldCount,
      creditElapsedOnClose: false,
    });

    const { dayStartIso } = await getConfiguredDailyPeriodKey(client);
    const totalRes = await client.query<{ total_seconds: number }>(
      `SELECT COALESCE(SUM(counted_seconds), 0)::INT AS total_seconds
       FROM speaker_time_segments
       WHERE user_id = $1 AND started_at >= $2::TIMESTAMPTZ`,
      [userId, dayStartIso],
    );

    return {
      ok: true,
      payload: {
        countedTotalTodaySeconds: totalRes.rows[0]?.total_seconds ?? 0,
        deltaSeconds: recordedDeltaSeconds,
        targetSeconds: 900,
        ...(skippedReason ? { skippedReason } : {}),
      },
    };
  });

  if (!result.ok) {
    console.warn('[SPEAKER_HEARTBEAT_REJECTED]', {
      reason: result.diagReason,
      code: result.code,
      sessionId,
      userId,
      ...(result.meta ?? {}),
    });
    throw new AppError(result.statusCode, result.code, result.message);
  }

  return result.payload;
}

export async function listUserTasksAndMilestones(
  db: SqlExecutor,
  userId: string,
): Promise<{
  dailyTasks: TaskCenterItem[];
  milestones: TaskCenterItem[];
  summary: { claimableCount: number; dailyCompletedCount: number; milestonesCompletedCount: number };
  resetTimezone: string;
  nextResetAt: string;
}> {
  const { periodKey, timezone, nextResetAt } = await getConfiguredDailyPeriodKey(db);

  const [dailyRes, milestoneRes] = await Promise.all([
    query<{
      id: string;
      task_code: string;
      category: string;
      title: string;
      description: string;
      reward_diamonds: number;
      reward_gift_qty: number;
      gift_name: string | null;
      gift_icon_key: string | null;
      target_count: number;
      go_route: string;
      icon_key: string;
      daily_limit: number;
      progress: number | null;
      state: TaskState | null;
      claims_today: number;
    }>(
      db,
      `SELECT
         t.id, t.task_code, t.category, t.title, t.description,
         t.reward_diamonds, t.reward_gift_qty, g.name AS gift_name, g.icon_key AS gift_icon_key,
         t.target_count, t.go_route, t.icon_key, t.daily_limit,
         utp.progress, utp.state,
         (
           SELECT COUNT(*)::INT FROM reward_claims rc
           WHERE rc.task_id = t.id AND rc.user_id = $1 AND rc.period_key = $2
         ) AS claims_today
       FROM reward_tasks t
       LEFT JOIN gifts g ON g.id = t.reward_gift_id
       LEFT JOIN user_task_progress utp ON utp.task_id = t.id AND utp.user_id = $1 AND utp.period_key = $2
       WHERE t.active = TRUE AND (t.expires_at IS NULL OR t.expires_at > now())
       ORDER BY t.display_order ASC, t.title ASC`,
      [userId, periodKey],
    ),
    query<{
      id: string;
      milestone_code: string;
      title: string;
      description: string;
      reward_diamonds: number;
      reward_gift_qty: number;
      gift_name: string | null;
      gift_icon_key: string | null;
      target_count: number;
      go_route: string;
      icon_key: string;
      progress: number | null;
      state: TaskState | null;
      claimed: boolean;
    }>(
      db,
      `SELECT
         m.id, m.milestone_code, m.title, m.description,
         m.reward_diamonds, m.reward_gift_qty, g.name AS gift_name, g.icon_key AS gift_icon_key,
         m.target_count, m.go_route, m.icon_key,
         ump.progress, ump.state,
         EXISTS (
           SELECT 1 FROM milestone_claims mc WHERE mc.milestone_id = m.id AND mc.user_id = $1
         ) AS claimed
       FROM milestones m
       LEFT JOIN gifts g ON g.id = m.reward_gift_id
       LEFT JOIN user_milestone_progress ump ON ump.milestone_id = m.id AND ump.user_id = $1
       WHERE m.active = TRUE
       ORDER BY m.display_order ASC, m.title ASC`,
      [userId],
    ),
  ]);

  const dailyTasks: TaskCenterItem[] = dailyRes.rows.map((r) => {
    const progress = Math.min(r.target_count, r.progress ?? 0);
    const state: TaskState =
      r.claims_today >= r.daily_limit || r.state === 'CLAIMED'
        ? 'CLAIMED'
        : progress >= r.target_count || r.state === 'CLAIMABLE'
          ? 'CLAIMABLE'
          : 'IN_PROGRESS';
    return {
      id: r.id,
      code: r.task_code,
      kind: 'daily',
      category: r.category,
      title: r.title,
      description: r.description,
      progress,
      targetCount: r.target_count,
      state,
      rewardDiamonds: r.reward_diamonds,
      rewardGiftQty: r.reward_gift_qty,
      rewardGiftName: r.gift_name,
      rewardGiftIconKey: r.gift_icon_key,
      goRoute: r.go_route,
      iconKey: r.icon_key,
      periodKey,
      claimsToday: r.claims_today,
      dailyLimit: r.daily_limit,
      completed: state === 'CLAIMED',
    };
  });

  const milestones: TaskCenterItem[] = milestoneRes.rows.map((r) => {
    const progress = Math.min(r.target_count, r.progress ?? 0);
    const state: TaskState =
      r.claimed || r.state === 'CLAIMED'
        ? 'CLAIMED'
        : progress >= r.target_count || r.state === 'CLAIMABLE'
          ? 'CLAIMABLE'
          : 'IN_PROGRESS';
    return {
      id: r.id,
      code: r.milestone_code,
      kind: 'milestone',
      category: 'milestone',
      title: r.title,
      description: r.description,
      progress,
      targetCount: r.target_count,
      state,
      rewardDiamonds: r.reward_diamonds,
      rewardGiftQty: r.reward_gift_qty,
      rewardGiftName: r.gift_name,
      rewardGiftIconKey: r.gift_icon_key,
      goRoute: r.go_route,
      iconKey: r.icon_key,
      periodKey: null,
      claimsToday: state === 'CLAIMED' ? 1 : 0,
      dailyLimit: 1,
      completed: state === 'CLAIMED',
    };
  });

  const all = [...dailyTasks, ...milestones];
  return {
    dailyTasks,
    milestones,
    summary: {
      claimableCount: all.filter((item) => item.state === 'CLAIMABLE').length,
      dailyCompletedCount: dailyTasks.filter((item) => item.state === 'CLAIMED').length,
      milestonesCompletedCount: milestones.filter((item) => item.state === 'CLAIMED').length,
    },
    resetTimezone: timezone,
    nextResetAt,
  };
}

export async function claimTaskOrMilestoneReward(
  pool: Pool,
  userId: string,
  input: { kind: 'daily' | 'milestone'; code: string; idempotencyKey: string },
): Promise<{
  idempotentReplay: boolean;
  claimId: string;
  rewardDiamonds: number;
  rewardGiftQty: number;
  rewardGiftName: string | null;
  wallet: DiamondWalletSummary;
}> {
  return withTransaction(pool, async (client) => {
    const { periodKey } = await getConfiguredDailyPeriodKey(client);

    // Lock user wallet before inspecting claim state to serialize concurrent claim taps across devices
    const walletRes = await client.query<{
      wallet_id: string;
      coin_balance: number;
      purchased_diamonds: number;
      earned_diamonds: number;
      wallet_debt: number;
    }>(
      `SELECT wallet_id, coin_balance, purchased_diamonds, earned_diamonds, wallet_debt
       FROM wallet_accounts
       WHERE user_id = $1
       FOR UPDATE`,
      [userId],
    );
    const wallet = walletRes.rows[0];
    if (!wallet) {
      throw new AppError(404, 'WALLET_NOT_FOUND', 'Diamond wallet not found.');
    }

    if (input.kind === 'daily') {
      const taskRes = await client.query<{
        id: string;
        task_code: string;
        category: string;
        title: string;
        target_count: number;
        reward_diamonds: number;
        reward_gift_id: string | null;
        reward_gift_qty: number;
        gift_name: string | null;
        daily_limit: number;
      }>(
        `SELECT t.id, t.task_code, t.category, t.title, t.target_count,
                t.reward_diamonds, t.reward_gift_id, t.reward_gift_qty,
                g.name AS gift_name, t.daily_limit
         FROM reward_tasks t
         LEFT JOIN gifts g ON g.id = t.reward_gift_id
         WHERE t.task_code = $1 AND t.active = TRUE AND (t.expires_at IS NULL OR t.expires_at > now())
         FOR SHARE OF t`,
        [input.code],
      );
      const task = taskRes.rows[0];
      if (!task) {
        throw new AppError(404, 'REWARD_TASK_NOT_FOUND', 'Daily task is unavailable.');
      }

      const existingIdem = await client.query<{
        id: string;
        task_id: string;
        reward_diamonds: number;
        reward_gift_qty: number;
      }>(
        `SELECT id, task_id, reward_diamonds, reward_gift_qty
         FROM reward_claims
         WHERE user_id = $1 AND idempotency_key = $2`,
        [userId, input.idempotencyKey],
      );
      if (existingIdem.rows[0]) {
        if (existingIdem.rows[0].task_id !== task.id) {
          throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Claim key already used for another task.');
        }
        const currentWallet = (await getDiamondWallet(client, userId))!;
        return {
          idempotentReplay: true,
          claimId: existingIdem.rows[0].id,
          rewardDiamonds: existingIdem.rows[0].reward_diamonds,
          rewardGiftQty: existingIdem.rows[0].reward_gift_qty,
          rewardGiftName: task.gift_name,
          wallet: currentWallet,
        };
      }

      const claimsToday = await client.query<{ cnt: number }>(
        `SELECT COUNT(*)::INT AS cnt
         FROM reward_claims
         WHERE user_id = $1 AND task_id = $2 AND period_key = $3`,
        [userId, task.id, periodKey],
      );
      if ((claimsToday.rows[0]?.cnt ?? 0) >= task.daily_limit) {
        throw new AppError(409, 'REWARD_ALREADY_CLAIMED', 'This daily task reward has already been claimed today.');
      }

      const progressRes = await client.query<{ progress: number; state: TaskState }>(
        `SELECT progress, state
         FROM user_task_progress
         WHERE user_id = $1 AND task_id = $2 AND period_key = $3
         FOR UPDATE`,
        [userId, task.id, periodKey],
      );
      const progressRow = progressRes.rows[0];
      if (!progressRow || (progressRow.progress < task.target_count && progressRow.state !== 'CLAIMABLE')) {
        throw new AppError(409, 'TASK_NOT_COMPLETED', 'Complete this daily task before claiming the reward.');
      }
      if (progressRow.state === 'CLAIMED') {
        throw new AppError(409, 'REWARD_ALREADY_CLAIMED', 'This daily task reward has already been claimed today.');
      }

      let walletTxId: string | null = null;
      if (task.reward_diamonds > 0) {
        const debtPaid = Math.min(wallet.wallet_debt, task.reward_diamonds);
        const credit = task.reward_diamonds - debtPaid;
        const balanceAfter = wallet.coin_balance + credit;
        const tx = await client.query<{ id: string }>(
          `INSERT INTO wallet_transactions (
             user_id, entry_type, status, delta, balance_before, balance_after,
             purchased_delta, earned_delta, debt_delta, description,
             idempotency_key, actor_user_id, metadata
           )
           VALUES ($1, 'task_reward', 'completed', $2, $3, $4, 0, $2, $5, $6, $7, $1, $8::jsonb)
           RETURNING id`,
          [
            userId,
            credit,
            wallet.coin_balance,
            balanceAfter,
            -debtPaid,
            `Task reward: ${task.title}`,
            `task:${userId}:${input.idempotencyKey}`,
            JSON.stringify({ taskCode: task.task_code, periodKey, nominalDiamonds: task.reward_diamonds, debtPaid }),
          ],
        );
        walletTxId = tx.rows[0]!.id;

        await client.query(
          `UPDATE wallet_accounts
           SET coin_balance = $1,
               earned_diamonds = earned_diamonds + $2,
               total_earned_diamonds = total_earned_diamonds + $2,
               wallet_debt = wallet_debt - $3,
               updated_at = now()
           WHERE user_id = $4`,
          [balanceAfter, credit, debtPaid, userId],
        );
      }

      if (task.reward_gift_qty > 0 && task.reward_gift_id) {
        await client.query(
          `INSERT INTO user_gift_inventory (user_id, gift_id, owned_quantity)
           VALUES ($1, $2, $3)
           ON CONFLICT (user_id, gift_id) DO UPDATE SET
             owned_quantity = user_gift_inventory.owned_quantity + EXCLUDED.owned_quantity,
             updated_at = now()`,
          [userId, task.reward_gift_id, task.reward_gift_qty],
        );
      }

      const claimRes = await client.query<{ id: string }>(
        `INSERT INTO reward_claims (
           user_id, task_id, wallet_transaction_id, idempotency_key, period_key,
           reward_diamonds, reward_gift_id, reward_gift_qty, metadata
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
         RETURNING id`,
        [
          userId,
          task.id,
          walletTxId,
          input.idempotencyKey,
          periodKey,
          task.reward_diamonds,
          task.reward_gift_id,
          task.reward_gift_qty,
          JSON.stringify({ category: task.category }),
        ],
      );

      await client.query(
        `UPDATE user_task_progress
         SET state = 'CLAIMED', claimed_at = now(), updated_at = now()
         WHERE user_id = $1 AND task_id = $2 AND period_key = $3`,
        [userId, task.id, periodKey],
      );

      const updatedWallet = (await getDiamondWallet(client, userId))!;
      return {
        idempotentReplay: false,
        claimId: claimRes.rows[0]!.id,
        rewardDiamonds: task.reward_diamonds,
        rewardGiftQty: task.reward_gift_qty,
        rewardGiftName: task.gift_name,
        wallet: updatedWallet,
      };
    }

    // Milestone Claim
    const msRes = await client.query<{
      id: string;
      milestone_code: string;
      title: string;
      target_count: number;
      reward_diamonds: number;
      reward_gift_id: string | null;
      reward_gift_qty: number;
      gift_name: string | null;
    }>(
      `SELECT m.id, m.milestone_code, m.title, m.target_count,
              m.reward_diamonds, m.reward_gift_id, m.reward_gift_qty,
              g.name AS gift_name
       FROM milestones m
       LEFT JOIN gifts g ON g.id = m.reward_gift_id
       WHERE m.milestone_code = $1 AND m.active = TRUE
       FOR SHARE OF m`,
      [input.code],
    );
    const ms = msRes.rows[0];
    if (!ms) {
      throw new AppError(404, 'MILESTONE_NOT_FOUND', 'Milestone is unavailable.');
    }

    const existingIdem = await client.query<{
      id: string;
      milestone_id: string;
      reward_diamonds: number;
      reward_gift_qty: number;
    }>(
      `SELECT id, milestone_id, reward_diamonds, reward_gift_qty
       FROM milestone_claims
       WHERE user_id = $1 AND idempotency_key = $2`,
      [userId, input.idempotencyKey],
    );
    if (existingIdem.rows[0]) {
      if (existingIdem.rows[0].milestone_id !== ms.id) {
        throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Claim key already used for another milestone.');
      }
      const currentWallet = (await getDiamondWallet(client, userId))!;
      return {
        idempotentReplay: true,
        claimId: existingIdem.rows[0].id,
        rewardDiamonds: existingIdem.rows[0].reward_diamonds,
        rewardGiftQty: existingIdem.rows[0].reward_gift_qty,
        rewardGiftName: ms.gift_name,
        wallet: currentWallet,
      };
    }

    const alreadyClaimed = await client.query<{ id: string }>(
      `SELECT id FROM milestone_claims WHERE user_id = $1 AND milestone_id = $2`,
      [userId, ms.id],
    );
    if (alreadyClaimed.rows[0]) {
      throw new AppError(409, 'MILESTONE_ALREADY_CLAIMED', 'This milestone reward has already been claimed.');
    }

    const progressRes = await client.query<{ progress: number; state: TaskState }>(
      `SELECT progress, state
       FROM user_milestone_progress
       WHERE user_id = $1 AND milestone_id = $2
       FOR UPDATE`,
      [userId, ms.id],
    );
    const progressRow = progressRes.rows[0];
    if (!progressRow || (progressRow.progress < ms.target_count && progressRow.state !== 'CLAIMABLE')) {
      throw new AppError(409, 'MILESTONE_NOT_COMPLETED', 'Complete this milestone before claiming the reward.');
    }

    let walletTxId: string | null = null;
    if (ms.reward_diamonds > 0) {
      const debtPaid = Math.min(wallet.wallet_debt, ms.reward_diamonds);
      const credit = ms.reward_diamonds - debtPaid;
      const balanceAfter = wallet.coin_balance + credit;
      const tx = await client.query<{ id: string }>(
        `INSERT INTO wallet_transactions (
           user_id, entry_type, status, delta, balance_before, balance_after,
           purchased_delta, earned_delta, debt_delta, description,
           idempotency_key, actor_user_id, metadata
         )
         VALUES ($1, 'milestone_reward', 'completed', $2, $3, $4, 0, $2, $5, $6, $7, $1, $8::jsonb)
         RETURNING id`,
        [
          userId,
          credit,
          wallet.coin_balance,
          balanceAfter,
          -debtPaid,
          `Milestone reward: ${ms.title}`,
          `milestone:${userId}:${input.idempotencyKey}`,
          JSON.stringify({ milestoneCode: ms.milestone_code, nominalDiamonds: ms.reward_diamonds, debtPaid }),
        ],
      );
      walletTxId = tx.rows[0]!.id;

      await client.query(
        `UPDATE wallet_accounts
         SET coin_balance = $1,
             earned_diamonds = earned_diamonds + $2,
             total_earned_diamonds = total_earned_diamonds + $2,
             wallet_debt = wallet_debt - $3,
             updated_at = now()
         WHERE user_id = $4`,
        [balanceAfter, credit, debtPaid, userId],
      );
    }

    if (ms.reward_gift_qty > 0 && ms.reward_gift_id) {
      await client.query(
        `INSERT INTO user_gift_inventory (user_id, gift_id, owned_quantity)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id, gift_id) DO UPDATE SET
           owned_quantity = user_gift_inventory.owned_quantity + EXCLUDED.owned_quantity,
           updated_at = now()`,
        [userId, ms.reward_gift_id, ms.reward_gift_qty],
      );
    }

    const claimRes = await client.query<{ id: string }>(
      `INSERT INTO milestone_claims (
         user_id, milestone_id, wallet_transaction_id, idempotency_key,
         reward_diamonds, reward_gift_id, reward_gift_qty, metadata
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, '{}'::jsonb)
       RETURNING id`,
      [userId, ms.id, walletTxId, input.idempotencyKey, ms.reward_diamonds, ms.reward_gift_id, ms.reward_gift_qty],
    );

    await client.query(
      `UPDATE user_milestone_progress
       SET state = 'CLAIMED', claimed_at = now(), updated_at = now()
       WHERE user_id = $1 AND milestone_id = $2`,
      [userId, ms.id],
    );

    const updatedWallet = (await getDiamondWallet(client, userId))!;
    return {
      idempotentReplay: false,
      claimId: claimRes.rows[0]!.id,
      rewardDiamonds: ms.reward_diamonds,
      rewardGiftQty: ms.reward_gift_qty,
      rewardGiftName: ms.gift_name,
      wallet: updatedWallet,
    };
  });
}

export async function listTaskAndMilestoneHistory(db: SqlExecutor, userId: string, limit = 30) {
  const res = await query<{
    id: string;
    kind: 'daily' | 'milestone';
    code: string;
    title: string;
    reward_diamonds: number;
    reward_gift_qty: number;
    gift_name: string | null;
    wallet_transaction_id: string | null;
    created_at: Date;
  }>(
    db,
    `SELECT * FROM (
       SELECT rc.id, 'daily'::TEXT AS kind, t.task_code AS code, t.title,
              rc.reward_diamonds, rc.reward_gift_qty, g.name AS gift_name,
              rc.wallet_transaction_id, rc.created_at
       FROM reward_claims rc
       JOIN reward_tasks t ON t.id = rc.task_id
       LEFT JOIN gifts g ON g.id = rc.reward_gift_id
       WHERE rc.user_id = $1
       UNION ALL
       SELECT mc.id, 'milestone'::TEXT AS kind, m.milestone_code AS code, m.title,
              mc.reward_diamonds, mc.reward_gift_qty, g.name AS gift_name,
              mc.wallet_transaction_id, mc.created_at
       FROM milestone_claims mc
       JOIN milestones m ON m.id = mc.milestone_id
       LEFT JOIN gifts g ON g.id = mc.reward_gift_id
       WHERE mc.user_id = $1
     ) combined
     ORDER BY created_at DESC, id DESC
     LIMIT $2`,
    [userId, Math.min(Math.max(limit, 1), 100)],
  );

  return res.rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    code: r.code,
    title: r.title,
    rewardDiamonds: r.reward_diamonds,
    rewardGiftQty: r.reward_gift_qty,
    rewardGiftName: r.gift_name,
    walletTransactionId: r.wallet_transaction_id,
    createdAt: r.created_at.toISOString(),
  }));
}
