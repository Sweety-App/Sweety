import { Redis, type RedisOptions } from 'ioredis';
import type { AppEnv } from '../config/env.js';

export type RedisLuaScriptName =
  | 'heartbeat_connection'
  | 'remove_connection'
  | 'reap_expired_connections'
  | 'count_user_live_connections'
  | 'release_lock'
  | 'rate_limit_window'
  | 'presence_zadd_ttl'
  | 'presence_zcount_active';

export interface RedisHealthResult {
  configured: boolean;
  connected: boolean;
  required: boolean;
  status: 'ok' | 'degraded' | 'disabled';
  latencyMs: number;
  error?: string;
}

export interface RedisProvider {
  readonly enabled: boolean;
  readonly keyPrefix: string;
  isReady(): boolean;
  ping(): Promise<RedisHealthResult>;
  publish(channel: string, message: string): Promise<number>;
  subscribe(channel: string, listener: (message: string) => void): Promise<void>;
  unsubscribe(channel: string): Promise<void>;
  psubscribe(pattern: string, listener: (channel: string, message: string) => void): Promise<void>;
  punsubscribe(pattern: string): Promise<void>;
  hset(key: string, fields: Record<string, string>): Promise<number>;
  hget(key: string, field: string): Promise<string | null>;
  hgetall(key: string): Promise<Record<string, string>>;
  hdel(key: string, ...fields: string[]): Promise<number>;
  sadd(key: string, ...members: string[]): Promise<number>;
  srem(key: string, ...members: string[]): Promise<number>;
  smembers(key: string): Promise<string[]>;
  scard(key: string): Promise<number>;
  zcard(key: string): Promise<number>;
  get(key: string): Promise<string | null>;
  setEx(key: string, value: string, ttlSeconds: number): Promise<void>;
  setNxPx(key: string, value: string, ttlMs: number): Promise<boolean>;
  del(...keys: string[]): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
  evalScript(
    name: RedisLuaScriptName,
    script: string,
    keys: string[],
    args: (string | number)[],
  ): Promise<unknown>;
  close(): Promise<void>;
}

function sanitizeRedisError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Redis error');
  return raw.replace(/(rediss?:\/\/)([^@\s]+)@/gi, '$1***@').slice(0, 240);
}

class IoRedisProvider implements RedisProvider {
  readonly enabled = true;
  readonly keyPrefix: string;
  private readonly commandClient: Redis;
  private readonly subscriberClient: Redis;
  private readonly channelListeners = new Map<string, Set<(msg: string) => void>>();
  private readonly patternListeners = new Map<string, Set<(ch: string, msg: string) => void>>();
  private readonly required: boolean;
  private commandReady = false;
  private subReady = false;
  private closed = false;

  constructor(env: AppEnv) {
    this.keyPrefix = env.REDIS_KEY_PREFIX;
    this.required = Boolean(env.REDIS_REQUIRED);

    const commonOpts: RedisOptions = {
      lazyConnect: false,
      connectTimeout: env.REDIS_CONNECT_TIMEOUT_MS,
      maxRetriesPerRequest: 2,
      enableReadyCheck: true,
      retryStrategy(times) {
        return Math.min(times * 200, 3000);
      },
      tls: env.REDIS_URL!.startsWith('rediss://') ? {} : undefined,
    };

    this.commandClient = new Redis(env.REDIS_URL!, commonOpts);
    this.subscriberClient = new Redis(env.REDIS_URL!, {
      ...commonOpts,
      enableReadyCheck: false,
    });

    this.commandClient.on('ready', () => {
      this.commandReady = true;
    });
    this.commandClient.on('close', () => {
      this.commandReady = false;
    });
    this.commandClient.on('error', (error) => {
      this.commandReady = false;
      if (env.NODE_ENV !== 'test') {
        console.error('[Redis] Command client error:', sanitizeRedisError(error));
      }
    });

    this.subscriberClient.on('ready', () => {
      this.subReady = true;
      for (const ch of this.channelListeners.keys()) {
        void this.subscriberClient.subscribe(ch).catch(() => {});
      }
      for (const pat of this.patternListeners.keys()) {
        void this.subscriberClient.psubscribe(pat).catch(() => {});
      }
    });
    this.subscriberClient.on('close', () => {
      this.subReady = false;
    });
    this.subscriberClient.on('error', (error) => {
      this.subReady = false;
      if (env.NODE_ENV !== 'test') {
        console.error('[Redis] Subscriber client error:', sanitizeRedisError(error));
      }
    });

    this.subscriberClient.on('message', (channel, message) => {
      const set = this.channelListeners.get(channel);
      if (!set) return;
      for (const listener of [...set]) {
        try {
          listener(message);
        } catch {
          // Isolate listener errors
        }
      }
    });

    this.subscriberClient.on('pmessage', (pattern, channel, message) => {
      const set = this.patternListeners.get(pattern);
      if (!set) return;
      for (const listener of [...set]) {
        try {
          listener(channel, message);
        } catch {
          // Isolate listener errors
        }
      }
    });
  }

