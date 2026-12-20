import type { Pool } from 'pg';
import { assertCanModerateParticipant } from '../../modules/rooms/room-permissions.service.js';
import type { RoomModerationAction, RoomRole, RoomStatus } from '../../types/contracts.js';
import { AppError, mapPgError } from '../../utils/errors.js';
import { withTransaction } from '../connection/pool.js';
import {
  bumpRoomVersionTx,
  enqueueOutboxEventTx,
  recordRoomEventTx,
  syncCachedParticipantCountTx,
} from './room-helpers.js';

export interface ModerateParticipantResult {
  roomId: string;
  livekitRoomName: string;
  targetUserId: string;
  targetLiveKitIdentity: string | null;
  action: RoomModerationAction;
  previousRole: RoomRole | null;
  previousSeatIndex: number | null;
  previousMuted: boolean;
  nextRole: RoomRole | null;
  seatIndex: number | null;
  isMuted: boolean;
  roomVersion: number;
}

/** Apply server-authorized moderation action inside a PostgreSQL transaction and queue LiveKit sync. */
export async function moderateRoomParticipant(
  pool: Pool,
  input: {
    roomId: string;
    actorUserId: string;
    targetUserId: string;
    action: RoomModerationAction;
    reason?: string;
    banExpiresInMinutes?: number;
  },
): Promise<ModerateParticipantResult> {
  try {
    return await withTransaction(pool, async (client) => {
      const roomRes = await client.query<{
        id: string;
        status: RoomStatus;
        host_user_id: string;
        max_speakers: number;
        livekit_room_name: string;
      }>(
        `SELECT id, status, host_user_id, max_speakers, livekit_room_name
         FROM rooms
         WHERE id = $1
         FOR UPDATE`,
        [input.roomId],
      );
      const room = roomRes.rows[0];
      if (!room) {
        throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found.');
      }
      if (room.status === 'ended' || room.status === 'expired') {
        throw new AppError(409, 'INVALID_ROOM_STATE', 'Cannot moderate an ended or expired room.');
      }

      const actorIsHost = room.host_user_id === input.actorUserId;
      const actorPartRes = await client.query<{ role: RoomRole }>(
        `SELECT role FROM room_participants
         WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL AND status IN ('pending', 'joined')`,
        [input.roomId, input.actorUserId],
      );
      const actorRole: RoomRole | null = actorIsHost
        ? 'host'
        : (actorPartRes.rows[0]?.role ?? null);

      const isSelf = input.actorUserId === input.targetUserId;
      if (isSelf) {
        const selfAllowed =
          input.action === 'mute' || input.action === 'unmute' || input.action === 'demote_listener';
        if (!selfAllowed || !actorRole) {
          throw new AppError(403, 'FORBIDDEN', 'You cannot perform that action on yourself.');
        }
        if (input.action === 'demote_listener' && actorRole === 'host') {
          throw new AppError(400, 'INVALID_ACTION', 'Transfer host ownership before stepping down.');
        }
      } else {
        if (actorRole !== 'host' && actorRole !== 'moderator') {
          throw new AppError(403, 'FORBIDDEN', 'Only host or moderators can manage participants.');
        }
      }

      const targetRes = await client.query<{
        id: string;
        role: RoomRole;
        seat_index: number | null;
        is_muted: boolean;
        livekit_identity: string;
      }>(
        `SELECT id, role, seat_index, is_muted, livekit_identity
         FROM room_participants
         WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL AND status IN ('pending', 'joined')`,
        [input.roomId, input.targetUserId],
      );
      const target = targetRes.rows[0];

      if (!target && input.action !== 'room_ban' && input.action !== 'room_unban') {
        throw new AppError(404, 'PARTICIPANT_NOT_FOUND', 'Target user is not active in this room.');
      }

      assertCanModerateParticipant({
        actorRole,
        actorUserId: input.actorUserId,
        targetUserId: input.targetUserId,
        targetRole: target?.role ?? null,
        roomHostUserId: room.host_user_id,
        action: input.action,
      });

      let nextRole: RoomRole | null = target?.role ?? null;
      let nextSeatIndex: number | null = target?.seat_index ?? null;
      let nextMuted = target?.is_muted ?? true;

      switch (input.action) {
        case 'mute':
        case 'unmute': {
          const muted = input.action === 'mute';
          if (target!.role === 'listener' && !muted) {
            throw new AppError(403, 'FORBIDDEN', 'Listeners cannot unmute without a speaker seat.');
          }
          nextMuted = muted;
          await client.query(
            `UPDATE room_participants
             SET is_muted = $2, updated_at = now()
             WHERE id = $1`,
            [target!.id, muted],
          );
          if (muted) {
            await enqueueOutboxEventTx(client, {
              roomId: input.roomId,
              eventType: 'livekit.mute_participant',
              targetUserId: input.targetUserId,
              targetIdentity: target!.livekit_identity,
              payload: {
                livekitRoomName: room.livekit_room_name,
                identity: target!.livekit_identity,
                userId: input.targetUserId,
                muted: true,
              },
            });
          }
          break;
        }

        case 'promote_speaker': {
          if (target!.seat_index === null) {
            const occupiedRes = await client.query<{ seat_index: number }>(
              `SELECT seat_index FROM room_participants
               WHERE room_id = $1 AND left_at IS NULL AND status IN ('pending', 'joined') AND seat_index IS NOT NULL`,
              [input.roomId],
            );
            const usedSeats = new Set(occupiedRes.rows.map((r) => r.seat_index));
            let openSeat: number | null = null;
            for (let i = 0; i < room.max_speakers; i += 1) {
              if (!usedSeats.has(i)) {
                openSeat = i;
                break;
              }
            }
            if (openSeat === null) {
              throw new AppError(409, 'STAGE_FULL', 'All speaker seats are currently occupied.');
            }
            nextSeatIndex = openSeat;
          }
          nextRole = target!.role === 'moderator' || target!.role === 'host' ? target!.role : 'speaker';
          nextMuted = true;

          await client.query(
            `UPDATE room_participants
             SET role = $2,
                 seat_index = $3,
                 is_muted = TRUE,
                 role_updated_at = now(),
                 role_updated_by = $4,
                 updated_at = now()
             WHERE id = $1`,
            [target!.id, nextRole, nextSeatIndex, input.actorUserId],
          );
          await client.query(
            `UPDATE room_speaker_requests
             SET status = 'approved', reviewed_by_user_id = $3, resolved_at = now()
             WHERE room_id = $1 AND user_id = $2 AND status = 'pending'`,
            [input.roomId, input.targetUserId, input.actorUserId],
          );
          await enqueueOutboxEventTx(client, {
            roomId: input.roomId,
            eventType: 'livekit.update_participant',
            targetUserId: input.targetUserId,
            targetIdentity: target!.livekit_identity,
            payload: {
              livekitRoomName: room.livekit_room_name,
              identity: target!.livekit_identity,
              userId: input.targetUserId,
              role: nextRole,
            },
          });
          break;
        }

        case 'demote_listener': {
          nextRole = 'listener';
          nextSeatIndex = null;
          nextMuted = true;
          await client.query(
            `UPDATE room_participants
             SET role = 'listener',
                 seat_index = NULL,
                 is_muted = TRUE,
                 role_updated_at = now(),
                 role_updated_by = $2,
                 updated_at = now()
             WHERE id = $1`,
            [target!.id, input.actorUserId],
          );
          await client.query(
            `UPDATE room_speaker_requests
             SET status = 'cancelled', resolved_at = now()
             WHERE room_id = $1 AND user_id = $2 AND status = 'pending'`,
            [input.roomId, input.targetUserId],
          );
          await enqueueOutboxEventTx(client, {
            roomId: input.roomId,
            eventType: 'livekit.update_participant',
            targetUserId: input.targetUserId,
            targetIdentity: target!.livekit_identity,
            payload: {
              livekitRoomName: room.livekit_room_name,
              identity: target!.livekit_identity,
              userId: input.targetUserId,
              role: 'listener',
            },
          });
          break;
        }

        case 'grant_moderator': {
          if (target!.seat_index === null) {
            const occupiedRes = await client.query<{ seat_index: number }>(
              `SELECT seat_index FROM room_participants
               WHERE room_id = $1 AND left_at IS NULL AND status IN ('pending', 'joined') AND seat_index IS NOT NULL`,
              [input.roomId],
            );
            const usedSeats = new Set(occupiedRes.rows.map((r) => r.seat_index));
            for (let i = 0; i < room.max_speakers; i += 1) {
              if (!usedSeats.has(i)) {
                nextSeatIndex = i;
                break;
              }
            }
          }
          nextRole = 'moderator';
          await client.query(
            `UPDATE room_participants
             SET role = 'moderator',
                 seat_index = $2,
                 role_updated_at = now(),
                 role_updated_by = $3,
                 updated_at = now()
             WHERE id = $1`,
            [target!.id, nextSeatIndex, input.actorUserId],
          );
          await enqueueOutboxEventTx(client, {
            roomId: input.roomId,
            eventType: 'livekit.update_participant',
            targetUserId: input.targetUserId,
            targetIdentity: target!.livekit_identity,
            payload: {
              livekitRoomName: room.livekit_room_name,
              identity: target!.livekit_identity,
              userId: input.targetUserId,
              role: 'moderator',
            },
          });
          break;
        }

        case 'revoke_moderator': {
          nextRole = target!.seat_index !== null ? 'speaker' : 'listener';
          await client.query(
            `UPDATE room_participants
             SET role = $2,
                 role_updated_at = now(),
                 role_updated_by = $3,
                 updated_at = now()
             WHERE id = $1`,
            [target!.id, nextRole, input.actorUserId],
          );
          await enqueueOutboxEventTx(client, {
            roomId: input.roomId,
            eventType: 'livekit.update_participant',
            targetUserId: input.targetUserId,
            targetIdentity: target!.livekit_identity,
            payload: {
              livekitRoomName: room.livekit_room_name,
              identity: target!.livekit_identity,
              userId: input.targetUserId,
              role: nextRole,
            },
          });
          break;
        }

        case 'kick':
        case 'room_ban': {
          nextRole = null;
          nextSeatIndex = null;
          nextMuted = true;

          await client.query(
            `UPDATE room_participants
             SET status = 'removed',
                 left_at = now(),
                 seat_index = NULL,
                 pending_expires_at = NULL,
                 disconnected_at = NULL,
                 reconnect_grace_expires_at = NULL,
                 updated_at = now()
             WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL`,
            [input.roomId, input.targetUserId],
          );

          await client.query(
            `UPDATE room_speaker_requests
             SET status = 'rejected', reviewed_by_user_id = $3, resolved_at = now()
             WHERE room_id = $1 AND user_id = $2 AND status = 'pending'`,
            [input.roomId, input.targetUserId, input.actorUserId],
          );

          if (input.action === 'room_ban') {
            const banExpiresAt = input.banExpiresInMinutes
              ? new Date(Date.now() + input.banExpiresInMinutes * 60_000)
              : null;

            await client.query(
              `INSERT INTO room_bans (room_id, user_id, banned_by, reason, expires_at)
               VALUES ($1, $2, $3, $4, $5)
               ON CONFLICT (room_id, user_id) WHERE revoked_at IS NULL
               DO UPDATE SET banned_by = EXCLUDED.banned_by,
                             reason = EXCLUDED.reason,
                             expires_at = EXCLUDED.expires_at`,
              [input.roomId, input.targetUserId, input.actorUserId, input.reason ?? null, banExpiresAt],
            );

            await client.query(
              `UPDATE room_invitations
               SET status = 'dismissed', responded_at = now()
               WHERE room_id = $1 AND invitee_user_id = $2 AND status = 'pending'`,
              [input.roomId, input.targetUserId],
            );
          }

          await syncCachedParticipantCountTx(client, input.roomId);
          if (target) {
            await enqueueOutboxEventTx(client, {
              roomId: input.roomId,
              eventType: 'livekit.remove_participant',
              targetUserId: input.targetUserId,
              targetIdentity: target.livekit_identity,
              payload: {
                livekitRoomName: room.livekit_room_name,
                identity: target.livekit_identity,
                userId: input.targetUserId,
              },
            });
          }
          break;
        }

        case 'room_unban': {
          await client.query(
            `UPDATE room_bans
             SET revoked_at = now()
             WHERE room_id = $1 AND user_id = $2 AND revoked_at IS NULL`,
            [input.roomId, input.targetUserId],
          );
          break;
        }
      }

      await client.query(
        `UPDATE rooms SET last_activity_at = now(), updated_at = now() WHERE id = $1`,
        [input.roomId],
      );

      const roomVersion = await bumpRoomVersionTx(client, input.roomId);

      await client.query(
        `INSERT INTO room_moderation_events (room_id, actor_user_id, target_user_id, action, reason)
         VALUES ($1, $2, $3, $4, $5)`,
        [input.roomId, input.actorUserId, input.targetUserId, input.action, input.reason ?? null],
      );

      const canonicalEventTypeMap: Record<RoomModerationAction, string> = {
        mute: 'participant.muted',
        unmute: 'participant.unmuted',
        promote_speaker: 'participant.promoted',
        grant_moderator: 'participant.promoted',
        demote_listener: 'participant.demoted',
        revoke_moderator: 'participant.demoted',
        kick: 'participant.removed',
        room_ban: 'participant.banned',
        room_unban: 'participant.unbanned',
      };

      await recordRoomEventTx(client, {
        roomId: input.roomId,
        actorId: input.actorUserId,
        userId: input.targetUserId,
        eventType: canonicalEventTypeMap[input.action],
        roomVersion,
        metadata: {
          action: input.action,
          targetUserId: input.targetUserId,
          nextRole,
          seatIndex: nextSeatIndex,
          reason: input.reason ?? null,
        },
      });

      return {
        roomId: input.roomId,
        livekitRoomName: room.livekit_room_name,
        targetUserId: input.targetUserId,
        targetLiveKitIdentity: target?.livekit_identity ?? null,
        action: input.action,
        previousRole: target?.role ?? null,
        previousSeatIndex: target?.seat_index ?? null,
        previousMuted: target?.is_muted ?? true,
        nextRole,
        seatIndex: nextSeatIndex,
        isMuted: nextMuted,
        roomVersion,
      };
    });
  } catch (error) {
    mapPgError(error, {
      uq_room_participants_active_seat: { message: 'Selected speaker seat was already claimed.' },
    });
  }
}
