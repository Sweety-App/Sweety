import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { LiveKitAdapter } from '../../providers/livekit.provider.js';
import type { RoomRole } from '../../types/contracts.js';
import type { RealtimeEventPublisher } from './redis.services.js';
import type {
  Room2RealtimeEventName,
  SessionManagementRole,
  SpaceRole,
  VoiceSessionRole,
} from './room2.types.js';

export async function bumpSpaceVersionTx(client: PoolClient, spaceId: string): Promise<number> {
  const res = await client.query<{ version: string | number }>(
    `UPDATE spaces SET version = version + 1, updated_at = now() WHERE id = $1 RETURNING version`,
    [spaceId],
  );
  return Number(res.rows[0]?.version ?? 1);
}

export async function bumpSessionVersionTx(client: PoolClient, sessionId: string): Promise<number> {
  const res = await client.query<{ version: string | number }>(
    `UPDATE voice_sessions SET version = version + 1, last_activity_at = now(), updated_at = now() WHERE id = $1 RETURNING version`,
    [sessionId],
  );
  return Number(res.rows[0]?.version ?? 1);
}

export async function recordSpaceEventTx(
  client: PoolClient,
  input: {
    spaceId: string;
    actorId?: string | null;
    targetUserId?: string | null;
    eventType: Room2RealtimeEventName | string;
    spaceVersion?: number;
    eventId?: string;
    metadata?: Record<string, unknown>;
  },
): Promise<string> {
  const eventId = input.eventId ?? crypto.randomUUID();
  await client.query(
    `INSERT INTO space_events (space_id, actor_id, target_user_id, event_type, space_version, event_id, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
     ON CONFLICT (event_id) WHERE event_id IS NOT NULL DO NOTHING`,
    [
      input.spaceId,
      input.actorId ?? null,
      input.targetUserId ?? null,
      input.eventType,
      input.spaceVersion ?? null,
      eventId,
      JSON.stringify(input.metadata ?? {}),
    ],
  );
  return eventId;
}

export async function recordSessionEventTx(
  client: PoolClient,
  input: {
    sessionId: string;
    spaceId: string;
    actorId?: string | null;
    targetUserId?: string | null;
    eventType: Room2RealtimeEventName | string;
    sessionVersion?: number;
    eventId?: string;
    metadata?: Record<string, unknown>;
  },
): Promise<string> {
  const eventId = input.eventId ?? crypto.randomUUID();
  await client.query(
    `INSERT INTO session_events (session_id, space_id, actor_id, target_user_id, event_type, session_version, event_id, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
     ON CONFLICT (event_id) WHERE event_id IS NOT NULL DO NOTHING`,
    [
      input.sessionId,
      input.spaceId,
      input.actorId ?? null,
      input.targetUserId ?? null,
      input.eventType,
      input.sessionVersion ?? null,
      eventId,
      JSON.stringify(input.metadata ?? {}),
    ],
  );
  return eventId;
}

export async function recordModerationActionTx(
  client: PoolClient,
  input: {
    scopeType: 'SPACE' | 'FAMILY' | 'SESSION';
    spaceId: string;
    sessionId?: string | null;
    familyId?: string | null;
    actorUserId?: string | null;
    actorAdminId?: string | null;
    targetUserId?: string | null;
    action: string;
    reason?: string | null;
    expiresAt?: Date | null;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO moderation_actions
       (scope_type, space_id, session_id, family_id, actor_user_id, actor_admin_id, target_user_id, action, reason, expires_at, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)`,
    [
      input.scopeType,
      input.spaceId,
      input.sessionId ?? null,
      input.familyId ?? null,
      input.actorUserId ?? null,
      input.actorAdminId ?? null,
      input.targetUserId ?? null,
      input.action,
      input.reason ?? null,
      input.expiresAt ?? null,
      JSON.stringify(input.metadata ?? {}),
    ],
  );
}

export async function enqueueRoom2OutboxTx(
  client: PoolClient,
  input: {
    aggregateType: 'SPACE' | 'FAMILY' | 'SESSION' | 'ROOM';
    aggregateId: string;
    spaceId?: string | null;
    sessionId?: string | null;
    eventType: string;
    targetUserId?: string | null;
    targetIdentity?: string | null;
    operationKey?: string | null;
    payload: Record<string, unknown>;
    maxAttempts?: number;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO outbox_events
       (aggregate_type, aggregate_id, space_id, session_id, event_type, target_user_id, target_identity, operation_key, max_attempts, payload)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
     ON CONFLICT (operation_key) WHERE operation_key IS NOT NULL DO NOTHING`,
    [
      input.aggregateType,
      input.aggregateId,
      input.spaceId ?? null,
      input.sessionId ?? null,
      input.eventType,
      input.targetUserId ?? null,
      input.targetIdentity ?? null,
      input.operationKey ?? null,
      input.maxAttempts ?? 5,
      JSON.stringify(input.payload),
    ],
  );
}

