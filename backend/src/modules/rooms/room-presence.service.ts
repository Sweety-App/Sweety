import type { Pool } from 'pg';
import type { AppEnv } from '../../config/env.js';
import { withTransaction } from '../../database/connection/pool.js';
import {
  bumpRoomVersionTx,
  recordRoomEventTx,
  requireActiveRoomMembership,
} from '../../database/queries/room-helpers.js';
import {
  type GraceFinalizedParticipant,
  expireAbandonedRooms,
  finalizeGraceExpiredParticipantsTx,
} from '../../database/queries/room-lifecycle.queries.js';
import type { RedisProvider } from '../../providers/redis.provider.js';
import type { LiveKitAdapter } from '../../providers/livekit.provider.js';
import type { RoomHeartbeatResponse } from '../../types/contracts.js';
import { AppError } from '../../utils/errors.js';

/**
 * Centralized Redis key and Pub/Sub channel factory.
 * Never scatter Redis key string templates across other modules.
 */
export function buildRoomRedisKeys(prefix: string, roomId: string) {
  const base = `${prefix}:room:${roomId}`;
  return {
    connectionsKey: `${base}:connections`,
    connectionExpiryKey: `${base}:connection_expiry`,
    stateKey: `${base}:state`,
    typingKey: `${base}:typing`,
    eventsChannel: `${base}:events`,
    userConnectionsPrefix: `${base}:user:`,
    userConnectionsKey: (userId: string) => `${base}:user:${userId}:connections`,
    cleanupLockKey: `${base}:cleanup_lock`,
    activeRoomsIndexKey: `${prefix}:rooms:active_presence_index`,
  };
}

export function buildRoomEventsChannelPattern(prefix: string): string {
  return `${prefix}:room:*:events`;
}

export interface ConnectionPresenceRecord {
  connectionId: string;
  roomId: string;
  userId: string;
  createdAt: string;
  lastHeartbeatAt: string;
  expiresAt: string;
  deviceLabel?: string | null;
}

const LUA_HEARTBEAT_CONNECTION = `
local existing = redis.call('HGET', KEYS[1], ARGV[1])
if existing then
  local decoded = cjson.decode(existing)
  if decoded and decoded.userId and decoded.userId ~= ARGV[2] then
    return {'OWNER_MISMATCH', '0'}
  end
end
local createdFlag = existing and '0' or '1'
redis.call('HSET', KEYS[1], ARGV[1], ARGV[3])
redis.call('ZADD', KEYS[2], tonumber(ARGV[4]), ARGV[1])
redis.call('SADD', KEYS[3], ARGV[1])
redis.call('SADD', KEYS[4], ARGV[5])
local nowMs = tonumber(ARGV[7])
local members = redis.call('SMEMBERS', KEYS[3])
for _, cid in ipairs(members) do
  local score = redis.call('ZSCORE', KEYS[2], cid)
  if not score or tonumber(score) <= nowMs then
    redis.call('SREM', KEYS[3], cid)
  end
end
local ttl = tonumber(ARGV[6])
redis.call('EXPIRE', KEYS[1], ttl)
redis.call('EXPIRE', KEYS[2], ttl)
redis.call('EXPIRE', KEYS[3], ttl)
local count = redis.call('SCARD', KEYS[3])
return {createdFlag, tostring(count)}
`;

const LUA_REMOVE_CONNECTION = `
local existing = redis.call('HGET', KEYS[1], ARGV[1])
if existing and ARGV[2] ~= '' then
  local decoded = cjson.decode(existing)
  if decoded and decoded.userId and decoded.userId ~= ARGV[2] then
    return {'OWNER_MISMATCH', '0'}
  end
end
local removedFlag = existing and '1' or '0'
redis.call('HDEL', KEYS[1], ARGV[1])
redis.call('ZREM', KEYS[2], ARGV[1])
redis.call('SREM', KEYS[3], ARGV[1])
local nowMs = tonumber(ARGV[3])
local members = redis.call('SMEMBERS', KEYS[3])
for _, cid in ipairs(members) do
  local score = redis.call('ZSCORE', KEYS[2], cid)
  if not score or tonumber(score) <= nowMs then
    redis.call('SREM', KEYS[3], cid)
  end
end
local count = redis.call('SCARD', KEYS[3])
return {removedFlag, tostring(count)}
`;

