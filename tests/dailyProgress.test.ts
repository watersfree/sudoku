import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateBestDailyStreak,
  calculateNextDailyStreak,
  calculateDailyStreak,
  formatLocalDateKey,
  isValidLocalDateKey,
  normalizeCompletedDates,
  previousLocalDateKey,
} from '../src/utils/dailyProgress';

test('local date keys remain correct across month and year boundaries', () => {
  assert.equal(previousLocalDateKey('2026-07-01'), '2026-06-30');
  assert.equal(previousLocalDateKey('2027-01-01'), '2026-12-31');
  assert.equal(formatLocalDateKey(new Date(2026, 1, 28)), '2026-02-28');
});

test('daily streak increments only for a consecutive prior date and preserves same-day completion', () => {
  assert.equal(calculateNextDailyStreak(5, '2026-06-30', '2026-07-01'), 6);
  assert.equal(calculateNextDailyStreak(12, '2026-12-31', '2027-01-01'), 13);
  assert.equal(calculateNextDailyStreak(5, '2026-07-01', '2026-07-01'), 5);
  assert.equal(calculateNextDailyStreak(5, '2026-06-29', '2026-07-01'), 1);
  assert.equal(calculateNextDailyStreak(0, null, '2026-07-01'), 1);
});

test('legacy day numbers migrate to full dates without invalid spillover', () => {
  assert.deepEqual(
    normalizeCompletedDates([1, 31, '2026-06-30', 1], new Date(2026, 6, 26)),
    ['2026-06-30', '2026-07-01', '2026-07-31'],
  );
  assert.equal(isValidLocalDateKey('2026-02-29'), false);
  assert.equal(isValidLocalDateKey('2026-07-26'), true);
});

test('streaks are active for today or yesterday and reset to 0 after missed days', () => {
  const dates = [
    '2026-07-23',
    '2026-07-25',
    '2026-07-24',
    '2026-07-25',
  ];
  assert.deepEqual(
    calculateDailyStreak(dates, new Date(2026, 6, 25)),
    { streak: 3, lastCompletedDate: '2026-07-25' },
  );
  // Still active the next day while today's challenge is pending
  assert.deepEqual(
    calculateDailyStreak(dates, new Date(2026, 6, 26)),
    { streak: 3, lastCompletedDate: '2026-07-25' },
  );
  // Broken once at least one full day is missed
  assert.deepEqual(
    calculateDailyStreak(dates, new Date(2026, 6, 27)),
    { streak: 0, lastCompletedDate: '2026-07-25' },
  );
  assert.deepEqual(calculateDailyStreak([], new Date(2026, 6, 25)), { streak: 0, lastCompletedDate: null });
});

test('calculateBestDailyStreak computes true historical longest run across disjoint streaks and boundaries', () => {
  assert.equal(calculateBestDailyStreak([]), 0);
  assert.equal(
    calculateBestDailyStreak([
      '2025-12-30',
      '2025-12-31',
      '2026-01-01',
      '2026-01-02',
      '2026-07-24',
      '2026-07-25',
    ]),
    4,
  );
  // Deduplicates repeated dates and ignores malformed entries
  assert.equal(
    calculateBestDailyStreak(['2026-07-01', '2026-07-01', '2026-07-02', 'bad-date']),
    2,
  );
});
