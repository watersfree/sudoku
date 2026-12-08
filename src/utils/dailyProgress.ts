const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function formatLocalDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function isValidLocalDateKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = DATE_KEY_PATTERN.exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  );
}

export function previousLocalDateKey(dateKey: string): string {
  if (!isValidLocalDateKey(dateKey)) {
    throw new Error(`Invalid local date key: ${dateKey}`);
  }
  const [year, month, day] = dateKey.split('-').map(Number);
  return formatLocalDateKey(new Date(year, month - 1, day - 1));
}

/**
 * Migrates the legacy day-of-month array into current-month date keys.
 * Old data did not contain a month or year, so current-month mapping is the
 * only recoverable interpretation and prevents future cross-month collisions.
 */
export function normalizeCompletedDates(value: unknown, now: Date = new Date()): string[] {
  const rawValues = Array.isArray(value)
    ? value
    : value && typeof value === 'object' && Array.isArray((value as { completedDates?: unknown }).completedDates)
      ? (value as { completedDates: unknown[] }).completedDates
      : [];

  const year = now.getFullYear();
  const month = now.getMonth();
  const normalized = new Set<string>();

  for (const entry of rawValues) {
    if (isValidLocalDateKey(entry)) {
      normalized.add(entry);
      continue;
    }

    if (Number.isInteger(entry) && Number(entry) >= 1 && Number(entry) <= 31) {
      const legacyDate = new Date(year, month, Number(entry));
      if (legacyDate.getFullYear() === year && legacyDate.getMonth() === month) {
        normalized.add(formatLocalDateKey(legacyDate));
      }
    }
  }

  return [...normalized].sort();
}

export function calculateNextDailyStreak(
  currentStreak: number,
  lastCompletedDate: string | null,
  todayKey: string,
): number {
  if (!isValidLocalDateKey(todayKey)) {
    throw new Error(`Invalid local date key: ${todayKey}`);
  }
  const safeCurrentStreak = Number.isInteger(currentStreak) && currentStreak > 0
    ? currentStreak
    : 0;
  if (lastCompletedDate === todayKey) {
    return Math.max(1, safeCurrentStreak);
  }
  return lastCompletedDate === previousLocalDateKey(todayKey)
    ? safeCurrentStreak + 1
    : 1;
}

export function calculateDailyStreak(
  completedDates: unknown,
  now: Date = new Date(),
): {
  streak: number;
  lastCompletedDate: string | null;
} {
  const normalized = normalizeCompletedDates(completedDates, now);
  if (normalized.length === 0) {
    return { streak: 0, lastCompletedDate: null };
  }

  const lastCompletedDate = normalized[normalized.length - 1];
  const todayKey = formatLocalDateKey(now);
  const yesterdayKey = previousLocalDateKey(todayKey);
  if (lastCompletedDate !== todayKey && lastCompletedDate !== yesterdayKey) {
    return {
      streak: 0,
      lastCompletedDate,
    };
  }

  let streak = 1;
  for (let index = normalized.length - 1; index > 0; index--) {
    if (normalized[index - 1] !== previousLocalDateKey(normalized[index])) break;
    streak += 1;
  }
  return {
    streak,
    lastCompletedDate,
  };
}

export function calculateBestDailyStreak(
  completedDates: unknown,
  now: Date = new Date(),
): number {
  const normalized = normalizeCompletedDates(completedDates, now);
  if (normalized.length === 0) return 0;

  let best = 1;
  let current = 1;
  for (let index = 1; index < normalized.length; index++) {
    if (normalized[index - 1] === previousLocalDateKey(normalized[index])) {
      current += 1;
      if (current > best) best = current;
    } else {
      current = 1;
    }
  }
  return best;
}
