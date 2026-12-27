/**
 * Shared client-side XP & Space Level helpers matching Tweo backend formulas.
 * Backend PostgreSQL remains the sole authoritative source for balances and awards.
 */

export function xpToNextLevel(currentLevel: number): number {
  const safeLevel = Number.isFinite(currentLevel) && currentLevel >= 1 ? Math.floor(currentLevel) : 1;
  return 1000 * safeLevel + 500 * Math.max(0, safeLevel - 5);
}

export function unlockedSeatsForLevel(level: number): number {
  const safeLevel = Number.isFinite(level) && level >= 1 ? Math.floor(level) : 1;
  return Math.min(10, 5 + Math.floor(((safeLevel - 1) * 5) / 11));
}

export function calculateLevelProgression(lifetimeXpInput: number): {
  level: number;
  lifetimeXp: number;
  currentLevelXp: number;
  xpToNextLevel: number;
  progressPercent: number;
  unlockedSeats: number;
} {
  const lifetimeXp = Number.isFinite(lifetimeXpInput) && lifetimeXpInput > 0 ? Math.floor(lifetimeXpInput) : 0;
  let level = 1;
  let remaining = lifetimeXp;
  while (true) {
    const needed = xpToNextLevel(level);
    if (remaining < needed) {
      const progressPercent =
        needed > 0 ? Math.min(100, Math.max(0, Math.round((remaining / needed) * 100))) : 0;
      return {
        level,
        lifetimeXp,
        currentLevelXp: remaining,
        xpToNextLevel: needed,
        progressPercent,
        unlockedSeats: unlockedSeatsForLevel(level),
      };
    }
    remaining -= needed;
    level += 1;
  }
}