const LUA_REAP_EXPIRED_CONNECTIONS = `
local nowMs = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local prefix = ARGV[3]
local roomId = ARGV[4]
local expiredCids = redis.call('ZRANGEBYSCORE', KEYS[2], '-inf', nowMs, 'LIMIT', 0, limit)
local out = {}
for _, cid in ipairs(expiredCids) do
  if redis.call('ZREM', KEYS[2], cid) == 1 then
    local payloadRaw = redis.call('HGET', KEYS[1], cid)
    redis.call('HDEL', KEYS[1], cid)
    local userId = ''
    if payloadRaw then
      local decoded = cjson.decode(payloadRaw)
      if decoded and decoded.userId then
        userId = decoded.userId
      end
    end
    local remaining = 0
    if userId ~= '' then
      local ukey = prefix .. userId .. ':connections'
      redis.call('SREM', ukey, cid)
      local members = redis.call('SMEMBERS', ukey)
      for _, ocid in ipairs(members) do
        local score = redis.call('ZSCORE', KEYS[2], ocid)
        if not score or tonumber(score) <= nowMs then
          redis.call('SREM', ukey, ocid)
        end
      end
      remaining = redis.call('SCARD', ukey)
    end
    table.insert(out, cid)
    table.insert(out, userId)
    table.insert(out, tostring(remaining))
  end
end
if redis.call('ZCARD', KEYS[2]) == 0 then
  redis.call('SREM', KEYS[3], roomId)
end
return out
`;

const LUA_COUNT_USER_LIVE_CONNECTIONS = `
local nowMs = tonumber(ARGV[1])
local members = redis.call('SMEMBERS', KEYS[2])
for _, cid in ipairs(members) do
  local score = redis.call('ZSCORE', KEYS[1], cid)
  if not score or tonumber(score) <= nowMs then
    redis.call('SREM', KEYS[2], cid)
  end
end
return tostring(redis.call('SCARD', KEYS[2]))
`;

export interface RoomPresenceSnapshot {
  available: boolean;
  onlineUserIds: Set<string>;
  connectionCountsByUser: Map<string, number>;
  typingUserIds: string[];
}

export interface PresenceCleanupResult {
  expiredConnectionsCount: number;
  markedOfflineUsers: Array<{ roomId: string; userId: string; roomVersion: number; graceExpiresAt: string }>;
  finalizedGraceDepartures: GraceFinalizedParticipant[];
  redisSkippedDueToOutage: boolean;
}

export interface PresenceLifecycleCallbacks {
  onParticipantOnline?: (input: {
    roomId: string;
    userId: string;
    connectionId: string;
    activeConnectionsCount: number;
    roomVersion: number;
  }) => Promise<void> | void;
  onParticipantOffline?: (input: {
    roomId: string;
    userId: string;
    graceExpiresAt: string;
    roomVersion: number;
  }) => Promise<void> | void;
  onParticipantFinalizedLeft?: (input: GraceFinalizedParticipant) => Promise<void> | void;
}

export class RoomPresenceService {
  private readonly pool: Pool;
  private readonly env: AppEnv;
  private readonly redis: RedisProvider;
  private readonly livekitAdapter?: LiveKitAdapter;
  private readonly callbacks: PresenceLifecycleCallbacks;

  constructor(deps: {
    pool: Pool;
    env: AppEnv;
    redis: RedisProvider;
    livekitAdapter?: LiveKitAdapter;
    callbacks?: PresenceLifecycleCallbacks;
  }) {
    this.pool = deps.pool;
    this.env = deps.env;
    this.redis = deps.redis;
    this.livekitAdapter = deps.livekitAdapter;
    this.callbacks = deps.callbacks ?? {};
  }

