import type { Pool } from 'pg';
import {
  type CoverImageId,
  resolveAvatarId,
} from '../../types/contracts.js';
import { AppError, mapPgError } from '../../utils/errors.js';
import {
  type SqlExecutor,
  clampPageLimit,
  decodeCursor,
  encodeCursor,
  withTransaction,
} from '../connection/pool.js';
import { hasBlockedRelationship } from './room-helpers.js';
import {
  bumpSpaceVersionTx,
  enqueueRoom2OutboxTx,
  recordModerationActionTx,
  recordSpaceEventTx,
} from '../../modules/room2/outbox.service.js';
import {
  assertCanModifySpaceMemberRole,
  assertCanRemoveSpaceMember,
  assertSpacePermission,
} from '../../modules/room2/permissions.service.js';
import type {
  FamilyAnnouncementItem,
  FamilyRole,
  FamilySummary,
  SpaceVisibility,
} from '../../modules/room2/room2.types.js';
import { syncSpaceMemberCountTx } from './spaces.queries.js';

interface FamilyRow {
  id: string;
  space_id: string;
  name: string;
  description: string | null;
  tag: string | null;
  cover_image_id: CoverImageId | null;
  owner_user_id: string;
  max_members: number;
  status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  created_at: Date;
  updated_at: Date;
  owner_username: string | null;
  owner_display_name: string;
  owner_avatar_id: string | null;
  member_count: number;
  my_role: FamilyRole | null;
  active_session_id: string | null;
}

