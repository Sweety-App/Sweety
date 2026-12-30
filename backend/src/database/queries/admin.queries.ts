import crypto from 'node:crypto';
import type { Pool } from 'pg';
import {
  type AdminAuditLogItem,
  type AdminOverviewResponse,
  type AdminPagination,
  type AdminPlatformSettings,
  type AdminReportRow,
  type AdminRoomDetail,
  type AdminRoomRow,
  type AdminSessionUser,
  type AdminTransactionRow,
  type AdminUserDetail,
  type AdminUserRow,
  type DbAuthProvider,
  type GiftCatalogItem,
  type GiftCategory,
  type PlatformRole,
  type ReportReason,
  type ReportStatus,
  type ReportTargetType,
  type RoomCategory,
  type RoomChatMessage,
  type RoomParticipant,
  type RoomRole,
  type RoomStatus,
  type UserAccountStatus,
  type WalletTransaction,
  resolveAvatarId,
} from '../../types/contracts.js';
import { AppError, mapPgError } from '../../utils/errors.js';
import { type SqlExecutor, query, withTransaction } from '../connection/pool.js';
import { sha256Hex } from './auth.queries.js';

export async function submitUserReport(
  pool: Pool,
  input: {
    reporterUserId: string;
    targetType: ReportTargetType;
    targetId: string;
    reason: ReportReason;
    details?: string;
    alsoBlockUser?: boolean;
  },
): Promise<{ reportId: string }> {
  try {
    return await withTransaction(pool, async (client) => {
      let targetUserId: string | null;
      let targetRoomId: string | null = null;
      let targetPreview: string;

      if (input.targetType === 'user') {
        const res = await client.query<{ id: string; username: string | null }>(
          `SELECT id, username FROM users WHERE id = $1`,
          [input.targetId],
        );
        if (!res.rows[0]) throw new AppError(404, 'TARGET_NOT_FOUND', 'Reported user not found.');
        targetUserId = res.rows[0].id;
        targetPreview = `@${res.rows[0].username ?? res.rows[0].id}`;
      } else if (input.targetType === 'room') {
        const res = await client.query<{ id: string; title: string; host_user_id: string }>(
          `SELECT id, title, host_user_id FROM rooms WHERE id = $1`,
          [input.targetId],
        );
        if (!res.rows[0]) throw new AppError(404, 'TARGET_NOT_FOUND', 'Reported room not found.');
        targetRoomId = res.rows[0].id;
        targetUserId = res.rows[0].host_user_id;
        targetPreview = res.rows[0].title;
      } else if (input.targetType === 'room_message') {
        const res = await client.query<{
          id: string;
          room_id: string;
          sender_user_id: string;
          body: string;
        }>(
          `SELECT rm.id, rm.room_id, rm.sender_user_id, rm.body
           FROM room_messages rm
           JOIN rooms r ON r.id = rm.room_id
           WHERE rm.id = $1
             AND (
               r.is_public = TRUE
               OR r.host_user_id = $2
               OR EXISTS (
                 SELECT 1 FROM room_participants rp
                 WHERE rp.room_id = r.id AND rp.user_id = $2
               )
             )`,
          [input.targetId, input.reporterUserId],
        );
        if (!res.rows[0]) throw new AppError(404, 'TARGET_NOT_FOUND', 'Message not found.');
        targetRoomId = res.rows[0].room_id;
        targetUserId = res.rows[0].sender_user_id;
        targetPreview = res.rows[0].body.slice(0, 100);
      } else if (input.targetType === 'moment') {
        const res = await client.query<{ id: string; author_user_id: string; body: string }>(
          `SELECT id, author_user_id, body FROM moments WHERE id = $1 AND status = 'active'`,
          [input.targetId],
        );
        if (!res.rows[0]) throw new AppError(404, 'TARGET_NOT_FOUND', 'Moment not found.');
        targetUserId = res.rows[0].author_user_id;
        targetPreview = res.rows[0].body.slice(0, 100);
      } else if (input.targetType === 'moment_comment') {
        const res = await client.query<{ id: string; author_user_id: string; body: string }>(
          `SELECT id, author_user_id, body FROM moment_comments WHERE id = $1 AND status = 'active'`,
          [input.targetId],
        );
        if (!res.rows[0]) throw new AppError(404, 'TARGET_NOT_FOUND', 'Comment not found.');
        targetUserId = res.rows[0].author_user_id;
        targetPreview = res.rows[0].body.slice(0, 100);
      } else {
        const res = await client.query<{ id: string; sender_user_id: string; body: string }>(
          `SELECT dm.id, dm.sender_user_id, dm.body
           FROM direct_messages dm
           JOIN conversation_members cm ON cm.conversation_id = dm.conversation_id
           WHERE dm.id = $1 AND cm.user_id = $2`,
          [input.targetId, input.reporterUserId],
        );
        if (!res.rows[0]) throw new AppError(404, 'TARGET_NOT_FOUND', 'Direct message not found.');
        targetUserId = res.rows[0].sender_user_id;
        targetPreview = res.rows[0].body.slice(0, 100);
      }

      const reportRes = await client.query<{ id: string }>(
        `INSERT INTO reports
           (reporter_user_id, target_type, target_id, target_user_id, target_room_id, target_preview, reason, details)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id`,
        [
          input.reporterUserId,
          input.targetType,
          input.targetId,
          targetUserId,
          targetRoomId,
          targetPreview,
          input.reason,
          input.details ?? null,
        ],
      );

      if (input.alsoBlockUser && targetUserId && targetUserId !== input.reporterUserId) {
        await client.query(
          `INSERT INTO user_blocks (blocker_user_id, blocked_user_id)
           VALUES ($1, $2)
           ON CONFLICT (blocker_user_id, blocked_user_id) DO NOTHING`,
          [input.reporterUserId, targetUserId],
        );
      }

      return { reportId: reportRes.rows[0]!.id };
    });
  } catch (error) {
    mapPgError(error, {
      uq_reports_active_duplicate: {
        message: 'You already have an open report for this item.',
      },
    });
  }
}

export async function getAdminOperatorByEmail(
  db: SqlExecutor,
  email: string,
): Promise<(AdminSessionUser & { passwordHash: string; status: 'active' | 'suspended' }) | null> {
  const res = await query<{
    id: string;
    email: string;
    username: string;
    display_name: string;
    password_hash: string;
    role: 'admin' | 'moderator';
    status: 'active' | 'suspended';
  }>(
    db,
    `SELECT id, email, username, display_name, password_hash, role, status
     FROM admin_users
     WHERE lower(email) = lower($1)`,
    [email.trim()],
  );
  const r = res.rows[0];
  if (!r) return null;
  return {
    id: r.id,
    email: r.email,
    username: r.username,
    displayName: r.display_name,
    passwordHash: r.password_hash,
    role: r.role,
    status: r.status,
  };
}

export async function createAdminSession(
  db: SqlExecutor,
  adminUserId: string,
  sessionToken: string,
  expiresAt: Date,
): Promise<void> {
  await query(
    db,
    `INSERT INTO admin_sessions (admin_user_id, token_hash, expires_at)
     VALUES ($1, $2, $3)`,
    [adminUserId, sha256Hex(sessionToken), expiresAt],
  );
  await query(db, `UPDATE admin_users SET last_login_at = now() WHERE id = $1`, [adminUserId]);
}

export async function getAdminBySessionToken(
  db: SqlExecutor,
  sessionToken: string,
): Promise<(AdminSessionUser & { permissions: string[] }) | null> {
  const res = await query<{
    id: string;
    email: string;
    username: string;
    display_name: string;
    role: 'admin' | 'moderator';
    permissions: string[];
  }>(
    db,
    `SELECT
       au.id,
       au.email,
       au.username,
       au.display_name,
       au.role,
       ARRAY_AGG(ap.permission ORDER BY ap.permission) AS permissions
     FROM admin_sessions s
     JOIN admin_users au ON au.id = s.admin_user_id
     JOIN admin_permissions ap ON ap.role = au.role
     WHERE s.token_hash = $1
       AND s.revoked_at IS NULL
       AND s.expires_at > now()
       AND au.status = 'active'
     GROUP BY au.id`,
    [sha256Hex(sessionToken)],
  );

  const row = res.rows[0];

  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    permissions: row.permissions ?? [],
  };
}

