import crypto from 'node:crypto';
import { z } from 'zod';
import type { RedisProvider } from '../../providers/redis.provider.js';
import {
  ROOM_EVENT_TYPES,
  type RoomEventEnvelope,
  type RoomRealtimeEventType,
} from '../../types/contracts.js';
import { buildRoomEventsChannelPattern, buildRoomRedisKeys } from './room-presence.service.js';

export const roomEventEnvelopeSchema = z.object({
  eventId: z.string().min(1).max(128),
  type: z.enum(ROOM_EVENT_TYPES),
  roomId: z.string().uuid(),
  version: z.number().int().min(1),
  occurredAt: z.string().datetime(),
  data: z.record(z.string(), z.unknown()),
});

export interface RoomEventBus {
  publish<TData extends Record<string, unknown>>(input: {
    type: RoomRealtimeEventType;
    roomId: string;
    version: number;
    data: TData;
    eventId?: string;
    occurredAt?: string;
  }): Promise<RoomEventEnvelope<TData>>;
  close(): Promise<void>;
}

const MAX_SEEN_EVENT_IDS = 2000;

/**
 * Coordinates canonical room events across local WebSocket subscribers and
 * Redis Pub/Sub channels so multi-instance deployments stay synchronized cleanly.
 */
export function createRoomEventBus(deps: {
  redis: RedisProvider;
  onRoomEvent: (envelope: RoomEventEnvelope) => Promise<void> | void;
}): RoomEventBus {
  const { redis, onRoomEvent } = deps;
  const seenEventIds = new Set<string>();
  const seenOrder: string[] = [];
  let subscribed = false;
  let closed = false;

  const rememberEventId = (eventId: string): boolean => {
    if (seenEventIds.has(eventId)) return false;
    seenEventIds.add(eventId);
    seenOrder.push(eventId);
    if (seenOrder.length > MAX_SEEN_EVENT_IDS) {
      const oldest = seenOrder.shift();
      if (oldest) seenEventIds.delete(oldest);
    }
    return true;
  };

  const pattern = buildRoomEventsChannelPattern(redis.keyPrefix);
  if (redis.enabled) {
    subscribed = true;
    void redis
      .psubscribe(pattern, (_channel, rawMessage) => {
        if (closed) return;
        try {
          const parsed = roomEventEnvelopeSchema.safeParse(JSON.parse(rawMessage));
          if (!parsed.success) return;
          if (!rememberEventId(parsed.data.eventId)) return;
          void onRoomEvent(parsed.data);
        } catch {
          // Ignore malformed Pub/Sub frames cleanly
        }
      })
      .catch(() => {
        // Subscription errors handled gracefully; local WS delivery still proceeds
      });
  }

  return {
    async publish<TData extends Record<string, unknown>>(input: {
      type: RoomRealtimeEventType;
      roomId: string;
      version: number;
      data: TData;
      eventId?: string;
      occurredAt?: string;
    }): Promise<RoomEventEnvelope<TData>> {
      const envelope: RoomEventEnvelope<TData> = {
        eventId: input.eventId ?? crypto.randomUUID(),
        type: input.type,
        roomId: input.roomId,
        version: Math.max(1, input.version),
        occurredAt: input.occurredAt ?? new Date().toISOString(),
        data: input.data,
      };

      rememberEventId(envelope.eventId);

      // Deliver immediately to local WebSocket subscribers regardless of transient Redis availability
      await onRoomEvent(envelope);

      if (redis.enabled && redis.isReady() && !closed) {
        const channel = buildRoomRedisKeys(redis.keyPrefix, input.roomId).eventsChannel;
        await redis.publish(channel, JSON.stringify(envelope)).catch(() => {
          // Redis Pub/Sub failure must not crash durable HTTP/DB operations
        });
      }

      return envelope;
    },

    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      if (subscribed && redis.enabled) {
        await redis.punsubscribe(pattern).catch(() => {});
      }
      seenEventIds.clear();
      seenOrder.length = 0;
    },
  };
}
