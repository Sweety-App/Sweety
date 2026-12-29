import type { Pool, PoolClient } from 'pg';
import type { LiveKitAdapter, LiveKitWebhookEvent } from '../../providers/livekit.provider.js';
import type {
  SessionManagementRole,
  SessionStagePosition,
  SpaceRole,
} from '../../modules/room2/room2.types.js';
import { assertCanEndRoom, assertCanTransferHost } from '../../modules/rooms/room-permissions.service.js';
import type {
  CoverImageId,
  HostLeavePolicy,
  RoomCategory,
  RoomDetail,
  RoomRole,
  RoomStatus,
} from '../../types/contracts.js';
import { AppError, mapPgError } from '../../utils/errors.js';
import { SESSION_MAX_PARTICIPANTS, SESSION_MICROPHONE_SEAT_COUNT } from '../../modules/room2/capacity.js';
import { type SqlExecutor, query, withTransaction } from '../connection/pool.js';
import { sha256Hex } from './auth.queries.js';
import {
  bumpRoomVersionTx,
  enqueueOutboxEventTx,
  generateOpaqueLiveKitRoomName,
  generateOpaqueParticipantIdentity,
  getRoomDetail,
  hasBlockedRelationship,
  isUserBannedFromRoom,
  recordRoomEventTx,
  requireActiveRoomMembership,
  syncCachedParticipantCountTx,
} from './room-helpers.js';
import { validateInviteLinkForUserTx } from './room-invitations.queries.js';
import { processVoiceSessionWebhookEventTx } from './sessions.queries.js';

export interface RoomLifecycleOptions {
  createdTtlSeconds?: number;
  idleTtlSeconds?: number;
  emptyGraceSeconds?: number;
  hostReconnectGraceSeconds?: number;
  pendingJoinTtlSeconds?: number;
  participantReconnectGraceSeconds?: number;
  hostUserId?: string;
}

export interface RoomCreationPolicyOptions extends RoomLifecycleOptions {
  allowEventHostMultiRoom?: boolean;
  eventHostMaxActiveRooms?: number;
  defaultHostLeavePolicy?: HostLeavePolicy;
}

export interface ExpirationSweepResult {
  expiredCount: number;
  expiredRoomIds: string[];
  expiredPendingCount: number;
  expiredGraceCount: number;
  transferredRoomIds: string[];
  endedByHostLeaveRoomIds: string[];
}

export interface GraceFinalizedParticipant {
  roomId: string;
  userId: string;
  roomVersion: number;
  livekitRoomName: string;
  livekitIdentity: string;
  remainingParticipants: number;
}

async function expireStalePendingInRoomTx(client: PoolClient, roomId?: string): Promise<number> {
  const res = await client.query<{ id: string; room_id: string; user_id: string }>(
    `UPDATE room_participants
     SET status = 'left',
         left_at = now(),
         seat_index = NULL,
         pending_expires_at = NULL,
         disconnected_at = NULL,
         reconnect_grace_expires_at = NULL,
         updated_at = now()
     WHERE status = 'pending'
       AND left_at IS NULL
       AND pending_expires_at IS NOT NULL
       AND pending_expires_at <= now()
       AND ($1::UUID IS NULL OR room_id = $1)
     RETURNING id, room_id, user_id`,
    [roomId ?? null],
  );

  if (res.rows.length > 0) {
    const affectedRooms = [...new Set(res.rows.map((r) => r.room_id))];
    for (const rid of affectedRooms) {
      await syncCachedParticipantCountTx(client, rid);
      const roomVersion = await bumpRoomVersionTx(client, rid);
      await recordRoomEventTx(client, {
        roomId: rid,
        actorId: null,
        eventType: 'participant.reservation_expired',
        roomVersion,
        metadata: {
          releasedUserIds: res.rows.filter((r) => r.room_id === rid).map((r) => r.user_id),
        },
      });
    }
  }

  return res.rows.length;
}

/**
 * Finalizes participant memberships whose temporary disconnection grace window has elapsed.
 * Clears speaker seats cleanly, updates capacity caches, stamps host absence if needed, and records `participant.left`.
 */
export async function finalizeGraceExpiredParticipantsTx(
  client: PoolClient,
  options: { roomId?: string; userId?: string; hostUserId?: string } = {},
): Promise<{ finalizedCount: number; finalized: GraceFinalizedParticipant[] }> {
  const res = await client.query<{
    id: string;
    room_id: string;
    user_id: string;
    livekit_identity: string;
    host_user_id: string;
    room_status: RoomStatus;
    livekit_room_name: string;
  }>(
    `SELECT rp.id, rp.room_id, rp.user_id, rp.livekit_identity, r.host_user_id, r.status AS room_status, r.livekit_room_name
     FROM room_participants rp
     JOIN rooms r ON r.id = rp.room_id
     WHERE rp.left_at IS NULL
       AND rp.status IN ('pending', 'joined')
       AND rp.reconnect_grace_expires_at IS NOT NULL
       AND rp.reconnect_grace_expires_at <= now()
       AND ($1::UUID IS NULL OR rp.room_id = $1)
       AND ($2::UUID IS NULL OR rp.user_id = $2)
       AND ($3::UUID IS NULL OR r.host_user_id = $3)
     FOR UPDATE OF rp SKIP LOCKED`,
    [options.roomId ?? null, options.userId ?? null, options.hostUserId ?? null],
  );

  if (res.rows.length === 0) {
    return { finalizedCount: 0, finalized: [] };
  }

  const finalized: GraceFinalizedParticipant[] = [];
  for (const row of res.rows) {
    await client.query(
      `UPDATE room_participants
       SET status = 'left',
           left_at = now(),
           seat_index = NULL,
           pending_expires_at = NULL,
           disconnected_at = NULL,
           reconnect_grace_expires_at = NULL,
           updated_at = now()
       WHERE id = $1 AND left_at IS NULL`,
      [row.id],
    );

    await client.query(
      `UPDATE room_speaker_requests
       SET status = 'cancelled', resolved_at = now()
       WHERE room_id = $1 AND user_id = $2 AND status = 'pending'`,
      [row.room_id, row.user_id],
    );

    if (row.host_user_id === row.user_id && row.room_status === 'live') {
      await client.query(
        `UPDATE rooms
         SET host_disconnected_at = COALESCE(host_disconnected_at, now())
         WHERE id = $1`,
        [row.room_id],
      );
    }

    const remainingParticipants = await syncCachedParticipantCountTx(client, row.room_id);
    const roomVersion = await bumpRoomVersionTx(client, row.room_id);

    await recordRoomEventTx(client, {
      roomId: row.room_id,
      actorId: row.user_id,
      userId: row.user_id,
      eventType: 'participant.left',
      roomVersion,
      metadata: { reason: 'grace_expired', remainingParticipants },
    });

    await enqueueOutboxEventTx(client, {
      roomId: row.room_id,
      eventType: 'livekit.remove_participant',
      targetUserId: row.user_id,
      targetIdentity: row.livekit_identity,
      payload: {
        livekitRoomName: row.livekit_room_name,
        identity: row.livekit_identity,
        userId: row.user_id,
      },
    });

    finalized.push({
      roomId: row.room_id,
      userId: row.user_id,
      roomVersion,
      livekitRoomName: row.livekit_room_name,
      livekitIdentity: row.livekit_identity,
      remainingParticipants,
    });
  }

  return { finalizedCount: finalized.length, finalized };
}

