import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import { logicalToday } from '../../lib/dayMath.ts';
import {
  allDayKinds, autoKey, dayKindCellBadge, dayKindLabel, dayKindOn, defaultDayKind, EMPTY_DAY_TYPE_STATE,
  freezePlan, habitApplies, isoWeekday, KEEP_PAST_DAYS, nextDayKind, normalizeWeekdays, onWeekday,
  parseDayTypeState, parseWeek, releaseDatesFromAuto, shiftDate, weekdayKind, withAddedCustomDayKind,
  withDayKind, withRemovedCustomDayKind, withWeekdayKind,
} from './model.ts';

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

test('weekdays are ISO numbers, kept sorted and distinct, and none or all seven mean every day', () => {
  assert.equal(isoWeekday('2026-11-30'), 1); // Monday
  assert.equal(isoWeekday('2026-12-06'), 7); // Sunday
  assert.deepEqual(normalizeWeekdays([2, 1, 2, 9, 0, 1.5, '3']), [1, 2]);
  assert.equal(normalizeWeekdays([]), undefined);
  assert.equal(normalizeWeekdays([1, 2, 3, 4, 5, 6, 7]), undefined);
  assert.equal(normalizeWeekdays('1,2'), undefined);
  assert.equal(onWeekday([1, 2], '2026-12-01'), true);
  assert.equal(onWeekday([1, 2], '2026-12-02'), false);
  assert.equal(onWeekday(undefined, '2026-12-02'), true);
});

test('dayKindOn: a date set by hand, else the usual week, else 월–금 출근', () => {
  const week = { 6: 'work' as const, 3: 'rest' as const }; // works Saturdays, rests Wednesdays
  // Fallback with no week at all.
  assert.equal(dayKindOn('2026-12-02', {}), 'work'); // Wednesday
  assert.equal(dayKindOn('2026-12-05', {}), 'rest'); // Saturday
  // The usual week.
  assert.equal(dayKindOn('2026-12-02', {}, week), 'rest');
  assert.equal(dayKindOn('2026-12-05', {}, week), 'work');
  assert.equal(dayKindOn('2026-12-06', {}, week), 'rest'); // Sunday not in the week: fallback
  // A date set by hand wins over both, in the past and ahead.
  assert.equal(dayKindOn('2026-12-02', { '2026-12-02': 'work' }, week), 'work');
  assert.equal(dayKindOn('2027-01-04', { '2027-01-04': 'rest' }, week), 'rest');
  assert.equal(weekdayKind(7), 'rest');
  assert.equal(weekdayKind(1, { 1: 'rest' }), 'rest');
});

test('dayKindOn does not depend on where the week starts: it reads ISO weekdays of the date', () => {
  // The same dates give the same kinds whatever the 주 시작 setting; only the date matters.
  for (const [date, weekday] of [['2026-12-06', 7], ['2026-12-07', 1], ['2027-01-03', 7], ['2024-02-29', 4]] as const) {
    assert.equal(isoWeekday(date), weekday);
    assert.equal(dayKindOn(date, {}, { [weekday]: 'rest' }), 'rest');
  }
});

test('dayKindOn takes the logical day: before the day-start hour it is still yesterday', () => {
  // 2026-12-05 (Saturday) 01:30 in Seoul with the day starting at 04:00 is still Friday's day.
  const now = Temporal.Instant.from('2026-12-04T16:30:00Z');
  const logical = logicalToday('Asia/Seoul', 4, now).toString();
  assert.equal(logical, '2026-12-04');
  assert.equal(dayKindOn(logical, {}), 'work');
  assert.equal(dayKindOn(logicalToday('Asia/Seoul', 0, now).toString(), {}), 'rest');
});

