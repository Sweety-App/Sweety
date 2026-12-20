import crypto from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import type { RedisHealthResult, RedisProvider } from '../../providers/redis.provider.js';
import { AppError } from '../../utils/errors.js';
import {
  ROOM2_EVENT_NAMES,
  type Room2EventEnvelope,
  type Room2RealtimeEventName,
} from './room2.types.js';

export function buildRoom2RedisKeys(prefix: string) {
  return {
    userPresence: (userId: string) => `${prefix}:presence:user:${userId}`,
    spacePresence: (spaceId: string) => `${prefix}:presence:space:${spaceId}`,
    sessionPresence: (sessionId: string) => `${prefix}:presence:session:${sessionId}`,
    userConnections: (userId: string) => `${prefix}:connections:user:${userId}`,
    sessionParticipants: (sessionId: string) => `${prefix}:session:participants:${sessionId}`,
    sessionLock: (keyId: string) => `${prefix}:session:lock:${keyId}`,
    rateLimit: (userId: string, action: string) => `${prefix}:rate-limit:${userId}:${action}`,
    sessionState: (sessionId: string) => `${prefix}:session:state:${sessionId}`,
    idempotency: (scope: string, userId: string, key: string) =>
      `${prefix}:idemp:${scope}:${userId}:${key}`,
    spaceEventsChannel: (spaceId: string) => `${prefix}:room2:events:space:${spaceId}`,
    sessionEventsChannel: (sessionId: string) => `${prefix}:room2:events:session:${sessionId}`,
    eventsPattern: () => `${prefix}:room2:events:*`,
  };
}

const LUA_RELEASE_LOCK = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