  private assertRedisOperationalForPresence(): void {
    if (!this.redis.enabled || !this.redis.isReady()) {
      throw new AppError(
        503,
        'PRESENCE_UNAVAILABLE',
        'Real-time presence service is temporarily unavailable.',
      );
    }
  }

  /**
   * Registers or refreshes an authenticated device connection in Redis atomically
   * and updates durable PostgreSQL `last_seen_at` / clears transient disconnect grace.
   */
  async heartbeat(input: {
    roomId: string;
    userId: string;
    connectionId: string;
    deviceLabel?: string | null;
    isTyping?: boolean;
  }): Promise<RoomHeartbeatResponse> {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const ttlSeconds = this.env.ROOM_PRESENCE_TTL_SECONDS;
    const expiresAtMs = nowMs + ttlSeconds * 1000;
    const expiresAtIso = new Date(expiresAtMs).toISOString();

    const membership = await requireActiveRoomMembership(this.pool, input.roomId, input.userId, {
      allowedRoomStatuses: ['live'],
      requireMember: true,
      notMemberMessage: 'Join the room before sending heartbeats.',
    });

    this.assertRedisOperationalForPresence();

    const keys = buildRoomRedisKeys(this.redis.keyPrefix, input.roomId);
    const userConnsKey = keys.userConnectionsKey(input.userId);

    const existingRaw = await this.redis.hget(keys.connectionsKey, input.connectionId).catch((err) => {
      throw new AppError(
        503,
        'PRESENCE_UNAVAILABLE',
        `Presence storage error: ${err instanceof Error ? err.message : 'unavailable'}`,
      );
    });
    let createdAtIso = nowIso;
    if (existingRaw) {
      try {
        const prev = JSON.parse(existingRaw) as Partial<ConnectionPresenceRecord>;
        if (prev.userId && prev.userId !== input.userId) {
          throw new AppError(403, 'FORBIDDEN', 'Connection identifier belongs to another user.');
        }
        if (prev.createdAt) createdAtIso = prev.createdAt;
      } catch (err) {
        if (err instanceof AppError) throw err;
      }
    }

    const record: ConnectionPresenceRecord = {
      connectionId: input.connectionId,
      roomId: input.roomId,
      userId: input.userId,
      createdAt: createdAtIso,
      lastHeartbeatAt: nowIso,
      expiresAt: expiresAtIso,
      ...(input.deviceLabel ? { deviceLabel: input.deviceLabel } : {}),
    };

    let luaRes: [string, string];
    try {
      const raw = (await this.redis.evalScript(
        'heartbeat_connection',
        LUA_HEARTBEAT_CONNECTION,
        [keys.connectionsKey, keys.connectionExpiryKey, userConnsKey, keys.activeRoomsIndexKey],
        [
          input.connectionId,
          input.userId,
          JSON.stringify(record),
          expiresAtMs,
          input.roomId,
          Math.max(ttlSeconds * 4, 180),
          nowMs,
        ],
      )) as [string, string];
      luaRes = raw;
    } catch {
      throw new AppError(
        503,
        'PRESENCE_UNAVAILABLE',
        'Real-time presence service is temporarily unavailable.',
      );
    }

    if (luaRes[0] === 'OWNER_MISMATCH') {
      throw new AppError(403, 'FORBIDDEN', 'Connection identifier belongs to another user.');
    }

    const wasNewConnection = luaRes[0] === '1';
    const activeConnectionsCount = Math.max(1, Number.parseInt(luaRes[1] ?? '1', 10) || 1);

    if (input.isTyping !== undefined) {
      if (input.isTyping) {
        await this.redis.sadd(keys.typingKey, input.userId).catch(() => {});
        await this.redis.expire(keys.typingKey, Math.max(15, this.env.ROOM_HEARTBEAT_INTERVAL_SECONDS)).catch(() => {});
      } else {
        await this.redis.srem(keys.typingKey, input.userId).catch(() => {});
      }
    }

    // Update durable PostgreSQL `last_seen_at` and recover from transient disconnect grace if previously offline
    const wasDisconnected = Boolean(membership.disconnectedAt);
    const txOut = await withTransaction(this.pool, async (client) => {
      await client.query(
        `UPDATE room_participants
         SET last_seen_at = now(),
             disconnected_at = NULL,
             reconnect_grace_expires_at = NULL,
             status = CASE WHEN status = 'pending' THEN 'joined' ELSE status END,
             pending_expires_at = NULL,
             updated_at = now()
         WHERE id = $1
           AND left_at IS NULL`,
        [membership.participantId],
      );

      if (membership.hostUserId === input.userId) {
        await client.query(
          `UPDATE rooms
           SET host_disconnected_at = NULL
           WHERE id = $1 AND host_disconnected_at IS NOT NULL`,
          [input.roomId],
        );
      }

      if (wasDisconnected) {
        const nextVer = await bumpRoomVersionTx(client, input.roomId);
        await recordRoomEventTx(client, {
          roomId: input.roomId,
          actorId: input.userId,
          userId: input.userId,
          eventType: 'participant.online',
          roomVersion: nextVer,
          metadata: {
            connectionId: input.connectionId,
            activeConnectionsCount,
            recoveredFromGrace: true,
          },
        });
        return { version: nextVer, recoveredOnline: true };
      }

      return { version: membership.roomVersion, recoveredOnline: false };
    });

    await this.redis
      .hset(keys.stateKey, {
        roomId: input.roomId,
        version: String(txOut.version),
        status: membership.roomStatus,
        updatedAt: nowIso,
      })
      .catch(() => {});
    await this.redis.expire(keys.stateKey, Math.max(ttlSeconds * 4, 180)).catch(() => {});

    if (txOut.recoveredOnline || (wasNewConnection && activeConnectionsCount === 1)) {
      await this.callbacks.onParticipantOnline?.({
        roomId: input.roomId,
        userId: input.userId,
        connectionId: input.connectionId,
        activeConnectionsCount,
        roomVersion: txOut.version,
      });
    }

    return {
      ok: true,
      roomId: input.roomId,
      connectionId: input.connectionId,
      userId: input.userId,
      isOnline: true,
      activeConnectionsCount,
      expiresAt: expiresAtIso,
      serverTime: nowIso,
      version: txOut.version,
    };
  }