export async function getAdminOverview(db: SqlExecutor): Promise<AdminOverviewResponse> {
  const [countsRes, reportsRes, logsRes] = await Promise.all([
    query<{
      registered_users: number;
      active_users: number;
      live_rooms: number;
      open_reports: number;
      demo_gift_transactions: number;
    }>(
      db,
      `SELECT
         (SELECT COUNT(*)::INT FROM users) AS registered_users,
         (SELECT COUNT(*)::INT FROM users WHERE status = 'active') AS active_users,
         (SELECT COUNT(*)::INT FROM rooms WHERE status = 'live') AS live_rooms,
         (SELECT COUNT(*)::INT FROM reports WHERE status IN ('open', 'under_review')) AS open_reports,
         (SELECT COUNT(*)::INT FROM gift_transactions) AS demo_gift_transactions`,
    ),
    query<{
      id: string;
      target_type: ReportTargetType;
      target_id: string;
      target_preview: string;
      reason: ReportReason;
      details: string | null;
      status: ReportStatus;
      resolution_note: string | null;
      target_user_id: string | null;
      target_room_id: string | null;
      created_at: Date;
      reviewed_at: Date | null;
      reporter_id: string;
      reporter_username: string | null;
      reporter_display_name: string;
      reporter_avatar_id: string | null;
    }>(
      db,
      `SELECT
         r.id, r.target_type, r.target_id, r.target_preview, r.reason, r.details,
         r.status, r.resolution_note, r.target_user_id, r.target_room_id, r.created_at, r.reviewed_at,
         u.id AS reporter_id, u.username AS reporter_username,
         up.display_name AS reporter_display_name, up.avatar_id AS reporter_avatar_id
       FROM reports r
       JOIN users u ON u.id = r.reporter_user_id
       JOIN user_profiles up ON up.user_id = u.id
       WHERE r.status IN ('open', 'under_review')
       ORDER BY r.created_at DESC
       LIMIT 5`,
    ),
    query<{
      id: string;
      actor_admin_id: string;
      actor_username: string;
      actor_role: 'admin' | 'moderator';
      action: string;
      target_type: string;
      target_id: string;
      reason: string;
      metadata: Record<string, unknown>;
      created_at: Date;
    }>(
      db,
      `SELECT
         l.id, l.actor_admin_id, au.username AS actor_username, l.actor_role,
         l.action, l.target_type, l.target_id, l.reason, l.metadata, l.created_at
       FROM admin_audit_logs l
       JOIN admin_users au ON au.id = l.actor_admin_id
       ORDER BY l.created_at DESC
       LIMIT 5`,
    ),
  ]);

  const counts = countsRes.rows[0]!;
  return {
    metrics: {
      registeredUsers: counts.registered_users,
      activeUsers: counts.active_users,
      liveRooms: counts.live_rooms,
      openReports: counts.open_reports,
      demoGiftTransactions: counts.demo_gift_transactions,
    },
    recentOpenReports: reportsRes.rows.map((r) => ({
      id: r.id,
      targetType: r.target_type,
      targetId: r.target_id,
      targetPreview: r.target_preview,
      reason: r.reason,
      details: r.details,
      status: r.status,
      resolutionNote: r.resolution_note,
      reporter: {
        id: r.reporter_id,
        username: r.reporter_username ?? '',
        displayName: r.reporter_display_name,
        avatarId: resolveAvatarId(r.reporter_avatar_id),
      },
      targetUserId: r.target_user_id,
      targetRoomId: r.target_room_id,
      createdAt: r.created_at.toISOString(),
      reviewedAt: r.reviewed_at ? r.reviewed_at.toISOString() : null,
    })),
    recentAuditLogs: logsRes.rows.map((l) => ({
      id: l.id,
      actorId: l.actor_admin_id,
      actorUsername: l.actor_username,
      actorRole: l.actor_role,
      action: l.action,
      targetType: l.target_type,
      targetId: l.target_id,
      reason: l.reason,
      metadata: l.metadata,
      createdAt: l.created_at.toISOString(),
    })),
  };
}

export async function listAdminUsers(
  db: SqlExecutor,
  params: {
    q?: string;
    status?: UserAccountStatus | 'all';
    role?: PlatformRole | 'all';
    page: number;
    pageSize: number;
  },
): Promise<{ users: AdminUserRow[]; pagination: AdminPagination }> {
  const offset = (params.page - 1) * params.pageSize;
  const search = params.q?.trim() ? `%${params.q.trim()}%` : null;
  const statusFilter = params.status && params.status !== 'all' ? params.status : null;
  const roleFilter = params.role && params.role !== 'all' ? params.role : null;

  const [countRes, rowsRes] = await Promise.all([
    query<{ total: number }>(
      db,
      `SELECT COUNT(*)::INT AS total
       FROM users u
       JOIN user_profiles up ON up.user_id = u.id
       WHERE ($1::TEXT IS NULL OR u.username ILIKE $1 OR up.display_name ILIKE $1 OR u.email ILIKE $1 OR u.id::TEXT = $2)
         AND ($3::TEXT IS NULL OR u.status = $3)
         AND ($4::TEXT IS NULL OR u.role = $4)`,
      [search, params.q?.trim() ?? null, statusFilter, roleFilter],
    ),
    query<{
      id: string;
      username: string | null;
      display_name: string;
      avatar_id: string | null;
      email: string | null;
      auth_provider: DbAuthProvider;
      role: PlatformRole;
      status: UserAccountStatus;
      coin_balance: number;
      reports_against_count: number;
      created_at: Date;
    }>(
      db,
      `SELECT
         u.id,
         u.username,
         up.display_name,
         up.avatar_id,
         u.email,
         u.auth_provider,
         u.role,
         u.status,
         wa.coin_balance,
         (SELECT COUNT(*)::INT FROM reports r WHERE r.target_user_id = u.id) AS reports_against_count,
         u.created_at
       FROM users u
       JOIN user_profiles up ON up.user_id = u.id
       JOIN wallet_accounts wa ON wa.user_id = u.id
       WHERE ($1::TEXT IS NULL OR u.username ILIKE $1 OR up.display_name ILIKE $1 OR u.email ILIKE $1 OR u.id::TEXT = $2)
         AND ($3::TEXT IS NULL OR u.status = $3)
         AND ($4::TEXT IS NULL OR u.role = $4)
       ORDER BY u.created_at DESC
       LIMIT $5 OFFSET $6`,
      [search, params.q?.trim() ?? null, statusFilter, roleFilter, params.pageSize, offset],
    ),
  ]);

  const totalItems = countRes.rows[0]?.total ?? 0;
  return {
    users: rowsRes.rows.map((u) => ({
      id: u.id,
      username: u.username ?? '',
      displayName: u.display_name,
      avatarId: resolveAvatarId(u.avatar_id),
      email: u.email,
      authProvider: u.auth_provider,
      role: u.role ?? 'user',
      status: u.status,
      coinBalance: u.coin_balance,
      reportsAgainstCount: u.reports_against_count,
      createdAt: u.created_at.toISOString(),
    })),
    pagination: {
      page: params.page,
      pageSize: params.pageSize,
      totalItems,
      totalPages: Math.max(1, Math.ceil(totalItems / params.pageSize)),
    },
  };
}

