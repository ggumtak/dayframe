import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import type { HabitLog } from '@/lib/shared';
import {
  dayMet, dayState, dayTarget, earliestStart, logsByDate, monthCells, outsideHabit, periodProgress, periodStart, weekDates,
} from './goal.ts';
import { HABIT_COLORS, HABIT_EMOJIS, HABIT_QUOTES, initialOf, nextQuote } from './palette.ts';
import { featuredRoutines, galleryCategories, routineGroups, routineLabel, sameRoutine } from './routines.ts';

function log(date: string, count = 1, status: HabitLog['status'] = 'completed'): HabitLog {
  return { user_id: 'u', habit_id: 'h', log_date: date, status, count, created_at: '2026-11-23T00:00:00Z' };
}

const daily = { cadence: 'daily' as const, target_count: 3 };
const weekly = { cadence: 'weekly' as const, target_count: 3 };

test('periods: a daily habit counts the day, a weekly one the ISO week from Monday', () => {
  assert.equal(periodStart(daily, '2026-11-26'), '2026-11-26');
  assert.equal(periodStart(weekly, '2026-11-26'), '2026-11-23');
  assert.equal(periodStart(weekly, '2026-11-23'), '2026-11-23');
  const logs = [log('2026-11-22', 2), log('2026-11-23', 1), log('2026-11-25', 2)];
  assert.equal(periodProgress(daily, logs, '2026-11-25'), 2);
  assert.equal(periodProgress(weekly, logs, '2026-11-25'), 3);
  assert.equal(periodProgress(weekly, logs, '2026-11-22'), 2);
  assert.equal(periodProgress(weekly, [...logs, log('2026-11-28', 1, 'skipped')], '2026-11-29'), 3);
  assert.equal(periodProgress(weekly, [log('2026-12-31'), log('2027-01-01'), log('2027-01-04')], '2027-01-03'), 2);
});

test('periods honor Sunday startOfWeek consistently with week boundaries', () => {
  // 2026-11-22 is Sunday; 2026-11-23 is Monday; 2026-11-28 is Saturday; 2026-11-29 is next Sunday.
  assert.equal(periodStart(weekly, '2026-11-22', 'sunday'), '2026-11-22');
  assert.equal(periodStart(weekly, '2026-11-25', 'sunday'), '2026-11-22');
  assert.equal(periodStart(weekly, '2026-11-28', 'sunday'), '2026-11-22');
  assert.equal(periodStart(weekly, '2026-11-29', 'sunday'), '2026-11-29');
  assert.equal(periodStart(daily, '2026-11-25', 'sunday'), '2026-11-25');

  const logs = [log('2026-11-21', 1), log('2026-11-22', 1), log('2026-11-25', 1), log('2026-11-29', 1)];
  // Under Monday start: week 2026-11-23..29 includes 11-25 and 11-29 (2), excluding Sunday 11-22.
  assert.equal(periodProgress(weekly, logs, '2026-11-25', 'monday'), 2);
  // Under Sunday start: week 2026-11-22..28 includes Sunday 11-22 and Wednesday 11-25 (2), excluding Saturday 11-21 and next Sunday 11-29.
  assert.equal(periodProgress(weekly, logs, '2026-11-25', 'sunday'), 2);
  assert.equal(periodProgress(weekly, logs, '2026-11-22', 'sunday'), 2);
  assert.equal(periodProgress(weekly, logs, '2026-11-29', 'sunday'), 1);
  // Year boundary under Sunday start: 2026-12-27 (Sun) .. 2027-01-02 (Sat); 2027-01-03 is a new Sunday week.
  assert.equal(periodProgress(weekly, [log('2026-12-27'), log('2027-01-01'), log('2027-01-03')], '2027-01-01', 'sunday'), 2);
  assert.equal(periodProgress(weekly, [log('2026-12-27'), log('2027-01-01'), log('2027-01-03')], '2027-01-03', 'sunday'), 1);
});

test('a day is met at the daily goal, partial below it, and a weekly tick always meets the day', () => {
  assert.equal(dayState(daily, undefined), 'empty');
  assert.equal(dayState(daily, log('2026-11-23', 1)), 'partial');
  assert.equal(dayState(daily, log('2026-11-23', 3)), 'met');
  assert.equal(dayState(weekly, log('2026-11-23', 1)), 'met');
  assert.equal(dayState(daily, log('2026-11-23', 0, 'skipped')), 'skipped');
  assert.equal(dayState(weekly, log('2026-11-23', 0, 'frozen')), 'frozen');
  assert.equal(dayMet(daily, log('2026-11-23', 4)), true);
  assert.equal(dayMet(daily, log('2026-11-23', 0, 'frozen')), false);
  assert.equal(logsByDate([log('2026-11-23', 2)]).get('2026-11-23')?.count, 2);
});