  isReady(): boolean {
    return !this.closed && (this.commandReady || this.commandClient.status === 'ready');
  }

  async ping(): Promise<RedisHealthResult> {
    if (this.closed) {
      return {
        configured: true,
        connected: false,
        required: this.required,
        status: 'degraded',
        latencyMs: 0,
        error: 'Redis client closed',
      };
    }
    const startedAt = Date.now();
    try {
      const pong = await this.commandClient.ping();
      const ok = pong === 'PONG';
      return {
        configured: true,
        connected: ok,
        required: this.required,
        status: ok ? 'ok' : 'degraded',
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    } catch (error) {
      return {
        configured: true,
        connected: false,
        required: this.required,
        status: 'degraded',
        latencyMs: Math.max(0, Date.now() - startedAt),
        error: sanitizeRedisError(error),
      };
    }
  }

  async publish(channel: string, message: string): Promise<number> {
    return this.commandClient.publish(channel, message);
  }

  async subscribe(channel: string, listener: (message: string) => void): Promise<void> {
    let set = this.channelListeners.get(channel);
    const needsSub = !set;
    if (!set) {
      set = new Set();
      this.channelListeners.set(channel, set);
    }
    set.add(listener);
    if (needsSub && !this.closed) {
      await this.subscriberClient.subscribe(channel);
    }
  }

  async unsubscribe(channel: string): Promise<void> {
    this.channelListeners.delete(channel);
    if (!this.closed && this.subReady) {
      await this.subscriberClient.unsubscribe(channel);
    }
  }

  async psubscribe(
    pattern: string,
    listener: (channel: string, message: string) => void,
  ): Promise<void> {
    let set = this.patternListeners.get(pattern);
    const needsSub = !set;
    if (!set) {
      set = new Set();
      this.patternListeners.set(pattern, set);
    }
    set.add(listener);
    if (needsSub && !this.closed) {
      await this.subscriberClient.psubscribe(pattern);
    }
  }

  async punsubscribe(pattern: string): Promise<void> {
    this.patternListeners.delete(pattern);
    if (!this.closed && this.subReady) {
      await this.subscriberClient.punsubscribe(pattern);
    }
  }

  async hset(key: string, fields: Record<string, string>): Promise<number> {
    const entries = Object.entries(fields);
    if (entries.length === 0) return 0;
    return this.commandClient.hset(key, fields);
  }

  async hget(key: string, field: string): Promise<string | null> {
    return this.commandClient.hget(key, field);
  }

  async hgetall(key: string): Promise<Record<string, string>> {
    return this.commandClient.hgetall(key);
  }

  async hdel(key: string, ...fields: string[]): Promise<number> {
    if (fields.length === 0) return 0;
    return this.commandClient.hdel(key, ...fields);
  }

  async sadd(key: string, ...members: string[]): Promise<number> {
    if (members.length === 0) return 0;
    return this.commandClient.sadd(key, ...members);
  }

  async srem(key: string, ...members: string[]): Promise<number> {
    if (members.length === 0) return 0;
    return this.commandClient.srem(key, ...members);
  }

  async smembers(key: string): Promise<string[]> {
    return this.commandClient.smembers(key);
  }

  async scard(key: string): Promise<number> {
    return this.commandClient.scard(key);
  }

  async zcard(key: string): Promise<number> {
    return this.commandClient.zcard(key);
  }

  async get(key: string): Promise<string | null> {
    return this.commandClient.get(key);
  }

  async setEx(key: string, value: string, ttlSeconds: number): Promise<void> {
    await this.commandClient.set(key, value, 'EX', Math.max(1, Math.floor(ttlSeconds)));
  }

  async setNxPx(key: string, value: string, ttlMs: number): Promise<boolean> {
    const res = await this.commandClient.set(key, value, 'PX', ttlMs, 'NX');
    return res === 'OK';
  }

  async del(...keys: string[]): Promise<number> {
    if (keys.length === 0) return 0;
    return this.commandClient.del(...keys);
  }

  async expire(key: string, seconds: number): Promise<number> {
    return this.commandClient.expire(key, seconds);
  }

  async evalScript(
    _name: RedisLuaScriptName,
    script: string,
    keys: string[],
    args: (string | number)[],
  ): Promise<unknown> {
    return this.commandClient.eval(script, keys.length, ...keys, ...args);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.channelListeners.clear();
    this.patternListeners.clear();
    await Promise.allSettled([
      this.subscriberClient.quit().catch(() => this.subscriberClient.disconnect()),
      this.commandClient.quit().catch(() => this.commandClient.disconnect()),
    ]);
  }
}

class DisabledRedisProvider implements RedisProvider {
  readonly enabled = false;
  readonly keyPrefix: string;
  private readonly required: boolean;

