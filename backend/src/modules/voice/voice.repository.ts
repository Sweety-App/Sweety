import type { Pool } from 'pg';
import type { SqlExecutor } from '../../database/connection/pool.js';
import { withTransaction } from '../../database/connection/pool.js';
import { authorizeLiveKitTokenForMember } from '../../database/queries/room-lifecycle.queries.js';
import { recordRoomEventTx } from '../../database/queries/room-helpers.js';
import type { RoomRole } from '../../types/contracts.js';
import { logMicAuthDiag } from '../room2/permissions.service.js';
import { type AuthorizedVoiceTokenClaim, resolveVoiceRoleGrants } from './voice.types.js';

export async function authorizeVoiceRoomMember(
  db: SqlExecutor,
  roomId: string,
  userId: string,
  options: { moderatorCanPublish?: boolean } = {},
): Promise<AuthorizedVoiceTokenClaim> {
  const member = await authorizeLiveKitTokenForMember(db, roomId, userId);

  logMicAuthDiag({
    stage: 'DB_AUTH_RESULT',
    userId,
    roomId,
    spaceId: member.spaceId,
    sessionId: member.sessionId,
    spaceRole: member.spaceRole,
    sessionRole: member.role,
    stagePosition: member.stagePosition,
    managementRole: member.managementRole,
    moderatorCanPublish: options.moderatorCanPublish,
    source: 'authorizeVoiceRoomMember',
  });

  const grants = resolveVoiceRoleGrants(member.role, {
    moderatorCanPublish: options.moderatorCanPublish,
    spaceRole: member.spaceRole,
    managementRole: member.managementRole,
    stagePosition: member.stagePosition,
    diagContext: {
      userId,
      roomId,
      spaceId: member.spaceId,
      sessionId: member.sessionId,
      source: 'authorizeVoiceRoomMember',
    },
  });

  const claim: AuthorizedVoiceTokenClaim = {
    roomId,
    spaceId: member.spaceId,
    sessionId: member.sessionId,
    livekitRoomName: member.livekitRoomName,
    participantId: member.participantIdentity,
    username: member.username,
    role: member.role,
    spaceRole: member.spaceRole,
    managementRole: member.managementRole,
    stagePosition: member.stagePosition,
    canPublishAudio: grants.canPublish,
  };

  logMicAuthDiag({
    stage: 'BACKEND_AUTH_CLAIM',
    userId,
    roomId,
    spaceId: claim.spaceId,
    sessionId: claim.sessionId,
    spaceRole: claim.spaceRole,
    sessionRole: claim.role,
    stagePosition: claim.stagePosition,
    managementRole: claim.managementRole,
    canPublish: grants.canPublish,
    canSubscribe: grants.canSubscribe,
    canPublishData: grants.canPublishData,
    source: 'authorizeVoiceRoomMember',
  });

  return claim;
}

export async function revertParticipantRoleAfterSfuFailure(
  pool: Pool,
  input: {
    roomId: string;
    targetUserId: string;
    targetIdentity?: string | null;
    actorUserId: string;
    previousRole: RoomRole;
    previousSeatIndex: number | null;
    previousMuted: boolean;
    operationKey?: string | null;
  },
): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(
      `UPDATE room_participants
       SET role = $3,
           seat_index = $4,
           is_muted = $5,
           role_updated_at = now(),
           role_updated_by = $6,
           updated_at = now()
       WHERE room_id = $1
         AND user_id = $2
         AND left_at IS NULL
         AND status IN ('pending', 'joined')`,
      [
        input.roomId,
        input.targetUserId,
        input.previousRole,
        input.previousSeatIndex,
        input.previousMuted,
        input.actorUserId,
      ],
    );

    if (input.operationKey) {
      await client.query(
        `UPDATE room_outbox_events
         SET status = 'failed',
             last_error = 'Reverted due to synchronous LiveKit SFU permission sync failure',
             processed_at = now()
         WHERE room_id = $1
           AND status = 'pending'
           AND event_type = 'livekit.update_participant'
           AND operation_key = $2`,
        [input.roomId, input.operationKey],
      );
    } else {
      await client.query(
        `UPDATE room_outbox_events
         SET status = 'failed',
             last_error = 'Reverted due to synchronous LiveKit SFU permission sync failure',
             processed_at = now()
         WHERE room_id = $1
           AND status = 'pending'
           AND event_type = 'livekit.update_participant'
           AND (
             target_user_id = $2
             OR ($3::TEXT IS NOT NULL AND (target_identity = $3 OR payload->>'identity' = $3))
           )`,
        [input.roomId, input.targetUserId, input.targetIdentity ?? null],
      );
    }

    await recordRoomEventTx(client, {
      roomId: input.roomId,
      actorId: input.actorUserId,
      userId: input.targetUserId,
      eventType: 'participant.role_reverted',
      metadata: {
        targetUserId: input.targetUserId,
        revertedToRole: input.previousRole,
      },
    });
  });
}
