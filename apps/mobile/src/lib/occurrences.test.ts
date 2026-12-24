import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import { nextOccurrence as seriesNext } from '../../../../supabase/functions/api/schedule.ts';
import { countByDate, datePhrase, type NextOccurrence, occurrenceDates, repeatsOn } from './occurrences.ts';

// A stand-in for the backend's recurrence engine (tested in the root suite), kept local so this app test
// needs only the app's own packages: daily, weekly, monthly (including BYMONTHDAY=-1 & 31st skipping),
// yearly (including leap day), and completion-mode rules.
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

const realNextOccurrence: NextOccurrence = (rule, timezone, anchorAt, after, _allDay, _localTime, mode = 'schedule') => {
  const interval = Number(/INTERVAL=(\d+)/.exec(rule)?.[1] ?? 1);
  const lastDay = rule.includes('BYMONTHDAY=-1');
  const anchor = Temporal.Instant.from(anchorAt).toZonedDateTimeISO(timezone);
  const floor = after.toZonedDateTimeISO(timezone);
  const time = anchor.toPlainTime();
  const toInstant = (date: Temporal.PlainDate) => date.toZonedDateTime({ timeZone: timezone, plainTime: time }).toInstant();

  if (rule.startsWith('FREQ=DAILY')) {
    let cur = mode === 'completion' ? floor.toPlainDate().add({ days: interval }) : anchor.toPlainDate();
    while (Temporal.Instant.compare(toInstant(cur), after) <= 0) cur = cur.add({ days: interval });
    return toInstant(cur).toString();
  }
  if (rule.startsWith('FREQ=MONTHLY')) {
    if (mode === 'completion') {
      const next = floor.toPlainDate().add({ months: interval });
      return toInstant(lastDay ? next.with({ day: next.daysInMonth }) : next).toString();
    }
    const anchorYM = anchor.year * 12 + (anchor.month - 1);
    const floorYM = floor.year * 12 + (floor.month - 1);
    let k = Math.max(0, Math.floor((floorYM - anchorYM) / interval));
    for (let guard = 0; guard < 120; guard += 1, k += 1) {
      const total = anchorYM + k * interval;
      const ym = Temporal.PlainYearMonth.from({ year: Math.floor(total / 12), month: (total % 12) + 1 });
      if (!lastDay && anchor.day > ym.daysInMonth) continue;
      const date = ym.toPlainDate({ day: lastDay ? ym.daysInMonth : anchor.day });
      const inst = toInstant(date);
      if (Temporal.Instant.compare(inst, after) > 0) return inst.toString();
    }
    throw new Error('no monthly date');
  }
  if (rule.startsWith('FREQ=YEARLY')) {
    let k = Math.max(0, Math.floor((floor.year - anchor.year) / interval));
    for (let guard = 0; guard < 120; guard += 1, k += 1) {
      const year = anchor.year + k * interval;
      const ym = Temporal.PlainYearMonth.from({ year, month: anchor.month });
      if (anchor.day > ym.daysInMonth) continue;
      const date = ym.toPlainDate({ day: anchor.day });
      const inst = toInstant(date);
      if (Temporal.Instant.compare(inst, after) > 0) return inst.toString();
    }
    throw new Error('no yearly date');
  }
  return nextOccurrence(rule, timezone, anchorAt, after);
};

const base = { id: 'a', all_day: false, timezone: 'Asia/Seoul', recurrence_anchor_at: null, recurrence_local_time: null };
const nov = [Temporal.PlainDate.from('2026-11-01'), Temporal.PlainDate.from('2026-11-30')] as const;

test('a one-off uses its own calendar date, inclusive bounds and the caller’s step budget', () => {
  const neverNext = () => { throw new Error('one-offs have no next occurrence'); };
  const day = nov[0];
  const task = { ...base, due_at: '2026-10-31T15:00:00Z', recurrence_rule: null };
  assert.deepEqual(occurrenceDates(task, day, day, neverNext).map(String), ['2026-11-01']);
  assert.deepEqual(occurrenceDates(task, ...nov, neverNext, 0), []);
  assert.deepEqual(occurrenceDates({ ...task, timezone: 'UTC' }, ...nov, neverNext), []);
  assert.deepEqual(occurrenceDates({ ...task, due_at: 'invalid' }, ...nov, neverNext), []);
  assert.deepEqual(occurrenceDates({ ...task, due_at: '2026-11-30T14:59:59Z' }, ...nov, neverNext).map(String), ['2026-11-30']);
  assert.deepEqual(occurrenceDates({ ...task, due_at: '2026-11-30T15:00:00Z' }, ...nov, neverNext), []);
});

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