  /**
   * Disconnects one device connection cleanly without taking the user offline if another valid device remains connected.
   */
  async disconnectDeviceConnection(input: {
    roomId: string;
    userId: string;
    connectionId: string;
  }): Promise<{ removed: boolean; remainingConnectionsForUser: number }> {
    if (!this.redis.enabled || !this.redis.isReady()) {
      return { removed: false, remainingConnectionsForUser: 0 };
    }
    const keys = buildRoomRedisKeys(this.redis.keyPrefix, input.roomId);
    try {
      const res = (await this.redis.evalScript(
        'remove_connection',
        LUA_REMOVE_CONNECTION,
        [keys.connectionsKey, keys.connectionExpiryKey, keys.userConnectionsKey(input.userId)],
        [input.connectionId, input.userId, Date.now()],
      )) as [string, string];

      if (res[0] === 'OWNER_MISMATCH') {
        throw new AppError(403, 'FORBIDDEN', 'Connection identifier belongs to another user.');
      }

      const remaining = Number.parseInt(res[1] ?? '0', 10) || 0;
      if (remaining === 0) {
        await this.markUserTemporarilyOffline(input.roomId, input.userId, 'device_disconnected');
      }
      return {
        removed: res[0] === '1',
        remainingConnectionsForUser: remaining,
      };
    } catch (error) {
      if (error instanceof AppError) throw error;
      return { removed: false, remainingConnectionsForUser: 0 };
    }
  }