function toFamilySummary(r: FamilyRow): FamilySummary {
  return {
    id: r.id,
    spaceId: r.space_id,
    name: r.name,
    description: r.description,
    tag: r.tag,
    coverImageId: r.cover_image_id,
    owner: {
      id: r.owner_user_id,
      username: r.owner_username ?? '',
      displayName: r.owner_display_name,
      avatarId: resolveAvatarId(r.owner_avatar_id),
    },
    maxMembers: r.max_members,
    memberCount: Number(r.member_count ?? 0),
    status: r.status,
    myRole: r.my_role,
    hasActiveSession: Boolean(r.active_session_id),
    activeSessionId: r.active_session_id,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}

export async function getFamilySpaceMapping(
  db: SqlExecutor,
  familyId: string,
): Promise<{ familyId: string; spaceId: string; ownerUserId: string; maxMembers: number } | null> {
  const res = await db.query<{
    id: string;
    space_id: string;
    owner_user_id: string;
    max_members: number;
  }>(`SELECT id, space_id, owner_user_id, max_members FROM families WHERE id = $1`, [familyId]);
  const r = res.rows[0];
  return r
    ? {
        familyId: r.id,
        spaceId: r.space_id,
        ownerUserId: r.owner_user_id,
        maxMembers: r.max_members,
      }
    : null;
}

export async function getFamilyDetail(
  db: SqlExecutor,
  familyId: string,
  viewerUserId: string,
): Promise<(FamilySummary & { visibility: SpaceVisibility; announcements: FamilyAnnouncementItem[] }) | null> {
  const res = await db.query<FamilyRow & { visibility: SpaceVisibility }>(
    `SELECT f.id, f.space_id, f.name, f.description, f.tag, f.cover_image_id,
            f.owner_user_id, f.max_members, f.status, f.created_at, f.updated_at,
            sp.visibility,
            u.username AS owner_username,
            COALESCE(up.display_name, u.username, 'User') AS owner_display_name,
            up.avatar_id AS owner_avatar_id,
            (SELECT COUNT(*)::INT FROM family_members fm_cnt WHERE fm_cnt.family_id = f.id AND fm_cnt.status = 'ACTIVE') AS member_count,
            fm.role AS my_role,
            (SELECT vs.id FROM voice_sessions vs
             WHERE vs.space_id = f.space_id AND vs.status IN ('CREATED', 'OPEN', 'LIVE', 'EMPTY', 'SUSPENDED')
             ORDER BY vs.created_at DESC LIMIT 1) AS active_session_id
     FROM families f
     JOIN spaces sp ON sp.id = f.space_id
     JOIN users u ON u.id = f.owner_user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     LEFT JOIN family_members fm ON fm.family_id = f.id AND fm.user_id = $2 AND fm.status = 'ACTIVE'
     WHERE f.id = $1`,
    [familyId, viewerUserId],
  );
  const row = res.rows[0];
  if (!row) return null;

  const banCheck = await db.query<{ id: string }>(
    `SELECT id FROM family_members WHERE family_id = $1 AND user_id = $2 AND status = 'BANNED' LIMIT 1`,
    [familyId, viewerUserId],
  );
  if ((banCheck.rowCount ?? 0) > 0) {
    throw new AppError(403, 'FAMILY_BANNED', 'You have been removed from this Family.');
  }
  if (row.visibility !== 'PUBLIC' && !row.my_role) {
    const invCheck = await db.query<{ id: string }>(
      `SELECT id FROM family_invitations
       WHERE family_id = $1 AND invitee_user_id = $2 AND status = 'PENDING' AND expires_at > now() LIMIT 1`,
      [familyId, viewerUserId],
    );
    if ((invCheck.rowCount ?? 0) === 0) {
      throw new AppError(403, 'PRIVATE_FAMILY_FORBIDDEN', 'Only members can inspect this private Family.');
    }
  }

  const annRes = await db.query<{
    id: string;
    family_id: string;
    author_user_id: string;
    title: string;
    body: string;
    is_pinned: boolean;
    created_at: Date;
    updated_at: Date;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
  }>(
    `SELECT fa.id, fa.family_id, fa.author_user_id, fa.title, fa.body, fa.is_pinned, fa.created_at, fa.updated_at,
            u.username, COALESCE(up.display_name, u.username, 'User') AS display_name, up.avatar_id
     FROM family_announcements fa
     JOIN users u ON u.id = fa.author_user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     WHERE fa.family_id = $1
     ORDER BY fa.is_pinned DESC, fa.created_at DESC
     LIMIT 20`,
    [familyId],
  );

  return {
    ...toFamilySummary(row),
    visibility: row.visibility,
    announcements: annRes.rows.map((a) => ({
      id: a.id,
      familyId: a.family_id,
      author: {
        id: a.author_user_id,
        username: a.username ?? '',
        displayName: a.display_name,
        avatarId: resolveAvatarId(a.avatar_id),
      },
      title: a.title,
      body: a.body,
      isPinned: a.is_pinned,
      createdAt: a.created_at.toISOString(),
      updatedAt: a.updated_at.toISOString(),
    })),
  };
}

export async function createFamily(
  pool: Pool,
  input: {
    ownerUserId: string;
    name: string;
    description?: string | null;
    tag?: string | null;
    coverImageId?: CoverImageId | null;
    visibility?: SpaceVisibility;
    maxMembers?: number;
    maxOwnedLimit: number;
    maxJoinedLimit: number;
  },
) {
  let familyId = '';
  try {
    await withTransaction(pool, async (client) => {
      const ownerRes = await client.query<{ status: string }>(
        `SELECT status FROM users WHERE id = $1`,
        [input.ownerUserId],
      );
      if (!ownerRes.rows[0] || ownerRes.rows[0].status !== 'active') {
        throw new AppError(403, 'ACCOUNT_RESTRICTED', 'Your account cannot create Families.');
      }

      const ownedCnt = await client.query<{ cnt: number }>(
        `SELECT COUNT(*)::INT AS cnt FROM families WHERE owner_user_id = $1 AND status = 'ACTIVE'`,
        [input.ownerUserId],
      );
      if ((ownedCnt.rows[0]?.cnt ?? 0) >= input.maxOwnedLimit) {
        throw new AppError(
          409,
          'FAMILY_OWNED_LIMIT_REACHED',
          `You can own at most ${input.maxOwnedLimit} active Families.`,
        );
      }

      const joinedCnt = await client.query<{ cnt: number }>(
        `SELECT COUNT(*)::INT AS cnt FROM family_members WHERE user_id = $1 AND status = 'ACTIVE'`,
        [input.ownerUserId],
      );
      if ((joinedCnt.rows[0]?.cnt ?? 0) >= input.maxJoinedLimit) {
        throw new AppError(
          409,
          'FAMILY_JOINED_LIMIT_REACHED',
          `You can belong to at most ${input.maxJoinedLimit} active Families.`,
        );
      }

      const visibility = input.visibility ?? 'PUBLIC';
      const settings = {
        joinPolicy: visibility === 'PUBLIC' ? 'OPEN' : 'APPROVAL',
        discoverable: visibility === 'PUBLIC',
        allowGuestSessionJoin: false,
        emptySessionGraceSeconds: 300,
      };

      const spRes = await client.query<{ id: string }>(
        `INSERT INTO spaces (
           name, description, category, cover_image_id, space_type, visibility,
           status, owner_user_id, settings
         )
         VALUES ($1, $2, 'friendship', $3, 'FAMILY', $4, 'ACTIVE', $5, $6::jsonb)
         RETURNING id`,
        [
          input.name.trim(),
          input.description ?? null,
          input.coverImageId ?? null,
          visibility,
          input.ownerUserId,
          JSON.stringify(settings),
        ],
      );
      const spaceId = spRes.rows[0]!.id;

      await client.query(
        `INSERT INTO space_members (space_id, user_id, role, status)
         VALUES ($1, $2, 'OWNER', 'ACTIVE')`,
        [spaceId, input.ownerUserId],
      );

      const famRes = await client.query<{ id: string }>(
        `INSERT INTO families (space_id, name, description, tag, cover_image_id, owner_user_id, max_members, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'ACTIVE')
         RETURNING id`,
        [
          spaceId,
          input.name.trim(),
          input.description ?? null,
          input.tag?.trim() ?? null,
          input.coverImageId ?? null,
          input.ownerUserId,
          Math.min(Math.max(input.maxMembers ?? 200, 2), 1000),
        ],
      );
      familyId = famRes.rows[0]!.id;

      await client.query(
        `INSERT INTO family_members (family_id, user_id, role, status)
         VALUES ($1, $2, 'OWNER', 'ACTIVE')`,
        [familyId, input.ownerUserId],
      );

      const evtId = await recordSpaceEventTx(client, {
        spaceId,
        actorId: input.ownerUserId,
        eventType: 'space.created',
        metadata: { familyId, spaceType: 'FAMILY', name: input.name.trim() },
      });
      await enqueueRoom2OutboxTx(client, {
        aggregateType: 'FAMILY',
        aggregateId: familyId,
        spaceId,
        eventType: 'ws.space.created',
        payload: { eventId: evtId, actorId: input.ownerUserId, spaceId, familyId, spaceType: 'FAMILY' },
      });
    });
  } catch (error) {
    mapPgError(error);
  }

  const detail = await getFamilyDetail(pool, familyId, input.ownerUserId);
  if (!detail) throw new AppError(404, 'FAMILY_NOT_FOUND', 'Family not found.');
  return detail;
}

export async function listFamilies(
  db: SqlExecutor,
  viewerUserId: string,
  options: { mineOnly?: boolean; cursor?: string; limit?: number } = {},
) {
  const limit = clampPageLimit(options.limit, 15, 30);
  const cursor = decodeCursor(options.cursor);
  const params: unknown[] = [viewerUserId, limit + 1];
  const conditions = [`f.status = 'ACTIVE'`];

  if (options.mineOnly) {
    conditions.push(`fm.id IS NOT NULL`);
  } else {
    conditions.push(`sp.visibility = 'PUBLIC'`);
  }
  if (cursor) {
    params.push(new Date(cursor.ts), cursor.id);
    conditions.push(`(f.updated_at, f.id) < ($3::timestamptz, $4::uuid)`);
  }

  const res = await db.query<FamilyRow>(
    `SELECT f.id, f.space_id, f.name, f.description, f.tag, f.cover_image_id,
            f.owner_user_id, f.max_members, f.status, f.created_at, f.updated_at,
            u.username AS owner_username,
            COALESCE(up.display_name, u.username, 'User') AS owner_display_name,
            up.avatar_id AS owner_avatar_id,
            (SELECT COUNT(*)::INT FROM family_members fm_cnt WHERE fm_cnt.family_id = f.id AND fm_cnt.status = 'ACTIVE') AS member_count,
            fm.role AS my_role,
            (SELECT vs.id FROM voice_sessions vs
             WHERE vs.space_id = f.space_id AND vs.status IN ('CREATED', 'OPEN', 'LIVE', 'EMPTY', 'SUSPENDED')
             ORDER BY vs.created_at DESC LIMIT 1) AS active_session_id
     FROM families f
     JOIN spaces sp ON sp.id = f.space_id
     JOIN users u ON u.id = f.owner_user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     LEFT JOIN family_members fm ON fm.family_id = f.id AND fm.user_id = $1 AND fm.status = 'ACTIVE'
     WHERE ${conditions.join(' AND ')}
     ORDER BY f.updated_at DESC, f.id DESC
     LIMIT $2`,
    params,
  );

  const hasMore = res.rows.length > limit;
  const rows = hasMore ? res.rows.slice(0, limit) : res.rows;
  const last = rows[rows.length - 1];
  return {
    families: rows.map(toFamilySummary),
    nextCursor: hasMore && last ? encodeCursor({ ts: last.updated_at.toISOString(), id: last.id }) : null,
  };
}

export async function updateFamily(
  pool: Pool,
  input: {
    familyId: string;
    actorUserId: string;
    name?: string;
    description?: string | null;
    tag?: string | null;
    coverImageId?: CoverImageId | null;
    visibility?: SpaceVisibility;
  },
) {
  await withTransaction(pool, async (client) => {
    const famRes = await client.query<{ id: string; space_id: string }>(
      `SELECT id, space_id FROM families WHERE id = $1 FOR UPDATE`,
      [input.familyId],
    );
    const fam = famRes.rows[0];
    if (!fam) throw new AppError(404, 'FAMILY_NOT_FOUND', 'Family not found.');

    const memRes = await client.query<{ role: FamilyRole }>(
      `SELECT role FROM family_members WHERE family_id = $1 AND user_id = $2 AND status = 'ACTIVE'`,
      [input.familyId, input.actorUserId],
    );
    assertSpacePermission(memRes.rows[0]?.role ?? null, 'family.update', { isFamily: true });

    await client.query(
      `UPDATE families
       SET name = COALESCE($2, name),
           description = CASE WHEN $3::boolean THEN $4 ELSE description END,
           tag = CASE WHEN $5::boolean THEN $6 ELSE tag END,
           cover_image_id = CASE WHEN $7::boolean THEN $8 ELSE cover_image_id END,
           updated_at = now()
       WHERE id = $1`,
      [
        input.familyId,
        input.name?.trim() ?? null,
        input.description !== undefined,
        input.description ?? null,
        input.tag !== undefined,
        input.tag ?? null,
        input.coverImageId !== undefined,
        input.coverImageId ?? null,
      ],
    );

    await client.query(
      `UPDATE spaces
       SET name = COALESCE($2, name),
           description = CASE WHEN $3::boolean THEN $4 ELSE description END,
           cover_image_id = CASE WHEN $5::boolean THEN $6 ELSE cover_image_id END,
           visibility = COALESCE($7, visibility),
           version = version + 1,
           updated_at = now()
       WHERE id = $1`,
      [
        fam.space_id,
        input.name?.trim() ?? null,
        input.description !== undefined,
        input.description ?? null,
        input.coverImageId !== undefined,
        input.coverImageId ?? null,
        input.visibility ?? null,
      ],
    );
  });

  const detail = await getFamilyDetail(pool, input.familyId, input.actorUserId);
  if (!detail) throw new AppError(404, 'FAMILY_NOT_FOUND', 'Family not found.');
  return detail;
}

export async function listFamilyMembers(
  db: SqlExecutor,
  familyId: string,
  viewerUserId: string,
) {
  const detail = await getFamilyDetail(db, familyId, viewerUserId);
  if (!detail) throw new AppError(404, 'FAMILY_NOT_FOUND', 'Family not found.');

  const res = await db.query<{
    id: string;
    user_id: string;
    role: FamilyRole;
    status: string;
    joined_at: Date;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
  }>(
    `SELECT fm.id, fm.user_id, fm.role, fm.status, fm.joined_at,
            u.username, COALESCE(up.display_name, u.username, 'User') AS display_name, up.avatar_id
     FROM family_members fm
     JOIN users u ON u.id = fm.user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     WHERE fm.family_id = $1 AND fm.status = 'ACTIVE'
     ORDER BY
       CASE fm.role WHEN 'OWNER' THEN 1 WHEN 'ADMIN' THEN 2 WHEN 'MODERATOR' THEN 3 ELSE 4 END ASC,
       fm.joined_at ASC`,
    [familyId],
  );
  return res.rows.map((r) => ({
    id: r.id,
    familyId,
    userId: r.user_id,
    username: r.username ?? '',
    displayName: r.display_name,
    avatarId: resolveAvatarId(r.avatar_id),
    role: r.role,
    status: r.status,
    joinedAt: r.joined_at.toISOString(),
  }));
}

export async function inviteFamilyMember(
  pool: Pool,
  input: {
    familyId: string;
    actorUserId: string;
    targetUserId: string;
    proposedRole?: Exclude<FamilyRole, 'OWNER'>;
  },
): Promise<{ invitationId: string; spaceInvitationId: string }> {
  return withTransaction(pool, async (client) => {
    if (input.actorUserId === input.targetUserId) {
      throw new AppError(400, 'CANNOT_INVITE_SELF', 'Cannot invite yourself to your Family.');
    }
    const fam = await getFamilySpaceMapping(client, input.familyId);
    if (!fam) throw new AppError(404, 'FAMILY_NOT_FOUND', 'Family not found.');

    const actorRes = await client.query<{ role: FamilyRole }>(
      `SELECT role FROM family_members WHERE family_id = $1 AND user_id = $2 AND status = 'ACTIVE'`,
      [input.familyId, input.actorUserId],
    );
    assertSpacePermission(actorRes.rows[0]?.role ?? null, 'family.members.invite', { isFamily: true });

    if (await hasBlockedRelationship(client, input.actorUserId, input.targetUserId)) {
      throw new AppError(403, 'USER_BLOCKED', 'Cannot invite a blocked user.');
    }

    const existing = await client.query<{ status: string }>(
      `SELECT status FROM family_members WHERE family_id = $1 AND user_id = $2 ORDER BY updated_at DESC LIMIT 1`,
      [input.familyId, input.targetUserId],
    );
    if (existing.rows[0]?.status === 'BANNED') {
      throw new AppError(403, 'TARGET_BANNED', 'Target user is banned from this Family.');
    }
    if (existing.rows[0]?.status === 'ACTIVE') {
      throw new AppError(409, 'ALREADY_FAMILY_MEMBER', 'User is already an active Family member.');
    }

    const proposedRole = input.proposedRole ?? 'MEMBER';
    if (proposedRole === 'ADMIN' && actorRes.rows[0]?.role !== 'OWNER') {
      throw new AppError(403, 'FORBIDDEN', 'Only Family owner can invite directly as ADMIN.');
    }

    const famInv = await client.query<{ id: string }>(
      `INSERT INTO family_invitations (family_id, inviter_user_id, invitee_user_id, proposed_role, status)
       VALUES ($1, $2, $3, $4, 'PENDING')
       RETURNING id`,
      [input.familyId, input.actorUserId, input.targetUserId, proposedRole],
    );
    const spInv = await client.query<{ id: string }>(
      `INSERT INTO space_invitations (space_id, inviter_user_id, invitee_user_id, proposed_role, status)
       VALUES ($1, $2, $3, $4, 'PENDING')
       RETURNING id`,
      [fam.spaceId, input.actorUserId, input.targetUserId, proposedRole],
    );

    await client.query(
      `INSERT INTO notifications (user_id, type, title, body, target_route)
       VALUES ($1, 'family_invitation', 'Family Invitation', 'You received a Family invitation.', $2)`,
      [input.targetUserId, `/families/${input.familyId}`],
    );

    return { invitationId: famInv.rows[0]!.id, spaceInvitationId: spInv.rows[0]!.id };
  });
}

export async function joinFamily(
  pool: Pool,
  input: { familyId: string; userId: string; maxJoinedLimit: number },
) {
  await withTransaction(pool, async (client) => {
    const famRes = await client.query<{
      id: string;
      space_id: string;
      owner_user_id: string;
      max_members: number;
      status: string;
      visibility: SpaceVisibility;
    }>(
      `SELECT f.id, f.space_id, f.owner_user_id, f.max_members, f.status, sp.visibility
       FROM families f JOIN spaces sp ON sp.id = f.space_id
       WHERE f.id = $1 FOR UPDATE OF f`,
      [input.familyId],
    );
    const fam = famRes.rows[0];
    if (!fam) throw new AppError(404, 'FAMILY_NOT_FOUND', 'Family not found.');
    if (fam.status !== 'ACTIVE') throw new AppError(409, 'FAMILY_NOT_ACTIVE', 'Family is inactive.');

    const existing = await client.query<{ id: string; status: string }>(
      `SELECT id, status FROM family_members WHERE family_id = $1 AND user_id = $2 ORDER BY updated_at DESC LIMIT 1`,
      [input.familyId, input.userId],
    );
    if (existing.rows[0]?.status === 'BANNED') {
      throw new AppError(403, 'FAMILY_BANNED', 'You are banned from this Family.');
    }
    if (existing.rows[0]?.status === 'ACTIVE') {
      return;
    }

    const joinedCnt = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::INT AS cnt FROM family_members WHERE user_id = $1 AND status = 'ACTIVE'`,
      [input.userId],
    );
    if ((joinedCnt.rows[0]?.cnt ?? 0) >= input.maxJoinedLimit) {
      throw new AppError(409, 'FAMILY_JOINED_LIMIT_REACHED', 'Maximum active Family limit reached.');
    }

    const famMemberCnt = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::INT AS cnt FROM family_members WHERE family_id = $1 AND status = 'ACTIVE'`,
      [input.familyId],
    );
    if ((famMemberCnt.rows[0]?.cnt ?? 0) >= fam.max_members) {
      throw new AppError(409, 'FAMILY_FULL', 'This Family has reached maximum member capacity.');
    }

    const inv = await client.query<{ id: string; proposed_role: FamilyRole }>(
      `SELECT id, proposed_role FROM family_invitations
       WHERE family_id = $1 AND invitee_user_id = $2 AND status = 'PENDING' AND expires_at > now()
       FOR UPDATE`,
      [input.familyId, input.userId],
    );
    let role: FamilyRole = 'MEMBER';
    if (inv.rows[0]) {
      role = inv.rows[0].proposed_role;
      await client.query(
        `UPDATE family_invitations SET status = 'ACCEPTED', responded_at = now(), updated_at = now() WHERE id = $1`,
        [inv.rows[0].id],
      );
      await client.query(
        `UPDATE space_invitations SET status = 'ACCEPTED', responded_at = now(), updated_at = now()
         WHERE space_id = $1 AND invitee_user_id = $2 AND status = 'PENDING'`,
        [fam.space_id, input.userId],
      );
    } else if (fam.visibility !== 'PUBLIC') {
      throw new AppError(403, 'PRIVATE_FAMILY_FORBIDDEN', 'Invitation required to join this private Family.');
    }

    if (existing.rows[0]) {
      await client.query(
        `UPDATE family_members SET status = 'ACTIVE', role = $2, joined_at = now(), left_at = NULL, updated_at = now() WHERE id = $1`,
        [existing.rows[0].id, role],
      );
    } else {
      await client.query(
        `INSERT INTO family_members (family_id, user_id, role, status) VALUES ($1, $2, $3, 'ACTIVE')`,
        [input.familyId, input.userId, role],
      );
    }

    await client.query(
      `INSERT INTO space_members (space_id, user_id, role, status)
       VALUES ($1, $2, $3, 'ACTIVE')
       ON CONFLICT (space_id, user_id) WHERE status = 'ACTIVE' DO NOTHING`,
      [fam.space_id, input.userId, role],
    );
    await syncSpaceMemberCountTx(client, fam.space_id);
  });

  const detail = await getFamilyDetail(pool, input.familyId, input.userId);
  if (!detail) throw new AppError(404, 'FAMILY_NOT_FOUND', 'Family not found.');
  return detail;
}

