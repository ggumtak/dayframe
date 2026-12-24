import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import { logicalToday } from '../../lib/dayMath.ts';
import {
  allDayKinds, autoKey, dayKindCellBadge, dayKindLabel, dayKindOn, defaultDayKind, EMPTY_DAY_TYPE_STATE,
  freezePlan, habitApplies, habitDaysLabel, habitDaysList, habitDaysShortLabel, hiddenBuiltinOptions,
  isoWeekday, KEEP_PAST_DAYS, mergeDayTypeStates, nextDayKind, normalizeHabitDays, normalizeWeekdays, onWeekday,
  parseDayTypeState, parsePastSchedules, parseWeek, pastSchedulesAfter, releaseDatesFromAuto, shiftDate, toggleHabitDay, weekdayKind,
  withAddedCustomDayKind, withDayKind, withoutHabitDay, withRemovedCustomDayKind, withRemovedDayKind,
  withRestoredBuiltinDayKind, withWeekdayKind,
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

test('built-in work and rest day kinds can be deleted, persisted, fall back safely, and restored', () => {
  let state: typeof EMPTY_DAY_TYPE_STATE = {
    kinds: { '2026-12-01': 'work', '2026-12-05': 'rest', '2026-12-06': 'c_jjang' },
    auto: [],
    week: { 1: 'work', 6: 'rest', 7: 'c_jjang' },
    custom: [{ id: 'c_jjang', label: '짱', icon: 'shield' }],
  };

  // Delete built-in 'work': cleans work overrides/weekdays, keeps rest + custom, falls back weekdays to custom.
  state = withRemovedDayKind(state, 'work');
  assert.deepEqual(state.hiddenBuiltins, ['work']);
  assert.equal(state.kinds['2026-12-01'], undefined);
  assert.equal(state.kinds['2026-12-05'], 'rest');
  assert.equal(state.week[1], undefined);
  assert.deepEqual(allDayKinds(state.custom, state.hiddenBuiltins).map((o) => o.id), ['rest', 'c_jjang']);
  assert.deepEqual(hiddenBuiltinOptions(state.hiddenBuiltins).map((o) => o.id), ['work']);
  assert.equal(dayKindOn('2026-12-01', state.kinds, state.week, state.custom, state.hiddenBuiltins), 'c_jjang');
  assert.equal(dayKindOn('2026-12-05', state.kinds, state.week, state.custom, state.hiddenBuiltins), 'rest');

  // Round-trip through parseDayTypeState preserves hiddenBuiltins and drops hidden overrides.
  const roundTripped = parseDayTypeState(JSON.stringify({
    ...state,
    kinds: { ...state.kinds, '2026-12-02': 'work' },
  }));
  assert.deepEqual(roundTripped.hiddenBuiltins, ['work']);
  assert.equal(roundTripped.kinds['2026-12-02'], undefined);

  // Delete built-in 'rest' too: only custom 'c_jjang' remains.
  state = withRemovedDayKind(state, 'rest');
  assert.deepEqual(state.hiddenBuiltins, ['work', 'rest']);
  assert.deepEqual(allDayKinds(state.custom, state.hiddenBuiltins).map((o) => o.id), ['c_jjang']);
  assert.equal(dayKindOn('2026-12-05', state.kinds, state.week, state.custom, state.hiddenBuiltins), 'c_jjang');

  // Delete last custom too: 0 active kinds, empty string fallback, habitApplies stays safe (true).
  const emptyActive = withRemovedDayKind(state, 'c_jjang');
  assert.deepEqual(allDayKinds(emptyActive.custom, emptyActive.hiddenBuiltins), []);
  assert.equal(dayKindOn('2026-12-05', emptyActive.kinds, emptyActive.week, emptyActive.custom, emptyActive.hiddenBuiltins), '');
  assert.equal(habitApplies('c_jjang', ''), true);

  // Typing a deleted built-in name in "새 유형 추가" restores it cleanly.
  const restoredByTyping = withAddedCustomDayKind(state, { id: 'c_ignored', label: '출근하는 날' });
  assert.equal(restoredByTyping.restoredBuiltin, 'work');
  assert.deepEqual(restoredByTyping.state.hiddenBuiltins, ['rest']);

  // Direct restore removes it from hiddenBuiltins cleanly.
  const restoredAll = withRestoredBuiltinDayKind(restoredByTyping.state, 'rest');
  assert.equal(restoredAll.hiddenBuiltins, undefined);
  assert.deepEqual(allDayKinds(restoredAll.custom, restoredAll.hiddenBuiltins).map((o) => o.id), ['work', 'rest', 'c_jjang']);
});

test('multi-select HabitDays supports combining day kinds, toggling, formatting, freezing, and partial deletion', () => {
  const custom = [
    { id: 'c_jjang', label: '짱', icon: 'shield' as const },
    { id: 'c_day', label: '주간', icon: 'sun' as const },
    { id: 'c_off', label: '비번', icon: 'moon' as const },
  ];
  const activeIds = allDayKinds(custom, ['work', 'rest']).map((o) => o.id); // ['c_jjang', 'c_day', 'c_off']

  // Toggle from everyday -> single -> multi -> all active (= everyday) -> single -> everyday.
  let days = toggleHabitDay(undefined, 'c_jjang', activeIds);
  assert.equal(days, 'c_jjang');
  days = toggleHabitDay(days, 'c_day', activeIds);
  assert.deepEqual(days, ['c_jjang', 'c_day']);
  assert.equal(habitApplies(days, 'c_jjang'), true);
  assert.equal(habitApplies(days, 'c_day'), true);
  assert.equal(habitApplies(days, 'c_off'), false);
  assert.equal(habitDaysLabel(days, custom, ['work', 'rest']), '짱 · 주간');
  assert.equal(habitDaysShortLabel(days, custom, ['work', 'rest']), '짱 · 주간');

  // Selecting the last remaining active kind collapses to undefined (모든 날).
  assert.equal(toggleHabitDay(days, 'c_off', activeIds), undefined);
  // Toggling one off returns single-string representation.
  assert.equal(toggleHabitDay(days, 'c_day', activeIds), 'c_jjang');
  assert.equal(toggleHabitDay('c_jjang', 'c_jjang', activeIds), undefined);

  // Removing a deleted kind preserves the remaining selected kind(s).
  assert.equal(withoutHabitDay(['c_jjang', 'c_day'], 'c_day'), 'c_jjang');
  assert.deepEqual(withoutHabitDay(['c_jjang', 'c_day', 'c_off'], 'c_day'), ['c_jjang', 'c_off']);
  assert.equal(withoutHabitDay('c_day', 'c_day'), undefined);

  // normalizeHabitDays deduplicates and filters invalid entries.
  assert.equal(normalizeHabitDays(['c_jjang', 'c_jjang']), 'c_jjang');
  assert.deepEqual(habitDaysList(['c_jjang', 'c_day', 'c_jjang']), ['c_jjang', 'c_day']);

  // freezePlan respects multi-select HabitDays: freezes only on days outside the selected set.
  const plan = freezePlan(
    [{ id: 'h1', cadence: 'daily', start_date: '2026-12-01', days: ['c_jjang', 'c_day'] }],
    ['2026-12-05', '2026-12-06', '2026-12-07'],
    (d) => (d === '2026-12-05' ? 'c_jjang' : d === '2026-12-06' ? 'c_day' : 'c_off'),
    () => undefined,
    new Set(),
  );
  assert.deepEqual(plan.freeze, [{ habitId: 'h1', date: '2026-12-07' }]);
});

test('mergeDayTypeStates preserves disk custom categories and hiddenBuiltins if cold-start writes happen before hydration', () => {
  const stored = {
    kinds: { '2026-12-05': 'c_jjang' },
    auto: ['h1|2026-12-04'],
    week: { 1: 'c_jjang' },
    custom: [
      { id: 'c_jjang', label: '짱', icon: 'shield' as const },
      { id: 'c_day', label: '주간', icon: 'sun' as const },
      { id: 'c_off', label: '비번', icon: 'moon' as const },
    ],
    hiddenBuiltins: ['work' as const, 'rest' as const],
  };
  const earlyWrite = {
    kinds: {},
    auto: ['h2|2026-12-05'],
    week: {},
    custom: [],
  };
  const merged = mergeDayTypeStates(stored, earlyWrite);
  assert.deepEqual(merged.custom, stored.custom);
  assert.deepEqual(merged.hiddenBuiltins, stored.hiddenBuiltins);
  assert.deepEqual(merged.kinds, stored.kinds);
  assert.deepEqual(merged.week, stored.week);
  assert.deepEqual(merged.auto, ['h1|2026-12-04', 'h2|2026-12-05']);
});

test('habitApplies and freezePlan fall back safely when a habit references custom categories not yet synced on this device', () => {
  const activeBuiltinsOnly = ['work', 'rest'];
  // Custom category not yet synced: habit stays visible and is never auto-frozen.
  assert.equal(habitApplies('c_jjang', 'work', activeBuiltinsOnly), true);
  assert.equal(habitApplies(['c_jjang', 'c_day'], 'rest', activeBuiltinsOnly), true);
  // Once the custom category is present on this device, normal filtering resumes.
  const activeWithCustom = ['work', 'rest', 'c_jjang', 'c_day'];
  assert.equal(habitApplies('c_jjang', 'work', activeWithCustom), false);
  assert.equal(habitApplies('c_jjang', 'c_jjang', activeWithCustom), true);

  const plan = freezePlan(
    [{ id: 'h1', cadence: 'daily', start_date: '2026-12-01', days: 'c_jjang' }],
    ['2026-12-05'],
    () => 'work',
    () => undefined,
    new Set(),
    activeBuiltinsOnly,
  );
  assert.deepEqual(plan.freeze, []);
});

test('a new schedule counts from the day it is set, so past excused days keep the streak', () => {
  const weekdaysOnly = [1, 2, 3, 4, 5], sat = '2026-11-28', sun = '2026-11-29', today = '2026-12-04';
  const auto = new Set([autoKey('h', sat), autoKey('h', sun)]);
  const kindOf = (date: string) => dayKindOn(date, {});
  const logged = (_id: string, date: string) => (date === sat || date === sun ? 'frozen' : undefined);
  const habit = { id: 'h', cadence: 'daily' as const, start_date: '2026-01-01', days: undefined };
  const past = pastSchedulesAfter(undefined, { weekdays: weekdaysOnly }, {}, today);
  assert.deepEqual(past, [{ until: today, weekdays: weekdaysOnly }]);
  assert.deepEqual(freezePlan([{ ...habit, pastSchedules: past }], [sat, sun], kindOf, logged, auto).release, []);
  // The same for a habit of work days that becomes one for every day.
  const work = pastSchedulesAfter(undefined, { days: 'work' }, {}, today);
  assert.deepEqual(freezePlan([{ ...habit, pastSchedules: work }], [sat, sun], kindOf, logged, auto, ['work', 'rest']).release, []);
  // A day type since merged away says nothing about those days, so the marks stay too.
  assert.deepEqual(freezePlan([{ ...habit, pastSchedules: [{ until: today, days: 'c_gone' }] }], [sat, sun], kindOf, logged, auto, ['work', 'rest']).release, []);
  // Calling that Saturday a work day still gives it back, and today follows the new schedule.
  const asWork = (date: string) => dayKindOn(date, { [sat]: 'work' });
  assert.deepEqual(freezePlan([{ ...habit, pastSchedules: work }], [sat, sun], asWork, logged, auto, ['work', 'rest']).release, [{ habitId: 'h', date: sat }]);
  const onSaturday = pastSchedulesAfter(undefined, { weekdays: weekdaysOnly }, {}, sat);
  assert.deepEqual(freezePlan([{ ...habit, pastSchedules: onSaturday }], [sat], kindOf, logged, auto).release, [{ habitId: 'h', date: sat }]);
  // A weekend whose mark was not made yet is still excused after the change.
  assert.deepEqual(freezePlan([{ ...habit, pastSchedules: past }], [sat, sun, today], kindOf, () => undefined, new Set()).freeze,
    [{ habitId: 'h', date: sat }, { habitId: 'h', date: sun }]);
});

test('trying a schedule out and setting it back the same day leaves no trace', () => {
  const today = '2026-12-04', every = {}, week = { weekdays: [1, 2, 3, 4, 5] }, monday = { weekdays: [1] };
  const first = pastSchedulesAfter(undefined, every, week, today);
  assert.deepEqual(first, [{ until: today }]);
  assert.deepEqual(pastSchedulesAfter(first, week, monday, today), first);
  assert.equal(pastSchedulesAfter(first, week, every, today), undefined);
  // A later change is added; one older than the kept marks is dropped, and nothing changes for the same days again.
  assert.deepEqual(pastSchedulesAfter(first, week, every, '2026-12-20'), [{ until: today }, { until: '2026-12-20', ...week }]);
  assert.deepEqual(pastSchedulesAfter(first, week, every, '2027-12-20'), [{ until: '2027-12-20', ...week }]);
  assert.deepEqual(pastSchedulesAfter(first, week, week, '2026-12-20'), first);
  assert.deepEqual(parsePastSchedules([null, { until: 'x' }, { until: '2026-12-09', days: ['work'], weekdays: [9] }, { until: today }]),
    [{ until: today }, { until: '2026-12-09', days: 'work' }]);
});