test('setting a date keeps only what differs from the usual week, retains up to 365 past days, and never stores past-limit dates', () => {
  const today = '2026-12-02';
  assert.ok(KEEP_PAST_DAYS >= 365);
  let kinds = withDayKind({}, '2026-12-05', 'work', undefined, today); // a Saturday at work
  assert.deepEqual(kinds, { '2026-12-05': 'work' });
  kinds = withDayKind(kinds, '2026-12-03', 'work', undefined, today); // already a work day: nothing stored
  assert.deepEqual(kinds, { '2026-12-05': 'work' });
  kinds = withDayKind(kinds, '2026-12-05', null, undefined, today); // back to the usual week
  assert.deepEqual(kinds, {});
  // 90 days ago (> 60 days!) is kept cleanly without dropping.
  const ninetyDaysAgo = shiftDate(today, -90);
  kinds = withDayKind({}, ninetyDaysAgo, 'rest', undefined, today);
  assert.equal(kinds[ninetyDaysAgo], 'rest');
  const old = shiftDate(today, -KEEP_PAST_DAYS - 1);
  // Attempting to store an out-of-range past date does not insert it only to drop it later.
  assert.deepEqual(withDayKind({}, old, 'rest', undefined, today), {});
  kinds = withDayKind({ [old]: 'rest', '2027-03-01': 'rest' }, '2026-12-10', 'rest', undefined, today);
  assert.deepEqual(kinds, { '2027-03-01': 'rest', '2026-12-10': 'rest' });
  assert.equal(shiftDate('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftDate('2024-03-01', -1), '2024-02-29');
});

test('withWeekdayKind prunes stale redundant overrides on that weekday and cleans built-in defaults', () => {
  // Saturday (6) had manual override 'work'; Sunday (7) had manual override 'work'.
  const kinds = { '2026-12-05': 'work' as const, '2026-12-06': 'work' as const };
  // Make Saturdays work days by default: Saturday's redundant override is pruned, Sunday's remains.
  const updated = withWeekdayKind(kinds, {}, 6, 'work');
  assert.deepEqual(updated.week, { 6: 'work' });
  assert.deepEqual(updated.kinds, { '2026-12-06': 'work' });
  // Switching Saturday back to built-in 'rest' restores empty week map.
  const reverted = withWeekdayKind(updated.kinds, updated.week, 6, 'rest');
  assert.deepEqual(reverted.week, {});
  assert.deepEqual(reverted.kinds, { '2026-12-06': 'work' });
});

test('releaseDatesFromAuto includes past auto-freeze dates beyond the 7-day window so changed past days unfreeze cleanly', () => {
  const recent = ['2026-12-04', '2026-12-03'];
  const auto = [autoKey('h1', '2026-11-15'), autoKey('h1', '2026-12-04'), autoKey('h1', '2026-12-10')];
  const dates = releaseDatesFromAuto(recent, auto, '2026-12-04');
  assert.deepEqual(dates.sort(), ['2026-11-15', '2026-12-03', '2026-12-04']);
});

test('a stored week keeps only weekdays 1–7 with a known kind', () => {
  assert.deepEqual(parseWeek({ 1: 'rest', 8: 'rest', 2: 'holiday', 6: 'work' }), { 1: 'rest', 6: 'work' });
  assert.deepEqual(parseWeek(null), {});
  assert.deepEqual(parseWeek('x'), {});
});

test('custom day categories (e.g. 짱 · 주간 · 비번) can be created, parsed, scheduled, frozen, and deleted cleanly', () => {
  let state = EMPTY_DAY_TYPE_STATE;
  const r1 = withAddedCustomDayKind(state, { id: 'c_jjang', label: '짱', icon: 'shield' });
  assert.equal(r1.created?.label, '짱');
  state = r1.state;

  const r2 = withAddedCustomDayKind(state, { id: 'c_day', label: '주간', icon: 'sun' });
  state = r2.state;
  const r3 = withAddedCustomDayKind(state, { id: 'c_off', label: '비번', icon: 'moon' });
  state = r3.state;

  // Rejects duplicates (case-insensitive & built-in labels) and empty strings.
  assert.equal(withAddedCustomDayKind(state, { id: 'c_dup', label: '짱' }).reason, 'duplicate');
  assert.equal(withAddedCustomDayKind(state, { id: 'c_dup2', label: '출근' }).reason, 'duplicate');
  assert.equal(withAddedCustomDayKind(state, { id: 'c_empty', label: '   ' }).reason, 'empty');

  assert.deepEqual(allDayKinds(state.custom).map((o) => o.shortLabel), ['출근', '쉬는 날', '짱', '주간', '비번']);
  assert.equal(dayKindLabel('c_jjang', state.custom), '짱');
  assert.equal(dayKindCellBadge('work', state.custom), null);
  assert.equal(dayKindCellBadge('c_jjang', state.custom), '짱');
  assert.equal(dayKindCellBadge('c_day', state.custom), '주간');
  assert.equal(nextDayKind('rest', state.custom), 'c_jjang');
  assert.equal(nextDayKind('c_off', state.custom), 'work');

  // Schedule dates and weekdays using custom kinds and round-trip via parseDayTypeState.
  state = {
    ...state,
    kinds: { '2026-12-05': 'c_jjang', '2026-12-06': 'c_day', '2026-12-07': 'c_off' },
    week: { 1: 'c_day' },
  };
  const parsed = parseDayTypeState(JSON.stringify({
    ...state,
    kinds: { ...state.kinds, '2026-12-08': 'deleted_id' },
    week: { ...state.week, 2: 'deleted_id' },
  }));
  assert.equal(parsed.kinds['2026-12-05'], 'c_jjang');
  assert.equal(parsed.kinds['2026-12-08'], undefined);
  assert.equal(parsed.week[1], 'c_day');
  assert.equal(parsed.week[2], undefined);

  assert.equal(dayKindOn('2026-12-05', parsed.kinds, parsed.week, parsed.custom), 'c_jjang');
  assert.equal(dayKindOn('2026-12-14', parsed.kinds, parsed.week, parsed.custom), 'c_day'); // Monday follows week[1]

  // Freeze plan respects custom categories just like work/rest.
  const habits = [
    { id: 'h_off', cadence: 'daily' as const, start_date: '2026-12-01', days: 'c_off' },
    { id: 'h_all', cadence: 'daily' as const, start_date: '2026-12-01', days: undefined },
  ];
  const plan = freezePlan(
    habits,
    ['2026-12-05', '2026-12-07'],
    (date) => dayKindOn(date, parsed.kinds, parsed.week, parsed.custom),
    () => undefined,
    new Set(),
  );
  assert.deepEqual(plan.freeze, [{ habitId: 'h_off', date: '2026-12-05' }]);

  // Deleting a custom category cleans its date overrides and weekday pattern, falling back cleanly.
  const afterDelete = withRemovedCustomDayKind(parsed, 'c_day');
  assert.equal(afterDelete.custom.some((c) => c.id === 'c_day'), false);
  assert.equal(afterDelete.kinds['2026-12-06'], undefined);
  assert.equal(afterDelete.kinds['2026-12-05'], 'c_jjang');
  assert.equal(afterDelete.week[1], undefined);
  assert.equal(dayKindOn('2026-12-06', afterDelete.kinds, afterDelete.week, afterDelete.custom), 'rest'); // Sunday default
});