export async function changeFamilyMemberRole(
  pool: Pool,
  input: {
    familyId: string;
    actorUserId: string;
    targetUserId: string;
    nextRole: FamilyRole;
  },
) {
  return withTransaction(pool, async (client) => {
    const fam = await getFamilySpaceMapping(client, input.familyId);
    if (!fam) throw new AppError(404, 'FAMILY_NOT_FOUND', 'Family not found.');

    const actorRes = await client.query<{ role: FamilyRole }>(
      `SELECT role FROM family_members WHERE family_id = $1 AND user_id = $2 AND status = 'ACTIVE'`,
      [input.familyId, input.actorUserId],
    );
    const targetRes = await client.query<{ id: string; role: FamilyRole }>(
      `SELECT id, role FROM family_members WHERE family_id = $1 AND user_id = $2 AND status = 'ACTIVE' FOR UPDATE`,
      [input.familyId, input.targetUserId],
    );
    const target = targetRes.rows[0];
    if (!target) throw new AppError(404, 'TARGET_NOT_FAMILY_MEMBER', 'Target is not an active Family member.');

    assertCanModifySpaceMemberRole({
      actorRole: actorRes.rows[0]?.role ?? null,
      actorUserId: input.actorUserId,
      targetUserId: input.targetUserId,
      targetCurrentRole: target.role,
      nextRole: input.nextRole,
    });

    await client.query(`UPDATE family_members SET role = $2, updated_at = now() WHERE id = $1`, [
      target.id,
      input.nextRole,
    ]);
    await client.query(
      `UPDATE space_members SET role = $3, role_updated_at = now(), role_updated_by = $4, updated_at = now()
       WHERE space_id = $1 AND user_id = $2 AND status = 'ACTIVE'`,
      [fam.spaceId, input.targetUserId, input.nextRole, input.actorUserId],
    );
    await bumpSpaceVersionTx(client, fam.spaceId);
    await recordModerationActionTx(client, {
      scopeType: 'FAMILY',
      spaceId: fam.spaceId,
      familyId: input.familyId,
      actorUserId: input.actorUserId,
      targetUserId: input.targetUserId,
      action: 'change_role',
      metadata: { previousRole: target.role, nextRole: input.nextRole },
    });

    return { userId: input.targetUserId, role: input.nextRole };
  });
}

