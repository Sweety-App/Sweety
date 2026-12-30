import type { PoolClient } from 'pg';
import { resolveAvatarId } from '../../types/contracts.js';
import { enqueueRoom2OutboxTx } from '../../modules/room2/outbox.service.js';
import type {
  SessionManagementRole,
  SessionStagePosition,
} from '../../modules/room2/room2.types.js';

export interface SessionMentionItem {
  userId: string;
  displayName: string;
  username: string;
  publicProfileId?: string;
  offset?: number;
  length?: number;
}

export interface SessionChatMessageItem {
  id: string;
  sessionId: string;
  sender: {
    id: string;
    publicProfileId?: string;
    username: string;
    displayName: string;
    avatarId: ReturnType<typeof resolveAvatarId>;
    managementRole?: SessionManagementRole;
    stagePosition?: SessionStagePosition;
  };
  kind: 'text' | 'gift' | 'system';
  body: string;
  mentions?: SessionMentionItem[];
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export function parseMessageMetadata(raw: unknown): {
  mentions?: SessionMentionItem[];
  metadata?: Record<string, unknown>;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const obj = raw as Record<string, unknown>;
  const mentions = Array.isArray(obj.mentions)
    ? obj.mentions
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item): SessionMentionItem | null => {
          if (typeof item.userId !== 'string' || typeof item.displayName !== 'string') return null;
          return {
            userId: item.userId,
            displayName: item.displayName,
            username: typeof item.username === 'string' ? item.username : '',
            ...(typeof item.publicProfileId === 'string' && item.publicProfileId
              ? { publicProfileId: item.publicProfileId }
              : {}),
            ...(typeof item.offset === 'number' ? { offset: item.offset } : {}),
            ...(typeof item.length === 'number' ? { length: item.length } : {}),
          };
        })
        .filter((item): item is SessionMentionItem => item !== null)
    : undefined;

  return {
    ...(mentions && mentions.length > 0 ? { mentions } : {}),
    ...(Object.keys(obj).length > 0 ? { metadata: obj } : {}),
  };
}

/**
 * Persists a deduplicated backend-generated system message in room_messages and
 * enqueues its real-time broadcast via the transactional Room 2.0 outbox.
 */
export async function emitSessionSystemChatMessageTx(
  client: PoolClient,
  input: {
    spaceId: string;
    sessionId: string;
    actorUserId: string;
    subjectUserId: string;
    template: 'joined' | 'left' | 'kicked';
    idempotencyKey: string;
    version: number;
  },
): Promise<SessionChatMessageItem | null> {
  const userRes = await client.query<{
    public_profile_id: string | null;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
    management_role: SessionManagementRole | null;
    stage_position: SessionStagePosition | null;
  }>(
    `SELECT u.public_profile_id,
            u.username,
            COALESCE(NULLIF(btrim(up.display_name), ''), u.username, 'User') AS display_name,
            up.avatar_id,
            sp.management_role,
            sp.stage_position
     FROM users u
     LEFT JOIN user_profiles up ON up.user_id = u.id
     LEFT JOIN LATERAL (
       SELECT management_role, stage_position
       FROM session_participants
       WHERE session_id = $1 AND user_id = $2
       ORDER BY (left_at IS NULL) DESC, updated_at DESC
       LIMIT 1
     ) sp ON TRUE
     WHERE u.id = $2`,
    [input.sessionId, input.subjectUserId],
  );
  const subject = userRes.rows[0];
  const displayName = subject?.display_name ?? 'User';

  const body =
    input.template === 'joined'
      ? `${displayName} joined the room`
      : input.template === 'left'
        ? `${displayName} left the room`
        : `${displayName} was removed from the room`;

  const metadata = {
    systemEvent: input.template,
    targetUserId: input.subjectUserId,
  };
  const dedupKey = input.idempotencyKey.slice(0, 128);

  const ins = await client.query<{ id: string; created_at: Date }>(
    `INSERT INTO room_messages (space_id, session_id, sender_user_id, kind, body, idempotency_key, metadata)
     VALUES ($1, $2, $3, 'system', $4, $5, $6::jsonb)
     ON CONFLICT (session_id, sender_user_id, idempotency_key)
       WHERE session_id IS NOT NULL AND idempotency_key IS NOT NULL
     DO NOTHING
     RETURNING id, created_at`,
    [
      input.spaceId,
      input.sessionId,
      input.subjectUserId,
      body.slice(0, 500),
      dedupKey,
      JSON.stringify(metadata),
    ],
  );
  const msgRow = ins.rows[0];
  if (!msgRow) {
    return null;
  }

  const message: SessionChatMessageItem = {
    id: msgRow.id,
    sessionId: input.sessionId,
    sender: {
      id: input.subjectUserId,
      ...(subject?.public_profile_id ? { publicProfileId: subject.public_profile_id } : {}),
      username: subject?.username ?? '',
      displayName,
      avatarId: resolveAvatarId(subject?.avatar_id),
      ...(subject?.management_role ? { managementRole: subject.management_role } : {}),
      ...(subject?.stage_position ? { stagePosition: subject.stage_position } : {}),
    },
    kind: 'system',
    body: body.slice(0, 500),
    metadata,
    createdAt: msgRow.created_at.toISOString(),
  };

  await enqueueRoom2OutboxTx(client, {
    aggregateType: 'SESSION',
    aggregateId: input.sessionId,
    spaceId: input.spaceId,
    sessionId: input.sessionId,
    eventType: 'ws.session.chat.message_created',
    targetUserId: input.subjectUserId,
    operationKey: `sysmsg:${dedupKey}`.slice(0, 128),
    payload: {
      eventId: `msg_${msgRow.id}`,
      actorId: input.actorUserId,
      version: input.version,
      message,
    },
  });

  return message;
}
