import type { Pool } from 'pg';
import { processPendingOutboxEvents } from '../../../database/queries/room-lifecycle.queries.js';
import { moderateRoomParticipant } from '../../../database/queries/room-moderation.queries.js';
import { approveSpeakerRequest } from '../../../database/queries/rooms.queries.js';
import type { RoomModerationAction } from '../../../types/contracts.js';
import { revertParticipantRoleAfterSfuFailure } from '../voice.repository.js';
import type { LiveKitAdapter, VoiceModerationResult } from '../voice.types.js';

export interface ApplyVoiceModerationInput {
  pool: Pool;
  livekitAdapter: LiveKitAdapter;
  roomId: string;
  actorUserId: string;
  targetUserId: string;
  action: RoomModerationAction;
  reason?: string;
  banExpiresInMinutes?: number;
}

/**
 * Coordinates transactional role/mute/removal mutations with LiveKit SFU synchronization.
 * Prevents diverged speaker permissions if a live SFU promotion call fails.
 */
export async function applyVoiceModeration(
  input: ApplyVoiceModerationInput,
): Promise<VoiceModerationResult> {
  const moderation = await moderateRoomParticipant(input.pool, {
    roomId: input.roomId,
    actorUserId: input.actorUserId,
    targetUserId: input.targetUserId,
    action: input.action,
    reason: input.reason,
    banExpiresInMinutes: input.banExpiresInMinutes,
  });

  const isPromotion = input.action === 'promote_speaker' || input.action === 'grant_moderator';

  if (
    isPromotion &&
    input.livekitAdapter.enabled &&
    moderation.targetLiveKitIdentity &&
    moderation.nextRole
  ) {
    try {
      await input.livekitAdapter.updateParticipantPermissions({
        livekitRoomName: moderation.livekitRoomName,
        identity: moderation.targetLiveKitIdentity,
        role: moderation.nextRole,
      });
      await input.pool.query(
        `UPDATE room_outbox_events
         SET status = 'processed', processed_at = now(), attempts = attempts + 1
         WHERE room_id = $1
           AND status = 'pending'
           AND event_type = 'livekit.update_participant'
           AND payload->>'identity' = $2`,
        [input.roomId, moderation.targetLiveKitIdentity],
      );
    } catch (error) {
      if (moderation.previousRole) {
        await revertParticipantRoleAfterSfuFailure(input.pool, {
          roomId: input.roomId,
          targetUserId: input.targetUserId,
          targetIdentity: moderation.targetLiveKitIdentity,
          actorUserId: input.actorUserId,
          previousRole: moderation.previousRole,
          previousSeatIndex: moderation.previousSeatIndex,
          previousMuted: moderation.previousMuted,
        });
      }
      throw error;
    }
  } else {
    await processPendingOutboxEvents(input.pool, input.livekitAdapter).catch(() => {});
  }

  return {
    roomId: moderation.roomId,
    livekitRoomName: moderation.livekitRoomName,
    targetUserId: moderation.targetUserId,
    action: moderation.action,
    nextRole: moderation.nextRole,
    seatIndex: moderation.seatIndex,
    isMuted: moderation.isMuted,
    roomVersion: moderation.roomVersion,
  };
}

/**
 * Approves a pending speaker request in PostgreSQL and synchronizes LiveKit SFU publishing
 * permissions; reverts listener role cleanly if synchronous SFU permission grant fails.
 */
export async function approveSpeakerRequestWithLiveKit(input: {
  pool: Pool;
  livekitAdapter: LiveKitAdapter;
  roomId: string;
  requestId: string;
  reviewerUserId: string;
}): Promise<{ promotedUserId: string; seatIndex: number }> {
  const approved = await approveSpeakerRequest(input.pool, {
    roomId: input.roomId,
    requestId: input.requestId,
    reviewerUserId: input.reviewerUserId,
  });

  if (input.livekitAdapter.enabled) {
    const syncRes = await input.pool.query<{
      livekit_room_name: string;
      livekit_identity: string;
      role: 'host' | 'moderator' | 'speaker' | 'listener';
    }>(
      `SELECT r.livekit_room_name, rp.livekit_identity, rp.role
       FROM rooms r
       JOIN room_participants rp ON rp.room_id = r.id
       WHERE r.id = $1 AND rp.user_id = $2 AND rp.left_at IS NULL`,
      [input.roomId, approved.promotedUserId],
    );
    const syncRow = syncRes.rows[0];
    if (syncRow) {
      try {
        await input.livekitAdapter.updateParticipantPermissions({
          livekitRoomName: syncRow.livekit_room_name,
          identity: syncRow.livekit_identity,
          role: syncRow.role,
        });
        await input.pool.query(
          `UPDATE room_outbox_events
           SET status = 'processed', processed_at = now(), attempts = attempts + 1
           WHERE room_id = $1
             AND status = 'pending'
             AND event_type = 'livekit.update_participant'
             AND payload->>'identity' = $2`,
          [input.roomId, syncRow.livekit_identity],
        );
      } catch (error) {
        await revertParticipantRoleAfterSfuFailure(input.pool, {
          roomId: input.roomId,
          targetUserId: approved.promotedUserId,
          targetIdentity: syncRow.livekit_identity,
          actorUserId: input.reviewerUserId,
          previousRole: 'listener',
          previousSeatIndex: null,
          previousMuted: true,
          operationKey: `speaker_req:${input.requestId}:promote`,
        });
        await input.pool.query(
          `UPDATE room_speaker_requests
           SET status = 'pending', reviewed_by_user_id = NULL, resolved_at = NULL
           WHERE id = $1 AND room_id = $2 AND status = 'approved'`,
          [input.requestId, input.roomId],
        );
        throw error;
      }
    }
  } else {
    await processPendingOutboxEvents(input.pool, input.livekitAdapter).catch(() => {});
  }

  return approved;
}