export async function removeFamilyMember(
  pool: Pool,
  input: { familyId: string; actorUserId: string; targetUserId: string },
) {
  return withTransaction(pool, async (client) => {
    const fam = await getFamilySpaceMapping(client, input.familyId);
    if (!fam) throw new AppError(404, 'FAMILY_NOT_FOUND', 'Family not found.');

    const actorRes = await client.query<{ role: FamilyRole }>(
      `SELECT role FROM family_members WHERE family_id = $1 AND user_id = $2 AND status = 'ACTIVE'`,
      [input.familyId, input.actorUserId],
    );
    const targetRes = await client.query<{ id: string; role: FamilyRole }>(
      `SELECT id, role FROM family_members WHERE family_id = $1 AND user_id = $2 AND status = 'ACTIVE' FOR UPDATE`,
      [input.familyId, input.targetUserId],
    );
    const target = targetRes.rows[0];
    if (!target) throw new AppError(404, 'TARGET_NOT_FAMILY_MEMBER', 'Target is not an active Family member.');

    assertCanRemoveSpaceMember({
      actorRole: actorRes.rows[0]?.role ?? null,
      actorUserId: input.actorUserId,
      targetUserId: input.targetUserId,
      targetCurrentRole: target.role,
    });

    await client.query(
      `UPDATE family_members SET status = 'REMOVED', left_at = now(), updated_at = now() WHERE id = $1`,
      [target.id],
    );
    await client.query(
      `UPDATE space_members SET status = 'REMOVED', left_at = now(), updated_at = now()
       WHERE space_id = $1 AND user_id = $2 AND status = 'ACTIVE'`,
      [fam.spaceId, input.targetUserId],
    );
    await syncSpaceMemberCountTx(client, fam.spaceId);
    await recordModerationActionTx(client, {
      scopeType: 'FAMILY',
      spaceId: fam.spaceId,
      familyId: input.familyId,
      actorUserId: input.actorUserId,
      targetUserId: input.targetUserId,
      action: 'remove_member',
    });

    return { spaceId: fam.spaceId, removedUserId: input.targetUserId };
  });
}

