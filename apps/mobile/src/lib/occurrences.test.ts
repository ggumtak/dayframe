import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import { countByDate, datePhrase, occurrenceDates, repeatsOn } from './occurrences.ts';

// A stand-in for the backend's recurrence engine (tested in the root suite), kept local so this app test
// needs only the app's own packages: daily, weekly, and monthly rules step cleanly with optional INTERVAL.
const nextOccurrence = (rule: string, timezone: string, _anchor: string, after: Temporal.Instant) => {
  const at = after.toZonedDateTimeISO(timezone);
  const interval = Number(/INTERVAL=(\d+)/.exec(rule)?.[1] ?? 1);
  if (rule.startsWith('FREQ=DAILY')) return at.add({ days: interval }).toInstant().toString();
  if (rule.startsWith('FREQ=MONTHLY')) return at.add({ months: interval }).toInstant().toString();
  const days = /BYDAY=([A-Z,]+)/.exec(rule)?.[1].split(',');
  if (!rule.startsWith('FREQ=WEEKLY') || !days) throw new Error('unsupported rule');
  const names = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
  for (let step = 1; step <= interval * 7 + 7; step++) {
    const next = at.add({ days: step });
    if (interval > 1 && Math.floor((step + at.dayOfWeek - 1) / 7) % interval !== 0) continue;
    if (days.includes(names[next.dayOfWeek - 1])) return next.toInstant().toString();
  }
  throw new Error('no weekday');
};

const base = { id: 'a', all_day: false, timezone: 'Asia/Seoul', recurrence_anchor_at: null, recurrence_local_time: null };
const nov = [Temporal.PlainDate.from('2026-11-01'), Temporal.PlainDate.from('2026-11-30')] as const;

test('a repeating task shows on every date it will fall on, a one-off only on its own', () => {
  const gym = { ...base, due_at: '2026-11-23T10:00:00Z', recurrence_rule: 'FREQ=WEEKLY;BYDAY=MO,WE,FR', recurrence_local_time: '19:00:00' };
  assert.deepEqual(occurrenceDates(gym, ...nov, nextOccurrence).map(String), ['2026-11-23', '2026-11-25', '2026-11-27', '2026-11-30']);
  const rent = { ...base, due_at: '2026-11-25T00:00:00Z', recurrence_rule: 'FREQ=MONTHLY' };
  assert.deepEqual(occurrenceDates(rent, Temporal.PlainDate.from('2026-11-01'), Temporal.PlainDate.from('2027-01-31'), nextOccurrence).map(String),
    ['2026-11-25', '2026-12-25', '2027-01-25']);
  const once = { ...base, due_at: '2026-11-10T01:00:00Z', recurrence_rule: null };
  assert.deepEqual(occurrenceDates(once, ...nov, nextOccurrence).map(String), ['2026-11-10']);
  assert.deepEqual(occurrenceDates({ ...once, due_at: null }, ...nov, nextOccurrence), []);
  assert.deepEqual(occurrenceDates({ ...gym, recurrence_rule: 'FREQ=BROKEN' }, ...nov, nextOccurrence).map(String), ['2026-11-23']);
  assert.deepEqual(countByDate([gym, once, { ...once, id: 'b' }], ...nov, nextOccurrence),
    { '2026-11-10': 2, '2026-11-23': 1, '2026-11-25': 1, '2026-11-27': 1, '2026-11-30': 1 });
});

test('an occurrence moved before its slot does not show that slot again', () => {
  // Monday-and-Wednesday gym moved from Wednesday the 25th to Tuesday the 24th: the next one is Monday the 30th.
  const moved = { ...base, due_at: '2026-11-24T10:00:00Z', occurrence_at: '2026-11-25T10:00:00Z', recurrence_rule: 'FREQ=WEEKLY;BYDAY=MO,WE' };
  assert.deepEqual(occurrenceDates(moved, ...nov, nextOccurrence).map(String), ['2026-11-24', '2026-11-30']);
  assert.deepEqual(occurrenceDates({ ...moved, occurrence_at: null }, ...nov, nextOccurrence).map(String), ['2026-11-24', '2026-11-25', '2026-11-30']);
});