export async function getAdminUserDetail(
  db: SqlExecutor,
  userId: string,
): Promise<AdminUserDetail | null> {
  const userRes = await query<{
    id: string;
    username: string | null;
    display_name: string;
    bio: string;
    avatar_id: string | null;
    email: string | null;
    auth_provider: DbAuthProvider;
    role: PlatformRole;
    status: UserAccountStatus;
    coin_balance: number;
    reports_against_count: number;
    friends_count: number;
    rooms_hosted_count: number;
    active_room_id: string | null;
    created_at: Date;
  }>(
    db,
    `SELECT
       u.id,
       u.username,
       up.display_name,
       up.bio,
       up.avatar_id,
       u.email,
       u.auth_provider,
       u.role,
       u.status,
       wa.coin_balance,
       (SELECT COUNT(*)::INT FROM reports r WHERE r.target_user_id = u.id) AS reports_against_count,
       (SELECT COUNT(*)::INT FROM friendships f WHERE f.user_low_id = u.id OR f.user_high_id = u.id) AS friends_count,
       (SELECT COUNT(*)::INT FROM rooms rm WHERE rm.host_user_id = u.id) AS rooms_hosted_count,
       (SELECT rp.room_id
        FROM room_participants rp
        JOIN rooms rm ON rm.id = rp.room_id
        WHERE rp.user_id = u.id AND rp.left_at IS NULL AND rm.status = 'live'
        ORDER BY rp.joined_at DESC
        LIMIT 1) AS active_room_id,
       u.created_at
     FROM users u
     JOIN user_profiles up ON up.user_id = u.id
     JOIN wallet_accounts wa ON wa.user_id = u.id
     WHERE u.id = $1`,
    [userId],
  );

  const row = userRes.rows[0];
  if (!row) return null;

  const actionsRes = await query<{
    id: string;
    actor_admin_id: string;
    actor_username: string;
    actor_role: 'admin' | 'moderator';
    action: string;
    target_type: string;
    target_id: string;
    reason: string;
    metadata: Record<string, unknown>;
    created_at: Date;
  }>(
    db,
    `SELECT
       l.id, l.actor_admin_id, au.username AS actor_username, l.actor_role,
       l.action, l.target_type, l.target_id, l.reason, l.metadata, l.created_at
     FROM admin_audit_logs l
     JOIN admin_users au ON au.id = l.actor_admin_id
     WHERE l.target_type = 'user' AND l.target_id = $1
     ORDER BY l.created_at DESC
     LIMIT 10`,
    [userId],
  );

  return {
    id: row.id,
    username: row.username ?? '',
    displayName: row.display_name,
    bio: row.bio,
    avatarId: resolveAvatarId(row.avatar_id),
    email: row.email,
    authProvider: row.auth_provider,
    role: row.role ?? 'user',
    status: row.status,
    coinBalance: row.coin_balance,
    reportsAgainstCount: row.reports_against_count,
    friendsCount: row.friends_count,
    roomsHostedCount: row.rooms_hosted_count,
    activeRoomId: row.active_room_id,
    createdAt: row.created_at.toISOString(),
    recentActions: actionsRes.rows.map((l) => ({
      id: l.id,
      actorId: l.actor_admin_id,
      actorUsername: l.actor_username,
      actorRole: l.actor_role,
      action: l.action,
      targetType: l.target_type,
      targetId: l.target_id,
      reason: l.reason,
      metadata: l.metadata,
      createdAt: l.created_at.toISOString(),
    })),
  };
}

export async function adminUpdateUserRole(
  pool: Pool,
  input: {
    actorAdminId: string;
    actorRole: 'admin' | 'moderator';
    targetUserId: string;
    role: PlatformRole;
    reason: string;
  },
): Promise<void> {
  await withTransaction(pool, async (client) => {
    const res = await client.query<{ role: PlatformRole }>(
      `UPDATE users SET role = $2, updated_at = now() WHERE id = $1 RETURNING role`,
      [input.targetUserId, input.role],
    );
    if (res.rowCount === 0) throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');

    await client.query(
      `INSERT INTO admin_audit_logs (actor_admin_id, actor_role, action, target_type, target_id, reason, metadata)
       VALUES ($1, $2, 'user_role_change', 'user', $3, $4, $5::jsonb)`,
      [
        input.actorAdminId,
        input.actorRole,
        input.targetUserId,
        input.reason,
        JSON.stringify({ role: input.role }),
      ],
    );
  });
}

export async function changeAdminOperatorPassword(
  pool: Pool,
  input: {
    adminId: string;
    actorRole: 'admin' | 'moderator';
    currentPassword: string;
    verifyPassword: (plain: string, storedHash: string) => boolean;
    hashPassword: (plain: string) => string;
    newPassword: string;
  },
): Promise<void> {
  await withTransaction(pool, async (client) => {
    const res = await client.query<{ password_hash: string; status: 'active' | 'suspended' }>(
      `SELECT password_hash, status
       FROM admin_users
       WHERE id = $1
       FOR UPDATE`,
      [input.adminId],
    );
    const admin = res.rows[0];
    if (!admin) {
      throw new AppError(404, 'ADMIN_NOT_FOUND', 'Administrator account not found.');
    }
    if (admin.status !== 'active') {
      throw new AppError(403, 'ADMIN_SUSPENDED', 'Administrator account is suspended.');
    }
    if (!input.verifyPassword(input.currentPassword, admin.password_hash)) {
      throw new AppError(401, 'INVALID_ADMIN_CREDENTIALS', 'Current password is incorrect.');
    }

    const nextHash = input.hashPassword(input.newPassword);
    await client.query(
      `UPDATE admin_users SET password_hash = $2, updated_at = now() WHERE id = $1`,
      [input.adminId, nextHash],
    );

    await client.query(
      `INSERT INTO admin_audit_logs (actor_admin_id, actor_role, action, target_type, target_id, reason)
       VALUES ($1, $2, 'admin_password_change', 'admin_user', $3, 'Operator password updated')`,
      [input.adminId, input.actorRole, input.adminId],
    );
  });
}

export async function adminUpdateUserStatus(
  pool: Pool,
  input: {
    actorAdminId: string;
    actorRole: 'admin' | 'moderator';
    targetUserId: string;
    status: UserAccountStatus;
    reason: string;
  },
): Promise<void> {
  await withTransaction(pool, async (client) => {
    const res = await client.query<{ status: UserAccountStatus }>(
      `UPDATE users SET status = $2, updated_at = now() WHERE id = $1 RETURNING status`,
      [input.targetUserId, input.status],
    );
    if (res.rowCount === 0) throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');

    if (input.status !== 'active') {
      await client.query(
        `UPDATE auth_sessions
         SET revoked_at = now(),
             revoke_reason = 'admin_action'
         WHERE user_id = $1 AND revoked_at IS NULL`,
        [input.targetUserId],
      );
      await client.query(
        `UPDATE auth_refresh_tokens
         SET revoked_at = COALESCE(revoked_at, now())
         WHERE user_id = $1 AND revoked_at IS NULL`,
        [input.targetUserId],
      );
      const affectedRooms = await client.query<{ room_id: string }>(
        `UPDATE room_participants
         SET status = 'left',
             left_at = now(),
             seat_index = NULL,
             pending_expires_at = NULL,
             disconnected_at = NULL,
             reconnect_grace_expires_at = NULL,
             updated_at = now()
         WHERE user_id = $1 AND left_at IS NULL
         RETURNING room_id`,
        [input.targetUserId],
      );
      await client.query(
        `UPDATE room_speaker_requests
         SET status = 'cancelled', resolved_at = now()
         WHERE user_id = $1 AND status = 'pending'`,
        [input.targetUserId],
      );
      for (const roomId of [...new Set(affectedRooms.rows.map((r) => r.room_id))]) {
        await client.query(
          `UPDATE rooms r
           SET cached_participant_count = (
                 SELECT COUNT(*)::INT FROM room_participants rp
                 WHERE rp.room_id = $1 AND rp.left_at IS NULL AND rp.status IN ('pending', 'joined')
               ),
               version = version + 1,
               updated_at = now()
           WHERE r.id = $1`,
          [roomId],
        );
      }
    }

    await client.query(
      `INSERT INTO admin_audit_logs (actor_admin_id, actor_role, action, target_type, target_id, reason, metadata)
       VALUES ($1, $2, 'user_status_change', 'user', $3, $4, $5::jsonb)`,
      [
        input.actorAdminId,
        input.actorRole,
        input.targetUserId,
        input.reason,
        JSON.stringify({ status: input.status }),
      ],
    );
  });
}

