import assert from 'node:assert/strict';
import { test } from 'node:test';

import { autoKey, dayKindOn, defaultDayKind, freezePlan, habitApplies } from './model.ts';

test('weekdays are work days until the owner says otherwise', () => {
  assert.equal(defaultDayKind('2026-12-01'), 'work'); // Tuesday
  assert.equal(defaultDayKind('2026-12-05'), 'rest'); // Saturday
  assert.equal(defaultDayKind('2026-12-06'), 'rest'); // Sunday
  assert.equal(dayKindOn('2026-12-01', { '2026-12-01': 'rest' }), 'rest');
  assert.equal(dayKindOn('2026-12-05', {}), 'rest');
});

test('a habit without a day setting belongs to every day', () => {
  assert.equal(habitApplies(undefined, 'rest'), true);
  assert.equal(habitApplies('work', 'rest'), false);
  assert.equal(habitApplies('rest', 'rest'), true);
});

test('a daily habit is frozen on the days it sits out, and released when the day is changed back', () => {
  const habits = [
    { id: 'commute', cadence: 'daily' as const, start_date: '2026-11-30', days: 'work' as const },
    { id: 'water', cadence: 'daily' as const, start_date: '2026-11-01', days: undefined },
    { id: 'gym', cadence: 'weekly' as const, start_date: '2026-11-01', days: 'work' as const },
  ];
  const logs: Record<string, string> = { [autoKey('commute', '2026-12-05')]: 'frozen', [autoKey('commute', '2026-12-06')]: 'completed' };
  const logged = (id: string, date: string) => logs[autoKey(id, date)];
  const kinds: Record<string, 'work' | 'rest'> = { '2026-11-29': 'rest', '2026-12-05': 'work', '2026-12-06': 'rest', '2026-12-07': 'rest' };
  const plan = freezePlan(habits, ['2026-11-29', '2026-12-05', '2026-12-06', '2026-12-07'], (date) => kinds[date], logged,
    new Set([autoKey('commute', '2026-12-05')]));
  // Before its start date nothing is written; a day with a record of its own is left alone.
  assert.deepEqual(plan.freeze, [{ habitId: 'commute', date: '2026-12-07' }]);
  assert.deepEqual(plan.release, [{ habitId: 'commute', date: '2026-12-05' }]);
  // A freeze the owner set by hand is not taken back.
  assert.deepEqual(freezePlan(habits, ['2026-12-05'], (date) => kinds[date], logged, new Set()).release, []);
  // A mark already asked for is not asked for again while its record has yet to show up.
  assert.deepEqual(freezePlan(habits, ['2026-12-07'], (date) => kinds[date], logged, new Set([autoKey('commute', '2026-12-07')])).freeze, []);
});
