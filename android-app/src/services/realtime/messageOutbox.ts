import { readOutboxRaw, writeOutboxRaw } from '@/services/realtime/outboxStorage';
import type { DmMessage, MessageDeliveryStatus, RoomChatMessage, UserSummary } from '@/types/api';

const MAX_PENDING_PER_TARGET = 25;

export interface PendingRoomMessageItem {
  idempotencyKey: string;
  roomId: string;
  mode?: 'room' | 'session';
  body: string;
  sender: UserSummary;
  createdAt: string;
  status: Exclude<MessageDeliveryStatus, 'sent'>;
  errorMessage?: string;
  autoRetry?: boolean;
}

export interface PendingDmMessageItem {
  idempotencyKey: string;
  threadId: string;
  senderId: string;
  body: string;
  createdAt: string;
  status: Exclude<MessageDeliveryStatus, 'sent'>;
  errorMessage?: string;
  autoRetry?: boolean;
}

export interface PendingOutboxSnapshot {
  room: Record<string, PendingRoomMessageItem[]>;
  dm: Record<string, PendingDmMessageItem[]>;
}

const EMPTY_OUTBOX: PendingOutboxSnapshot = { room: {}, dm: {} };

let idCounter = 0;

export function createMessageIdempotencyKey(): string {
  idCounter += 1;
  const rand = Math.random().toString(36).slice(2, 10);
  return `msg_${Date.now()}_${idCounter}_${rand}`;
}

export async function loadOutboxSnapshot(userId: string): Promise<PendingOutboxSnapshot> {
  if (!userId) return EMPTY_OUTBOX;
  const raw = await readOutboxRaw(userId);
  if (!raw) return EMPTY_OUTBOX;
  try {
    const parsed = JSON.parse(raw) as Partial<PendingOutboxSnapshot>;
    return {
      room: parsed.room && typeof parsed.room === 'object' ? parsed.room : {},
      dm: parsed.dm && typeof parsed.dm === 'object' ? parsed.dm : {},
    };
  } catch {
    return EMPTY_OUTBOX;
  }
}

export async function saveOutboxSnapshot(
  userId: string,
  snapshot: PendingOutboxSnapshot,
): Promise<void> {
  if (!userId) return;
  const hasEntries =
    Object.values(snapshot.room).some((list) => list.length > 0) ||
    Object.values(snapshot.dm).some((list) => list.length > 0);
  if (!hasEntries) {
    await writeOutboxRaw(userId, null);
    return;
  }
  await writeOutboxRaw(userId, JSON.stringify(snapshot));
}

export function upsertPendingRoomItem(
  snapshot: PendingOutboxSnapshot,
  item: PendingRoomMessageItem,
): PendingOutboxSnapshot {
  const current = snapshot.room[item.roomId] ?? [];
  const nextList = [
    ...current.filter((x) => x.idempotencyKey !== item.idempotencyKey),
    item,
  ].slice(-MAX_PENDING_PER_TARGET);
  return {
    ...snapshot,
    room: {
      ...snapshot.room,
      [item.roomId]: nextList,
    },
  };
}

export function upsertPendingDmItem(
  snapshot: PendingOutboxSnapshot,
  item: PendingDmMessageItem,
): PendingOutboxSnapshot {
  const current = snapshot.dm[item.threadId] ?? [];
  const nextList = [
    ...current.filter((x) => x.idempotencyKey !== item.idempotencyKey),
    item,
  ].slice(-MAX_PENDING_PER_TARGET);
  return {
    ...snapshot,
    dm: {
      ...snapshot.dm,
      [item.threadId]: nextList,
    },
  };
}

export function removePendingRoomItem(
  snapshot: PendingOutboxSnapshot,
  roomId: string,
  idempotencyKey: string,
): PendingOutboxSnapshot {
  const current = snapshot.room[roomId];
  if (!current) return snapshot;
  const nextList = current.filter((x) => x.idempotencyKey !== idempotencyKey);
  const nextRoom = { ...snapshot.room };
  if (nextList.length === 0) delete nextRoom[roomId];
  else nextRoom[roomId] = nextList;
  return { ...snapshot, room: nextRoom };
}

