import assert from 'node:assert/strict';
import { test } from 'node:test';

import { autoKey, dayFields, dayKindOn, defaultDayKind, freezePlan, habitApplies, habitDaysLabel, habitKinds, nextDayKind } from './model.ts';

test('weekdays are work days until the owner says otherwise', () => {
  assert.equal(defaultDayKind('2026-12-01'), 'work'); // Tuesday
  assert.equal(defaultDayKind('2026-12-05'), 'rest'); // Saturday
  assert.equal(defaultDayKind('2026-12-06'), 'rest'); // Sunday
  assert.equal(dayKindOn('2026-12-01', { '2026-12-01': 'rest' }), 'rest');
  assert.equal(dayKindOn('2026-12-05', {}), 'rest');
});

test('the day after a 24시간 근무 is a day off unless the owner says otherwise', () => {
  const chosen = { '2026-12-01': 'duty' as const };
  assert.equal(dayKindOn('2026-12-01', chosen), 'duty');
  assert.equal(dayKindOn('2026-12-02', chosen), 'rest'); // Wednesday, off after the shift
  assert.equal(dayKindOn('2026-12-03', chosen), 'work');
  assert.equal(dayKindOn('2026-12-02', { ...chosen, '2026-12-02': 'work' }), 'work');
  assert.equal(dayKindOn('2026-03-01', { '2026-02-28': 'duty' }), 'rest'); // across a month's end
  assert.deepEqual(['work', 'duty', 'rest'].map((kind) => nextDayKind(kind as 'work')), ['duty', 'rest', 'work']);
});

test('a habit belongs to any mix of 주간 근무, 24시간 근무 and 쉬는 날', () => {
  // "work" from before 24시간 근무 meant any day at work.
  assert.deepEqual(habitKinds({ days: 'work' }), ['work', 'duty']);
  assert.equal(habitApplies({ days: 'work' }, 'duty'), true);
  // The exact set wins over the old field kept beside it.
  assert.equal(habitApplies({ days: 'work', kinds: ['duty'] }, 'work'), false);
  assert.equal(habitApplies({ days: 'work', kinds: ['duty'] }, 'duty'), true);
  assert.equal(habitApplies({ kinds: ['work', 'rest'] }, 'duty'), false);
  // Stored so that older versions still show a sensible list, and nothing at all for every day.
  assert.deepEqual(dayFields(['duty', 'work']), { days: 'work', kinds: undefined });
  assert.deepEqual(dayFields(['rest']), { days: 'rest', kinds: undefined });
  assert.deepEqual(dayFields(['work']), { days: 'work', kinds: ['work'] });
  assert.deepEqual(dayFields(['rest', 'duty']), { days: undefined, kinds: ['duty', 'rest'] });
  assert.deepEqual(dayFields(['work', 'duty', 'rest']), { days: undefined, kinds: undefined });
  assert.deepEqual(dayFields([]), { days: undefined, kinds: undefined });
  assert.deepEqual(dayFields(['holiday']), { days: undefined, kinds: undefined });
  assert.deepEqual(habitKinds({ kinds: ['rest', 'work', 'duty'] }), undefined);
  assert.deepEqual([undefined, { days: 'work' as const }, { kinds: ['duty' as const] }, { kinds: ['work' as const, 'rest' as const] }].map(habitDaysLabel),
    ['매일', '출근하는 날', '24시간 근무', '주간 근무 · 쉬는 날']);
});

test('a habit without a day setting belongs to every day', () => {
  assert.equal(habitApplies(undefined, 'rest'), true);
  assert.equal(habitApplies({ days: 'work' }, 'rest'), false);
  assert.equal(habitApplies({ days: 'rest' }, 'rest'), true);
});

test('a daily habit is frozen on the days it sits out, and released when the day is changed back', () => {
  const habits = [
    { id: 'commute', cadence: 'daily' as const, start_date: '2026-11-30', days: { days: 'work' as const } },
    { id: 'water', cadence: 'daily' as const, start_date: '2026-11-01', days: undefined },
    { id: 'gym', cadence: 'weekly' as const, start_date: '2026-11-01', days: { days: 'work' as const } },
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