async function reconcileHostAbsenceTx(
  client: PoolClient,
  options: RoomLifecycleOptions = {},
): Promise<{ transferredRoomIds: string[]; endedByHostLeaveRoomIds: string[] }> {
  const hostGraceSeconds = Math.max(1, options.hostReconnectGraceSeconds ?? 120);

  const absentRes = await client.query<{
    id: string;
    host_user_id: string;
    host_leave_policy: HostLeavePolicy;
    livekit_room_name: string;
    enforce_single_active_room: boolean;
  }>(
    `SELECT r.id, r.host_user_id, r.host_leave_policy, r.livekit_room_name, r.enforce_single_active_room
     FROM rooms r
     WHERE r.status = 'live'
       AND r.host_disconnected_at IS NOT NULL
       AND r.host_disconnected_at <= now() - make_interval(secs => $1)
       AND ($2::UUID IS NULL OR r.host_user_id = $2)
       AND NOT EXISTS (
         SELECT 1 FROM room_participants hp
         WHERE hp.room_id = r.id
           AND hp.user_id = r.host_user_id
           AND hp.left_at IS NULL
           AND hp.status IN ('pending', 'joined')
       )
     FOR UPDATE OF r SKIP LOCKED`,
    [hostGraceSeconds, options.hostUserId ?? null],
  );

  const transferredRoomIds: string[] = [];
  const endedByHostLeaveRoomIds: string[] = [];

  for (const room of absentRes.rows) {
    const activeOthersRes = await client.query<{
      id: string;
      user_id: string;
      livekit_identity: string;
      role: RoomRole;
      seat_index: number | null;
      joined_at: Date;
      is_event_host: boolean;
    }>(
      `SELECT rp.id, rp.user_id, rp.livekit_identity, rp.role, rp.seat_index, rp.joined_at, u.is_event_host
       FROM room_participants rp
       JOIN users u ON u.id = rp.user_id
       WHERE rp.room_id = $1
         AND rp.user_id <> $2
         AND rp.left_at IS NULL
         AND rp.status IN ('pending', 'joined')
         AND u.status = 'active'
       ORDER BY
         (rp.status = 'joined') DESC,
         CASE rp.role
           WHEN 'moderator' THEN 0
           WHEN 'speaker' THEN 1
           WHEN 'listener' THEN 2
           ELSE 3
         END ASC,
         rp.joined_at ASC`,
      [room.id, room.host_user_id],
    );

    if (activeOthersRes.rows.length === 0) {
      // Room is empty — leave host_disconnected_at as-is and let emptyGraceSeconds expire it naturally.
      continue;
    }

    if (room.host_leave_policy === 'transfer') {
      let chosenSuccessor: (typeof activeOthersRes.rows)[number] | null = null;
      for (const candidate of activeOthersRes.rows) {
        if (candidate.is_event_host) {
          chosenSuccessor = candidate;
          break;
        }
        const hostConflictRes = await client.query<{ id: string }>(
          `SELECT id FROM rooms
           WHERE host_user_id = $1 AND status IN ('created', 'live') AND id <> $2
           LIMIT 1`,
          [candidate.user_id, room.id],
        );
        if (hostConflictRes.rowCount === 0) {
          chosenSuccessor = candidate;
          break;
        }
      }

      if (chosenSuccessor) {
        let nextSeat = chosenSuccessor.seat_index;
        if (nextSeat === null) {
          const seatZeroFree = await client.query<{ id: string }>(
            `SELECT id FROM room_participants
             WHERE room_id = $1 AND left_at IS NULL AND seat_index = 0`,
            [room.id],
          );
          if (seatZeroFree.rowCount === 0) nextSeat = 0;
        }

        await client.query(
          `UPDATE rooms
           SET host_user_id = $2,
               host_disconnected_at = NULL,
               enforce_single_active_room = $3,
               last_activity_at = now(),
               updated_at = now()
           WHERE id = $1`,
          [room.id, chosenSuccessor.user_id, !chosenSuccessor.is_event_host],
        );

        await client.query(
          `UPDATE room_participants
           SET role = 'host',
               seat_index = $2,
               is_muted = FALSE,
               role_updated_at = now(),
               role_updated_by = $3,
               updated_at = now()
           WHERE id = $1`,
          [chosenSuccessor.id, nextSeat, room.host_user_id],
        );

        const roomVersion = await bumpRoomVersionTx(client, room.id);

        await recordRoomEventTx(client, {
          roomId: room.id,
          actorId: room.host_user_id,
          userId: chosenSuccessor.user_id,
          eventType: 'participant.promoted',
          roomVersion,
          metadata: {
            reason: 'host_auto_transferred',
            previousHostUserId: room.host_user_id,
            newHostUserId: chosenSuccessor.user_id,
            role: 'host',
            seatIndex: nextSeat,
          },
        });

        await enqueueOutboxEventTx(client, {
          roomId: room.id,
          eventType: 'livekit.update_participant',
          targetUserId: chosenSuccessor.user_id,
          targetIdentity: chosenSuccessor.livekit_identity,
          payload: {
            livekitRoomName: room.livekit_room_name,
            identity: chosenSuccessor.livekit_identity,
            userId: chosenSuccessor.user_id,
            role: 'host',
          },
        });

        transferredRoomIds.push(room.id);
        continue;
      }
    }

    // Either policy is 'end' or no eligible candidate could assume host ownership
    const endedRes = await client.query<{ version: string | number }>(
      `UPDATE rooms
       SET status = 'ended',
           ended_at = now(),
           ended_by_user_id = $2,
           host_disconnected_at = NULL,
           cached_participant_count = 0,
           version = version + 1,
           updated_at = now()
       WHERE id = $1
       RETURNING version`,
      [room.id, room.host_user_id],
    );
    const roomVersion = Number(endedRes.rows[0]?.version ?? 1);

    await client.query(
      `UPDATE room_participants
       SET status = 'left',
           left_at = now(),
           seat_index = NULL,
           pending_expires_at = NULL,
           disconnected_at = NULL,
           reconnect_grace_expires_at = NULL,
           updated_at = now()
       WHERE room_id = $1 AND left_at IS NULL`,
      [room.id],
    );

    await client.query(
      `UPDATE room_speaker_requests
       SET status = 'cancelled', resolved_at = now()
       WHERE room_id = $1 AND status = 'pending'`,
      [room.id],
    );

    await client.query(
      `UPDATE room_invitations
       SET status = 'dismissed', responded_at = now()
       WHERE room_id = $1 AND status = 'pending'`,
      [room.id],
    );

    await recordRoomEventTx(client, {
      roomId: room.id,
      actorId: room.host_user_id,
      userId: room.host_user_id,
      eventType: 'room.ended',
      roomVersion,
      metadata: { reason: 'host_absence', policy: room.host_leave_policy },
    });

    await enqueueOutboxEventTx(client, {
      roomId: room.id,
      eventType: 'livekit.delete_room',
      payload: { livekitRoomName: room.livekit_room_name },
    });

    endedByHostLeaveRoomIds.push(room.id);
  }

  return { transferredRoomIds, endedByHostLeaveRoomIds };
}

export async function expireAbandonedRoomsTx(
  client: PoolClient,
  options: RoomLifecycleOptions = {},
): Promise<ExpirationSweepResult> {
  const createdTtl = Math.max(1, options.createdTtlSeconds ?? 900);
  const idleTtl = Math.max(1, options.idleTtlSeconds ?? 1800);
  const emptyGrace = Math.max(1, options.emptyGraceSeconds ?? 300);

  const expiredPendingCount = await expireStalePendingInRoomTx(client);
  const graceRes = await finalizeGraceExpiredParticipantsTx(client, {
    hostUserId: options.hostUserId,
  });
  const hostAbsenceResult = await reconcileHostAbsenceTx(client, options);

  const staleRes = await query<{ id: string; livekit_room_name: string }>(
    client,
    `SELECT r.id, r.livekit_room_name
     FROM rooms r
     WHERE r.status IN ('created', 'live')
       AND ($4::UUID IS NULL OR r.host_user_id = $4)
       AND (
         (
           r.status = 'created'
           AND (
             (r.expires_at IS NOT NULL AND r.expires_at <= now())
             OR r.last_activity_at <= now() - make_interval(secs => $1)
           )
         )
         OR (r.status = 'live' AND r.last_activity_at <= now() - make_interval(secs => $2))
         OR (
           r.status = 'live'
           AND r.last_activity_at <= now() - make_interval(secs => $3)
           AND NOT EXISTS (
             SELECT 1 FROM room_participants rp
             WHERE rp.room_id = r.id AND rp.left_at IS NULL AND rp.status IN ('pending', 'joined')
           )
         )
       )
     FOR UPDATE OF r SKIP LOCKED`,
    [createdTtl, idleTtl, emptyGrace, options.hostUserId ?? null],
  );

  const expiredRoomIds = staleRes.rows.map((row) => row.id);
  if (expiredRoomIds.length > 0) {
    await query(
      client,
      `UPDATE rooms
       SET status = 'expired',
           ended_at = now(),
           host_disconnected_at = NULL,
           cached_participant_count = 0,
           version = version + 1,
           updated_at = now()
       WHERE id = ANY($1::UUID[])`,
      [expiredRoomIds],
    );

    await query(
      client,
      `UPDATE room_participants
       SET status = 'left',
           left_at = now(),
           seat_index = NULL,
           pending_expires_at = NULL,
           disconnected_at = NULL,
           reconnect_grace_expires_at = NULL,
           updated_at = now()
       WHERE room_id = ANY($1::UUID[]) AND left_at IS NULL`,
      [expiredRoomIds],
    );

    await query(
      client,
      `UPDATE room_speaker_requests
       SET status = 'cancelled', resolved_at = now()
       WHERE room_id = ANY($1::UUID[]) AND status = 'pending'`,
      [expiredRoomIds],
    );

    await query(
      client,
      `UPDATE room_invitations
       SET status = 'dismissed', responded_at = now()
       WHERE room_id = ANY($1::UUID[]) AND status = 'pending'`,
      [expiredRoomIds],
    );

    for (const row of staleRes.rows) {
      await recordRoomEventTx(client, {
        roomId: row.id,
        actorId: null,
        eventType: 'room.expired',
        metadata: { reason: 'abandoned_or_idle' },
      });
      await enqueueOutboxEventTx(client, {
        roomId: row.id,
        eventType: 'livekit.delete_room',
        payload: { livekitRoomName: row.livekit_room_name },
      });
    }
  }

  return {
    expiredCount: expiredRoomIds.length,
    expiredRoomIds,
    expiredPendingCount,
    expiredGraceCount: graceRes.finalizedCount,
    ...hostAbsenceResult,
  };
}

