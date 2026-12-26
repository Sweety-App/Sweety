import crypto from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { query } from '../../database/connection/pool.js';
import {
  adminAdjustUserWallet,
  createAdminSession,
  getAdminBySessionToken,
  getAdminOperatorByEmail,
  listAdminGifts,
  listAdminTransactions,
  upsertAdminGift,
} from '../../database/queries/admin.queries.js';
import { sha256Hex } from '../../database/queries/auth.queries.js';
import { reverseGiftTransaction } from '../xp/xp.service.js';
import {
  type AdminSessionUser,
  adminGiftUpsertSchema,
  adminLoginSchema,
  adminReasonSchema,
  adminWalletAdjustSchema,
} from '../../types/contracts.js';
import { AppError } from '../../utils/errors.js';

const ADMIN_SESSION_COOKIE = 'tweo_admin_session';
const ADMIN_SESSION_TTL_MS = 12 * 3_600_000;

export function hashAdminPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyAdminPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, hexDigest] = parts;
  if (!salt || !hexDigest) return false;
  try {
    const expected = Buffer.from(hexDigest, 'hex');
    const actual = crypto.scryptSync(password, salt, expected.length);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function parseCookieHeader(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function extractAdminSessionToken(request: FastifyRequest): string | null {
  const headerToken = request.headers['x-admin-session'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  const authHeader = request.headers.authorization;
  if (typeof authHeader === 'string') {
    const match = authHeader.trim().match(/^Admin\s+(.+)$/i);
    if (match?.[1]) return match[1].trim();
  }
  return parseCookieHeader(request.headers.cookie, ADMIN_SESSION_COOKIE);
}

export function createRequireAdminPermission(pool: Pool) {
  return (permission: string, requireFullAdminRole = false) => {
    return async (
      request: FastifyRequest & { adminOperator?: AdminSessionUser & { permissions: string[] } },
    ) => {
      const token = extractAdminSessionToken(request);
      if (!token) {
        throw new AppError(401, 'ADMIN_UNAUTHORIZED', 'Administrator authentication required.');
      }
      const operator = await getAdminBySessionToken(pool, token);
      if (!operator) {
        throw new AppError(401, 'ADMIN_UNAUTHORIZED', 'Invalid or expired administrator session.');
      }
      if (requireFullAdminRole && operator.role !== 'admin') {
        throw new AppError(403, 'ADMIN_ROLE_REQUIRED', 'Full admin role is required.');
      }
      if (!operator.permissions.includes(permission)) {
        throw new AppError(403, 'FORBIDDEN', 'Missing required administrative permission.');
      }
      request.adminOperator = operator;
    };
  };
}

const userIdParamSchema = z.object({
  userId: z.string().uuid('Invalid user ID.'),
});

const giftIdParamSchema = z.object({
  giftId: z.string().uuid('Invalid gift ID.'),
});

const adminWalletGrantSchema = z
  .object({
    targetUserId: z.string().uuid('Invalid target user ID.'),
    amount: z
      .number()
      .int()
      .min(1, 'Diamond grant must be at least 1 diamond.')
      .max(100000, 'Diamond grant cannot exceed 100,000 diamonds.'),
    reason: adminReasonSchema,
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
  })
  .strict();

const giftTransactionIdParamSchema = z.object({
  giftTransactionId: z.string().uuid('Invalid gift transaction ID.'),
});

const adminGiftQuerySchema = z.object({
  status: z.enum(['all', 'active', 'inactive']).optional().default('all'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const adminTxQuerySchema = z.object({
  q: z.string().trim().max(128).optional(),
  entryType: z
    .enum([
      'all', 'welcome_grant', 'demo_topup', 'gift_purchase', 'gift_sent', 'gift_received',
      'diamond_purchase', 'recharge_bonus', 'task_reward', 'milestone_reward',
      'daily_reward', 'referral_reward', 'background_purchase', 'refund', 'admin_adjustment',
    ])
    .optional()
    .default('all'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export interface AdminWalletRoutesDeps {
  pool: Pool;
  env: AppEnv;
}

export function registerAdminEconomyRoutes(
  app: FastifyInstance,
  deps: AdminWalletRoutesDeps,
): void {
  const { pool, env } = deps;

  const requireAdminPermission = createRequireAdminPermission(pool);

  app.post('/api/v1/admin/auth/login', async (request, reply) => {
    const body = adminLoginSchema.parse(request.body);
    const operator = await getAdminOperatorByEmail(pool, body.email);
    if (!operator || !verifyAdminPassword(body.password, operator.passwordHash)) {
      throw new AppError(401, 'INVALID_ADMIN_CREDENTIALS', 'Invalid administrator credentials.');
    }
    if (operator.status !== 'active') {
      throw new AppError(403, 'ADMIN_SUSPENDED', 'Administrator account is suspended.');
    }

    const sessionToken = crypto.randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + ADMIN_SESSION_TTL_MS);
    await createAdminSession(pool, operator.id, sessionToken, expiresAt);

    const cookieFlags = [
      `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(sessionToken)}`,
      'HttpOnly',
      'Path=/',
      'SameSite=Lax',
      `Max-Age=${Math.floor(ADMIN_SESSION_TTL_MS / 1000)}`,
      ...(env.NODE_ENV === 'production' ? ['Secure'] : []),
    ];
    void reply.header('Set-Cookie', cookieFlags.join('; '));

    return {
      operator: {
        id: operator.id,
        email: operator.email,
        username: operator.username,
        displayName: operator.displayName,
        role: operator.role,
      },
    };
  });

  app.get('/api/v1/admin/auth/me', async (request) => {
    const token = extractAdminSessionToken(request);
    if (!token) {
      throw new AppError(401, 'ADMIN_UNAUTHORIZED', 'Administrator authentication required.');
    }
    const operator = await getAdminBySessionToken(pool, token);
    if (!operator) {
      throw new AppError(401, 'ADMIN_UNAUTHORIZED', 'Invalid or expired administrator session.');
    }
    return {
      operator: {
        id: operator.id,
        email: operator.email,
        username: operator.username,
        displayName: operator.displayName,
        role: operator.role,
      },
    };
  });

  app.post('/api/v1/admin/auth/logout', async (request, reply) => {
    const token = extractAdminSessionToken(request);
    if (token) {
      await query(
        pool,
        `UPDATE admin_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`,
        [sha256Hex(token)],
      );
    }
    void reply.header(
      'Set-Cookie',
      `${ADMIN_SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`,
    );
    return reply.code(204).send();
  });

  app.post(
    '/api/v1/admin/users/:userId/wallet-adjust',
    { preHandler: requireAdminPermission('users.wallet.adjust', true) },
    async (request) => {
      const { userId } = userIdParamSchema.parse(request.params);
      const body = adminWalletAdjustSchema.parse(request.body);
      const operator = (request as FastifyRequest & { adminOperator: AdminSessionUser }).adminOperator;
      return adminAdjustUserWallet(pool, {
        actorAdminId: operator.id,
        targetUserId: userId,
        delta: body.delta,
        reason: body.reason,
        idempotencyKey: body.idempotencyKey,
      });
    },
  );

  app.post(
    '/api/v1/admin/wallet/grants',
    { preHandler: requireAdminPermission('users.wallet.adjust', true) },
    async (request, reply) => {
      const body = adminWalletGrantSchema.parse(request.body);
      const operator = (request as FastifyRequest & { adminOperator: AdminSessionUser }).adminOperator;
      const result = await adminAdjustUserWallet(pool, {
        actorAdminId: operator.id,
        targetUserId: body.targetUserId,
        delta: body.amount,
        reason: body.reason,
        idempotencyKey: body.idempotencyKey,
      });
      return reply.code(result.idempotentReplay ? 200 : 201).send(result);
    },
  );

  app.get(
    '/api/v1/admin/transactions',
    { preHandler: requireAdminPermission('transactions.read') },
    async (request) => {
      const params = adminTxQuerySchema.parse(request.query);
      return listAdminTransactions(pool, params);
    },
  );

  app.get(
    '/api/v1/admin/gifts',
    { preHandler: requireAdminPermission('gifts.read') },
    async (request) => {
      const params = adminGiftQuerySchema.parse(request.query);
      return listAdminGifts(pool, params);
    },
  );

  app.post(
    '/api/v1/admin/gifts',
    { preHandler: requireAdminPermission('gifts.write', true) },
    async (request, reply) => {
      const body = adminGiftUpsertSchema.parse(request.body);
      const operator = (request as FastifyRequest & { adminOperator: AdminSessionUser }).adminOperator;
      const gift = await upsertAdminGift(pool, {
        actorAdminId: operator.id,
        ...body,
      });
      return reply.code(201).send({ gift });
    },
  );

  app.patch(
    '/api/v1/admin/gifts/:giftId',
    { preHandler: requireAdminPermission('gifts.write', true) },
    async (request) => {
      const { giftId } = giftIdParamSchema.parse(request.params);
      const body = adminGiftUpsertSchema.parse(request.body);
      const operator = (request as FastifyRequest & { adminOperator: AdminSessionUser }).adminOperator;
      const gift = await upsertAdminGift(pool, {
        actorAdminId: operator.id,
        giftId,
        ...body,
      });
      return { gift };
    },
  );

  app.post(
    '/api/v1/admin/gifts/:giftTransactionId/refund',
    { preHandler: requireAdminPermission('users.wallet.adjust', true) },
    async (request) => {
      const { giftTransactionId } = giftTransactionIdParamSchema.parse(request.params);
      const body = adminReasonSchema.safeParse((request.body as Record<string, unknown> | undefined)?.reason ?? 'Admin gift refund');
      const reason = body.success ? body.data : 'Admin gift refund';
      return reverseGiftTransaction(pool, giftTransactionId, reason);
    },
  );
}
