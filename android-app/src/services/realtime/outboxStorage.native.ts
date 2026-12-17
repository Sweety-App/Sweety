import * as SecureStore from 'expo-secure-store';

const OUTBOX_STORAGE_PREFIX = 'sweety_msg_outbox_v1_';

export async function readOutboxRaw(userId: string): Promise<string | null> {
  const key = `${OUTBOX_STORAGE_PREFIX}${userId}`;
  try {
    return await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
}

export async function writeOutboxRaw(userId: string, value: string | null): Promise<void> {
  const key = `${OUTBOX_STORAGE_PREFIX}${userId}`;
  try {
    if (value === null) await SecureStore.deleteItemAsync(key);
    else await SecureStore.setItemAsync(key, value);
  } catch {
    // Ignore secure storage quota failures cleanly
  }
}