/** Flush queued LiveKit side-effect outbox events safely using lease claiming and exponential backoff. */
export async function processPendingOutboxEvents(
  pool: Pool,
  livekitAdapter?: LiveKitAdapter,
  limit = 25,
): Promise<{ processedCount: number; failedCount: number }> {
  if (!livekitAdapter) {
    return { processedCount: 0, failedCount: 0 };
  }

  // Short-lived claim transaction ensures multiple workers never double-execute the same LiveKit RPC,
  // while strictly scoping to `livekit.%` events so gift/WS outbox rows are never hijacked.
  const claimedRows = await withTransaction(pool, async (client) => {
    const claimRes = await client.query<{
      id: string;
      event_type: string;
      payload: Record<string, unknown>;
      attempts: number;
      max_attempts: number;
    }>(
      `WITH claimed AS (
         SELECT id
         FROM room_outbox_events
         WHERE status = 'pending'
           AND event_type LIKE 'livekit.%'
           AND available_at <= now()
         ORDER BY created_at ASC
         LIMIT $1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE room_outbox_events o
       SET available_at = now() + interval '30 seconds'
       FROM claimed c
       WHERE o.id = c.id
       RETURNING o.id, o.event_type, o.payload, o.attempts, o.max_attempts`,
      [limit],
    );
    return claimRes.rows;
  });

  let processedCount = 0;
  let failedCount = 0;

  for (const row of claimedRows) {
    try {
      const roomName =
        typeof row.payload.livekitRoomName === 'string' ? row.payload.livekitRoomName : null;

      if (row.event_type === 'livekit.ensure_room' && roomName) {
        await livekitAdapter.ensureRoomCreated({
          livekitRoomName: roomName,
          maxParticipants:
            typeof row.payload.maxParticipants === 'number' ? row.payload.maxParticipants : 50,
        });
      } else if (
        row.event_type === 'livekit.update_participant' &&
        roomName &&
        typeof row.payload.identity === 'string' &&
        typeof row.payload.role === 'string'
      ) {
        await livekitAdapter.updateParticipantPermissions({
          livekitRoomName: roomName,
          identity: row.payload.identity,
          role: row.payload.role as RoomRole,
        });
      } else if (
        row.event_type === 'livekit.remove_participant' &&
        roomName &&
        typeof row.payload.identity === 'string'
      ) {
        await livekitAdapter.removeParticipant({
          livekitRoomName: roomName,
          identity: row.payload.identity,
        });
      } else if (
        row.event_type === 'livekit.mute_participant' &&
        roomName &&
        typeof row.payload.identity === 'string'
      ) {
        await livekitAdapter.muteParticipantAudio?.({
          livekitRoomName: roomName,
          identity: row.payload.identity,
          muted: row.payload.muted !== false,
        });
      } else if (row.event_type === 'livekit.delete_room' && roomName) {
        await livekitAdapter.deleteRoom({ livekitRoomName: roomName });
      }

      await pool.query(
        `UPDATE room_outbox_events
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
        `UPDATE room_outbox_events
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

/** Transactionally expire abandoned rooms, reclaim stale pending seats, and reconcile host disconnect policies. */
export async function expireAbandonedRooms(
  pool: Pool,
  options: RoomLifecycleOptions = {},
  livekitAdapter?: LiveKitAdapter,
): Promise<ExpirationSweepResult> {
  const result = await withTransaction(pool, (client) => expireAbandonedRoomsTx(client, options));
  await processPendingOutboxEvents(pool, livekitAdapter).catch(() => { });
  return result;
}

/** Create a staged ('created') or live room with configurable duplicate-active policy, idempotency, and event outbox. */
export async function createRoom(
  pool: Pool,
  hostUserId: string,
  input: {
    title: string;
    category: RoomCategory;
    language?: string | null;
    isPublic?: boolean;
    visibility?: 'PUBLIC' | 'PRIVATE';
    topicNote?: string;
    description?: string;
    hostLeavePolicy?: HostLeavePolicy;
    coverImageId?: CoverImageId | null;
    activateImmediately?: boolean;
    idempotencyKey?: string;
  },
  policyOptions: RoomCreationPolicyOptions = {},
  livekitAdapter?: LiveKitAdapter,
): Promise<RoomDetail> {
  const maxSpeakers = SESSION_MICROPHONE_SEAT_COUNT;
  const maxParticipants = SESSION_MAX_PARTICIPANTS;

  const isPublic = input.visibility ? input.visibility === 'PUBLIC' : (input.isPublic ?? true);
  if (input.isPublic !== undefined && input.visibility !== undefined) {
    if (input.isPublic !== (input.visibility === 'PUBLIC')) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'visibility and isPublic cannot contradict each other.',
      );
    }
  }

  let roomIdToLoad: string;
  let didMutate = false;

  try {
    roomIdToLoad = await withTransaction(pool, async (client) => {
      const hostRes = await client.query<{ status: string; is_event_host: boolean }>(
        `SELECT status, is_event_host FROM users WHERE id = $1 FOR UPDATE`,
        [hostUserId],
      );
      const host = hostRes.rows[0];
      if (!host) {
        throw new AppError(404, 'USER_NOT_FOUND', 'Host account not found.');
      }
      if (host.status !== 'active') {
        throw new AppError(403, 'ACCOUNT_RESTRICTED', 'Your account cannot host rooms.');
      }

      if (input.idempotencyKey) {
        const idemRes = await client.query<{ room_id: string | null }>(
          `SELECT room_id
           FROM room_idempotency_keys
           WHERE user_id = $1 AND scope = 'create_room' AND idempotency_key = $2`,
          [hostUserId, input.idempotencyKey],
        );
        if (idemRes.rows[0]?.room_id) {
          return idemRes.rows[0].room_id;
        }
      }

      await expireAbandonedRoomsTx(client, { ...policyOptions, hostUserId });

      const allowEventHostMulti =
        (policyOptions.allowEventHostMultiRoom ?? true) && host.is_event_host;
      const maxEventHostRooms = Math.max(1, policyOptions.eventHostMaxActiveRooms ?? 5);

      if (allowEventHostMulti) {
        const countRes = await client.query<{ count: number }>(
          `SELECT COUNT(*)::INT AS count
           FROM rooms
           WHERE host_user_id = $1 AND status IN ('created', 'live')`,
          [hostUserId],
        );
        if ((countRes.rows[0]?.count ?? 0) >= maxEventHostRooms) {
          throw new AppError(
            409,
            'ROOM_LIMIT_REACHED',
            `Event hosts can keep at most ${maxEventHostRooms} active rooms simultaneously.`,
          );
        }
      }

      const normalizedLanguage = input.language?.trim() || null;
      const normalizedDescription = (input.description ?? input.topicNote)?.trim() || null;
      const activateImmediately = input.activateImmediately ?? true;
      const initialStatus: RoomStatus = activateImmediately ? 'live' : 'created';
      const hostLeavePolicy: HostLeavePolicy =
        input.hostLeavePolicy ?? policyOptions.defaultHostLeavePolicy ?? 'transfer';
      const livekitRoomName = generateOpaqueLiveKitRoomName();
      const createdTtl = Math.max(30, policyOptions.createdTtlSeconds ?? 900);
      const draftExpiresAt = activateImmediately ? null : new Date(Date.now() + createdTtl * 1000);

      const roomRes = await client.query<{ id: string }>(
        `INSERT INTO rooms (
           host_user_id,
           title,
           category,
           language,
           is_public,
           topic_note,
           status,
           max_speakers,
           max_participants,
           host_leave_policy,
           livekit_room_name,
           cover_image_id,
           enforce_single_active_room,
           cached_participant_count,
           expires_at,
           activated_at
         )
         VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
           CASE WHEN $7 = 'live' THEN now() ELSE NULL END
         )
         RETURNING id`,
        [
          hostUserId,
          input.title,
          input.category,
          normalizedLanguage,
          isPublic,
          normalizedDescription,
          initialStatus,
          maxSpeakers,
          maxParticipants,
          hostLeavePolicy,
          livekitRoomName,
          input.coverImageId ?? null,
          !allowEventHostMulti,
          activateImmediately ? 1 : 0,
          draftExpiresAt,
        ],
      );
      const roomId = roomRes.rows[0]!.id;

      if (activateImmediately) {
        await client.query(
          `INSERT INTO room_participants
             (room_id, user_id, livekit_identity, role, status, seat_index, is_muted, last_seen_at)
           VALUES ($1, $2, $3, 'host', 'joined', 0, FALSE, now())`,
          [roomId, hostUserId, generateOpaqueParticipantIdentity()],
        );
      }

      await recordRoomEventTx(client, {
        roomId,
        actorId: hostUserId,
        userId: hostUserId,
        eventType: 'room.created',
        roomVersion: 1,
        metadata: {
          status: initialStatus,
          visibility: isPublic ? 'PUBLIC' : 'PRIVATE',
          maxParticipants,
          hostLeavePolicy,
        },
      });

      if (activateImmediately) {
        await recordRoomEventTx(client, {
          roomId,
          actorId: hostUserId,
          userId: hostUserId,
          eventType: 'room.started',
          roomVersion: 1,
          metadata: { immediate: true },
        });
        await enqueueOutboxEventTx(client, {
          roomId,
          eventType: 'livekit.ensure_room',
          payload: { livekitRoomName, maxParticipants },
        });
      }

      if (input.idempotencyKey) {
        await client.query(
          `INSERT INTO room_idempotency_keys (user_id, scope, idempotency_key, room_id, response_payload)
           VALUES ($1, 'create_room', $2, $3, $4::jsonb)
           ON CONFLICT (user_id, scope, idempotency_key) DO NOTHING`,
          [hostUserId, input.idempotencyKey, roomId, JSON.stringify({ roomId })],
        );
      }

      didMutate = true;
      return roomId;
    });
  } catch (error) {
    mapPgError(error, {
      uq_rooms_one_active_per_host: {
        code: 'ROOM_ALREADY_ACTIVE',
        message: 'You are already hosting an active room.',
      },
    });
  }

  if (didMutate) {
    await processPendingOutboxEvents(pool, livekitAdapter).catch(() => { });
  }

  const detail = await getRoomDetail(pool, roomIdToLoad, hostUserId);
  if (!detail) throw new AppError(500, 'ROOM_CREATE_FAILED', 'Unable to load created room.');
  return detail;
}

/** Activate a 'created' room as its host idempotently, placing the host on stage seat 0 and opening joins. */
export async function activateRoom(
  pool: Pool,
  roomId: string,
  hostUserId: string,
  livekitAdapter?: LiveKitAdapter,
): Promise<RoomDetail> {
  try {
    await withTransaction(pool, async (client) => {
      const roomCheck = await client.query<{
        id: string;
        status: RoomStatus;
        host_user_id: string;
        livekit_room_name: string;
        max_participants: number;
      }>(
        `SELECT id, status, host_user_id, livekit_room_name, max_participants
         FROM rooms WHERE id = $1 FOR UPDATE`,
        [roomId],
      );

      const room = roomCheck.rows[0];
      if (!room) {
        throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
      }
      if (room.host_user_id !== hostUserId) {
        throw new AppError(403, 'FORBIDDEN', 'Only the room host can activate this room.');
      }
      if (room.status === 'ended' || room.status === 'expired') {
        throw new AppError(
          409,
          'INVALID_ROOM_STATE',
          `Cannot activate a room that has already ${room.status}.`,
        );
      }

      const wasCreated = room.status === 'created';
      if (wasCreated) {
        await client.query(
          `UPDATE rooms
           SET status = 'live',
               activated_at = now(),
               started_at = now(),
               expires_at = NULL,
               host_disconnected_at = NULL,
               last_activity_at = now(),
               updated_at = now()
           WHERE id = $1`,
          [roomId],
        );
      } else {
        await client.query(
          `UPDATE rooms
           SET host_disconnected_at = NULL, last_activity_at = now(), updated_at = now()
           WHERE id = $1`,
          [roomId],
        );
      }

      const hostActiveRes = await client.query<{ id: string }>(
        `SELECT id FROM room_participants
         WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL AND status IN ('pending', 'joined')`,
        [roomId, hostUserId],
      );
      if (hostActiveRes.rowCount === 0) {
        const seatZeroRes = await client.query<{ id: string }>(
          `SELECT id FROM room_participants
           WHERE room_id = $1 AND left_at IS NULL AND status IN ('pending', 'joined') AND seat_index = 0`,
          [roomId],
        );
        const seatIndex = seatZeroRes.rowCount === 0 ? 0 : null;
        await client.query(
          `INSERT INTO room_participants
             (room_id, user_id, livekit_identity, role, status, seat_index, is_muted, last_seen_at)
           VALUES ($1, $2, $3, 'host', 'joined', $4, FALSE, now())`,
          [roomId, hostUserId, generateOpaqueParticipantIdentity(), seatIndex],
        );
      }

      await syncCachedParticipantCountTx(client, roomId);
      const roomVersion = await bumpRoomVersionTx(client, roomId);

      if (wasCreated) {
        await recordRoomEventTx(client, {
          roomId,
          actorId: hostUserId,
          userId: hostUserId,
          eventType: 'room.started',
          roomVersion,
          metadata: { immediate: false },
        });
        await enqueueOutboxEventTx(client, {
          roomId,
          eventType: 'livekit.ensure_room',
          payload: { livekitRoomName: room.livekit_room_name, maxParticipants: room.max_participants },
        });
      }
    });

    await processPendingOutboxEvents(pool, livekitAdapter).catch(() => { });
    const detail = await getRoomDetail(pool, roomId, hostUserId);
    if (!detail) throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
    return detail;
  } catch (error) {
    mapPgError(error);
  }
}

/** Join a live room transactionally with row-locked atomic slot reservation (`PENDING` -> LiveKit webhook `JOINED`), private invitation verification, ban/block checks, and idempotency. */
export async function joinRoom(
  pool: Pool,
  roomId: string,
  userId: string,
  options: {
    invitationToken?: string;
    idempotencyKey?: string;
    pendingJoinTtlSeconds?: number;
    livekitAdapter?: LiveKitAdapter;
  } = {},
): Promise<RoomDetail> {
  const pendingTtl = Math.max(5, options.pendingJoinTtlSeconds ?? 30);

  try {
    await withTransaction(pool, async (client) => {
      const roomCheck = await client.query<{
        id: string;
        status: RoomStatus;
        host_user_id: string;
        is_public: boolean;
        max_participants: number;
        livekit_room_name: string;
      }>(
        `SELECT id, status, host_user_id, is_public, max_participants, livekit_room_name
         FROM rooms
         WHERE id = $1
         FOR UPDATE`,
        [roomId],
      );

      const room = roomCheck.rows[0];
      if (!room) throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');

      await expireStalePendingInRoomTx(client, roomId);

      if (room.status === 'created') {
        throw new AppError(409, 'ROOM_NOT_ACTIVE', 'This room has not started yet.');
      }
      if (room.status === 'ended') {
        throw new AppError(410, 'ROOM_ENDED', 'This room has ended.');
      }
      if (room.status === 'expired') {
        throw new AppError(410, 'ROOM_EXPIRED', 'This room expired due to inactivity.');
      }

      const actorRes = await client.query<{ status: string }>(
        `SELECT status FROM users WHERE id = $1`,
        [userId],
      );
      if (!actorRes.rows[0] || actorRes.rows[0].status !== 'active') {
        throw new AppError(403, 'ACCOUNT_RESTRICTED', 'Your account cannot join rooms.');
      }

      if (await hasBlockedRelationship(client, userId, room.host_user_id)) {
        throw new AppError(403, 'ROOM_BLOCKED', 'You cannot join this room.');
      }
      if (await isUserBannedFromRoom(client, roomId, userId)) {
        throw new AppError(403, 'ROOM_BANNED', 'You have been removed from this room.');
      }

      if (options.idempotencyKey) {
        const idemRes = await client.query<{ room_id: string | null }>(
          `SELECT room_id FROM room_idempotency_keys
           WHERE user_id = $1 AND scope = 'join_room' AND idempotency_key = $2`,
          [userId, options.idempotencyKey],
        );
        if (idemRes.rows[0]?.room_id === roomId) {
          const existingMemberRes = await client.query<{ id: string }>(
            `SELECT id FROM room_participants
             WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL AND status IN ('pending', 'joined')`,
            [roomId, userId],
          );
          if ((existingMemberRes.rowCount ?? 0) > 0) {
            return;
          }
        }
      }

      const activeRes = await client.query<{ id: string; status: 'pending' | 'joined' }>(
        `SELECT id, status FROM room_participants
         WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL AND status IN ('pending', 'joined')`,
        [roomId, userId],
      );

      const isHost = room.host_user_id === userId;

      if ((activeRes.rowCount ?? 0) > 0) {
        const activeMember = activeRes.rows[0]!;
        if (activeMember.status === 'pending') {
          await client.query(
            `UPDATE room_participants
             SET pending_expires_at = now() + make_interval(secs => $2),
                 disconnected_at = NULL,
                 reconnect_grace_expires_at = NULL,
                 last_seen_at = now(),
                 updated_at = now()
             WHERE id = $1`,
            [activeMember.id, pendingTtl],
          );
        } else {
          await client.query(
            `UPDATE room_participants
             SET disconnected_at = NULL,
                 reconnect_grace_expires_at = NULL,
                 last_seen_at = now(),
                 updated_at = now()
             WHERE id = $1`,
            [activeMember.id],
          );
        }
        if (isHost) {
          await client.query(`UPDATE rooms SET host_disconnected_at = NULL WHERE id = $1`, [roomId]);
        }
        await client.query(
          `UPDATE rooms SET last_activity_at = now(), updated_at = now() WHERE id = $1`,
          [roomId],
        );
        return;
      }

      let validLinkToRedeemId: string | null = null;
      let linkAlreadyRedeemed = false;

      if (!room.is_public && !isHost) {
        const directInviteCheck = await client.query<{ id: string }>(
          `SELECT id
           FROM room_invitations
           WHERE room_id = $1
             AND invitee_user_id = $2
             AND status IN ('pending', 'accepted')
           LIMIT 1`,
          [roomId, userId],
        );

        const priorLinkRedemption = await client.query<{ id: string }>(
          `SELECT rir.invitation_link_id AS id
           FROM room_invite_link_redemptions rir
           JOIN room_invite_links ril ON ril.id = rir.invitation_link_id
           WHERE rir.room_id = $1
             AND rir.user_id = $2
             AND ril.revoked_at IS NULL
             AND ril.expires_at > now()
           LIMIT 1`,
          [roomId, userId],
        );

        const hasPriorGrant =
          (directInviteCheck.rowCount ?? 0) > 0 || (priorLinkRedemption.rowCount ?? 0) > 0;

        if (options.invitationToken) {
          const validatedLink = await validateInviteLinkForUserTx(client, {
            tokenHash: sha256Hex(options.invitationToken),
            viewerUserId: userId,
            expectedRoomId: roomId,
            lockLinkRow: true,
          });
          validLinkToRedeemId = validatedLink.id;
          linkAlreadyRedeemed = validatedLink.already_redeemed;
        } else if (!hasPriorGrant) {
          throw new AppError(
            403,
            'PRIVATE_ROOM_FORBIDDEN',
            'This room is private. A valid invitation from the host is required.',
          );
        }
      }

      const countRes = await client.query<{ count: number }>(
        `SELECT COUNT(*)::INT AS count
         FROM room_participants
         WHERE room_id = $1 AND left_at IS NULL AND status IN ('pending', 'joined')`,
        [roomId],
      );
      const currentCount = countRes.rows[0]?.count ?? 0;
      if (currentCount >= room.max_participants) {
        throw new AppError(
          409,
          'ROOM_FULL',
          'This room has reached maximum participant capacity.',
        );
      }

      if (validLinkToRedeemId && !linkAlreadyRedeemed) {
        const redeemUpdate = await client.query<{ id: string }>(
          `UPDATE room_invite_links
           SET used_count = used_count + 1
           WHERE id = $1
             AND revoked_at IS NULL
             AND expires_at > now()
             AND used_count < max_uses
           RETURNING id`,
          [validLinkToRedeemId],
        );
        if (redeemUpdate.rowCount === 0) {
          throw new AppError(
            410,
            'INVITATION_EXHAUSTED',
            'This room invitation link can no longer be used.',
          );
        }
        await client.query(
          `INSERT INTO room_invite_link_redemptions (invitation_link_id, user_id, room_id)
           VALUES ($1, $2, $3)
           ON CONFLICT (invitation_link_id, user_id) DO NOTHING`,
          [validLinkToRedeemId, userId, roomId],
        );
      }

      let seatIndex: number | null = null;
      if (isHost) {
        const seatZeroRes = await client.query<{ id: string }>(
          `SELECT id FROM room_participants
           WHERE room_id = $1 AND left_at IS NULL AND status IN ('pending', 'joined') AND seat_index = 0`,
          [roomId],
        );
        seatIndex = seatZeroRes.rowCount === 0 ? 0 : null;
      }

      const role: RoomRole = isHost ? 'host' : 'listener';
      const pendingExpiresAt = new Date(Date.now() + pendingTtl * 1000);
      const livekitIdentity = generateOpaqueParticipantIdentity();

      await client.query(
        `INSERT INTO room_participants
           (room_id, user_id, livekit_identity, role, status, pending_expires_at, seat_index, is_muted, last_seen_at)
         VALUES ($1, $2, $3, $4, 'pending', $5, $6, $7, now())`,
        [roomId, userId, livekitIdentity, role, pendingExpiresAt, seatIndex, !isHost],
      );

      await client.query(
        `UPDATE room_invitations
         SET status = 'accepted', responded_at = now()
         WHERE room_id = $1 AND invitee_user_id = $2 AND status = 'pending'`,
        [roomId, userId],
      );

      if (isHost) {
        await client.query(`UPDATE rooms SET host_disconnected_at = NULL WHERE id = $1`, [roomId]);
      }

      await syncCachedParticipantCountTx(client, roomId);
      const roomVersion = await bumpRoomVersionTx(client, roomId);

      await recordRoomEventTx(client, {
        roomId,
        actorId: userId,
        userId,
        eventType: 'participant.joined',
        roomVersion,
        metadata: { role, seatIndex, initialStatus: 'pending' },
      });
      await enqueueOutboxEventTx(client, {
        roomId,
        eventType: 'livekit.ensure_room',
        targetUserId: userId,
        targetIdentity: livekitIdentity,
        payload: { livekitRoomName: room.livekit_room_name, maxParticipants: room.max_participants },
      });

      if (options.idempotencyKey) {
        await client.query(
          `INSERT INTO room_idempotency_keys (user_id, scope, idempotency_key, room_id, response_payload)
           VALUES ($1, 'join_room', $2, $3, $4::jsonb)
           ON CONFLICT (user_id, scope, idempotency_key) DO UPDATE SET room_id = EXCLUDED.room_id`,
          [userId, options.idempotencyKey, roomId, JSON.stringify({ roomId, role })],
        );
      }
    });

    await processPendingOutboxEvents(pool, options.livekitAdapter).catch(() => { });
    const detail = await getRoomDetail(pool, roomId, userId);
    if (!detail) throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
    return detail;
  } catch (error) {
    mapPgError(error);
  }
}

/** Issue a fresh short-lived LiveKit token strictly for an already admitted participant. */
export async function authorizeLiveKitTokenForMember(
  db: SqlExecutor,
  roomId: string,
  userId: string,
): Promise<{
  livekitRoomName: string;
  participantIdentity: string;
  username: string;
  role: RoomRole;
  spaceId: string | null;
  sessionId: string | null;
  spaceRole: SpaceRole | null;
  managementRole: SessionManagementRole;
  stagePosition: SessionStagePosition;
}> {
  const member = await requireActiveRoomMembership(db, roomId, userId, {
    allowedRoomStatuses: ['live'],
    requireMember: true,
    notMemberMessage: 'Join the room before requesting an audio token.',
  });
  const linkedRes = await query<{
    space_id: string | null;
    session_id: string | null;
    space_role: SpaceRole | null;
    management_role: SessionManagementRole | null;
    stage_position: SessionStagePosition | null;
  }>(
    db,
    `SELECT s.id AS space_id,
            vs.id AS session_id,
            sm.role AS space_role,
            sp.management_role,
            sp.stage_position
     FROM spaces s
     LEFT JOIN space_members sm
       ON sm.space_id = s.id
      AND sm.user_id = $2
      AND sm.status = 'ACTIVE'
     LEFT JOIN voice_sessions vs
       ON vs.space_id = s.id
      AND vs.status IN ('CREATED', 'OPEN', 'LIVE', 'EMPTY', 'SUSPENDED')
     LEFT JOIN session_participants sp
       ON sp.session_id = vs.id
      AND sp.user_id = $2
      AND sp.left_at IS NULL
      AND sp.status IN ('PENDING', 'JOINED', 'DISCONNECTED')
     WHERE s.legacy_room_id = $1
     ORDER BY vs.created_at DESC NULLS LAST
     LIMIT 1`,
    [roomId, userId],
  );
  const linked = linkedRes.rows[0];
  const spaceId = linked?.space_id ?? null;
  const sessionId = linked?.session_id ?? null;
  const spaceRole = linked?.space_role ?? null;
  const managementRole: SessionManagementRole =
    linked?.management_role ??
    (member.role === 'host'
      ? 'HOST'
      : member.role === 'moderator'
        ? 'MODERATOR'
        : 'MEMBER');
  const stagePosition: SessionStagePosition =
    linked?.stage_position ?? (member.role === 'listener' ? 'LISTENER' : 'SPEAKER');

  return {
    livekitRoomName: member.livekitRoomName,
    participantIdentity: member.livekitIdentity!,
    username: member.username,
    role: member.role!,
    spaceId,
    sessionId,
    spaceRole,
    managementRole,
    stagePosition,
  };
}

/**
 * Reconnects an active or grace-period participant cleanly, restoring presence timestamps,
 * validating/preserving speaker seat assignment, and bumping room version without re-consuming capacity.
 */
export async function reconnectRoomMembership(
  pool: Pool,
  roomId: string,
  userId: string,
  livekitAdapter?: LiveKitAdapter,
): Promise<{ room: RoomDetail; roomVersion: number; role: RoomRole; seatIndex: number | null }> {
  let resultMeta: { roomVersion: number; role: RoomRole; seatIndex: number | null };

  try {
    resultMeta = await withTransaction(pool, async (client) => {
      await client.query(`SELECT id FROM rooms WHERE id = $1 FOR UPDATE`, [roomId]);
      await finalizeGraceExpiredParticipantsTx(client, { roomId, userId });

      const membership = await requireActiveRoomMembership(client, roomId, userId, {
        allowedRoomStatuses: ['live'],
        requireMember: true,
        notMemberMessage: 'Your room membership has ended. Join the room again.',
      });

      const currentRole = membership.role!;
      let validSeatIndex = currentRole === 'listener' ? null : membership.seatIndex;
      if (validSeatIndex !== null && (validSeatIndex < 0 || validSeatIndex >= membership.maxSpeakers)) {
        validSeatIndex = null;
      }

      await client.query(
        `UPDATE room_participants
         SET status = 'joined',
             pending_expires_at = NULL,
             disconnected_at = NULL,
             reconnect_grace_expires_at = NULL,
             seat_index = $2,
             last_seen_at = now(),
             updated_at = now()
         WHERE id = $1`,
        [membership.participantId, validSeatIndex],
      );

      if (membership.hostUserId === userId) {
        await client.query(`UPDATE rooms SET host_disconnected_at = NULL WHERE id = $1`, [roomId]);
      }

      const roomVersion = await bumpRoomVersionTx(client, roomId);
      await recordRoomEventTx(client, {
        roomId,
        actorId: userId,
        userId,
        eventType: 'participant.reconnected',
        roomVersion,
        metadata: {
          role: currentRole,
          seatIndex: validSeatIndex,
          wasDisconnected: Boolean(membership.disconnectedAt),
        },
      });

      await enqueueOutboxEventTx(client, {
        roomId,
        eventType: 'livekit.ensure_room',
        targetUserId: userId,
        targetIdentity: membership.livekitIdentity,
        payload: {
          livekitRoomName: membership.livekitRoomName,
          maxParticipants: membership.maxParticipants,
        },
      });

      return { roomVersion, role: currentRole, seatIndex: validSeatIndex };
    });
  } catch (error) {
    mapPgError(error);
  }

  await processPendingOutboxEvents(pool, livekitAdapter).catch(() => { });
  const detail = await getRoomDetail(pool, roomId, userId);
  if (!detail) throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
  return {
    room: detail,
    ...resultMeta,
  };
}

/** Disconnect participant or release failed handshake reservation without automatically ending the room. */
export async function leaveRoom(
  pool: Pool,
  roomId: string,
  userId: string,
): Promise<{ left: boolean; remainingParticipants: number }> {
  return withTransaction(pool, async (client) => {
    const roomCheck = await client.query<{
      id: string;
      status: RoomStatus;
      host_user_id: string;
    }>(`SELECT id, status, host_user_id FROM rooms WHERE id = $1 FOR UPDATE`, [roomId]);
    const room = roomCheck.rows[0];
    if (!room) {
      throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
    }

    const leaveRes = await client.query<{
      id: string;
      status: 'pending' | 'joined';
      livekit_identity: string;
    }>(
      `UPDATE room_participants
       SET status = 'left',
           left_at = now(),
           seat_index = NULL,
           pending_expires_at = NULL,
           disconnected_at = NULL,
           reconnect_grace_expires_at = NULL,
           updated_at = now()
       WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL
       RETURNING id, status, livekit_identity`,
      [roomId, userId],
    );

    await client.query(
      `UPDATE room_speaker_requests
       SET status = 'cancelled', resolved_at = now()
       WHERE room_id = $1 AND user_id = $2 AND status = 'pending'`,
      [roomId, userId],
    );

    if (room.status === 'created' || room.status === 'live') {
      if (room.host_user_id === userId && room.status === 'live') {
        await client.query(
          `UPDATE rooms
           SET host_disconnected_at = COALESCE(host_disconnected_at, now()),
               last_activity_at = now(),
               updated_at = now()
           WHERE id = $1`,
          [roomId],
        );
      } else {
        await client.query(
          `UPDATE rooms SET last_activity_at = now(), updated_at = now() WHERE id = $1`,
          [roomId],
        );
      }
    }

    const remainingParticipants = await syncCachedParticipantCountTx(client, roomId);
    const leftRow = leaveRes.rows[0];

    if (leftRow) {
      const roomVersion = await bumpRoomVersionTx(client, roomId);
      await recordRoomEventTx(client, {
        roomId,
        actorId: userId,
        userId,
        eventType:
          leftRow.status === 'pending'
            ? 'participant.reservation_released'
            : 'participant.left',
        roomVersion,
        metadata: {
          remainingParticipants,
          isHost: room.host_user_id === userId,
          reason: 'explicit_leave',
        },
      });
    }

    return {
      left: Boolean(leftRow),
      remainingParticipants,
    };
  });
}

/** End an active ('created' or 'live') room strictly by its host and clean up memberships, invites, and LiveKit room. */
export async function closeRoomByHost(
  pool: Pool,
  roomId: string,
  userId: string,
  livekitAdapter?: LiveKitAdapter,
): Promise<RoomDetail> {
  await withTransaction(pool, async (client) => {
    const roomCheck = await client.query<{
      id: string;
      status: RoomStatus;
      host_user_id: string;
      livekit_room_name: string;
    }>(
      `SELECT id, status, host_user_id, livekit_room_name
       FROM rooms WHERE id = $1 FOR UPDATE`,
      [roomId],
    );

    const room = roomCheck.rows[0];
    if (!room) {
      throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
    }
    assertCanEndRoom(room.host_user_id === userId);
    if (room.status === 'ended' || room.status === 'expired') {
      throw new AppError(409, 'ROOM_ALREADY_ENDED', 'This room has already ended.');
    }

    const closeRes = await client.query<{ version: string | number }>(
      `UPDATE rooms
       SET status = 'ended',
           ended_at = now(),
           ended_by_user_id = $2,
           host_disconnected_at = NULL,
           cached_participant_count = 0,
           version = version + 1,
           last_activity_at = now(),
           updated_at = now()
       WHERE id = $1
       RETURNING version`,
      [roomId, userId],
    );
    const roomVersion = Number(closeRes.rows[0]?.version ?? 1);

    await client.query(
      `UPDATE room_participants
       SET status = 'left',
           left_at = now(),
           seat_index = NULL,
           pending_expires_at = NULL,
           disconnected_at = NULL,
           reconnect_grace_expires_at = NULL,
           updated_at = now()
       WHERE room_id = $1 AND left_at IS NULL`,
      [roomId],
    );
    await client.query(
      `UPDATE room_speaker_requests
       SET status = 'cancelled', resolved_at = now()
       WHERE room_id = $1 AND status = 'pending'`,
      [roomId],
    );
    await client.query(
      `UPDATE room_invitations
       SET status = 'dismissed', responded_at = now()
       WHERE room_id = $1 AND status = 'pending'`,
      [roomId],
    );

    await recordRoomEventTx(client, {
      roomId,
      actorId: userId,
      userId,
      eventType: 'room.ended',
      roomVersion,
      metadata: { endedBy: 'host' },
    });
    await enqueueOutboxEventTx(client, {
      roomId,
      eventType: 'livekit.delete_room',
      payload: { livekitRoomName: room.livekit_room_name },
    });
  });

  await processPendingOutboxEvents(pool, livekitAdapter).catch(() => { });
  const detail = await getRoomDetail(pool, roomId, userId);
  if (!detail) throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
  return detail;
}

/** Explicitly transfer host ownership from the current host to another active participant. */
export async function transferHostOwnership(
  pool: Pool,
  input: {
    roomId: string;
    currentHostUserId: string;
    targetUserId: string;
    allowEventHostMultiRoom?: boolean;
    eventHostMaxActiveRooms?: number;
  },
  livekitAdapter?: LiveKitAdapter,
): Promise<RoomDetail> {
  if (input.currentHostUserId === input.targetUserId) {
    throw new AppError(400, 'INVALID_ACTION', 'You are already the host of this room.');
  }

  try {
    await withTransaction(pool, async (client) => {
      const roomRes = await client.query<{
        id: string;
        status: RoomStatus;
        host_user_id: string;
        max_speakers: number;
        livekit_room_name: string;
      }>(
        `SELECT id, status, host_user_id, max_speakers, livekit_room_name
         FROM rooms WHERE id = $1 FOR UPDATE`,
        [input.roomId],
      );
      const room = roomRes.rows[0];
      if (!room) throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
      assertCanTransferHost(room.host_user_id === input.currentHostUserId);
      if (room.status !== 'live') {
        throw new AppError(409, 'INVALID_ROOM_STATE', 'Host transfer requires a live active room.');
      }

      const targetUserRes = await client.query<{ status: string; is_event_host: boolean }>(
        `SELECT status, is_event_host FROM users WHERE id = $1 FOR UPDATE`,
        [input.targetUserId],
      );
      const targetUser = targetUserRes.rows[0];
      if (!targetUser || targetUser.status !== 'active') {
        throw new AppError(404, 'USER_NOT_FOUND', 'Target user not found.');
      }
      if (await isUserBannedFromRoom(client, input.roomId, input.targetUserId)) {
        throw new AppError(403, 'ROOM_BANNED', 'Cannot transfer host to a banned user.');
      }

      const targetPartRes = await client.query<{
        id: string;
        seat_index: number | null;
        livekit_identity: string;
      }>(
        `SELECT id, seat_index, livekit_identity
         FROM room_participants
         WHERE room_id = $1
           AND user_id = $2
           AND left_at IS NULL
           AND status IN ('pending', 'joined')`,
        [input.roomId, input.targetUserId],
      );
      const targetPart = targetPartRes.rows[0];
      if (!targetPart) {
        throw new AppError(
          409,
          'PARTICIPANT_NOT_IN_ROOM',
          'Target user must be active in the room to receive host ownership.',
        );
      }

      const allowMulti =
        (input.allowEventHostMultiRoom ?? true) && targetUser.is_event_host;
      if (allowMulti) {
        const activeHosted = await client.query<{ count: number }>(
          `SELECT COUNT(*)::INT AS count
           FROM rooms WHERE host_user_id = $1 AND status IN ('created', 'live') AND id <> $2`,
          [input.targetUserId, input.roomId],
        );
        if ((activeHosted.rows[0]?.count ?? 0) >= (input.eventHostMaxActiveRooms ?? 5)) {
          throw new AppError(
            409,
            'HOST_TRANSFER_CONFLICT',
            'Target user has reached their maximum active room limit.',
          );
        }
      }

      await client.query(
        `UPDATE rooms
         SET host_user_id = $2,
             enforce_single_active_room = $3,
             host_disconnected_at = NULL,
             last_activity_at = now(),
             updated_at = now()
         WHERE id = $1`,
        [input.roomId, input.targetUserId, !allowMulti],
      );

      // Move current host to moderator (keeping stage seat if any) and promote new host
      const currentHostUpdateRes = await client.query<{ livekit_identity: string }>(
        `UPDATE room_participants
         SET role = 'moderator',
             role_updated_at = now(),
             role_updated_by = $3,
             updated_at = now()
         WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL
         RETURNING livekit_identity`,
        [input.roomId, input.currentHostUserId, input.currentHostUserId],
      );
      const currentHostIdentity = currentHostUpdateRes.rows[0]?.livekit_identity;

      let targetSeat = targetPart.seat_index;
      if (targetSeat === null) {
        const occupiedRes = await client.query<{ seat_index: number }>(
          `SELECT seat_index FROM room_participants
           WHERE room_id = $1 AND left_at IS NULL AND status IN ('pending', 'joined') AND seat_index IS NOT NULL`,
          [input.roomId],
        );
        const used = new Set(occupiedRes.rows.map((r) => r.seat_index));
        for (let i = 0; i < room.max_speakers; i += 1) {
          if (!used.has(i)) {
            targetSeat = i;
            break;
          }
        }
      }

      await client.query(
        `UPDATE room_participants
         SET role = 'host',
             seat_index = $2,
             role_updated_at = now(),
             role_updated_by = $3,
             updated_at = now()
         WHERE id = $1`,
        [targetPart.id, targetSeat, input.currentHostUserId],
      );

      const roomVersion = await bumpRoomVersionTx(client, input.roomId);

      await recordRoomEventTx(client, {
        roomId: input.roomId,
        actorId: input.currentHostUserId,
        userId: input.targetUserId,
        eventType: 'participant.promoted',
        roomVersion,
        metadata: {
          reason: 'host_transferred',
          previousHostUserId: input.currentHostUserId,
          newHostUserId: input.targetUserId,
          role: 'host',
          seatIndex: targetSeat,
        },
      });

      await enqueueOutboxEventTx(client, {
        roomId: input.roomId,
        eventType: 'livekit.update_participant',
        targetUserId: input.targetUserId,
        targetIdentity: targetPart.livekit_identity,
        payload: {
          livekitRoomName: room.livekit_room_name,
          identity: targetPart.livekit_identity,
          userId: input.targetUserId,
          role: 'host',
        },
      });
      if (currentHostIdentity) {
        await enqueueOutboxEventTx(client, {
          roomId: input.roomId,
          eventType: 'livekit.update_participant',
          targetUserId: input.currentHostUserId,
          targetIdentity: currentHostIdentity,
          payload: {
            livekitRoomName: room.livekit_room_name,
            identity: currentHostIdentity,
            userId: input.currentHostUserId,
            role: 'moderator',
          },
        });
      }
    });

    await processPendingOutboxEvents(pool, livekitAdapter).catch(() => { });
    const detail = await getRoomDetail(pool, input.roomId, input.currentHostUserId);
    if (!detail) throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
    return detail;
  } catch (error) {
    mapPgError(error, {
      uq_rooms_one_active_per_host: {
        code: 'HOST_TRANSFER_CONFLICT',
        message: 'Target user is already hosting another active room.',
      },
    });
  }
}

export interface ProcessWebhookOptions {
  reconnectGraceSeconds?: number;
  hasOtherActiveConnection?: (roomId: string, userId: string) => Promise<boolean>;
}

/** Verify and process incoming LiveKit webhook events idempotently with out-of-order and grace-period guards. */
export async function processLiveKitWebhookEvent(
  pool: Pool,
  event: LiveKitWebhookEvent,
  livekitAdapter?: LiveKitAdapter,
  options: ProcessWebhookOptions = {},
): Promise<{
  duplicate: boolean;
  applied: boolean;
  reason?: string;
  roomId?: string;
  sessionId?: string;
  spaceId?: string;
  userId?: string;
  roomVersion?: number;
}> {
  const graceSeconds = Math.max(5, options.reconnectGraceSeconds ?? 60);
  const outcome = await withTransaction(pool, async (client) => {
    const dedupRes = await client.query<{ event_id: string }>(
      `INSERT INTO livekit_webhook_events (event_id, event_type, room_name, event_created_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (event_id) DO NOTHING
       RETURNING event_id`,
      [event.id, event.event, event.roomName, event.createdAt],
    );
    if (dedupRes.rowCount === 0) {
      return { duplicate: true, applied: false, reason: 'duplicate_event' };
    }

    if (!event.roomName) {
      return { duplicate: false, applied: false, reason: 'missing_room_name' };
    }

    const roomRes = await client.query<{
      id: string;
      status: RoomStatus;
      host_user_id: string;
      livekit_room_name: string;
    }>(
      `SELECT id, status, host_user_id, livekit_room_name
       FROM rooms
       WHERE livekit_room_name = $1
       FOR UPDATE`,
      [event.roomName],
    );
    const room = roomRes.rows[0];
    if (!room) {
      const sessionOutcome = await processVoiceSessionWebhookEventTx(client, event, graceSeconds);
      if (sessionOutcome) {
        return {
          ...sessionOutcome,
          roomVersion: sessionOutcome.sessionVersion,
        };
      }
      return { duplicate: false, applied: false, reason: 'unknown_room' };
    }

    if (event.event === 'room_started') {
      if (room.status === 'ended' || room.status === 'expired') {
        await enqueueOutboxEventTx(client, {
          roomId: room.id,
          eventType: 'livekit.delete_room',
          payload: { livekitRoomName: room.livekit_room_name },
        });
        return { duplicate: false, applied: false, reason: 'room_inactive' };
      }

      const resStart = await client.query<{ version: string | number }>(
        `UPDATE rooms
         SET status = CASE WHEN status = 'created' THEN 'live' ELSE status END,
             activated_at = COALESCE(activated_at, $2),
             expires_at = NULL,
             last_activity_at = GREATEST(last_activity_at, $2),
             version = CASE WHEN status = 'created' THEN version + 1 ELSE version END,
             updated_at = now()
         WHERE id = $1
         RETURNING version`,
        [room.id, event.createdAt],
      );
      const roomVersion = Number(resStart.rows[0]?.version ?? 1);
      await recordRoomEventTx(client, {
        roomId: room.id,
        actorId: null,
        eventType: 'room.started',
        roomVersion,
        metadata: { eventId: event.id, viaWebhook: true },
      });
      return { duplicate: false, applied: true, roomId: room.id, roomVersion };
    }

    const UUID_IDENTITY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (event.event === 'participant_joined' && event.participantIdentity) {
      if (room.status === 'ended' || room.status === 'expired') {
        await enqueueOutboxEventTx(client, {
          roomId: room.id,
          eventType: 'livekit.delete_room',
          payload: { livekitRoomName: room.livekit_room_name },
        });
        return { duplicate: false, applied: false, reason: 'room_inactive' };
      }

      const isUuidFallback = UUID_IDENTITY_RE.test(event.participantIdentity);
      const partRes = await client.query<{
        id: string;
        user_id: string;
        status: string;
        left_at: Date | null;
        disconnected_at: Date | null;
        updated_at: Date;
        last_seen_at: Date | null;
      }>(
        `SELECT id, user_id, status, left_at, disconnected_at, updated_at, last_seen_at
         FROM room_participants
         WHERE room_id = $1
           AND (livekit_identity = $2 OR ($3::BOOLEAN AND user_id::TEXT = $2))
         ORDER BY created_at DESC
         LIMIT 1`,
        [room.id, event.participantIdentity, isUuidFallback],
      );
      const latestPart = partRes.rows[0];
      const userIdToCheck = latestPart?.user_id ?? (isUuidFallback ? event.participantIdentity : null);

      if (userIdToCheck && (await isUserBannedFromRoom(client, room.id, userIdToCheck))) {
        await enqueueOutboxEventTx(client, {
          roomId: room.id,
          eventType: 'livekit.remove_participant',
          targetUserId: userIdToCheck,
          targetIdentity: event.participantIdentity,
          payload: {
            livekitRoomName: room.livekit_room_name,
            identity: event.participantIdentity,
          },
        });
        return { duplicate: false, applied: false, reason: 'participant_banned' };
      }

      // Ignore stale join events older than a newer local leave/removal, or unauthorized non-members
      if (
        !latestPart ||
        latestPart.left_at !== null ||
        latestPart.updated_at.getTime() > event.createdAt.getTime()
      ) {
        if (!latestPart || latestPart.left_at !== null) {
          await enqueueOutboxEventTx(client, {
            roomId: room.id,
            eventType: 'livekit.remove_participant',
            targetUserId: userIdToCheck,
            targetIdentity: event.participantIdentity,
            payload: {
              livekitRoomName: room.livekit_room_name,
              identity: event.participantIdentity,
            },
          });
        }
        return { duplicate: false, applied: false, reason: 'stale_or_unauthorized_join' };
      }

      const wasDisconnected = Boolean(latestPart.disconnected_at);

      await client.query(
        `UPDATE room_participants
         SET status = 'joined',
             pending_expires_at = NULL,
             disconnected_at = NULL,
             reconnect_grace_expires_at = NULL,
             last_seen_at = GREATEST(COALESCE(last_seen_at, $2), $2),
             updated_at = GREATEST(updated_at, $2)
         WHERE id = $1`,
        [latestPart.id, event.createdAt],
      );

      if (latestPart.user_id === room.host_user_id) {
        await client.query(
          `UPDATE rooms
           SET status = CASE WHEN status = 'created' THEN 'live' ELSE status END,
               activated_at = CASE WHEN activated_at IS NULL THEN now() ELSE activated_at END,
               expires_at = NULL,
               host_disconnected_at = NULL,
               last_activity_at = now(),
               updated_at = now()
           WHERE id = $1`,
          [room.id],
        );
      } else {
        await client.query(
          `UPDATE rooms SET last_activity_at = now(), updated_at = now() WHERE id = $1`,
          [room.id],
        );
      }

      await syncCachedParticipantCountTx(client, room.id);
      const roomVersion = await bumpRoomVersionTx(client, room.id);
      await recordRoomEventTx(client, {
        roomId: room.id,
        actorId: latestPart.user_id,
        userId: latestPart.user_id,
        eventType: wasDisconnected ? 'participant.reconnected' : 'participant.joined',
        roomVersion,
        metadata: { eventId: event.id, livekitIdentity: event.participantIdentity, viaWebhook: true },
      });
      return {
        duplicate: false,
        applied: true,
        roomId: room.id,
        userId: latestPart.user_id,
        roomVersion,
      };
    }

    if (event.event === 'participant_left' && event.participantIdentity) {
      const isUuidFallback = UUID_IDENTITY_RE.test(event.participantIdentity);
      const partRes = await client.query<{
        id: string;
        user_id: string;
        updated_at: Date;
        last_seen_at: Date | null;
      }>(
        `SELECT id, user_id, updated_at, last_seen_at
         FROM room_participants
         WHERE room_id = $1
           AND left_at IS NULL
           AND status IN ('pending', 'joined')
           AND (livekit_identity = $2 OR ($3::BOOLEAN AND user_id::TEXT = $2))
         ORDER BY created_at DESC
         LIMIT 1`,
        [room.id, event.participantIdentity, isUuidFallback],
      );
      const activePart = partRes.rows[0];
      if (!activePart) {
        return { duplicate: false, applied: false, reason: 'stale_or_absent_leave' };
      }

      const newestTouchMs = Math.max(
        activePart.updated_at.getTime(),
        activePart.last_seen_at ? activePart.last_seen_at.getTime() : 0,
      );
      if (newestTouchMs > event.createdAt.getTime()) {
        return { duplicate: false, applied: false, reason: 'stale_leave_before_reconnect' };
      }

      const hasOtherDevice = options.hasOtherActiveConnection
        ? await options.hasOtherActiveConnection(room.id, activePart.user_id).catch(() => false)
        : false;
      if (hasOtherDevice) {
        await recordRoomEventTx(client, {
          roomId: room.id,
          actorId: activePart.user_id,
          userId: activePart.user_id,
          eventType: 'participant.online',
          metadata: {
            eventId: event.id,
            livekitIdentity: event.participantIdentity,
            keptOnlineByOtherDevice: true,
          },
        });
        return {
          duplicate: false,
          applied: false,
          reason: 'other_device_connected',
          roomId: room.id,
          userId: activePart.user_id,
        };
      }

      // Put member in temporary reconnect grace window WITHOUT setting status='left' or left_at=now(),
      // preventing transient LiveKit disconnects from causing 403 NOT_ROOM_MEMBER errors on reconnect/chat.
      const graceExpiresAt = new Date(
        Math.max(event.createdAt.getTime(), Date.now()) + graceSeconds * 1000,
      );

      await client.query(
        `UPDATE room_participants
         SET disconnected_at = COALESCE(disconnected_at, $2),
             reconnect_grace_expires_at = COALESCE(reconnect_grace_expires_at, $3),
             is_muted = TRUE,
             updated_at = GREATEST(updated_at, $2)
         WHERE id = $1`,
        [activePart.id, event.createdAt, graceExpiresAt],
      );

      if (room.host_user_id === activePart.user_id && room.status === 'live') {
        await client.query(
          `UPDATE rooms
           SET host_disconnected_at = COALESCE(host_disconnected_at, $2),
               last_activity_at = now(),
               updated_at = now()
           WHERE id = $1`,
          [room.id, event.createdAt],
        );
      } else if (room.status === 'live') {
        await client.query(
          `UPDATE rooms SET last_activity_at = now(), updated_at = now() WHERE id = $1`,
          [room.id],
        );
      }

      const roomVersion = await bumpRoomVersionTx(client, room.id);
      await recordRoomEventTx(client, {
        roomId: room.id,
        actorId: activePart.user_id,
        userId: activePart.user_id,
        eventType: 'participant.offline',
        roomVersion,
        metadata: {
          eventId: event.id,
          livekitIdentity: event.participantIdentity,
          graceExpiresAt: graceExpiresAt.toISOString(),
        },
      });
      return {
        duplicate: false,
        applied: true,
        roomId: room.id,
        userId: activePart.user_id,
        roomVersion,
      };
    }

    if (event.event === 'participant_connection_aborted' && event.participantIdentity) {
      const isUuidFallback = UUID_IDENTITY_RE.test(event.participantIdentity);
      const partRes = await client.query<{ id: string; user_id: string }>(
        `SELECT id, user_id
         FROM room_participants
         WHERE room_id = $1
           AND left_at IS NULL
           AND status IN ('pending', 'joined')
           AND (livekit_identity = $2 OR ($3::BOOLEAN AND user_id::TEXT = $2))
         LIMIT 1`,
        [room.id, event.participantIdentity, isUuidFallback],
      );
      const activePart = partRes.rows[0];
      if (!activePart) {
        return { duplicate: false, applied: false, reason: 'stale_or_absent_abort' };
      }
      const graceExpiresAt = new Date(Date.now() + graceSeconds * 1000);
      await client.query(
        `UPDATE room_participants
         SET disconnected_at = COALESCE(disconnected_at, $2),
             reconnect_grace_expires_at = COALESCE(reconnect_grace_expires_at, $3),
             is_muted = TRUE,
             updated_at = GREATEST(updated_at, $2)
         WHERE id = $1`,
        [activePart.id, event.createdAt, graceExpiresAt],
      );
      await recordRoomEventTx(client, {
        roomId: room.id,
        actorId: activePart.user_id,
        userId: activePart.user_id,
        eventType: 'participant.offline',
        metadata: {
          eventId: event.id,
          reason: 'connection_aborted',
          graceExpiresAt: graceExpiresAt.toISOString(),
        },
      });
      return {
        duplicate: false,
        applied: true,
        roomId: room.id,
        userId: activePart.user_id,
      };
    }

    if (
      (event.event === 'track_published' || event.event === 'track_unpublished') &&
      event.participantIdentity
    ) {
      const isUuidFallback = UUID_IDENTITY_RE.test(event.participantIdentity);
      const activeRes = await client.query<{
        id: string;
        user_id: string;
        role: RoomRole;
      }>(
        `SELECT id, user_id, role
         FROM room_participants
         WHERE room_id = $1
           AND left_at IS NULL
           AND status IN ('pending', 'joined')
           AND (livekit_identity = $2 OR ($3::BOOLEAN AND user_id::TEXT = $2))
         LIMIT 1`,
        [room.id, event.participantIdentity, isUuidFallback],
      );
      const member = activeRes.rows[0];
      if (!member) {
        return { duplicate: false, applied: false, reason: 'member_not_active' };
      }

      if (event.event === 'track_published' && member.role === 'listener') {
        await enqueueOutboxEventTx(client, {
          roomId: room.id,
          eventType: 'livekit.update_participant',
          payload: {
            livekitRoomName: room.livekit_room_name,
            identity: event.participantIdentity,
            role: 'listener',
          },
        });
        return { duplicate: false, applied: false, reason: 'listener_publish_rejected' };
      }

      const nextMuted = event.event === 'track_unpublished';
      await client.query(
        `UPDATE room_participants
         SET is_muted = $2,
             last_seen_at = GREATEST(COALESCE(last_seen_at, $3), $3),
             updated_at = GREATEST(updated_at, $3)
         WHERE id = $1`,
        [member.id, nextMuted, event.createdAt],
      );
      const roomVersion = await bumpRoomVersionTx(client, room.id);
      await recordRoomEventTx(client, {
        roomId: room.id,
        actorId: member.user_id,
        userId: member.user_id,
        eventType: event.event === 'track_published' ? 'participant.unmuted' : 'participant.muted',
        roomVersion,
        metadata: {
          eventId: event.id,
          trackSid: event.trackSid ?? null,
          trackType: event.trackType ?? null,
          viaWebhook: true,
        },
      });
      return { duplicate: false, applied: true, roomId: room.id, userId: member.user_id, roomVersion };
    }

    if (event.event === 'room_finished') {
      await recordRoomEventTx(client, {
        roomId: room.id,
        actorId: null,
        eventType: 'webhook_room_finished',
        metadata: { eventId: event.id },
      });
      return { duplicate: false, applied: true, roomId: room.id };
    }

    return { duplicate: false, applied: false, reason: 'ignored_event_type' };
  });

  await processPendingOutboxEvents(pool, livekitAdapter).catch(() => { });
  return outcome;
}
