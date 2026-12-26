/** Maximum physical seat slots materialized per VoiceSession (0..9), capped permanently at 10. */
export const SESSION_MICROPHONE_SEAT_COUNT = 10;

/** Initial unlocked microphone seats at Space Level 1. */
export const BASE_UNLOCKED_SEATS = 5;

/** Maximum concurrent Hosts (1 primary Host + up to 3 Co-Hosts) allowed in a session. */
export const MAX_SESSION_HOSTS = 4;

/** Hard participant safety ceiling; listeners do not consume microphone seats. */
export const SESSION_MAX_PARTICIPANTS = 500;

/**
 * Progressive seat capacity unlocked by Space level:
 *   unlockedSeats = min(10, 5 + floor((level - 1) * 5 / 11))
 * Levels 1–2 = 5 seats, progressive through Level 11–12+ = 10 seats max.
 */
export function unlockedSeatsForLevel(level: number): number {
  const safeLevel = Number.isFinite(level) && level >= 1 ? Math.floor(level) : 1;
  return Math.min(
    SESSION_MICROPHONE_SEAT_COUNT,
    BASE_UNLOCKED_SEATS + Math.floor(((safeLevel - 1) * 5) / 11),
  );
}
