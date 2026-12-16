import type { Pool } from 'pg';
import type { SqlExecutor } from '../../database/connection/pool.js';
import { withTransaction } from '../../database/connection/pool.js';
import { authorizeLiveKitTokenForMember } from '../../database/queries/room-lifecycle.queries.js';
import { recordRoomEventTx } from '../../database/queries/room-helpers.js';
import type { RoomRole } from '../../types/contracts.js';
import type { AuthorizedVoiceTokenClaim } from './voice.types.js';

export async function authorizeVoiceRoomMember(
  db: SqlExecutor,
  roomId: string,
  userId: string,
): Promise<AuthorizedVoiceTokenClaim> {
  const member = await authorizeLiveKitTokenForMember(db, roomId, userId);
  return {
    roomId,
    livekitRoomName: member.livekitRoomName,
    participantId: member.participantIdentity,
    username: member.username,
    role: member.role,
  };
}

export async function revertParticipantRoleAfterSfuFailure(
  pool: Pool,
  input: {
    roomId: string;
    targetUserId: string;
    actorUserId: string;
    previousRole: RoomRole;
    previousSeatIndex: number | null;
    previousMuted: boolean;
  },
): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(
      `UPDATE room_participants
       SET role = $3,
           seat_index = $4,
           is_muted = $5,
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
      ],
    );

    await client.query(
      `UPDATE room_outbox_events
       SET status = 'failed',
           last_error = 'Reverted due to synchronous LiveKit SFU permission sync failure',
           processed_at = now()
       WHERE room_id = $1
         AND status = 'pending'
         AND event_type = 'livekit.update_participant'`,
      [input.roomId],
    );

    await recordRoomEventTx(client, {
      roomId: input.roomId,
      actorId: input.actorUserId,
      eventType: 'moderation_role_reverted',
      metadata: {
        targetUserId: input.targetUserId,
        revertedToRole: input.previousRole,
      },
    });
  });
}