export function clearPendingRoomItems(
  snapshot: PendingOutboxSnapshot,
  roomId: string,
  clearedAtIso?: string,
): PendingOutboxSnapshot {
  const current = snapshot.room[roomId];
  if (!current) return snapshot;
  const clearTs = clearedAtIso ? new Date(clearedAtIso).getTime() : NaN;
  const nextList =
    Number.isFinite(clearTs)
      ? current.filter((x) => {
          const itemTs = new Date(x.createdAt).getTime();
          return Number.isFinite(itemTs) && itemTs > clearTs;
        })
      : [];
  const nextRoom = { ...snapshot.room };
  if (nextList.length === 0) delete nextRoom[roomId];
  else nextRoom[roomId] = nextList;
  return { ...snapshot, room: nextRoom };
}

export function removePendingDmItem(
  snapshot: PendingOutboxSnapshot,
  threadId: string,
  idempotencyKey: string,
): PendingOutboxSnapshot {
  const current = snapshot.dm[threadId];
  if (!current) return snapshot;
  const nextList = current.filter((x) => x.idempotencyKey !== idempotencyKey);
  const nextDm = { ...snapshot.dm };
  if (nextList.length === 0) delete nextDm[threadId];
  else nextDm[threadId] = nextList;
  return { ...snapshot, dm: nextDm };
}

export function mergeRoomMessages(
  older: RoomChatMessage[],
  latest: RoomChatMessage[],
  pending: PendingRoomMessageItem[],
  confirmedKeys?: ReadonlySet<string>,
): RoomChatMessage[] {
  const merged: RoomChatMessage[] = [];
  const seenIds = new Set<string>();
  const seenKeys = new Set<string>(confirmedKeys ?? []);

  for (const msg of [...older, ...latest]) {
    if (seenIds.has(msg.id)) continue;
    seenIds.add(msg.id);
    if (msg.idempotencyKey) seenKeys.add(msg.idempotencyKey);
    merged.push({ ...msg, clientStatus: msg.clientStatus ?? 'sent' });
  }

  for (const local of pending) {
    if (seenIds.has(local.idempotencyKey) || seenKeys.has(local.idempotencyKey)) {
      continue;
    }
    merged.push({
      id: `local:${local.idempotencyKey}`,
      roomId: local.roomId,
      kind: 'text',
      sender: local.sender,
      body: local.body,
      createdAt: local.createdAt,
      clientStatus: local.status,
      localError: local.errorMessage,
      idempotencyKey: local.idempotencyKey,
    });
  }

  return merged;
}

export function mergeDmMessages(
  older: DmMessage[],
  latest: DmMessage[],
  pending: PendingDmMessageItem[],
  confirmedKeys?: ReadonlySet<string>,
): DmMessage[] {
  const merged: DmMessage[] = [];
  const seenIds = new Set<string>();
  const seenKeys = new Set<string>(confirmedKeys ?? []);

  for (const msg of [...older, ...latest]) {
    if (seenIds.has(msg.id)) continue;
    seenIds.add(msg.id);
    if (msg.idempotencyKey) seenKeys.add(msg.idempotencyKey);
    merged.push({ ...msg, clientStatus: msg.clientStatus ?? 'sent' });
  }

  for (const local of pending) {
    if (seenIds.has(local.idempotencyKey) || seenKeys.has(local.idempotencyKey)) {
      continue;
    }
    merged.push({
      id: `local:${local.idempotencyKey}`,
      threadId: local.threadId,
      senderId: local.senderId,
      body: local.body,
      createdAt: local.createdAt,
      clientStatus: local.status,
      localError: local.errorMessage,
      idempotencyKey: local.idempotencyKey,
    });
  }

  return merged;
}
