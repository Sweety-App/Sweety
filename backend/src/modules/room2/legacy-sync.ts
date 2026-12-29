import type { Pool } from 'pg';
import { withTransaction } from '../../database/connection/pool.js';

/**
 * Compatibility synchronization helper projecting legacy `/api/v1/rooms/*` mutations
 * into Room 2.0 `spaces`, `space_members`, `voice_sessions`, `session_participants`, and `session_seats`.
 * Preserves legacy `/api/v1/rooms` runtime behavior while keeping Room 2.0 tables consistent.
 */
export async function syncLegacyRoomProjection(pool: Pool, roomId: string): Promise<void> {
  await withTransaction(pool, async (client) => {
    const rRes = await client.query<{
      id: string;
      host_user_id: string;
      title: string;
      category: string;
      language: string | null;
      is_public: boolean;
      topic_note: string | null;
      status: 'created' | 'live' | 'ended' | 'expired';
      max_speakers: number;
      max_participants: number;
      cached_participant_count: number;
      livekit_room_name: string;
      host_leave_policy: 'transfer' | 'end';
      cover_image_id: string | null;
      enforce_single_active_room: boolean;
      host_disconnected_at: Date | null;
      started_at: Date | null;
      activated_at: Date | null;
      last_activity_at: Date;
      ended_at: Date | null;
      ended_by_user_id: string | null;
      version: string | number;
    }>(
      `SELECT id, host_user_id, title, category, language, is_public, topic_note, status,
              max_speakers, max_participants, cached_participant_count, livekit_room_name,
              host_leave_policy, cover_image_id, enforce_single_active_room, host_disconnected_at,
              started_at, activated_at, last_activity_at, ended_at, ended_by_user_id, version
       FROM rooms WHERE id = $1`,
      [roomId],
    );
    const r = rRes.rows[0];
    if (!r) return;

    const spaceRes = await client.query<{ id: string }>(
      `INSERT INTO spaces (
         legacy_room_id, name, description, category, language, cover_image_id,
         space_type, visibility, status, owner_user_id,
         default_max_speakers, default_max_participants, default_host_leave_policy
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ACTIVE', $9, $10, $11, $12)
       ON CONFLICT (legacy_room_id) DO UPDATE
         SET name = EXCLUDED.name,
             description = EXCLUDED.description,
             category = EXCLUDED.category,
             language = EXCLUDED.language,
             cover_image_id = EXCLUDED.cover_image_id,
             visibility = EXCLUDED.visibility,
             updated_at = now()
       RETURNING id`,
      [
        r.id,
        r.title,
        r.topic_note,
        r.category,
        r.language,
        r.cover_image_id,
        r.is_public ? 'PUBLIC_PARTY' : 'PRIVATE_PARTY',
        r.is_public ? 'PUBLIC' : 'PRIVATE',
        r.host_user_id,
        r.max_speakers,
        r.max_participants,
        r.host_leave_policy,
      ],
    );
    const spaceId = spaceRes.rows[0]!.id;

    await client.query(
      `INSERT INTO space_members (space_id, user_id, role, status)
       VALUES ($1, $2, 'OWNER', 'ACTIVE')
       ON CONFLICT (space_id, user_id) WHERE status = 'ACTIVE' DO NOTHING`,
      [spaceId, r.host_user_id],
    );

    const mappedStatus =
      r.status === 'created' ? 'CREATED' : r.status === 'live' ? 'LIVE' : 'CLOSED';

    const sessRes = await client.query<{ id: string }>(
      `INSERT INTO voice_sessions (
         space_id, legacy_room_id, host_user_id, started_by_user_id, title, status,
         livekit_room_name, max_speakers, max_participants, host_leave_policy,
         single_active_enforce, participant_count, host_disconnected_at,
         started_at, live_at, last_activity_at, ended_at, ended_by_user_id, ended_reason, version
       )
       VALUES ($1, $2, $3, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
       ON CONFLICT (legacy_room_id) DO UPDATE
         SET host_user_id = EXCLUDED.host_user_id,
             status = EXCLUDED.status,
             participant_count = EXCLUDED.participant_count,
             host_disconnected_at = EXCLUDED.host_disconnected_at,
             live_at = EXCLUDED.live_at,
             last_activity_at = EXCLUDED.last_activity_at,
             ended_at = EXCLUDED.ended_at,
             ended_by_user_id = EXCLUDED.ended_by_user_id,
             ended_reason = EXCLUDED.ended_reason,
             version = EXCLUDED.version,
             updated_at = now()
       RETURNING id`,
      [
        spaceId,
        r.id,
        r.host_user_id,
        r.title,
        mappedStatus,
        r.livekit_room_name,
        r.max_speakers,
        r.max_participants,
        r.host_leave_policy,
        r.enforce_single_active_room,
        r.cached_participant_count,
        r.host_disconnected_at,
        r.started_at,
        r.activated_at,
        r.last_activity_at,
        mappedStatus === 'CLOSED' ? (r.ended_at ?? new Date()) : null,
        r.ended_by_user_id,
        r.status === 'expired' ? 'expired' : r.status === 'ended' ? 'ended' : null,
        r.version,
      ],
    );
    const sessionId = sessRes.rows[0]!.id;

    // Sync active participants
    const parts = await client.query<{
      user_id: string;
      role: string;
      status: string;
      seat_index: number | null;
      is_muted: boolean;
      livekit_identity: string;
      disconnected_at: Date | null;
      last_seen_at: Date | null;
      joined_at: Date;
      left_at: Date | null;
    }>(
      `SELECT user_id, role, status, seat_index, is_muted, livekit_identity, disconnected_at, last_seen_at, joined_at, left_at
       FROM room_participants WHERE room_id = $1`,
      [roomId],
    );

    await client.query(
      `INSERT INTO session_seats (session_id, seat_number)
       SELECT $1, gs.n::SMALLINT FROM generate_series(0, $2::int - 1) AS gs(n)
       ON CONFLICT (session_id, seat_number) DO NOTHING`,
      [sessionId, r.max_speakers],
    );
    await client.query(
      `UPDATE session_seats SET occupant_user_id = NULL, occupant_participant_id = NULL WHERE session_id = $1`,
      [sessionId],
    );

    for (const p of parts.rows) {
      const partStatus =
        p.left_at !== null && p.status === 'removed'
          ? 'REMOVED'
          : p.left_at !== null
            ? 'LEFT'
            : p.disconnected_at !== null
              ? 'DISCONNECTED'
              : p.status === 'pending'
                ? 'PENDING'
                : 'JOINED';
      const connState =
        p.left_at !== null
          ? 'DISCONNECTED'
          : p.disconnected_at !== null
            ? 'RECONNECTING'
            : p.status === 'pending'
              ? 'CONNECTING'
              : 'CONNECTED';

      const upPart = await client.query<{ id: string }>(
        `INSERT INTO session_participants (
           session_id, space_id, user_id, role, management_role, stage_position,
           status, connection_state, livekit_identity, is_muted, last_seen_at,
           disconnected_at, joined_at, left_at
         )
         VALUES (
           $1, $2, $3,
           CASE WHEN $4::int IS NULL OR $12::timestamptz IS NOT NULL THEN 'LISTENER' ELSE 'SPEAKER' END,
           CASE
             WHEN EXISTS (SELECT 1 FROM spaces s WHERE s.id = $2 AND s.owner_user_id = $3) THEN 'OWNER'
             WHEN EXISTS (SELECT 1 FROM space_members sm WHERE sm.space_id = $2 AND sm.user_id = $3 AND sm.status = 'ACTIVE' AND sm.role = 'ADMIN') THEN 'ADMIN'
             ELSE 'MEMBER'
           END,
           CASE WHEN $4::int IS NULL OR $12::timestamptz IS NOT NULL THEN 'LISTENER' ELSE 'SPEAKER' END,
           $5, $6, $7, $8, $9, $10, $11, $12
         )
         ON CONFLICT (session_id, livekit_identity) DO UPDATE
           SET role = EXCLUDED.role,
               management_role = EXCLUDED.management_role,
               stage_position = EXCLUDED.stage_position,
               status = EXCLUDED.status,
               connection_state = EXCLUDED.connection_state,
               is_muted = EXCLUDED.is_muted,
               last_seen_at = EXCLUDED.last_seen_at,
               disconnected_at = EXCLUDED.disconnected_at,
               left_at = EXCLUDED.left_at,
               updated_at = now()
         RETURNING id`,
        [
          sessionId,
          spaceId,
          p.user_id,
          p.seat_index,
          partStatus,
          connState,
          p.livekit_identity,
          p.is_muted,
          p.last_seen_at,
          p.disconnected_at,
          p.joined_at,
          p.left_at,
        ],
      );

      if (p.left_at === null && p.seat_index !== null && upPart.rows[0]) {
        await client.query(
          `UPDATE session_seats
           SET occupant_user_id = $2, occupant_participant_id = $3, assigned_at = now()
           WHERE session_id = $1 AND seat_number = $4`,
          [sessionId, p.user_id, upPart.rows[0].id, p.seat_index],
        );
      }

      if (p.left_at === null) {
        await client.query(
          `INSERT INTO space_members (space_id, user_id, role, status)
           VALUES ($1, $2, $3, 'ACTIVE')
           ON CONFLICT (space_id, user_id) WHERE status = 'ACTIVE' DO NOTHING`,
          [spaceId, p.user_id, p.user_id === r.host_user_id ? 'OWNER' : 'MEMBER'],
        );
      }
    }

    await client.query(
      `UPDATE spaces s
       SET member_count = COALESCE((
         SELECT COUNT(*)::INT FROM space_members sm WHERE sm.space_id = s.id AND sm.status = 'ACTIVE'
       ), 0)
       WHERE s.id = $1`,
      [spaceId],
    );
  });
}