export async function leaveFamily(pool: Pool, familyId: string, userId: string): Promise<void> {
  await withTransaction(pool, async (client) => {
    const fam = await getFamilySpaceMapping(client, familyId);
    if (!fam) throw new AppError(404, 'FAMILY_NOT_FOUND', 'Family not found.');

    const memRes = await client.query<{ id: string; role: FamilyRole }>(
      `SELECT id, role FROM family_members WHERE family_id = $1 AND user_id = $2 AND status = 'ACTIVE' FOR UPDATE`,
      [familyId, userId],
    );
    const mem = memRes.rows[0];
    if (!mem) throw new AppError(404, 'NOT_FAMILY_MEMBER', 'You are not an active member of this Family.');
    if (mem.role === 'OWNER') {
      throw new AppError(409, 'OWNER_MUST_TRANSFER', 'Transfer Family ownership before leaving.');
    }

    await client.query(
      `UPDATE family_members SET status = 'LEFT', left_at = now(), updated_at = now() WHERE id = $1`,
      [mem.id],
    );
    await client.query(
      `UPDATE space_members SET status = 'LEFT', left_at = now(), updated_at = now()
       WHERE space_id = $1 AND user_id = $2 AND status = 'ACTIVE'`,
      [fam.spaceId, userId],
    );
    await syncSpaceMemberCountTx(client, fam.spaceId);
  });
}