  /** Clears all temporary Redis connections for a user on explicit `/leave`, kick, or ban. */
  async clearAllUserConnectionsInRoom(roomId: string, userId: string): Promise<void> {
    if (!this.redis.enabled || !this.redis.isReady()) return;
    const keys = buildRoomRedisKeys(this.redis.keyPrefix, roomId);
    const userKey = keys.userConnectionsKey(userId);
    try {
      const cids = await this.redis.smembers(userKey);
      for (const cid of cids) {
        await this.redis.evalScript(
          'remove_connection',
          LUA_REMOVE_CONNECTION,
          [keys.connectionsKey, keys.connectionExpiryKey, userKey],
          [cid, userId, Date.now()],
        );
      }
      await this.redis.srem(keys.typingKey, userId);
    } catch {
      // Never block durable PostgreSQL departure on transient Redis failures
    }
  }

  /** Checks whether the user currently holds at least one non-expired device connection in Redis. */
  async hasActiveConnection(roomId: string, userId: string): Promise<boolean> {
    if (!this.redis.enabled || !this.redis.isReady()) return false;
    const keys = buildRoomRedisKeys(this.redis.keyPrefix, roomId);
    try {
      const countRaw = (await this.redis.evalScript(
        'count_user_live_connections',
        LUA_COUNT_USER_LIVE_CONNECTIONS,
        [keys.connectionExpiryKey, keys.userConnectionsKey(userId), keys.connectionsKey],
        [Date.now()],
      )) as string;
      return Number.parseInt(countRaw ?? '0', 10) > 0;
    } catch {
      return false;
    }
  }

  async getRoomPresenceSnapshot(roomId: string): Promise<RoomPresenceSnapshot> {
    if (!this.redis.enabled || !this.redis.isReady()) {
      return {
        available: false,
        onlineUserIds: new Set(),
        connectionCountsByUser: new Map(),
        typingUserIds: [],
      };
    }

    const keys = buildRoomRedisKeys(this.redis.keyPrefix, roomId);
    try {
      const [allConns, typingUsers] = await Promise.all([
        this.redis.hgetall(keys.connectionsKey),
        this.redis.smembers(keys.typingKey),
      ]);

      const nowMs = Date.now();
      const onlineUserIds = new Set<string>();
      const counts = new Map<string, number>();

      for (const raw of Object.values(allConns)) {
        try {
          const rec = JSON.parse(raw) as Partial<ConnectionPresenceRecord>;
          if (!rec.userId || !rec.expiresAt) continue;
          if (Date.parse(rec.expiresAt) <= nowMs) continue;
          onlineUserIds.add(rec.userId);
          counts.set(rec.userId, (counts.get(rec.userId) ?? 0) + 1);
        } catch {
          // Ignore malformed entry
        }
      }

      return {
        available: true,
        onlineUserIds,
        connectionCountsByUser: counts,
        typingUserIds: typingUsers,
      };
    } catch {
      return {
        available: false,
        onlineUserIds: new Set(),
        connectionCountsByUser: new Map(),
        typingUserIds: [],
      };
    }
  }

  async setTypingState(roomId: string, userId: string, isTyping: boolean): Promise<string[]> {
    await requireActiveRoomMembership(this.pool, roomId, userId, {
      allowedRoomStatuses: ['live'],
      requireMember: true,
      notMemberMessage: 'Join the room before sending typing indicators.',
    });
    this.assertRedisOperationalForPresence();
    const keys = buildRoomRedisKeys(this.redis.keyPrefix, roomId);
    if (isTyping) {
      await this.redis.sadd(keys.typingKey, userId);
      await this.redis.expire(keys.typingKey, Math.max(15, this.env.ROOM_HEARTBEAT_INTERVAL_SECONDS));
    } else {
      await this.redis.srem(keys.typingKey, userId);
    }
    return this.redis.smembers(keys.typingKey);
  }

