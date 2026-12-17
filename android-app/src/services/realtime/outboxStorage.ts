const OUTBOX_STORAGE_PREFIX = 'sweety_msg_outbox_v1_';

export async function readOutboxRaw(userId: string): Promise<string | null> {
  const key = `${OUTBOX_STORAGE_PREFIX}${userId}`;
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(key);
    }
  } catch {
    // Ignore storage read failures cleanly
  }
  return null;
}

export async function writeOutboxRaw(userId: string, value: string | null): Promise<void> {
  const key = `${OUTBOX_STORAGE_PREFIX}${userId}`;
  try {
    if (typeof localStorage === 'undefined') return;
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Ignore storage write failures cleanly
  }
}