export async function transferFamilyOwnership(
  pool: Pool,
  input: { familyId: string; actorUserId: string; targetUserId: string },
) {
  if (input.actorUserId === input.targetUserId) {
    throw new AppError(400, 'INVALID_ACTION', 'You already own this Family.');
  }

  await withTransaction(pool, async (client) => {
    const fam = await getFamilySpaceMapping(client, input.familyId);
    if (!fam) throw new AppError(404, 'FAMILY_NOT_FOUND', 'Family not found.');

    const actorRes = await client.query<{ id: string; role: FamilyRole }>(
      `SELECT id, role FROM family_members WHERE family_id = $1 AND user_id = $2 AND status = 'ACTIVE' FOR UPDATE`,
      [input.familyId, input.actorUserId],
    );
    if (actorRes.rows[0]?.role !== 'OWNER') {
      throw new AppError(403, 'FORBIDDEN', 'Only the Family owner can transfer ownership.');
    }

    const targetRes = await client.query<{ id: string }>(
      `SELECT id FROM family_members WHERE family_id = $1 AND user_id = $2 AND status = 'ACTIVE' FOR UPDATE`,
      [input.familyId, input.targetUserId],
    );
    if (!targetRes.rows[0]) {
      throw new AppError(409, 'TARGET_NOT_FAMILY_MEMBER', 'Target user must be an active Family member.');
    }

    await client.query(`UPDATE family_members SET role = 'ADMIN', updated_at = now() WHERE id = $1`, [
      actorRes.rows[0].id,
    ]);
    await client.query(`UPDATE family_members SET role = 'OWNER', updated_at = now() WHERE id = $1`, [
      targetRes.rows[0].id,
    ]);
    await client.query(`UPDATE families SET owner_user_id = $2, updated_at = now() WHERE id = $1`, [
      input.familyId,
      input.targetUserId,
    ]);

    // Sync backing Space ownership
    await client.query(
      `UPDATE space_members SET role = 'ADMIN', role_updated_at = now(), role_updated_by = $3, updated_at = now()
       WHERE space_id = $1 AND user_id = $2 AND status = 'ACTIVE'`,
      [fam.spaceId, input.actorUserId, input.actorUserId],
    );
    await client.query(
      `UPDATE space_members SET role = 'OWNER', role_updated_at = now(), role_updated_by = $3, updated_at = now()
       WHERE space_id = $1 AND user_id = $2 AND status = 'ACTIVE'`,
      [fam.spaceId, input.targetUserId, input.actorUserId],
    );
    await client.query(`UPDATE spaces SET owner_user_id = $2, version = version + 1, updated_at = now() WHERE id = $1`, [
      fam.spaceId,
      input.targetUserId,
    ]);
  });

  const detail = await getFamilyDetail(pool, input.familyId, input.actorUserId);
  if (!detail) throw new AppError(404, 'FAMILY_NOT_FOUND', 'Family not found.');
  return detail;
}

