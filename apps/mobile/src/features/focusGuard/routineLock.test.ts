import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Temporal } from '@js-temporal/polyfill';

import type { HabitLog } from '@/lib/shared';

import {
  countPendingRoutines,
  type LockableHabit,
  logicalDayEndMs,
  routineLockDeadlines,
} from './routineLock.ts';

const SEOUL = 'Asia/Seoul';

function habit(overrides: Partial<LockableHabit> & { id: string }): LockableHabit {
  return {
    archived_at: null,
    timezone: SEOUL,
    start_date: '2026-01-01',
    cadence: 'daily',
    target_count: 1,
    ...overrides,
  };
}

function log(habitId: string, date: string, status: HabitLog['status'] = 'completed', count = 1): HabitLog {
  return {
    id: `${habitId}-${date}`,
    habit_id: habitId,
    log_date: date,
    status,
    count,
    updated_at: '2026-04-06T00:00:00Z',
  };
}

test('logicalDayEndMs returns the next logical day boundary respecting dayStartHour', () => {
  // 2026-04-06 14:30 KST with dayStartHour = 0 -> 2026-04-07 00:00 KST.
  const midDay = Temporal.Instant.from('2026-04-06T14:30:00+09:00');
  assert.equal(
    logicalDayEndMs(SEOUL, 0, midDay),
    Temporal.Instant.from('2026-04-07T00:00:00+09:00').epochMilliseconds,
  );

  // 2026-04-07 01:30 KST with dayStartHour = 3 still belongs to logical 2026-04-06 -> ends at 2026-04-07 03:00 KST.
  const afterMidnight = Temporal.Instant.from('2026-04-07T01:30:00+09:00');
  assert.equal(
    logicalDayEndMs(SEOUL, 3, afterMidnight),
    Temporal.Instant.from('2026-04-07T03:00:00+09:00').epochMilliseconds,
  );

  // 2026-04-07 03:00 KST with dayStartHour = 3 rolled over to logical 2026-04-07 -> ends at 2026-04-08 03:00 KST.
  const afterRollover = Temporal.Instant.from('2026-04-07T03:00:00+09:00');
  assert.equal(
    logicalDayEndMs(SEOUL, 3, afterRollover),
    Temporal.Instant.from('2026-04-08T03:00:00+09:00').epochMilliseconds,
  );
});

test('countPendingRoutines respects daily done/partial/skipped/frozen, archived, and future start_date', () => {
  const now = Temporal.Instant.from('2026-04-06T10:00:00+09:00'); // Monday
  const habits = [
    habit({ id: 'open' }),
    habit({ id: 'partial', target_count: 2 }),
    habit({ id: 'done' }),
    habit({ id: 'skipped' }),
    habit({ id: 'frozen' }),
    habit({ id: 'archived', archived_at: '2026-04-01T00:00:00Z' }),
    habit({ id: 'future', start_date: '2026-04-07' }),
  ];
  const logs = new Map<string, HabitLog[]>([
    ['partial', [log('partial', '2026-04-06', 'completed', 1)]],
    ['done', [log('done', '2026-04-06', 'completed', 1)]],
    ['skipped', [log('skipped', '2026-04-06', 'skipped', 0)]],
    ['frozen', [log('frozen', '2026-04-06', 'frozen', 0)]],
  ]);
  // Only `open` and `partial` remain pending.
  assert.equal(countPendingRoutines(habits, {}, logs, now, 0, 'monday', () => 'work'), 2);
  // Once `partial` reaches its target_count (2), only `open` remains.
  logs.set('partial', [log('partial', '2026-04-06', 'completed', 2)]);
  assert.equal(countPendingRoutines(habits, {}, logs, now, 0, 'monday', () => 'work'), 1);
  // Zero habits -> 0 pending.
  assert.equal(countPendingRoutines([], {}, new Map(), now, 0, 'monday', () => 'work'), 0);
});

test('countPendingRoutines excludes weekly habits whose weekly target is already met, respecting startOfWeek', () => {
  // Thursday 2026-04-09 (Mon = 2026-04-06, Sun = 2026-04-05).
  const thu = Temporal.Instant.from('2026-04-09T11:00:00+09:00');
  const gym = habit({ id: 'gym', cadence: 'weekly', target_count: 3 });

  // 2 completions this week (Mon, Tue) -> still pending on Thu.
  const twoLogs = new Map([['gym', [log('gym', '2026-04-06'), log('gym', '2026-04-07')]]]);
  assert.equal(countPendingRoutines([gym], {}, twoLogs, thu, 0, 'monday', () => 'work'), 1);

  // 3 completions this week (Mon, Tue, Wed) -> weekly target met, NOT pending on Thu.
  const threeLogs = new Map([['gym', [log('gym', '2026-04-06'), log('gym', '2026-04-07'), log('gym', '2026-04-08')]]]);
  assert.equal(countPendingRoutines([gym], {}, threeLogs, thu, 0, 'monday', () => 'work'), 0);

  // Already ticked today (2 total this week including Thu) -> today is done, NOT pending.
  const tickedToday = new Map([['gym', [log('gym', '2026-04-06'), log('gym', '2026-04-09')]]]);
  assert.equal(countPendingRoutines([gym], {}, tickedToday, thu, 0, 'monday', () => 'work'), 0);

  // Sunday 2026-04-05 log counts in the same week when startOfWeek === 'sunday', NOT when 'monday'.
  const sunLogs = new Map([['gym', [log('gym', '2026-04-05'), log('gym', '2026-04-06'), log('gym', '2026-04-07')]]]);
  assert.equal(countPendingRoutines([gym], {}, sunLogs, thu, 0, 'sunday', () => 'work'), 0);
  assert.equal(countPendingRoutines([gym], {}, sunLogs, thu, 0, 'monday', () => 'work'), 1);
});