  private async markUserTemporarilyOffline(
    roomId: string,
    userId: string,
    reason: string,
  ): Promise<{ markedOffline: boolean; roomVersion: number; graceExpiresAt: string } | null> {
    // Safety guard: never mark user offline if another active device exists in Redis
    if (await this.hasActiveConnection(roomId, userId)) {
      return null;
    }

    const graceSeconds = this.env.ROOM_RECONNECT_GRACE_SECONDS;
    const graceExpiresAt = new Date(Date.now() + graceSeconds * 1000);

    const out = await withTransaction(this.pool, async (client) => {
      const partRes = await client.query<{
        id: string;
        disconnected_at: Date | null;
        host_user_id: string;
        room_status: string;
      }>(
        `SELECT rp.id, rp.disconnected_at, r.host_user_id, r.status AS room_status
         FROM room_participants rp
         JOIN rooms r ON r.id = rp.room_id
         WHERE rp.room_id = $1
           AND rp.user_id = $2
           AND rp.left_at IS NULL
           AND rp.status IN ('pending', 'joined')
         FOR UPDATE OF rp`,
        [roomId, userId],
      );
      const part = partRes.rows[0];
      if (!part) return null;

      await client.query(
        `UPDATE room_participants
         SET disconnected_at = COALESCE(disconnected_at, now()),
             reconnect_grace_expires_at = COALESCE(reconnect_grace_expires_at, $2),
             is_muted = TRUE,
             updated_at = now()
         WHERE id = $1`,
        [part.id, graceExpiresAt],
      );

      if (part.host_user_id === userId && part.room_status === 'live') {
        await client.query(
          `UPDATE rooms
           SET host_disconnected_at = COALESCE(host_disconnected_at, now())
           WHERE id = $1`,
          [roomId],
        );
      }

      if (part.disconnected_at !== null) {
        return { markedOffline: false, roomVersion: 0 };
      }

      const roomVersion = await bumpRoomVersionTx(client, roomId);
      await recordRoomEventTx(client, {
        roomId,
        actorId: userId,
        userId,
        eventType: 'participant.offline',
        roomVersion,
        metadata: {
          reason,
          graceExpiresAt: graceExpiresAt.toISOString(),
        },
      });
      return { markedOffline: true, roomVersion };
    });

    if (!out || !out.markedOffline) return null;
    await this.callbacks.onParticipantOffline?.({
      roomId,
      userId,
      graceExpiresAt: graceExpiresAt.toISOString(),
      roomVersion: out.roomVersion,
    });
    return {
      markedOffline: true,
      roomVersion: out.roomVersion,
      graceExpiresAt: graceExpiresAt.toISOString(),
    };
  }