const LUA_RATE_LIMIT_WINDOW = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
end
local ttl = redis.call('TTL', KEYS[1])
return {current, ttl}
`;

const LUA_PRESENCE_ZADD_TTL = `
local expiresAtMs = tonumber(ARGV[2])
local nowMs = tonumber(ARGV[3])
local ttlSec = tonumber(ARGV[4])
redis.call('ZADD', KEYS[1], expiresAtMs, ARGV[1])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', nowMs)
redis.call('EXPIRE', KEYS[1], ttlSec)
return redis.call('ZCARD', KEYS[1])
`;

const LUA_PRESENCE_ZCOUNT_ACTIVE = `
local nowMs = tonumber(ARGV[1])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', nowMs)
return redis.call('ZRANGE', KEYS[1], 0, -1)
`;

export const room2EventEnvelopeSchema = z.object({
  eventId: z.string().min(1).max(128),
  event: z.enum(ROOM2_EVENT_NAMES),
  timestamp: z.string().datetime(),
  spaceId: z.string().uuid(),
  sessionId: z.string().uuid().nullable(),
  actorId: z.string().uuid().nullable().optional(),
  version: z.number().int().min(1).optional(),
  payload: z.record(z.string(), z.unknown()),
});

export class RedisConnectionService {
  readonly keys: ReturnType<typeof buildRoom2RedisKeys>;

  constructor(
    readonly provider: RedisProvider,
    readonly env: Pick<AppEnv, 'REDIS_REQUIRED' | 'ROOM_PRESENCE_TTL_SECONDS'>,
  ) {
    this.keys = buildRoom2RedisKeys(provider.keyPrefix);
  }

  get enabled(): boolean {
    return this.provider.enabled;
  }

  isAvailable(): boolean {
    return this.provider.enabled && this.provider.isReady();
  }

  requireAvailableOrThrow(): void {
    if (!this.isAvailable()) {
      throw new AppError(
        503,
        'PRESENCE_UNAVAILABLE',
        'Real-time Redis presence service is temporarily unavailable.',
      );
    }
  }

  async health(): Promise<RedisHealthResult> {
    return this.provider.ping();
  }
}

export class PresenceService {
  constructor(private readonly conn: RedisConnectionService) {}

  private ttlSeconds(override?: number): number {
    return Math.max(10, override ?? this.conn.env.ROOM_PRESENCE_TTL_SECONDS);
  }

  async markUserOnline(userId: string, deviceConnectionId?: string, ttlOverrideSec?: number): Promise<void> {
    if (!this.conn.isAvailable()) return;
    const ttl = this.ttlSeconds(ttlOverrideSec);
    const key = this.conn.keys.userPresence(userId);
    const payload = JSON.stringify({
      userId,
      lastSeenAt: new Date().toISOString(),
      connectionId: deviceConnectionId ?? null,
    });
    await this.conn.provider.setEx(key, payload, ttl).catch(() => {});
  }

  async isUserOnline(userId: string): Promise<boolean> {
    if (!this.conn.isAvailable()) return false;
    try {
      const val = await this.conn.provider.get(this.conn.keys.userPresence(userId));
      return val !== null;
    } catch {
      return false;
    }
  }

  async touchSpacePresence(spaceId: string, userId: string, ttlOverrideSec?: number): Promise<number> {
    if (!this.conn.isAvailable()) return 0;
    const ttl = this.ttlSeconds(ttlOverrideSec);
    const nowMs = Date.now();
    const expiresAtMs = nowMs + ttl * 1000;
    try {
      const res = await this.conn.provider.evalScript(
        'presence_zadd_ttl',
        LUA_PRESENCE_ZADD_TTL,
        [this.conn.keys.spacePresence(spaceId)],
        [userId, expiresAtMs, nowMs, ttl],
      );
      return Number(res ?? 0);
    } catch {
      return 0;
    }
  }

  async getSpaceOnlineUserIds(spaceId: string): Promise<Set<string>> {
    if (!this.conn.isAvailable()) return new Set();
    try {
      const raw = await this.conn.provider.evalScript(
        'presence_zcount_active',
        LUA_PRESENCE_ZCOUNT_ACTIVE,
        [this.conn.keys.spacePresence(spaceId)],
        [Date.now()],
      );
      return new Set(Array.isArray(raw) ? raw.map(String) : []);
    } catch {
      return new Set();
    }
  }
}

export class ConnectionRegistryService {
  constructor(private readonly conn: RedisConnectionService) {}

  async registerConnection(input: {
    userId: string;
    connectionId: string;
    spaceId?: string | null;
    sessionId?: string | null;
    deviceLabel?: string | null;
  }): Promise<number> {
    if (!this.conn.isAvailable()) return 0;
    const key = this.conn.keys.userConnections(input.userId);
    const ttl = Math.max(15, this.conn.env.ROOM_PRESENCE_TTL_SECONDS);
    try {
      await this.conn.provider.hset(key, {
        [input.connectionId]: JSON.stringify({
          connectionId: input.connectionId,
          spaceId: input.spaceId ?? null,
          sessionId: input.sessionId ?? null,
          deviceLabel: input.deviceLabel ?? null,
          updatedAt: new Date().toISOString(),
        }),
      });
      await this.conn.provider.expire(key, ttl);
      const all = await this.conn.provider.hgetall(key);
      return Object.keys(all).length;
    } catch {
      return 0;
    }
  }

  async removeConnection(userId: string, connectionId: string): Promise<number> {
    if (!this.conn.isAvailable()) return 0;
    const key = this.conn.keys.userConnections(userId);
    try {
      await this.conn.provider.hdel(key, connectionId);
      const remaining = await this.conn.provider.hgetall(key);
      return Object.keys(remaining).length;
    } catch {
      return 0;
    }
  }

  async listUserConnections(userId: string): Promise<Record<string, string>> {
    if (!this.conn.isAvailable()) return {};
    try {
      return await this.conn.provider.hgetall(this.conn.keys.userConnections(userId));
    } catch {
      return {};
    }
  }
}

export class SessionPresenceService {
  constructor(private readonly conn: RedisConnectionService) {}

  async touchSessionParticipant(input: {
    sessionId: string;
    spaceId: string;
    userId: string;
    role: string;
    connectionId?: string;
    isMuted: boolean;
  }): Promise<Set<string>> {
    if (!this.conn.isAvailable()) return new Set();
    const ttl = Math.max(15, this.conn.env.ROOM_PRESENCE_TTL_SECONDS);
    const nowMs = Date.now();
    const expiresAtMs = nowMs + ttl * 1000;
    try {
      await this.conn.provider.hset(this.conn.keys.sessionParticipants(input.sessionId), {
        [input.userId]: JSON.stringify({
          userId: input.userId,
          role: input.role,
          isMuted: input.isMuted,
          connectionId: input.connectionId ?? null,
          lastSeenAt: new Date(nowMs).toISOString(),
        }),
      });
      await this.conn.provider.expire(this.conn.keys.sessionParticipants(input.sessionId), ttl * 2);

      await this.conn.provider.evalScript(
        'presence_zadd_ttl',
        LUA_PRESENCE_ZADD_TTL,
        [this.conn.keys.sessionPresence(input.sessionId)],
        [input.userId, expiresAtMs, nowMs, ttl],
      );
      return this.getSessionOnlineUserIds(input.sessionId);
    } catch {
      return new Set();
    }
  }

  async removeSessionParticipant(sessionId: string, userId: string): Promise<void> {
    if (!this.conn.isAvailable()) return;
    try {
      await this.conn.provider.hdel(this.conn.keys.sessionParticipants(sessionId), userId);
      const nowMs = Date.now();
      await this.conn.provider.evalScript(
        'presence_zadd_ttl',
        LUA_PRESENCE_ZADD_TTL,
        [this.conn.keys.sessionPresence(sessionId)],
        [userId, nowMs - 1000, nowMs, this.conn.env.ROOM_PRESENCE_TTL_SECONDS],
      );
    } catch {
      // Redis errors must not block authoritative DB leave operations
    }
  }

  async getSessionOnlineUserIds(sessionId: string): Promise<Set<string>> {
    if (!this.conn.isAvailable()) return new Set();
    try {
      const raw = await this.conn.provider.evalScript(
        'presence_zcount_active',
        LUA_PRESENCE_ZCOUNT_ACTIVE,
        [this.conn.keys.sessionPresence(sessionId)],
        [Date.now()],
      );
      return new Set(Array.isArray(raw) ? raw.map(String) : []);
    } catch {
      return new Set();
    }
  }

  async clearSession(sessionId: string): Promise<void> {
    if (!this.conn.isAvailable()) return;
    await this.conn.provider
      .del(
        this.conn.keys.sessionPresence(sessionId),
        this.conn.keys.sessionParticipants(sessionId),
        this.conn.keys.sessionState(sessionId),
      )
      .catch(() => {});
  }

  /** Rebuilds temporary session presence cleanly from PostgreSQL authoritative rows after Redis restarts. */
  async reconcileFromPostgres(pool: Pool): Promise<{ reconciledSessions: number; reconciledUsers: number }> {
    if (!this.conn.isAvailable()) {
      return { reconciledSessions: 0, reconciledUsers: 0 };
    }
    const res = await pool.query<{
      session_id: string;
      space_id: string;
      user_id: string;
      role: string;
      is_muted: boolean;
    }>(
      `SELECT sp.session_id, sp.space_id, sp.user_id, sp.role, sp.is_muted
       FROM session_participants sp
       JOIN voice_sessions vs ON vs.id = sp.session_id
       WHERE vs.status IN ('CREATED', 'OPEN', 'LIVE', 'EMPTY')
         AND sp.left_at IS NULL
         AND sp.status IN ('PENDING', 'JOINED')`,
    );

    const sessions = new Set<string>();
    for (const row of res.rows) {
      sessions.add(row.session_id);
      await this.touchSessionParticipant({
        sessionId: row.session_id,
        spaceId: row.space_id,
        userId: row.user_id,
        role: row.role,
        isMuted: row.is_muted,
      });
    }
    return { reconciledSessions: sessions.size, reconciledUsers: res.rows.length };
  }
}

export class DistributedLockService {
  constructor(private readonly conn: RedisConnectionService) {}

  async acquire(resourceKey: string, ttlMs = 5000): Promise<string | null> {
    if (!this.conn.isAvailable()) return null;
    const token = crypto.randomUUID();
    try {
      const ok = await this.conn.provider.setNxPx(
        this.conn.keys.sessionLock(resourceKey),
        token,
        Math.max(500, ttlMs),
      );
      return ok ? token : null;
    } catch {
      return null;
    }
  }

  async release(resourceKey: string, token: string): Promise<boolean> {
    if (!this.conn.isAvailable()) return false;
    try {
      const res = await this.conn.provider.evalScript(
        'release_lock',
        LUA_RELEASE_LOCK,
        [this.conn.keys.sessionLock(resourceKey)],
        [token],
      );
      return Number(res) === 1;
    } catch {
      return false;
    }
  }

  async withLock<T>(
    resourceKey: string,
    fn: () => Promise<T>,
    options: { ttlMs?: number; strictRedisConflict?: boolean; conflictMessage?: string } = {},
  ): Promise<T> {
    const ttlMs = options.ttlMs ?? 5000;
    if (!this.conn.isAvailable()) {
      return fn();
    }
    const token = await this.acquire(resourceKey, ttlMs);
    if (!token) {
      if (options.strictRedisConflict !== false) {
        throw new AppError(
          409,
          'CONCURRENT_OPERATION_IN_PROGRESS',
          options.conflictMessage ?? 'A conflicting operation is already in progress. Please retry.',
        );
      }
      return fn();
    }
    try {
      return await fn();
    } finally {
      await this.release(resourceKey, token);
    }
  }
}

export class RateLimitService {
  constructor(private readonly conn: RedisConnectionService) {}

  async consume(
    userId: string,
    action: string,
    limit: number,
    windowSeconds: number,
  ): Promise<{ allowed: boolean; remaining: number; retryAfterSeconds: number }> {
    if (!this.conn.isAvailable()) {
      return { allowed: true, remaining: limit, retryAfterSeconds: 0 };
    }
    try {
      const res = await this.conn.provider.evalScript(
        'rate_limit_window',
        LUA_RATE_LIMIT_WINDOW,
        [this.conn.keys.rateLimit(userId, action)],
        [windowSeconds],
      );
      const pair = Array.isArray(res) ? res : [1, windowSeconds];
      const count = Number(pair[0] ?? 1);
      const retryAfterSeconds = Math.max(1, Number(pair[1] ?? windowSeconds));
      const allowed = count <= limit;
      if (!allowed) {
        throw new AppError(
          429,
          'RATE_LIMITED',
          'Too many actions performed too quickly. Please try again shortly.',
          undefined,
          retryAfterSeconds,
        );
      }
      return {
        allowed: true,
        remaining: Math.max(0, limit - count),
        retryAfterSeconds: 0,
      };
    } catch (error) {
      if (error instanceof AppError) throw error;
      return { allowed: true, remaining: limit, retryAfterSeconds: 0 };
    }
  }
}

export class SessionStateCache {
  constructor(private readonly conn: RedisConnectionService) {}

  async get<T>(sessionId: string): Promise<T | null> {
    if (!this.conn.isAvailable()) return null;
    try {
      const raw = await this.conn.provider.get(this.conn.keys.sessionState(sessionId));
      if (!raw) return null;
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async set<T>(sessionId: string, value: T, ttlSeconds = 30): Promise<void> {
    if (!this.conn.isAvailable()) return;
    try {
      await this.conn.provider.setEx(
        this.conn.keys.sessionState(sessionId),
        JSON.stringify(value),
        ttlSeconds,
      );
    } catch {
      // Cache write failure is non-fatal
    }
  }

  async invalidate(sessionId: string): Promise<void> {
    if (!this.conn.isAvailable()) return;
    await this.conn.provider.del(this.conn.keys.sessionState(sessionId)).catch(() => {});
  }
}

export class RealtimeEventPublisher {
  private readonly seenIds = new Set<string>();
  private readonly seenOrder: string[] = [];
  private closed = false;
  private subscribed = false;

  constructor(
    private readonly conn: RedisConnectionService,
    private readonly onLocalEnvelope: (envelope: Room2EventEnvelope) => void | Promise<void>,
  ) {
    if (conn.enabled) {
      this.subscribed = true;
      void conn.provider
        .psubscribe(conn.keys.eventsPattern(), (_channel, rawMsg) => {
          if (this.closed) return;
          try {
            const parsed = room2EventEnvelopeSchema.safeParse(JSON.parse(rawMsg));
            if (!parsed.success) return;
            if (!this.rememberEventId(parsed.data.eventId)) return;
            void this.onLocalEnvelope(parsed.data);
          } catch {
            // Ignore malformed JSON frames cleanly
          }
        })
        .catch(() => {});
    }
  }

  private rememberEventId(eventId: string): boolean {
    if (this.seenIds.has(eventId)) return false;
    this.seenIds.add(eventId);
    this.seenOrder.push(eventId);
    if (this.seenOrder.length > 4000) {
      const oldest = this.seenOrder.shift();
      if (oldest) this.seenIds.delete(oldest);
    }
    return true;
  }

  async publish<TPayload extends Record<string, unknown>>(input: {
    event: Room2RealtimeEventName;
    spaceId: string;
    sessionId?: string | null;
    actorId?: string | null;
    version?: number;
    payload: TPayload;
    eventId?: string;
    timestamp?: string;
  }): Promise<Room2EventEnvelope<TPayload>> {
    const envelope: Room2EventEnvelope<TPayload> = {
      eventId: input.eventId ?? crypto.randomUUID(),
      event: input.event,
      timestamp: input.timestamp ?? new Date().toISOString(),
      spaceId: input.spaceId,
      sessionId: input.sessionId ?? null,
      ...(input.actorId !== undefined ? { actorId: input.actorId } : {}),
      ...(input.version !== undefined ? { version: input.version } : {}),
      payload: input.payload,
    };

    this.rememberEventId(envelope.eventId);
    await this.onLocalEnvelope(envelope);

    if (this.conn.isAvailable() && !this.closed) {
      const channel = envelope.sessionId
        ? this.conn.keys.sessionEventsChannel(envelope.sessionId)
        : this.conn.keys.spaceEventsChannel(envelope.spaceId);
      await this.conn.provider.publish(channel, JSON.stringify(envelope)).catch(() => {});
    }

    return envelope;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.subscribed && this.conn.enabled) {
      await this.conn.provider.punsubscribe(this.conn.keys.eventsPattern()).catch(() => {});
    }
    this.seenIds.clear();
    this.seenOrder.length = 0;
  }
}

export interface Room2RedisLayer {
  connection: RedisConnectionService;
  presence: PresenceService;
  sessionPresence: SessionPresenceService;
  connections: ConnectionRegistryService;
  locks: DistributedLockService;
  rateLimit: RateLimitService;
  sessionStateCache: SessionStateCache;
  events: RealtimeEventPublisher;
}

export function createRoom2RedisLayer(deps: {
  provider: RedisProvider;
  env: AppEnv;
  onEvent: (envelope: Room2EventEnvelope) => void | Promise<void>;
}): Room2RedisLayer {
  const connection = new RedisConnectionService(deps.provider, deps.env);
  return {
    connection,
    presence: new PresenceService(connection),
    sessionPresence: new SessionPresenceService(connection),
    connections: new ConnectionRegistryService(connection),
    locks: new DistributedLockService(connection),
    rateLimit: new RateLimitService(connection),
    sessionStateCache: new SessionStateCache(connection),
    events: new RealtimeEventPublisher(connection, deps.onEvent),
  };
}