test('countPendingRoutines respects 출근/쉬는 날, weekdays, and dayStartHour rollover', () => {
  // Tuesday 2026-04-07 at 01:00 KST with dayStartHour = 3 -> logical Monday 2026-04-06!
  const lateMonday = Temporal.Instant.from('2026-04-07T01:00:00+09:00');
  const habits = [
    habit({ id: 'workOnly' }),
    habit({ id: 'offOnly' }),
    habit({ id: 'monWedFri' }),
  ];
  const meta = {
    workOnly: { days: 'work' as const },
    offOnly: { days: 'off' as const },
    monWedFri: { weekdays: [1, 3, 5] as const },
  };
  // Logical Monday is a work day: workOnly + monWedFri are pending (2).
  assert.equal(countPendingRoutines(habits, meta, new Map(), lateMonday, 3, 'monday', () => 'work'), 2);
  // If Monday is marked 쉬는 날: offOnly + monWedFri are pending (2), workOnly is off.
  assert.equal(countPendingRoutines(habits, meta, new Map(), lateMonday, 3, 'monday', () => 'off'), 2);
  // After 03:00 rollover -> logical Tuesday 2026-04-07 (work day): only workOnly is pending (1).
  const tuesday = Temporal.Instant.from('2026-04-07T03:05:00+09:00');
  assert.equal(countPendingRoutines(habits, meta, new Map(), tuesday, 3, 'monday', () => 'work'), 1);
  // Tuesday marked 쉬는 날: only offOnly is pending (1).
  assert.equal(countPendingRoutines(habits, meta, new Map(), tuesday, 3, 'monday', () => 'off'), 1);
});

test('routineLockDeadlines handles toggles, long break vs short break, quietMode, pending count, and day rollover', () => {
  const nowMs = 1_000_000;
  const dayEndMs = nowMs + 3_600_000;
  const base = {
    quietMode: 'hide' as const,
    quietUntilDone: true,
    quietDuringBreaks: false,
    blockUntilDone: true,
    pendingRoutines: 2,
    onLongBreak: false,
    dayEndMs,
    nowMs,
  };

  // Normal day with pending routines (includes idle & short break where onLongBreak === false): both locked.
  assert.deepEqual(routineLockDeadlines(base), { quietUntil: dayEndMs, blockUntil: dayEndMs });

  // Pomodoro long break with quietDuringBreaks = false: BOTH quiet and block release.
  assert.deepEqual(routineLockDeadlines({ ...base, onLongBreak: true }), { quietUntil: 0, blockUntil: 0 });

  // Pomodoro long break with quietDuringBreaks = true: quiet stays locked, block still releases.
  assert.deepEqual(
    routineLockDeadlines({ ...base, onLongBreak: true, quietDuringBreaks: true }),
    { quietUntil: dayEndMs, blockUntil: 0 },
  );

  // All routines completed (pendingRoutines === 0): both release immediately.
  assert.deepEqual(routineLockDeadlines({ ...base, pendingRoutines: 0 }), { quietUntil: 0, blockUntil: 0 });

  // quietMode === 'off': quiet releases even if quietUntilDone is true; block stays locked.
  assert.deepEqual(routineLockDeadlines({ ...base, quietMode: 'off' }), { quietUntil: 0, blockUntil: dayEndMs });

  // quietMode === 'dnd': quiet locks as expected.
  assert.deepEqual(routineLockDeadlines({ ...base, quietMode: 'dnd' }), { quietUntil: dayEndMs, blockUntil: dayEndMs });

  // Individual toggles off.
  assert.deepEqual(routineLockDeadlines({ ...base, quietUntilDone: false }), { quietUntil: 0, blockUntil: dayEndMs });
  assert.deepEqual(routineLockDeadlines({ ...base, blockUntilDone: false }), { quietUntil: dayEndMs, blockUntil: 0 });
  assert.deepEqual(
    routineLockDeadlines({ ...base, quietUntilDone: false, blockUntilDone: false }),
    { quietUntil: 0, blockUntil: 0 },
  );

  // Day already ended (dayEndMs <= nowMs): both release.
  assert.deepEqual(routineLockDeadlines({ ...base, dayEndMs: nowMs }), { quietUntil: 0, blockUntil: 0 });
});