export async function processRoom2OutboxEvents(
  pool: Pool,
  options: {
    livekitAdapter?: LiveKitAdapter;
    publisher?: RealtimeEventPublisher;
    limit?: number;
  } = {},
): Promise<{ processedCount: number; failedCount: number }> {
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100);
  const claimed = await pool.query<{
    id: string;
    aggregate_id: string;
    space_id: string | null;
    session_id: string | null;
    event_type: string;
    attempts: number;
    max_attempts: number;
    payload: Record<string, unknown>;
  }>(
    `WITH due AS (
       SELECT id
       FROM outbox_events
       WHERE status = 'pending'
         AND available_at <= now()
       ORDER BY created_at ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED
     )
     UPDATE outbox_events oe
     SET available_at = now() + interval '15 seconds'
     FROM due
     WHERE oe.id = due.id
     RETURNING oe.id, oe.aggregate_id, oe.space_id, oe.session_id, oe.event_type, oe.attempts, oe.max_attempts, oe.payload`,
    [limit],
  );

  let processedCount = 0;
  let failedCount = 0;

  for (const row of claimed.rows) {
    try {
      const payload = row.payload ?? {};
      if (row.event_type.startsWith('livekit.')) {
        const lk = options.livekitAdapter;
        if (lk) {
          const livekitRoomName =
            typeof payload.livekitRoomName === 'string' ? payload.livekitRoomName : '';
          if (row.event_type === 'livekit.ensure_room' && livekitRoomName) {
            await lk.ensureRoomCreated({
              livekitRoomName,
              maxParticipants:
                typeof payload.maxParticipants === 'number' ? payload.maxParticipants : 50,
            });
          } else if (
            row.event_type === 'livekit.update_participant' &&
            livekitRoomName &&
            typeof payload.identity === 'string' &&
            typeof payload.role === 'string'
          ) {
            await lk.updateParticipantPermissions({
              livekitRoomName,
              identity: payload.identity,
              role: payload.role as RoomRole | VoiceSessionRole,
              ...(typeof payload.managementRole === 'string'
                ? { managementRole: payload.managementRole as SessionManagementRole }
                : {}),
              ...(typeof payload.spaceRole === 'string'
                ? { spaceRole: payload.spaceRole as SpaceRole }
                : {}),
              ...(typeof payload.stagePosition === 'string'
                ? { stagePosition: payload.stagePosition as 'SPEAKER' | 'LISTENER' }
                : {}),
            });
          } else if (
            row.event_type === 'livekit.mute_participant' &&
            livekitRoomName &&
            typeof payload.identity === 'string'
          ) {
            await lk.muteParticipantAudio?.({
              livekitRoomName,
              identity: payload.identity,
              muted: Boolean(payload.muted),
            });
          } else if (
            row.event_type === 'livekit.remove_participant' &&
            livekitRoomName &&
            typeof payload.identity === 'string'
          ) {
            await lk.removeParticipant({
              livekitRoomName,
              identity: payload.identity,
            });
          } else if (row.event_type === 'livekit.delete_room' && livekitRoomName) {
            await lk.deleteRoom({ livekitRoomName });
          }
        }
      } else if (row.event_type.startsWith('ws.') && options.publisher) {
        const eventName = row.event_type.slice(3) as Room2RealtimeEventName;
        const spaceId = row.space_id ?? row.aggregate_id;
        await options.publisher.publish({
          event: eventName,
          spaceId,
          sessionId: row.session_id,
          actorId: typeof payload.actorId === 'string' ? payload.actorId : null,
          version: typeof payload.version === 'number' ? payload.version : undefined,
          payload,
          eventId: typeof payload.eventId === 'string' ? payload.eventId : undefined,
        });
      }

      await pool.query(
        `UPDATE outbox_events
         SET status = 'processed', processed_at = now(), attempts = attempts + 1
         WHERE id = $1`,
        [row.id],
      );
      processedCount += 1;
    } catch (error) {
      const msg = error instanceof Error ? error.message.slice(0, 300) : 'Outbox delivery failed';
      const nextAttempts = row.attempts + 1;
      const maxAttempts = Math.max(1, row.max_attempts ?? 5);
      const backoffSeconds = Math.min(300, 5 * Math.pow(2, row.attempts));
      const isExhausted = nextAttempts >= maxAttempts;
      await pool.query(
        `UPDATE outbox_events
         SET attempts = $2::int,
             last_error = $3::text,
             available_at = now() + make_interval(secs => $4::double precision),
             processed_at = CASE WHEN $5::boolean THEN now() ELSE NULL END,
             status = $6::text
         WHERE id = $1`,
        [
          row.id,
          nextAttempts,
          msg,
          backoffSeconds,
          isExhausted,
          isExhausted ? 'failed' : 'pending',
        ],
      );
      failedCount += 1;
    }
  }

  return { processedCount, failedCount };
}