test('daily and weekly repeats fast-forward into distant months and span a full 365-day year', () => {
  const daily = { ...base, due_at: '2026-11-24T00:00:00Z', recurrence_rule: 'FREQ=DAILY' };
  const fullYear = occurrenceDates(
    daily,
    Temporal.PlainDate.from('2027-01-01'),
    Temporal.PlainDate.from('2027-12-31'),
    nextOccurrence,
  );
  assert.equal(fullYear.length, 365);
  assert.equal(String(fullYear[0]), '2027-01-01');
  assert.equal(String(fullYear[364]), '2027-12-31');

  // Distant month view (July 2027, 7+ months after due_at) preserves exact interval phase.
  const everyThreeDays = { ...base, due_at: '2026-11-24T00:00:00Z', recurrence_rule: 'FREQ=DAILY;INTERVAL=3' };
  const july = occurrenceDates(
    everyThreeDays,
    Temporal.PlainDate.from('2027-07-01'),
    Temporal.PlainDate.from('2027-07-10'),
    nextOccurrence,
  );
  // 2026-11-24 -> 2027-07-01 is 219 days (219 % 3 === 0), so 2027-07-01, 04, 07, 10 match.
  assert.deepEqual(july.map(String), ['2027-07-01', '2027-07-04', '2027-07-07', '2027-07-10']);

  // Weekly rule far in the future still lands on the right weekdays.
  const weekly = { ...base, due_at: '2026-11-23T10:00:00Z', recurrence_rule: 'FREQ=WEEKLY;BYDAY=MO,WE,FR' };
  const distantWeek = occurrenceDates(
    weekly,
    Temporal.PlainDate.from('2027-09-01'),
    Temporal.PlainDate.from('2027-09-07'),
    nextOccurrence,
  );
  assert.deepEqual(distantWeek.map(String), ['2027-09-01', '2027-09-03', '2027-09-06']);
});

test('the entry bar is prefilled with words the parser reads back as that date', () => {
  const today = Temporal.PlainDate.from('2026-11-21');
  assert.equal(datePhrase(today, today), '오늘');
  assert.equal(datePhrase(today.add({ days: 1 }), today), '내일');
  assert.equal(datePhrase(Temporal.PlainDate.from('2026-11-28'), today), '11월 28일');
  assert.equal(datePhrase(Temporal.PlainDate.from('2027-01-05'), today), '1월 5일');
  assert.equal(datePhrase(Temporal.PlainDate.from('2026-11-15'), today), '2026-11-15');
});

test('a day ahead lists the repeats that will fall on it, not tasks actually due then, not one-offs', () => {
  const daily = { ...base, id: 'daily', due_at: '2026-11-23T10:00:00Z', recurrence_rule: 'FREQ=DAILY' };
  const mwf = { ...base, id: 'mwf', due_at: '2026-11-23T10:00:00Z', recurrence_rule: 'FREQ=WEEKLY;BYDAY=MO,WE,FR' };
  const dueTomorrow = { ...base, id: 'due', due_at: '2026-11-24T10:00:00Z', recurrence_rule: 'FREQ=DAILY' };
  const once = { ...base, id: 'once', due_at: '2026-11-24T10:00:00Z', recurrence_rule: null };
  const tue = Temporal.PlainDate.from('2026-11-24');
  // Tuesday: the daily repeat previews; the M/W/F one does not fall then; one actually due that day is a real row.
  assert.deepEqual(repeatsOn([daily, mwf, dueTomorrow, once], tue, nextOccurrence).map((task) => task.id), ['daily']);
  assert.deepEqual(repeatsOn([daily, mwf], Temporal.PlainDate.from('2026-11-25'), nextOccurrence).map((task) => task.id), ['daily', 'mwf']);
  // Across a year end.
  assert.deepEqual(repeatsOn([daily], Temporal.PlainDate.from('2027-01-02'), nextOccurrence).map((task) => task.id), ['daily']);
});