export async function adminAdjustUserWallet(
  pool: Pool,
  input: {
    actorAdminId: string;
    targetUserId: string;
    delta: number;
    reason: string;
    idempotencyKey?: string;
  },
): Promise<{ walletTransactionId: string; balanceBefore: number; newBalance: number; idempotentReplay: boolean }> {
  const payloadDigest = crypto
    .createHash('sha256')
    .update(JSON.stringify({ targetUserId: input.targetUserId, delta: input.delta, reason: input.reason }))
    .digest('hex');

  try {
    return await withTransaction(pool, async (client) => {
      const walletRes = await client.query<{ coin_balance: number; purchased_diamonds: number; earned_diamonds: number; wallet_debt: number }>(
        `SELECT coin_balance, purchased_diamonds, earned_diamonds, wallet_debt FROM wallet_accounts WHERE user_id = $1 FOR UPDATE`,
        [input.targetUserId],
      );
      const current = walletRes.rows[0]?.coin_balance;
      if (current === undefined) {
        throw new AppError(404, 'WALLET_NOT_FOUND', 'User wallet not found.');
      }

      if (input.idempotencyKey) {
        const existingTx = await client.query<{
          id: string;
          entry_type: string;
          balance_before: number;
          balance_after: number;
          request_payload_hash: string | null;
        }>(
          `SELECT id, entry_type, balance_before, balance_after, request_payload_hash
           FROM wallet_transactions
           WHERE user_id = $1 AND idempotency_key = $2`,
          [input.targetUserId, input.idempotencyKey],
        );
        const existing = existingTx.rows[0];
        if (existing) {
          if (
            existing.entry_type !== 'admin_adjustment' ||
            (existing.request_payload_hash && existing.request_payload_hash !== payloadDigest)
          ) {
            throw new AppError(
              409,
              'IDEMPOTENCY_CONFLICT',
              'Idempotency key was already used with a different wallet adjustment payload.',
            );
          }
          return {
            walletTransactionId: existing.id,
            balanceBefore: existing.balance_before,
            newBalance: existing.balance_after,
            idempotentReplay: true,
          };
        }
      }

      const requestedBalance = current + input.delta;
      if (!Number.isSafeInteger(requestedBalance) || requestedBalance < 0) {
        throw new AppError(409, 'INSUFFICIENT_COINS', 'Adjustment would produce negative balance.');
      }

      const account = walletRes.rows[0]!;
      let purchasedDelta = 0;
      let earnedDelta = 0;
      let debtDelta = 0;
      if (input.delta > 0) {
        const debtPaid = Math.min(account.wallet_debt, input.delta);
        debtDelta = -debtPaid;
        earnedDelta = input.delta - debtPaid;
      } else {
        const amount = -input.delta;
        earnedDelta = -Math.min(account.earned_diamonds, amount);
        purchasedDelta = -(amount + earnedDelta);
      }
      const actualDelta = purchasedDelta + earnedDelta;
      const nextBalance = current + actualDelta;

      await client.query(
        `UPDATE wallet_accounts SET coin_balance = $1, purchased_diamonds = purchased_diamonds + $2,
           earned_diamonds = earned_diamonds + $3, wallet_debt = wallet_debt + $4, updated_at = now()
         WHERE user_id = $5`,
        [nextBalance, purchasedDelta, earnedDelta, debtDelta, input.targetUserId],
      );

      const txRes = await client.query<{ id: string }>(
        `INSERT INTO wallet_transactions
           (user_id, entry_type, status, delta, balance_before, balance_after, purchased_delta, earned_delta, debt_delta,
            description, reference_id, idempotency_key, actor_admin_id, request_payload_hash, metadata)
         VALUES ($1, 'admin_adjustment', 'completed', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb)
         RETURNING id`,
        [
          input.targetUserId,
          actualDelta,
          current,
          nextBalance,
          purchasedDelta,
          earnedDelta,
          debtDelta,
          `Admin adjustment: ${input.reason}`,
          input.actorAdminId,
          input.idempotencyKey ?? null,
          input.actorAdminId,
          input.idempotencyKey ? payloadDigest : null,
          JSON.stringify({ source: 'admin_adjustment', reason: input.reason, requestedDelta: input.delta }),
        ],
      );

      const walletTransactionId = txRes.rows[0]!.id;

      await client.query(
        `INSERT INTO admin_audit_logs (actor_admin_id, actor_role, action, target_type, target_id, reason, metadata)
         VALUES ($1, 'admin', 'wallet_adjustment', 'user', $2, $3, $4::jsonb)`,
        [
          input.actorAdminId,
          input.targetUserId,
          input.reason,
          JSON.stringify({
            delta: input.delta,
            balanceBefore: current,
            balanceAfter: nextBalance,
            walletTransactionId,
          }),
        ],
      );

      return {
        walletTransactionId,
        balanceBefore: current,
        newBalance: nextBalance,
        idempotentReplay: false,
      };
    });
  } catch (error) {
    mapPgError(error);
  }
}

export async function adminForceCloseRoom(
  pool: Pool,
  input: {
    actorAdminId: string;
    actorRole: 'admin' | 'moderator';
    roomId: string;
    reason: string;
  },
): Promise<{ livekitRoomName: string }> {
  return withTransaction(pool, async (client) => {
    const res = await client.query<{ id: string; livekit_room_name: string }>(
      `UPDATE rooms
       SET status = 'ended',
           ended_at = now(),
           ended_by_admin_id = $2,
           cached_participant_count = 0,
           last_activity_at = now(),
           updated_at = now()
       WHERE id = $1 AND status IN ('created', 'live')
       RETURNING id, livekit_room_name`,
      [input.roomId, input.actorAdminId],
    );
    if (!res.rows[0]) {
      throw new AppError(404, 'ROOM_NOT_LIVE', 'Live room not found.');
    }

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
      [input.roomId],
    );
    await client.query(
      `UPDATE room_speaker_requests
       SET status = 'cancelled', resolved_at = now()
       WHERE room_id = $1 AND status = 'pending'`,
      [input.roomId],
    );

    await client.query(
      `INSERT INTO room_moderation_events (room_id, actor_admin_id, action, reason)
       VALUES ($1, $2, 'force_close', $3)`,
      [input.roomId, input.actorAdminId, input.reason],
    );

    await client.query(
      `INSERT INTO admin_audit_logs (actor_admin_id, actor_role, action, target_type, target_id, reason)
       VALUES ($1, $2, 'room_force_close', 'room', $3, $4)`,
      [input.actorAdminId, input.actorRole, input.roomId, input.reason],
    );

    return { livekitRoomName: res.rows[0].livekit_room_name };
  });
}