export async function createFamilyAnnouncement(
  pool: Pool,
  input: { familyId: string; authorUserId: string; title: string; body: string; isPinned?: boolean },
): Promise<FamilyAnnouncementItem> {
  let annId = '';
  await withTransaction(pool, async (client) => {
    const fam = await getFamilySpaceMapping(client, input.familyId);
    if (!fam) throw new AppError(404, 'FAMILY_NOT_FOUND', 'Family not found.');

    const memRes = await client.query<{ role: FamilyRole }>(
      `SELECT role FROM family_members WHERE family_id = $1 AND user_id = $2 AND status = 'ACTIVE'`,
      [input.familyId, input.authorUserId],
    );
    assertSpacePermission(memRes.rows[0]?.role ?? null, 'family.announcements.manage', {
      isFamily: true,
    });

    const ins = await client.query<{ id: string }>(
      `INSERT INTO family_announcements (family_id, author_user_id, title, body, is_pinned)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [input.familyId, input.authorUserId, input.title.trim(), input.body.trim(), Boolean(input.isPinned)],
    );
    annId = ins.rows[0]!.id;

    await recordSpaceEventTx(client, {
      spaceId: fam.spaceId,
      actorId: input.authorUserId,
      eventType: 'family.announcement.created',
      metadata: { familyId: input.familyId, announcementId: annId, title: input.title.trim() },
    });
  });

  const rowRes = await pool.query<{
    id: string;
    family_id: string;
    author_user_id: string;
    title: string;
    body: string;
    is_pinned: boolean;
    created_at: Date;
    updated_at: Date;
    username: string | null;
    display_name: string;
    avatar_id: string | null;
  }>(
    `SELECT fa.id, fa.family_id, fa.author_user_id, fa.title, fa.body, fa.is_pinned, fa.created_at, fa.updated_at,
            u.username, COALESCE(up.display_name, u.username, 'User') AS display_name, up.avatar_id
     FROM family_announcements fa
     JOIN users u ON u.id = fa.author_user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     WHERE fa.id = $1`,
    [annId],
  );
  const a = rowRes.rows[0]!;
  return {
    id: a.id,
    familyId: a.family_id,
    author: {
      id: a.author_user_id,
      username: a.username ?? '',
      displayName: a.display_name,
      avatarId: resolveAvatarId(a.avatar_id),
    },
    title: a.title,
    body: a.body,
    isPinned: a.is_pinned,
    createdAt: a.created_at.toISOString(),
    updatedAt: a.updated_at.toISOString(),
  };
}