  /**
   * Background cleanup worker safe under multi-instance concurrency:
   * 1) Atomically pops expired connections from Redis ZSET.
   * 2) Only transitions users offline when `remainingConnections === 0`.
   * 3) Finalizes PostgreSQL departures only after `reconnect_grace_expires_at <= now()` and confirming zero active Redis devices.
   */
  async runCleanupSweep(nowMs = Date.now()): Promise<PresenceCleanupResult> {
    let expiredConnectionsCount = 0;
    const markedOfflineUsers: PresenceCleanupResult['markedOfflineUsers'] = [];
    let redisSkippedDueToOutage = false;

    if (this.redis.enabled && this.redis.isReady()) {
      try {
        const indexKey = buildRoomRedisKeys(this.redis.keyPrefix, 'global').activeRoomsIndexKey;
        const activeRoomIds = await this.redis.smembers(indexKey);

        for (const roomId of activeRoomIds) {
          const keys = buildRoomRedisKeys(this.redis.keyPrefix, roomId);
          // Distributed short claim per room prevents redundant simultaneous sweeps,
          // while ZREM inside Lua guarantees connection-level atomicity even across lock expiry.
          const lockAcquired = await this.redis.setNxPx(keys.cleanupLockKey, String(nowMs), 4000);
          if (!lockAcquired) continue;

          try {
            const rawFlat = (await this.redis.evalScript(
              'reap_expired_connections',
              LUA_REAP_EXPIRED_CONNECTIONS,
              [keys.connectionsKey, keys.connectionExpiryKey, keys.activeRoomsIndexKey],
              [nowMs, 100, keys.userConnectionsPrefix, roomId],
            )) as string[];

            const offlineCandidates = new Set<string>();
            for (let i = 0; i + 2 < rawFlat.length; i += 3) {
              expiredConnectionsCount += 1;
              const userId = rawFlat[i + 1];
              const remaining = Number.parseInt(rawFlat[i + 2] ?? '0', 10) || 0;
              if (userId && remaining === 0) {
                offlineCandidates.add(userId);
              }
            }

            for (const userId of offlineCandidates) {
              const marked = await this.markUserTemporarilyOffline(roomId, userId, 'heartbeat_expired');
              if (marked) {
                markedOfflineUsers.push({
                  roomId,
                  userId,
                  roomVersion: marked.roomVersion,
                  graceExpiresAt: marked.graceExpiresAt,
                });
              }
            }
          } finally {
            await this.redis.del(keys.cleanupLockKey).catch(() => {});
          }
        }
      } catch {
        redisSkippedDueToOutage = true;
      }
    } else if (this.redis.enabled && !this.redis.isReady()) {
      redisSkippedDueToOutage = true;
    }

    // Read due grace candidates first (outside transaction) so Redis connection checks never run inside SQL transactions
    const dueRes = await this.pool.query<{ room_id: string; user_id: string }>(
      `SELECT room_id, user_id
       FROM room_participants
       WHERE left_at IS NULL
         AND status IN ('pending', 'joined')
         AND reconnect_grace_expires_at IS NOT NULL
         AND reconnect_grace_expires_at <= now()
       LIMIT 50`,
    );

    const recoverIds: Array<{ roomId: string; userId: string }> = [];
    const finalizeTargets: Array<{ roomId: string; userId: string }> = [];

    for (const row of dueRes.rows) {
      if (await this.hasActiveConnection(row.room_id, row.user_id)) {
        recoverIds.push({ roomId: row.room_id, userId: row.user_id });
      } else {
        finalizeTargets.push({ roomId: row.room_id, userId: row.user_id });
      }
    }

    for (const rec of recoverIds) {
      await this.pool.query(
        `UPDATE room_participants
         SET disconnected_at = NULL,
             reconnect_grace_expires_at = NULL,
             last_seen_at = now(),
             updated_at = now()
         WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL`,
        [rec.roomId, rec.userId],
      );
    }

    const finalizedGraceDepartures =
      finalizeTargets.length === 0
        ? []
        : await withTransaction(this.pool, async (client) => {
            const finalizedList: GraceFinalizedParticipant[] = [];
            for (const target of finalizeTargets) {
              const one = await finalizeGraceExpiredParticipantsTx(client, {
                roomId: target.roomId,
                userId: target.userId,
              });
              finalizedList.push(...one.finalized);
            }
            return finalizedList;
          });

    for (const dep of finalizedGraceDepartures) {
      await this.callbacks.onParticipantFinalizedLeft?.(dep);
    }

    // Keep room abandonment & host absence reconciliation synchronized cleanly
    await expireAbandonedRooms(
      this.pool,
      {
        createdTtlSeconds: this.env.ROOM_CREATED_TTL_SECONDS,
        idleTtlSeconds: this.env.ROOM_IDLE_TTL_SECONDS,
        emptyGraceSeconds: this.env.ROOM_EMPTY_GRACE_SECONDS,
        hostReconnectGraceSeconds: this.env.ROOM_HOST_RECONNECT_GRACE_SECONDS,
        pendingJoinTtlSeconds: this.env.ROOM_PENDING_JOIN_TTL_SECONDS,
        participantReconnectGraceSeconds: this.env.ROOM_RECONNECT_GRACE_SECONDS,
      },
      this.livekitAdapter,
    ).catch(() => {});

    return {
      expiredConnectionsCount,
      markedOfflineUsers,
      finalizedGraceDepartures,
      redisSkippedDueToOutage,
    };
  }
}