test('today can be checked and cleared after earlier gym days have already met the weekly goal', () => {
  const earlier = ['2026-11-23', '2026-11-24', '2026-11-26'].map((date) => log(date));
  const date = '2026-11-29';
  const withToday = [...earlier, log(date)];
  for (const [logs, checked, total] of [[earlier, false, 3], [withToday, true, 4], [earlier, false, 3]] as const) {
    const today = logs.find((item) => item.log_date === date);
    assert.equal(dayMet(weekly, today), checked);
    assert.equal((today?.count ?? 0) / dayTarget(weekly), checked ? 1 : 0);
    assert.equal(periodProgress(weekly, logs, date), total);
  }
  assert.equal(dayMet(weekly, log(date, 0)), false);
  assert.equal(dayTarget(daily), 3);
});

test('week and month grids respect startOfWeek and pad to whole weeks', () => {
  const week = weekDates(Temporal.PlainDate.from('2026-11-23'));
  assert.deepEqual(week.map(String), ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29']);
  // November 2026 starts on a Sunday: six blanks under Monday start, zero blanks under Sunday start.
  const cells = monthCells(Temporal.PlainYearMonth.from('2026-11'));
  assert.equal(cells.length % 7, 0);
  assert.equal(cells.slice(0, 6).every((cell) => cell === null), true);
  assert.equal(cells[6]?.toString(), '2026-11-01');
  assert.equal(cells.filter(Boolean).length, 30);
  const sundayCells = monthCells(Temporal.PlainYearMonth.from('2026-11'), 'sunday');
  assert.equal(sundayCells.length, 35);
  assert.equal(sundayCells[0]?.toString(), '2026-11-01');
  // February 2027 starts on a Monday and fills exactly four weeks.
  assert.equal(monthCells(Temporal.PlainYearMonth.from('2027-02')).length, 28);
});

test('the overview reaches back to the oldest habit start and dims days outside a habit', () => {
  const today = Temporal.PlainDate.from('2026-11-24');
  assert.equal(earliestStart([], today).toString(), '2026-11-24');
  assert.equal(earliestStart([{ start_date: '2026-10-02' }, { start_date: '2026-06-15' }], today).toString(), '2026-06-15');
  const habit = { start_date: '2026-11-10' };
  assert.equal(outsideHabit(habit, Temporal.PlainDate.from('2026-11-09'), today), true);
  assert.equal(outsideHabit(habit, Temporal.PlainDate.from('2026-11-10'), today), false);
  assert.equal(outsideHabit(habit, Temporal.PlainDate.from('2026-11-25'), today), true);
});

test('palette helpers: initials and cycling suggestions', () => {
  assert.equal(initialOf('  물 2리터'), '물');
  assert.equal(initialOf('yoga'), 'Y');
  assert.equal(initialOf('   '), '·');
  assert.equal(nextQuote(''), HABIT_QUOTES[0]);
  assert.equal(nextQuote(HABIT_QUOTES[0]), HABIT_QUOTES[1]);
  assert.equal(nextQuote(HABIT_QUOTES[HABIT_QUOTES.length - 1]), HABIT_QUOTES[0]);
  assert.ok(HABIT_EMOJIS.length >= 28 && new Set(HABIT_EMOJIS).size === HABIT_EMOJIS.length);
});

test('every gallery preset has an emoji, a palette colour and a short line', () => {
  const colors = new Set<string>(HABIT_COLORS);
  for (const group of routineGroups) {
    for (const item of group.items) {
      assert.ok(item.emoji.length > 0, item.name);
      assert.ok(colors.has(item.color), item.name);
      assert.ok(Array.from(item.quote).length <= 18, `${item.name}: "${item.quote}" is too long`);
    }
  }
  assert.equal(galleryCategories[0].title, '추천');
  assert.ok(featuredRoutines.length >= 8);
  assert.equal(new Set(featuredRoutines.map((item) => item.name)).size, featuredRoutines.length);
  assert.equal(routineLabel({ cadence: 'weekly', target: 3 }), '주 3회');
  assert.equal(routineLabel({ target: 8 }), '하루 8번');
  assert.equal(routineLabel({}), '매일');
  assert.ok(sameRoutine('물 2리터 마시기', '물2리터마시기'));
});