  constructor(env: Pick<AppEnv, 'REDIS_KEY_PREFIX' | 'REDIS_REQUIRED'>) {
    this.keyPrefix = env.REDIS_KEY_PREFIX;
    this.required = Boolean(env.REDIS_REQUIRED);
  }

  isReady(): boolean {
    return false;
  }

  async ping(): Promise<RedisHealthResult> {
    return {
      configured: false,
      connected: false,
      required: this.required,
      status: 'disabled',
      latencyMs: 0,
    };
  }

  private unavailable(): never {
    throw new Error('Redis is disabled (REDIS_URL not configured).');
  }

  async publish(): Promise<number> {
    return 0;
  }
  async subscribe(): Promise<void> {}
  async unsubscribe(): Promise<void> {}
  async psubscribe(): Promise<void> {}
  async punsubscribe(): Promise<void> {}
  async hset(): Promise<number> {
    return this.unavailable();
  }
  async hget(): Promise<string | null> {
    return this.unavailable();
  }
  async hgetall(): Promise<Record<string, string>> {
    return this.unavailable();
  }
  async hdel(): Promise<number> {
    return this.unavailable();
  }
  async sadd(): Promise<number> {
    return this.unavailable();
  }
  async srem(): Promise<number> {
    return this.unavailable();
  }
  async smembers(): Promise<string[]> {
    return this.unavailable();
  }
  async scard(): Promise<number> {
    return this.unavailable();
  }
  async zcard(): Promise<number> {
    return this.unavailable();
  }
  async get(): Promise<string | null> {
    return this.unavailable();
  }
  async setEx(): Promise<void> {
    return this.unavailable();
  }
  async setNxPx(): Promise<boolean> {
    return this.unavailable();
  }
  async del(): Promise<number> {
    return this.unavailable();
  }
  async expire(): Promise<number> {
    return this.unavailable();
  }
  async evalScript(): Promise<unknown> {
    return this.unavailable();
  }
  async close(): Promise<void> {}
}

function matchRedisPattern(pattern: string, channel: string): boolean {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`).test(channel);
}

export interface InMemoryRedisProvider extends RedisProvider {
  setSimulatedDown(down: boolean): void;
  reset(): void;
}

/**
 * Deterministic in-memory Redis adapter matching the atomic Lua state transitions and Pub/Sub behavior
 * of `IoRedisProvider` for fast unit/integration tests when no external Redis server is available.
 */
export function createInMemoryRedisProvider(
  options: { keyPrefix?: string; required?: boolean } = {},
): InMemoryRedisProvider {
  const keyPrefix = options.keyPrefix ?? 'tweo_test';
  const required = options.required ?? false;

  const hashes = new Map<string, Map<string, string>>();
  const sets = new Map<string, Set<string>>();
  const zsets = new Map<string, Map<string, number>>();
  const strings = new Map<string, { value: string; expiresAtMs: number }>();
  const expiries = new Map<string, number>();

  const channelListeners = new Map<string, Set<(msg: string) => void>>();
  const patternListeners = new Map<string, Set<(ch: string, msg: string) => void>>();
  let simulatedDown = false;

  const pruneIfExpired = (key: string) => {
    const exp = expiries.get(key);
    if (exp !== undefined && exp <= Date.now()) {
      expiries.delete(key);
      hashes.delete(key);
      sets.delete(key);
      zsets.delete(key);
      strings.delete(key);
    }
  };

  const ensureUp = () => {
    if (simulatedDown) {
      throw new Error('Redis connection unavailable (simulated outage).');
    }
  };

  const getHash = (key: string) => {
    pruneIfExpired(key);
    let m = hashes.get(key);
    if (!m) {
      m = new Map();
      hashes.set(key, m);
    }
    return m;
  };

  const getSet = (key: string) => {
    pruneIfExpired(key);
    let s = sets.get(key);
    if (!s) {
      s = new Set();
      sets.set(key, s);
    }
    return s;
  };

  const getZSet = (key: string) => {
    pruneIfExpired(key);
    let z = zsets.get(key);
    if (!z) {
      z = new Map();
      zsets.set(key, z);
    }
    return z;
  };

  return {
    enabled: true,
    keyPrefix,
    isReady() {
      return !simulatedDown;
    },
    setSimulatedDown(down: boolean) {
      simulatedDown = down;
    },
    reset() {
      hashes.clear();
      sets.clear();
      zsets.clear();
      strings.clear();
      expiries.clear();
    },
    async ping(): Promise<RedisHealthResult> {
      if (simulatedDown) {
        return {
          configured: true,
          connected: false,
          required,
          status: 'degraded',
          latencyMs: 1,
          error: 'Redis connection unavailable (simulated outage).',
        };
      }
      return {
        configured: true,
        connected: true,
        required,
        status: 'ok',
        latencyMs: 0,
      };
    },
    async publish(channel, message) {
      ensureUp();
      let deliveries = 0;
      const direct = channelListeners.get(channel);
      if (direct) {
        for (const fn of [...direct]) {
          deliveries += 1;
          fn(message);
        }
      }
      for (const [pattern, listeners] of patternListeners.entries()) {
        if (matchRedisPattern(pattern, channel)) {
          for (const fn of [...listeners]) {
            deliveries += 1;
            fn(channel, message);
          }
        }
      }
      return deliveries;
    },
    async subscribe(channel, listener) {
      let s = channelListeners.get(channel);
      if (!s) {
        s = new Set();
        channelListeners.set(channel, s);
      }
      s.add(listener);
    },
    async unsubscribe(channel) {
      channelListeners.delete(channel);
    },
    async psubscribe(pattern, listener) {
      let s = patternListeners.get(pattern);
      if (!s) {
        s = new Set();
        patternListeners.set(pattern, s);
      }
      s.add(listener);
    },
    async punsubscribe(pattern) {
      patternListeners.delete(pattern);
    },
    async hset(key, fields) {
      ensureUp();
      const m = getHash(key);
      let added = 0;
      for (const [k, v] of Object.entries(fields)) {
        if (!m.has(k)) added += 1;
        m.set(k, v);
      }
      return added;
    },
    async hget(key, field) {
      ensureUp();
      pruneIfExpired(key);
      return hashes.get(key)?.get(field) ?? null;
    },
    async hgetall(key) {
      ensureUp();
      pruneIfExpired(key);
      const m = hashes.get(key);
      if (!m) return {};
      return Object.fromEntries(m.entries());
    },
    async hdel(key, ...fields) {
      ensureUp();
      pruneIfExpired(key);
      const m = hashes.get(key);
      if (!m) return 0;
      let removed = 0;
      for (const f of fields) {
        if (m.delete(f)) removed += 1;
      }
      return removed;
    },
    async sadd(key, ...members) {
      ensureUp();
      const s = getSet(key);
      let added = 0;
      for (const mem of members) {
        if (!s.has(mem)) {
          s.add(mem);
          added += 1;
        }
      }
      return added;
    },
    async srem(key, ...members) {
      ensureUp();
      pruneIfExpired(key);
      const s = sets.get(key);
      if (!s) return 0;
      let removed = 0;
      for (const mem of members) {
        if (s.delete(mem)) removed += 1;
      }
      return removed;
    },
    async smembers(key) {
      ensureUp();
      pruneIfExpired(key);
      return [...(sets.get(key) ?? [])];
    },
    async scard(key) {
      ensureUp();
      pruneIfExpired(key);
      return sets.get(key)?.size ?? 0;
    },
    async zcard(key) {
      ensureUp();
      pruneIfExpired(key);
      return zsets.get(key)?.size ?? 0;
    },
    async get(key) {
      ensureUp();
      pruneIfExpired(key);
      const item = strings.get(key);
      if (!item) return null;
      if (item.expiresAtMs <= Date.now()) {
        strings.delete(key);
        return null;
      }
      return item.value;
    },
    async setEx(key, value, ttlSeconds) {
      ensureUp();
      const ttlMs = Math.max(1, Math.floor(ttlSeconds)) * 1000;
      strings.set(key, { value, expiresAtMs: Date.now() + ttlMs });
    },
    async setNxPx(key, value, ttlMs) {
      ensureUp();
      const existing = strings.get(key);
      if (existing && existing.expiresAtMs > Date.now()) {
        return false;
      }
      strings.set(key, { value, expiresAtMs: Date.now() + ttlMs });
      return true;
    },
    async del(...keys) {
      ensureUp();
      let count = 0;
      for (const k of keys) {
        if (
          hashes.delete(k) ||
          sets.delete(k) ||
          zsets.delete(k) ||
          strings.delete(k) ||
          expiries.delete(k)
        ) {
          count += 1;
        }
      }
      return count;
    },
    async expire(key, seconds) {
      ensureUp();
      expiries.set(key, Date.now() + seconds * 1000);
      return 1;
    },
    async evalScript(name, _script, keys, args) {
      ensureUp();

      if (name === 'heartbeat_connection') {
        const [connectionsKey, expiryKey, userConnsKey, activeRoomsKey] = keys as [
          string,
          string,
          string,
          string,
        ];
        const [connectionId, userId, jsonPayload, expiresAtMsRaw, roomId, keyTtlRaw, nowMsRaw] =
          args.map(String) as [string, string, string, string, string, string, string];
        const expiresAtMs = Number(expiresAtMsRaw);
        const nowMs = Number(nowMsRaw);
        const keyTtl = Number(keyTtlRaw);

        const connHash = getHash(connectionsKey);
        const existingRaw = connHash.get(connectionId);
        if (existingRaw) {
          const parsed = JSON.parse(existingRaw) as { userId?: string };
          if (parsed.userId && parsed.userId !== userId) {
            return ['OWNER_MISMATCH', '0'];
          }
        }
        const createdFlag = existingRaw ? '0' : '1';
        connHash.set(connectionId, jsonPayload);
        const expZSet = getZSet(expiryKey);
        expZSet.set(connectionId, expiresAtMs);
        const userSet = getSet(userConnsKey);
        userSet.add(connectionId);
        getSet(activeRoomsKey).add(roomId);

        for (const cid of [...userSet]) {
          const score = expZSet.get(cid);
          if (score === undefined || score <= nowMs) {
            userSet.delete(cid);
          }
        }
        expiries.set(connectionsKey, Date.now() + keyTtl * 1000);
        expiries.set(expiryKey, Date.now() + keyTtl * 1000);
        expiries.set(userConnsKey, Date.now() + keyTtl * 1000);

        return [createdFlag, String(userSet.size)];
      }

      if (name === 'remove_connection') {
        const [connectionsKey, expiryKey, userConnsKey] = keys as [string, string, string];
        const [connectionId, expectedUserId, nowMsRaw] = args.map(String) as [string, string, string];
        const nowMs = Number(nowMsRaw);

        const connHash = getHash(connectionsKey);
        const existingRaw = connHash.get(connectionId);
        if (existingRaw && expectedUserId) {
          const parsed = JSON.parse(existingRaw) as { userId?: string };
          if (parsed.userId && parsed.userId !== expectedUserId) {
            return ['OWNER_MISMATCH', '0'];
          }
        }
        const removedFlag = existingRaw ? '1' : '0';
        connHash.delete(connectionId);
        const expZSet = getZSet(expiryKey);
        expZSet.delete(connectionId);
        const userSet = getSet(userConnsKey);
        userSet.delete(connectionId);

        for (const cid of [...userSet]) {
          const score = expZSet.get(cid);
          if (score === undefined || score <= nowMs) {
            userSet.delete(cid);
          }
        }

        return [removedFlag, String(userSet.size)];
      }

      if (name === 'reap_expired_connections') {
        const [connectionsKey, expiryKey, activeRoomsKey] = keys as [string, string, string];
        const [nowMsRaw, batchLimitRaw, userConnsPrefix, roomId] = args.map(String) as [
          string,
          string,
          string,
          string,
        ];
        const nowMs = Number(nowMsRaw);
        const limit = Number(batchLimitRaw);

        const connHash = getHash(connectionsKey);
        const expZSet = getZSet(expiryKey);

        const expiredCids = [...expZSet.entries()]
          .filter(([, score]) => score <= nowMs)
          .sort((a, b) => a[1] - b[1])
          .slice(0, limit)
          .map(([cid]) => cid);

        const flatResults: string[] = [];
        for (const cid of expiredCids) {
          expZSet.delete(cid);
          const payloadRaw = connHash.get(cid);
          connHash.delete(cid);

          let userId = '';
          if (payloadRaw) {
            const parsed = JSON.parse(payloadRaw) as { userId?: string };
            userId = parsed.userId ?? '';
          }

          let remaining = 0;
          if (userId) {
            const userKey = `${userConnsPrefix}${userId}:connections`;
            const userSet = getSet(userKey);
            userSet.delete(cid);
            for (const otherCid of [...userSet]) {
              const score = expZSet.get(otherCid);
              if (score === undefined || score <= nowMs) {
                userSet.delete(otherCid);
              }
            }
            remaining = userSet.size;
          }
          flatResults.push(cid, userId, String(remaining));
        }

        if (expZSet.size === 0) {
          getSet(activeRoomsKey).delete(roomId);
        }
        return flatResults;
      }

      if (name === 'count_user_live_connections') {
        const [expiryKey, userConnsKey] = keys as [string, string];
        const [nowMsRaw] = args.map(String) as [string];
        const nowMs = Number(nowMsRaw);

        const expZSet = getZSet(expiryKey);
        const userSet = getSet(userConnsKey);
        for (const cid of [...userSet]) {
          const score = expZSet.get(cid);
          if (score === undefined || score <= nowMs) {
            userSet.delete(cid);
          }
        }
        return String(userSet.size);
      }

      if (name === 'release_lock') {
        const [lockKey] = keys as [string];
        const [token] = args.map(String) as [string];
        const entry = strings.get(lockKey);
        if (!entry || entry.expiresAtMs <= Date.now()) {
          strings.delete(lockKey);
          return 0;
        }
        if (entry.value === token) {
          strings.delete(lockKey);
          return 1;
        }
        return 0;
      }

      if (name === 'rate_limit_window') {
        const [rlKey] = keys as [string];
        const [windowSecondsRaw] = args.map(String) as [string];
        const windowSeconds = Math.max(1, Number(windowSecondsRaw));
        const now = Date.now();
        const existing = strings.get(rlKey);
        if (!existing || existing.expiresAtMs <= now) {
          const expiresAtMs = now + windowSeconds * 1000;
          strings.set(rlKey, { value: '1', expiresAtMs });
          return [1, windowSeconds];
        }
        const next = Number(existing.value) + 1;
        strings.set(rlKey, { value: String(next), expiresAtMs: existing.expiresAtMs });
        const remSec = Math.max(1, Math.ceil((existing.expiresAtMs - now) / 1000));
        return [next, remSec];
      }

      if (name === 'presence_zadd_ttl') {
        const [zsetKey] = keys as [string];
        const [member, expiresAtMsRaw, nowMsRaw, ttlSecondsRaw] = args.map(String) as [
          string,
          string,
          string,
          string,
        ];
        const z = getZSet(zsetKey);
        const expiresAtMs = Number(expiresAtMsRaw);
        const nowMs = Number(nowMsRaw);
        const ttlSec = Math.max(1, Number(ttlSecondsRaw));
        z.set(member, expiresAtMs);
        for (const [m, score] of [...z.entries()]) {
          if (score <= nowMs) z.delete(m);
        }
        expiries.set(zsetKey, nowMs + ttlSec * 1000);
        return z.size;
      }

      if (name === 'presence_zcount_active') {
        const [zsetKey] = keys as [string];
        const [nowMsRaw] = args.map(String) as [string];
        const nowMs = Number(nowMsRaw);
        const z = getZSet(zsetKey);
        const active: string[] = [];
        for (const [m, score] of [...z.entries()]) {
          if (score <= nowMs) z.delete(m);
          else active.push(m);
        }
        return active;
      }

      throw new Error(`Unknown Lua script: ${name}`);
    },
    async close() {
      channelListeners.clear();
      patternListeners.clear();
    },
  };
}

export function createRedisProvider(env: AppEnv): RedisProvider {
  if (!env.REDIS_URL) {
    return new DisabledRedisProvider(env);
  }
  return new IoRedisProvider(env);
}