export async function adminKickRoomParticipant(
  pool: Pool,
  input: {
    actorAdminId: string;
    actorRole: 'admin' | 'moderator';
    roomId: string;
    targetUserId: string;
    reason: string;
  },
): Promise<{ livekitRoomName: string; participantIdentity: string | null }> {
  return withTransaction(pool, async (client) => {
    const roomRes = await client.query<{
      id: string;
      status: RoomStatus;
      host_user_id: string;
      livekit_room_name: string;
    }>(
      `SELECT id, status, host_user_id, livekit_room_name
       FROM rooms
       WHERE id = $1
       FOR UPDATE`,
      [input.roomId],
    );
    const room = roomRes.rows[0];
    if (!room || room.status !== 'live') {
      throw new AppError(404, 'ROOM_NOT_LIVE', 'Live room not found.');
    }

    const participantRes = await client.query<{
      id: string;
      role: RoomRole;
      livekit_identity: string | null;
    }>(
      `SELECT id, role, livekit_identity
       FROM room_participants
       WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL
       FOR UPDATE`,
      [input.roomId, input.targetUserId],
    );
    const participant = participantRes.rows[0];
    if (!participant) {
      throw new AppError(404, 'PARTICIPANT_NOT_FOUND', 'Active room participant not found.');
    }
    if (participant.role === 'host' || room.host_user_id === input.targetUserId) {
      throw new AppError(400, 'CANNOT_KICK_HOST', 'Force-close the room instead of kicking the host.');
    }

    await client.query(
      `UPDATE room_participants
       SET status = 'removed', left_at = now(), seat_index = NULL, is_muted = TRUE, updated_at = now()
       WHERE id = $1`,
      [participant.id],
    );

    await client.query(
      `UPDATE rooms
       SET cached_participant_count = (
             SELECT COUNT(*)::INT FROM room_participants WHERE room_id = $1 AND left_at IS NULL
           ),
           last_activity_at = now(),
           updated_at = now()
       WHERE id = $1`,
      [input.roomId],
    );

    await client.query(
      `INSERT INTO room_moderation_events (room_id, actor_admin_id, target_user_id, action, reason)
       VALUES ($1, $2, $3, 'kick', $4)`,
      [input.roomId, input.actorAdminId, input.targetUserId, input.reason],
    );

    await client.query(
      `INSERT INTO admin_audit_logs (actor_admin_id, actor_role, action, target_type, target_id, reason, metadata)
       VALUES ($1, $2, 'room_participant_kick', 'room', $3, $4, $5::jsonb)`,
      [
        input.actorAdminId,
        input.actorRole,
        input.roomId,
        input.reason,
        JSON.stringify({ targetUserId: input.targetUserId }),
      ],
    );

    return {
      livekitRoomName: room.livekit_room_name,
      participantIdentity: participant.livekit_identity,
    };
  });
}

export async function getAdminRoomDetail(
  db: SqlExecutor,
  roomId: string,
): Promise<AdminRoomDetail | null> {
  const roomRes = await query<{
    id: string;
    title: string;
    topic_note: string | null;
    category: RoomCategory;
    status: RoomStatus;
    max_speakers: number;
    speaker_count: number;
    participant_count: number;
    open_reports_count: number;
    host_id: string;
    host_username: string | null;
    host_display_name: string;
    host_avatar_id: string | null;
    started_at: Date;
    ended_at: Date | null;
  }>(
    db,
    `SELECT
       r.id, r.title, r.topic_note, r.category, r.status, r.max_speakers, r.started_at, r.ended_at,
       COUNT(rp.id) FILTER (WHERE rp.left_at IS NULL AND rp.seat_index IS NOT NULL)::INT AS speaker_count,
       COUNT(rp.id) FILTER (WHERE rp.left_at IS NULL)::INT AS participant_count,
       (SELECT COUNT(*)::INT FROM reports rep WHERE rep.target_room_id = r.id AND rep.status IN ('open', 'under_review')) AS open_reports_count,
       h.id AS host_id, h.username AS host_username, hp.display_name AS host_display_name, hp.avatar_id AS host_avatar_id
     FROM rooms r
     JOIN users h ON h.id = r.host_user_id
     JOIN user_profiles hp ON hp.user_id = h.id
     LEFT JOIN room_participants rp ON rp.room_id = r.id
     WHERE r.id = $1
     GROUP BY r.id, h.id, hp.user_id`,
    [roomId],
  );

  const row = roomRes.rows[0];
  if (!row) return null;

  const [participantsRes, messagesRes, reportsRes] = await Promise.all([
    query<{
      user_id: string;
      username: string | null;
      display_name: string;
      avatar_id: string | null;
      role: RoomRole;
      seat_index: number | null;
      is_muted: boolean;
      joined_at: Date;
    }>(
      db,
      `SELECT
         rp.user_id, u.username, up.display_name, up.avatar_id,
         rp.role, rp.seat_index, rp.is_muted, rp.joined_at
       FROM room_participants rp
       JOIN users u ON u.id = rp.user_id
       JOIN user_profiles up ON up.user_id = u.id
       WHERE rp.room_id = $1 AND rp.left_at IS NULL
       ORDER BY (rp.seat_index IS NULL), rp.seat_index ASC NULLS LAST, rp.joined_at ASC`,
      [roomId],
    ),
    query<{
      id: string;
      room_id: string;
      kind: 'text' | 'gift' | 'system';
      body: string;
      created_at: Date;
      sender_id: string;
      sender_username: string | null;
      sender_display_name: string;
      sender_avatar_id: string | null;
    }>(
      db,
      `SELECT
         rm.id, rm.room_id, rm.kind, rm.body, rm.created_at,
         u.id AS sender_id, u.username AS sender_username,
         up.display_name AS sender_display_name, up.avatar_id AS sender_avatar_id
       FROM room_messages rm
       JOIN users u ON u.id = rm.sender_user_id
       JOIN user_profiles up ON up.user_id = u.id
       WHERE rm.room_id = $1
       ORDER BY rm.created_at DESC
       LIMIT 30`,
      [roomId],
    ),
    query<{
      id: string;
      target_type: ReportTargetType;
      target_id: string;
      target_preview: string;
      reason: ReportReason;
      details: string | null;
      status: ReportStatus;
      resolution_note: string | null;
      target_user_id: string | null;
      target_room_id: string | null;
      created_at: Date;
      reviewed_at: Date | null;
      reporter_id: string;
      reporter_username: string | null;
      reporter_display_name: string;
      reporter_avatar_id: string | null;
    }>(
      db,
      `SELECT
         r.id, r.target_type, r.target_id, r.target_preview, r.reason, r.details,
         r.status, r.resolution_note, r.target_user_id, r.target_room_id, r.created_at, r.reviewed_at,
         u.id AS reporter_id, u.username AS reporter_username,
         up.display_name AS reporter_display_name, up.avatar_id AS reporter_avatar_id
       FROM reports r
       JOIN users u ON u.id = r.reporter_user_id
       JOIN user_profiles up ON up.user_id = u.id
       WHERE r.target_room_id = $1
       ORDER BY r.created_at DESC
       LIMIT 20`,
      [roomId],
    ),
  ]);

  const participants: RoomParticipant[] = participantsRes.rows.map((p) => ({
    userId: p.user_id,
    username: p.username ?? '',
    displayName: p.display_name,
    avatarId: resolveAvatarId(p.avatar_id),
    role: p.role,
    seatIndex: p.seat_index,
    isMuted: p.is_muted,
    isSpeaking: false,
    joinedAt: p.joined_at.toISOString(),
  }));

  const recentMessages: RoomChatMessage[] = messagesRes.rows
    .slice()
    .reverse()
    .map((m) => ({
      id: m.id,
      roomId: m.room_id,
      kind: m.kind,
      sender: {
        id: m.sender_id,
        username: m.sender_username ?? '',
        displayName: m.sender_display_name,
        avatarId: resolveAvatarId(m.sender_avatar_id),
      },
      body: m.body,
      createdAt: m.created_at.toISOString(),
    }));

  const reports: AdminReportRow[] = reportsRes.rows.map((r) => ({
    id: r.id,
    targetType: r.target_type,
    targetId: r.target_id,
    targetPreview: r.target_preview,
    reason: r.reason,
    details: r.details,
    status: r.status,
    resolutionNote: r.resolution_note,
    reporter: {
      id: r.reporter_id,
      username: r.reporter_username ?? '',
      displayName: r.reporter_display_name,
      avatarId: resolveAvatarId(r.reporter_avatar_id),
    },
    targetUserId: r.target_user_id,
    targetRoomId: r.target_room_id,
    createdAt: r.created_at.toISOString(),
    reviewedAt: r.reviewed_at ? r.reviewed_at.toISOString() : null,
  }));

  return {
    id: row.id,
    title: row.title,
    topicNote: row.topic_note,
    category: row.category,
    status: row.status,
    maxSpeakers: row.max_speakers,
    speakerCount: row.speaker_count,
    participantCount: row.participant_count,
    openReportsCount: row.open_reports_count,
    host: {
      id: row.host_id,
      username: row.host_username ?? '',
      displayName: row.host_display_name,
      avatarId: resolveAvatarId(row.host_avatar_id),
    },
    startedAt: row.started_at.toISOString(),
    endedAt: row.ended_at ? row.ended_at.toISOString() : null,
    participants,
    recentMessages,
    reports,
  };
}

