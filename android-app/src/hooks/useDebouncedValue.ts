import { useEffect, useState } from 'react';

/** Schedule a debounced callback while cancelling any pending timer handle. */
export function scheduleDebouncedCallback(
  previousTimer: ReturnType<typeof setTimeout> | null,
  delayMs: number,
  callback: () => void,
): ReturnType<typeof setTimeout> {
  if (previousTimer !== null) {
    clearTimeout(previousTimer);
  }
  return setTimeout(callback, delayMs);
}

/** Return a debounced copy of `value` updated after `delayMs` of inactivity. */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = scheduleDebouncedCallback(null, delayMs, () => {
      setDebounced(value);
    });
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}