test('years-old monthly and yearly repeats fast-forward in O(1) while preserving phase and month-end clamping', () => {
  let calls = 0;
  const countedNext: NextOccurrence = (...args) => {
    calls += 1;
    return realNextOccurrence(...args);
  };

  // 15-year-old monthly-last-day task: previously exhausted maxSteps=120 and disappeared completely.
  const monthEnd = {
    ...base,
    id: 'month-end',
    due_at: '2011-02-28T00:00:00Z',
    recurrence_anchor_at: '2011-02-28T00:00:00Z',
    recurrence_rule: 'FREQ=MONTHLY;BYMONTHDAY=-1',
  };
  const q1 = occurrenceDates(
    monthEnd,
    Temporal.PlainDate.from('2027-01-01'),
    Temporal.PlainDate.from('2027-04-30'),
    countedNext,
  );
  assert.deepEqual(q1.map(String), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  assert.ok(calls <= 6, `expected O(1) fast-forward, got ${calls} nextOccurrence calls`);

  // Leap year February clamping for BYMONTHDAY=-1 from a distant anchor.
  calls = 0;
  const leapFeb = occurrenceDates(
    monthEnd,
    Temporal.PlainDate.from('2028-02-01'),
    Temporal.PlainDate.from('2028-03-31'),
    countedNext,
  );
  assert.deepEqual(leapFeb.map(String), ['2028-02-29', '2028-03-31']);
  assert.ok(calls <= 4, `expected O(1) fast-forward, got ${calls} nextOccurrence calls`);

  // 31st-of-month (non-lastDay) skips short months and preserves phase with INTERVAL=3 across 16 years.
  calls = 0;
  const quarterly31 = {
    ...base,
    id: 'q31',
    due_at: '2011-01-31T00:00:00Z',
    recurrence_anchor_at: '2011-01-31T00:00:00Z',
    recurrence_rule: 'FREQ=MONTHLY;INTERVAL=3',
  };
  const year2027 = occurrenceDates(
    quarterly31,
    Temporal.PlainDate.from('2027-01-01'),
    Temporal.PlainDate.from('2027-12-31'),
    countedNext,
  );
  // Jan 2011 + 3k months -> Jan, Apr (no 31), Jul, Oct of every year.
  assert.deepEqual(year2027.map(String), ['2027-01-31', '2027-07-31', '2027-10-31']);
  assert.ok(calls <= 6, `expected O(1) fast-forward, got ${calls} nextOccurrence calls`);

  // Decades-old leap-day yearly repeat jumps directly to the next leap year.
  calls = 0;
  const leapYear = {
    ...base,
    id: 'leap',
    due_at: '2000-02-29T00:00:00Z',
    recurrence_anchor_at: '2000-02-29T00:00:00Z',
    recurrence_rule: 'FREQ=YEARLY',
  };
  const leap2028 = occurrenceDates(
    leapYear,
    Temporal.PlainDate.from('2028-01-01'),
    Temporal.PlainDate.from('2028-12-31'),
    countedNext,
  );
  assert.deepEqual(leap2028.map(String), ['2028-02-29']);
  assert.ok(calls <= 4, `expected O(1) fast-forward, got ${calls} nextOccurrence calls`);

  // Completion-mode monthly starting on Jan 31 clamps to the 28th after crossing Feb, even across years.
  const completionMonthly = {
    ...base,
    id: 'comp-month',
    due_at: '2020-01-31T00:00:00Z',
    recurrence_rule: 'FREQ=MONTHLY',
    recurrence_mode: 'completion' as const,
  };
  assert.deepEqual(
    occurrenceDates(
      completionMonthly,
      Temporal.PlainDate.from('2027-03-01'),
      Temporal.PlainDate.from('2027-05-31'),
      realNextOccurrence,
    ).map(String),
    ['2027-03-28', '2027-04-28', '2027-05-28'],
  );

  // Malformed due_at returns empty safely without throwing.
  assert.deepEqual(occurrenceDates({ ...base, due_at: 'invalid-iso', recurrence_rule: 'FREQ=DAILY' }, ...nov, realNextOccurrence), []);
  assert.deepEqual(repeatsOn([{ ...base, due_at: 'invalid-iso', recurrence_rule: 'FREQ=DAILY' }], nov[0], realNextOccurrence), []);
});

test('counted days are the ones the series gives step by step', () => {
  let seed = 9;
  const random = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
  const today = Temporal.PlainDate.from('2026-12-24');
  for (let run = 0; run < 400; run++) {
    const timezone = ['Asia/Seoul', 'America/New_York', 'Pacific/Auckland'][random(3)];
    const every = ';INTERVAL=' + (1 + random(4));
    const recurrence_rule = ['FREQ=DAILY' + every, 'FREQ=WEEKLY' + every, 'FREQ=WEEKLY' + every + ';BYDAY=SU,TU,FR', 'FREQ=MONTHLY' + every][random(4)];
    const due = today.add({ days: random(60) - 50 }).toZonedDateTime({ timeZone: timezone, plainTime: { hour: random(24) } }).toInstant();
    const anchor = due.subtract({ hours: random(3) * 31 });
    const mode = random(3) ? 'schedule' : 'completion';
    const task = {
      id: 'r', due_at: due.toString(), all_day: !random(3), timezone, recurrence_rule, recurrence_anchor_at: anchor.toString(),
      recurrence_local_time: random(2) ? '02:30' : null, occurrence_at: null, recurrence_mode: mode,
    } as const;
    const to = today.add({ days: 70 }), expected: string[] = [];
    for (let at = due; ;) {
      const date = at.toZonedDateTimeISO(timezone).toPlainDate();
      if (Temporal.PlainDate.compare(date, to) > 0) break;
      if (Temporal.PlainDate.compare(date, today) >= 0) expected.push(date.toString());
      at = Temporal.Instant.from(seriesNext(recurrence_rule, timezone, task.recurrence_anchor_at, at, task.all_day, task.recurrence_local_time, mode));
    }
    assert.deepEqual(occurrenceDates(task, today, to, seriesNext).map(String), expected, JSON.stringify(task));
    const counts = Object.fromEntries([...new Set(expected)].map(date => [date, expected.filter(other => other === date).length]));
    assert.deepEqual(countByDate([task], today, to, seriesNext), counts);
  }
});