export async function resolveAdminReport(
  pool: Pool,
  input: {
    reportId: string;
    actorAdminId: string;
    actorRole: 'admin' | 'moderator';
    status: 'under_review' | 'resolved' | 'dismissed';
    resolutionNote: string;
    linkedAction: 'none' | 'suspend_user' | 'ban_user' | 'close_room';
  },
): Promise<void> {
  await withTransaction(pool, async (client) => {
    const repRes = await client.query<{
      target_user_id: string | null;
      target_room_id: string | null;
    }>(
      `UPDATE reports
       SET status = $2,
           reviewed_by_admin_id = $3,
           resolution_note = $4,
           reviewed_at = now()
       WHERE id = $1
       RETURNING target_user_id, target_room_id`,
      [input.reportId, input.status, input.actorAdminId, input.resolutionNote],
    );

    const report = repRes.rows[0];
    if (!report) throw new AppError(404, 'REPORT_NOT_FOUND', 'Report not found.');

    if (
      (input.linkedAction === 'suspend_user' || input.linkedAction === 'ban_user') &&
      report.target_user_id
    ) {
      const nextStatus: UserAccountStatus =
        input.linkedAction === 'ban_user' ? 'banned' : 'suspended';
      await client.query(`UPDATE users SET status = $2, updated_at = now() WHERE id = $1`, [
        report.target_user_id,
        nextStatus,
      ]);
      await client.query(
        `UPDATE auth_sessions
         SET revoked_at = now(),
             revoke_reason = 'admin_action'
         WHERE user_id = $1 AND revoked_at IS NULL`,
        [report.target_user_id],
      );
      await client.query(
        `UPDATE auth_refresh_tokens
         SET revoked_at = COALESCE(revoked_at, now())
         WHERE user_id = $1 AND revoked_at IS NULL`,
        [report.target_user_id],
      );
      const affectedRooms = await client.query<{ room_id: string }>(
        `UPDATE room_participants
         SET status = 'left',
             left_at = now(),
             seat_index = NULL,
             pending_expires_at = NULL,
             disconnected_at = NULL,
             reconnect_grace_expires_at = NULL,
             updated_at = now()
         WHERE user_id = $1 AND left_at IS NULL
         RETURNING room_id`,
        [report.target_user_id],
      );
      await client.query(
        `UPDATE room_speaker_requests
         SET status = 'cancelled', resolved_at = now()
         WHERE user_id = $1 AND status = 'pending'`,
        [report.target_user_id],
      );
      for (const roomId of [...new Set(affectedRooms.rows.map((r) => r.room_id))]) {
        await client.query(
          `UPDATE rooms r
           SET cached_participant_count = (
                 SELECT COUNT(*)::INT FROM room_participants rp
                 WHERE rp.room_id = $1 AND rp.left_at IS NULL AND rp.status IN ('pending', 'joined')
               ),
               version = version + 1,
               updated_at = now()
           WHERE r.id = $1`,
          [roomId],
        );
      }
    }

    if (input.linkedAction === 'close_room' && report.target_room_id) {
      await client.query(
        `UPDATE rooms
         SET status = 'ended',
             ended_at = now(),
             ended_by_admin_id = $2,
             cached_participant_count = 0,
             version = version + 1,
             last_activity_at = now(),
             updated_at = now()
         WHERE id = $1 AND status IN ('created', 'live')`,
        [report.target_room_id, input.actorAdminId],
      );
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
        [report.target_room_id],
      );
      await client.query(
        `UPDATE room_speaker_requests
         SET status = 'cancelled', resolved_at = now()
         WHERE room_id = $1 AND status = 'pending'`,
        [report.target_room_id],
      );
    }

    await client.query(
      `INSERT INTO admin_audit_logs (actor_admin_id, actor_role, action, target_type, target_id, reason, metadata)
       VALUES ($1, $2, 'report_resolved', 'report', $3, $4, $5::jsonb)`,
      [
        input.actorAdminId,
        input.actorRole,
        input.reportId,
        input.resolutionNote,
        JSON.stringify({ status: input.status, linkedAction: input.linkedAction }),
      ],
    );
  });
}

export async function listAdminRooms(
  db: SqlExecutor,
  params: {
    q?: string;
    status?: RoomStatus | 'all';
    category?: RoomCategory | 'all';
    page: number;
    pageSize: number;
  },
): Promise<{ rooms: AdminRoomRow[]; pagination: AdminPagination }> {
  const offset = (params.page - 1) * params.pageSize;
  const search = params.q?.trim() ? `%${params.q.trim()}%` : null;
  const statusFilter = params.status && params.status !== 'all' ? params.status : null;
  const categoryFilter = params.category && params.category !== 'all' ? params.category : null;

  const [countRes, rowsRes] = await Promise.all([
    query<{ total: number }>(
      db,
      `SELECT COUNT(*)::INT AS total
       FROM rooms r
       JOIN users h ON h.id = r.host_user_id
       WHERE ($1::TEXT IS NULL OR r.title ILIKE $1 OR h.username ILIKE $1)
         AND ($2::TEXT IS NULL OR r.status = $2)
         AND ($3::TEXT IS NULL OR r.category = $3)`,
      [search, statusFilter, categoryFilter],
    ),
    query<{
      id: string;
      title: string;
      category: RoomCategory;
      status: RoomStatus;
      max_speakers: number;
      speaker_count: number;
      participant_count: number;
      open_reports_count: number;
      host_id: string;
      host_username: string | null;
      host_display_name: string;
      host_avatar_id: string | null;
      started_at: Date;
      ended_at: Date | null;
    }>(
      db,
      `SELECT
         r.id, r.title, r.category, r.status, r.max_speakers, r.started_at, r.ended_at,
         COUNT(rp.id) FILTER (WHERE rp.left_at IS NULL AND rp.seat_index IS NOT NULL)::INT AS speaker_count,
         COUNT(rp.id) FILTER (WHERE rp.left_at IS NULL)::INT AS participant_count,
         (SELECT COUNT(*)::INT FROM reports rep WHERE rep.target_room_id = r.id AND rep.status IN ('open', 'under_review')) AS open_reports_count,
         h.id AS host_id, h.username AS host_username, hp.display_name AS host_display_name, hp.avatar_id AS host_avatar_id
       FROM rooms r
       JOIN users h ON h.id = r.host_user_id
       JOIN user_profiles hp ON hp.user_id = h.id
       LEFT JOIN room_participants rp ON rp.room_id = r.id
       WHERE ($1::TEXT IS NULL OR r.title ILIKE $1 OR h.username ILIKE $1)
         AND ($2::TEXT IS NULL OR r.status = $2)
         AND ($3::TEXT IS NULL OR r.category = $3)
       GROUP BY r.id, h.id, hp.user_id
       ORDER BY r.started_at DESC
       LIMIT $4 OFFSET $5`,
      [search, statusFilter, categoryFilter, params.pageSize, offset],
    ),
  ]);

  const totalItems = countRes.rows[0]?.total ?? 0;
  return {
    rooms: rowsRes.rows.map((r) => ({
      id: r.id,
      title: r.title,
      category: r.category,
      status: r.status,
      maxSpeakers: r.max_speakers,
      speakerCount: r.speaker_count,
      participantCount: r.participant_count,
      openReportsCount: r.open_reports_count,
      host: {
        id: r.host_id,
        username: r.host_username ?? '',
        displayName: r.host_display_name,
        avatarId: resolveAvatarId(r.host_avatar_id),
      },
      startedAt: r.started_at.toISOString(),
      endedAt: r.ended_at ? r.ended_at.toISOString() : null,
    })),
    pagination: {
      page: params.page,
      pageSize: params.pageSize,
      totalItems,
      totalPages: Math.max(1, Math.ceil(totalItems / params.pageSize)),
    },
  };
}

export async function listAdminTransactions(
  db: SqlExecutor,
  params: {
    q?: string;
    entryType?: WalletTransaction['entryType'] | 'all';
    page: number;
    pageSize: number;
  },
): Promise<{ transactions: AdminTransactionRow[]; pagination: AdminPagination }> {
  const offset = (params.page - 1) * params.pageSize;
  const search = params.q?.trim() ? `%${params.q.trim()}%` : null;
  const entryType = params.entryType && params.entryType !== 'all' ? params.entryType : null;

  const [countRes, rowsRes] = await Promise.all([
    query<{ total: number }>(
      db,
      `SELECT COUNT(*)::INT AS total
       FROM wallet_transactions wt
       JOIN users u ON u.id = wt.user_id
       WHERE ($1::TEXT IS NULL OR u.username ILIKE $1 OR wt.reference_id ILIKE $1)
         AND ($2::TEXT IS NULL OR wt.entry_type = $2)`,
      [search, entryType],
    ),
    query<{
      id: string;
      user_id: string;
      username: string | null;
      display_name: string;
      entry_type: WalletTransaction['entryType'];
      delta: number;
      balance_after: number;
      description: string;
      reference_id: string | null;
      created_at: Date;
    }>(
      db,
      `SELECT
         wt.id, wt.user_id, u.username, up.display_name,
         wt.entry_type, wt.delta, wt.balance_after, wt.description, wt.reference_id, wt.created_at
       FROM wallet_transactions wt
       JOIN users u ON u.id = wt.user_id
       JOIN user_profiles up ON up.user_id = u.id
       WHERE ($1::TEXT IS NULL OR u.username ILIKE $1 OR wt.reference_id ILIKE $1)
         AND ($2::TEXT IS NULL OR wt.entry_type = $2)
       ORDER BY wt.created_at DESC
       LIMIT $3 OFFSET $4`,
      [search, entryType, params.pageSize, offset],
    ),
  ]);

  const totalItems = countRes.rows[0]?.total ?? 0;
  return {
    transactions: rowsRes.rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      username: r.username ?? '',
      displayName: r.display_name,
      entryType: r.entry_type,
      delta: r.delta,
      balanceAfter: r.balance_after,
      description: r.description,
      referenceId: r.reference_id,
      createdAt: r.created_at.toISOString(),
    })),
    pagination: {
      page: params.page,
      pageSize: params.pageSize,
      totalItems,
      totalPages: Math.max(1, Math.ceil(totalItems / params.pageSize)),
    },
  };
}

export async function upsertAdminGift(
  pool: Pool,
  input: {
    actorAdminId: string;
    giftId?: string;
    name: string;
    description: string;
    iconKey: string;
    coinCost: number;
    tier: 'standard' | 'featured';
    category?: GiftCategory;
    displayOrder?: number;
    active: boolean;
  },
): Promise<GiftCatalogItem> {
  const category: GiftCategory = input.category ?? 'appreciation';
  const displayOrder = input.displayOrder ?? 100;
  try {
    return await withTransaction(pool, async (client) => {
      const res = input.giftId
        ? await client.query<{
          id: string;
          name: string;
          description: string;
          icon_key: string;
          coin_cost: number;
          tier: 'standard' | 'featured';
          category: GiftCategory;
          display_order: number;
          active: boolean;
        }>(
          `UPDATE gifts
             SET name = $2,
                 description = $3,
                 icon_key = $4,
                 coin_cost = $5,
                 tier = $6,
                 category = $7,
                 display_order = $8,
                 active = $9,
                 updated_at = now()
             WHERE id = $1
             RETURNING id, name, description, icon_key, coin_cost, tier, category, display_order, active`,
          [
            input.giftId,
            input.name,
            input.description,
            input.iconKey,
            input.coinCost,
            input.tier,
            category,
            displayOrder,
            input.active,
          ],
        )
        : await client.query<{
          id: string;
          name: string;
          description: string;
          icon_key: string;
          coin_cost: number;
          tier: 'standard' | 'featured';
          category: GiftCategory;
          display_order: number;
          active: boolean;
        }>(
          `INSERT INTO gifts (name, description, icon_key, coin_cost, tier, category, display_order, active)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             RETURNING id, name, description, icon_key, coin_cost, tier, category, display_order, active`,
          [
            input.name,
            input.description,
            input.iconKey,
            input.coinCost,
            input.tier,
            category,
            displayOrder,
            input.active,
          ],
        );

      const gift = res.rows[0];
      if (!gift) throw new AppError(404, 'GIFT_NOT_FOUND', 'Gift not found.');

      await client.query(
        `INSERT INTO admin_audit_logs (actor_admin_id, actor_role, action, target_type, target_id, reason, metadata)
         VALUES ($1, 'admin', 'gift_updated', 'gift', $2, $3, $4::jsonb)`,
        [
          input.actorAdminId,
          gift.id,
          `${input.giftId ? 'Updated' : 'Created'} virtual gift "${gift.name}"`,
          JSON.stringify({
            coinCost: gift.coin_cost,
            category: gift.category,
            displayOrder: gift.display_order,
            active: gift.active,
          }),
        ],
      );

      return {
        id: gift.id,
        name: gift.name,
        description: gift.description,
        iconKey: gift.icon_key,
        coinCost: gift.coin_cost,
        tier: gift.tier,
        category: gift.category,
        displayOrder: gift.display_order,
        active: gift.active,
      };
    });
  } catch (error) {
    mapPgError(error, {
      gifts_name_key: { message: 'A gift with that name already exists.' },
    });
  }
}

export async function getAdminPlatformSettings(db: SqlExecutor): Promise<AdminPlatformSettings> {
  const res = await query<{
    welcome_demo_coins: number;
    demo_refill_amount: number;
    demo_refill_cooldown_hours: number;
    room_chat_messages_per_10s: number;
    updated_at: Date;
  }>(
    db,
    `SELECT
       welcome_demo_coins, demo_refill_amount, demo_refill_cooldown_hours,
       room_chat_messages_per_10s, updated_at
     FROM platform_settings WHERE id = 1`,
  );
  const row = res.rows[0]!;
  return {
    welcomeDemoCoins: row.welcome_demo_coins,
    demoRefillAmount: row.demo_refill_amount,
    demoRefillCooldownHours: row.demo_refill_cooldown_hours,
    roomChatMessagesPer10s: row.room_chat_messages_per_10s,
    updatedAt: row.updated_at.toISOString(),
  };
}

export async function updateAdminPlatformSettings(
  pool: Pool,
  input: {
    actorAdminId: string;
    welcomeDemoCoins: number;
    demoRefillAmount: number;
    demoRefillCooldownHours: number;
    roomChatMessagesPer10s: number;
    reason: string;
  },
): Promise<AdminPlatformSettings> {
  return withTransaction(pool, async (client) => {
    const res = await client.query<{
      welcome_demo_coins: number;
      demo_refill_amount: number;
      demo_refill_cooldown_hours: number;
      room_chat_messages_per_10s: number;
      updated_at: Date;
    }>(
      `UPDATE platform_settings
       SET welcome_demo_coins = $1,
           demo_refill_amount = $2,
           demo_refill_cooldown_hours = $3,
           room_chat_messages_per_10s = $4,
           updated_by_admin_id = $5,
           updated_at = now()
       WHERE id = 1
       RETURNING welcome_demo_coins, demo_refill_amount, demo_refill_cooldown_hours,
                 room_chat_messages_per_10s, updated_at`,
      [
        input.welcomeDemoCoins,
        input.demoRefillAmount,
        input.demoRefillCooldownHours,
        input.roomChatMessagesPer10s,
        input.actorAdminId,
      ],
    );
    const row = res.rows[0]!;

    await client.query(
      `INSERT INTO admin_audit_logs (actor_admin_id, actor_role, action, target_type, target_id, reason)
       VALUES ($1, 'admin', 'settings_updated', 'platform_settings', '1', $2)`,
      [input.actorAdminId, input.reason],
    );

    return {
      welcomeDemoCoins: row.welcome_demo_coins,
      demoRefillAmount: row.demo_refill_amount,
      demoRefillCooldownHours: row.demo_refill_cooldown_hours,
      roomChatMessagesPer10s: row.room_chat_messages_per_10s,
      updatedAt: row.updated_at.toISOString(),
    };
  });
}

export async function listAdminReports(
  db: SqlExecutor,
  params: {
    q?: string;
    status?: ReportStatus | 'all';
    targetType?: ReportTargetType | 'all';
    page: number;
    pageSize: number;
  },
): Promise<{ reports: AdminReportRow[]; pagination: AdminPagination }> {
  const offset = (params.page - 1) * params.pageSize;
  const search = params.q?.trim() ? `%${params.q.trim()}%` : null;
  const statusFilter = params.status && params.status !== 'all' ? params.status : null;
  const typeFilter = params.targetType && params.targetType !== 'all' ? params.targetType : null;

  const [countRes, rowsRes] = await Promise.all([
    query<{ total: number }>(
      db,
      `SELECT COUNT(*)::INT AS total
       FROM reports r
       JOIN users u ON u.id = r.reporter_user_id
       WHERE ($1::TEXT IS NULL OR r.target_preview ILIKE $1 OR u.username ILIKE $1)
         AND ($2::TEXT IS NULL OR r.status = $2)
         AND ($3::TEXT IS NULL OR r.target_type = $3)`,
      [search, statusFilter, typeFilter],
    ),
    query<{
      id: string;
      target_type: ReportTargetType;
      target_id: string;
      target_preview: string;
      reason: ReportReason;
      details: string | null;
      status: ReportStatus;
      resolution_note: string | null;
      target_user_id: string | null;
      target_room_id: string | null;
      created_at: Date;
      reviewed_at: Date | null;
      reporter_id: string;
      reporter_username: string | null;
      reporter_display_name: string;
      reporter_avatar_id: string | null;
    }>(
      db,
      `SELECT
         r.id, r.target_type, r.target_id, r.target_preview, r.reason, r.details,
         r.status, r.resolution_note, r.target_user_id, r.target_room_id, r.created_at, r.reviewed_at,
         u.id AS reporter_id, u.username AS reporter_username,
         up.display_name AS reporter_display_name, up.avatar_id AS reporter_avatar_id
       FROM reports r
       JOIN users u ON u.id = r.reporter_user_id
       JOIN user_profiles up ON up.user_id = u.id
       WHERE ($1::TEXT IS NULL OR r.target_preview ILIKE $1 OR u.username ILIKE $1)
         AND ($2::TEXT IS NULL OR r.status = $2)
         AND ($3::TEXT IS NULL OR r.target_type = $3)
       ORDER BY r.created_at DESC
       LIMIT $4 OFFSET $5`,
      [search, statusFilter, typeFilter, params.pageSize, offset],
    ),
  ]);

  const totalItems = countRes.rows[0]?.total ?? 0;
  return {
    reports: rowsRes.rows.map((r) => ({
      id: r.id,
      targetType: r.target_type,
      targetId: r.target_id,
      targetPreview: r.target_preview,
      reason: r.reason,
      details: r.details,
      status: r.status,
      resolutionNote: r.resolution_note,
      reporter: {
        id: r.reporter_id,
        username: r.reporter_username ?? '',
        displayName: r.reporter_display_name,
        avatarId: resolveAvatarId(r.reporter_avatar_id),
      },
      targetUserId: r.target_user_id,
      targetRoomId: r.target_room_id,
      createdAt: r.created_at.toISOString(),
      reviewedAt: r.reviewed_at ? r.reviewed_at.toISOString() : null,
    })),
    pagination: {
      page: params.page,
      pageSize: params.pageSize,
      totalItems,
      totalPages: Math.max(1, Math.ceil(totalItems / params.pageSize)),
    },
  };
}

export async function listAdminGifts(
  db: SqlExecutor,
  params: { status?: 'all' | 'active' | 'inactive'; page: number; pageSize: number },
): Promise<{ gifts: GiftCatalogItem[]; pagination: AdminPagination }> {
  const offset = (params.page - 1) * params.pageSize;
  const activeFilter =
    params.status === 'active' ? true : params.status === 'inactive' ? false : null;

  const [countRes, rowsRes] = await Promise.all([
    query<{ total: number }>(
      db,
      `SELECT COUNT(*)::INT AS total
       FROM gifts
       WHERE ($1::BOOLEAN IS NULL OR active = $1)`,
      [activeFilter],
    ),
    query<{
      id: string;
      name: string;
      description: string;
      icon_key: string;
      coin_cost: number;
      tier: 'standard' | 'featured';
      category: GiftCategory;
      display_order: number;
      active: boolean;
    }>(
      db,
      `SELECT id, name, description, icon_key, coin_cost, tier, category, display_order, active
       FROM gifts
       WHERE ($1::BOOLEAN IS NULL OR active = $1)
       ORDER BY display_order ASC, coin_cost ASC, name ASC
       LIMIT $2 OFFSET $3`,
      [activeFilter, params.pageSize, offset],
    ),
  ]);

  const totalItems = countRes.rows[0]?.total ?? 0;
  return {
    gifts: rowsRes.rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      iconKey: r.icon_key,
      coinCost: r.coin_cost,
      tier: r.tier,
      category: r.category,
      displayOrder: r.display_order,
      active: r.active,
    })),
    pagination: {
      page: params.page,
      pageSize: params.pageSize,
      totalItems,
      totalPages: Math.max(1, Math.ceil(totalItems / params.pageSize)),
    },
  };
}

export async function listAdminAuditLogs(
  db: SqlExecutor,
  params: { q?: string; action?: string; page: number; pageSize: number },
): Promise<{ logs: AdminAuditLogItem[]; pagination: AdminPagination }> {
  const offset = (params.page - 1) * params.pageSize;
  const search = params.q?.trim() ? `%${params.q.trim()}%` : null;
  const action = params.action && params.action !== 'all' ? params.action : null;

  const [countRes, rowsRes] = await Promise.all([
    query<{ total: number }>(
      db,
      `SELECT COUNT(*)::INT AS total
       FROM admin_audit_logs l
       JOIN admin_users au ON au.id = l.actor_admin_id
       WHERE ($1::TEXT IS NULL OR au.username ILIKE $1 OR l.target_id ILIKE $1 OR l.reason ILIKE $1)
         AND ($2::TEXT IS NULL OR l.action = $2)`,
      [search, action],
    ),
    query<{
      id: string;
      actor_admin_id: string;
      actor_username: string;
      actor_role: 'admin' | 'moderator';
      action: string;
      target_type: string;
      target_id: string;
      reason: string;
      metadata: Record<string, unknown>;
      created_at: Date;
    }>(
      db,
      `SELECT
         l.id, l.actor_admin_id, au.username AS actor_username, l.actor_role,
         l.action, l.target_type, l.target_id, l.reason, l.metadata, l.created_at
       FROM admin_audit_logs l
       JOIN admin_users au ON au.id = l.actor_admin_id
       WHERE ($1::TEXT IS NULL OR au.username ILIKE $1 OR l.target_id ILIKE $1 OR l.reason ILIKE $1)
         AND ($2::TEXT IS NULL OR l.action = $2)
       ORDER BY l.created_at DESC
       LIMIT $3 OFFSET $4`,
      [search, action, params.pageSize, offset],
    ),
  ]);

  const totalItems = countRes.rows[0]?.total ?? 0;
  return {
    logs: rowsRes.rows.map((l) => ({
      id: l.id,
      actorId: l.actor_admin_id,
      actorUsername: l.actor_username,
      actorRole: l.actor_role,
      action: l.action,
      targetType: l.target_type,
      targetId: l.target_id,
      reason: l.reason,
      metadata: l.metadata,
      createdAt: l.created_at.toISOString(),
    })),
    pagination: {
      page: params.page,
      pageSize: params.pageSize,
      totalItems,
      totalPages: Math.max(1, Math.ceil(totalItems / params.pageSize)),
    },
  };
}
