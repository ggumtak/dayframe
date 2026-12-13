import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import { busiestMonth, busyLevel, leadingBlanks, summarizeYear, yearCounts, yearSummaryText } from './yearView.ts';

// A stand-in for the backend's recurrence engine: daily rules step a day, monthly ones a month.
const nextOccurrence = (rule: string, timezone: string, _anchor: string, after: Temporal.Instant) => {
  const at = after.toZonedDateTimeISO(timezone);
  if (rule.startsWith('FREQ=DAILY')) return at.add({ days: 1 }).toInstant().toString();
  if (rule.startsWith('FREQ=MONTHLY')) return at.add({ months: 1 }).toInstant().toString();
  throw new Error('unsupported rule');
};

const base = { all_day: false, timezone: 'Asia/Seoul', recurrence_anchor_at: null, recurrence_local_time: null, recurrence_rule: null };

test('busy levels step at 1, 3 and 5 tasks', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map(busyLevel), [0, 1, 1, 2, 2, 3, 3]);
});

test('a year counts one-offs and every repeat inside it, and nothing outside it', () => {
  const jan1 = Temporal.PlainDate.from('2026-01-01');
  const tasks = [
    { ...base, id: 'a', due_at: '2026-03-10T01:00:00Z' },
    { ...base, id: 'b', due_at: '2026-03-10T02:00:00Z' },
    { ...base, id: 'c', due_at: '2027-01-02T01:00:00Z' },
    { ...base, id: 'd', due_at: null },
    { ...base, id: 'rent', due_at: '2026-10-25T00:00:00Z', recurrence_rule: 'FREQ=MONTHLY' },
  ];
  const counts = yearCounts(tasks, 2026, nextOccurrence, jan1);
  assert.deepEqual([...counts.entries()].sort(), [['2026-03-10', 2], ['2026-10-25', 1], ['2026-11-25', 1], ['2026-12-25', 1]]);
  const next = yearCounts(tasks, 2027, nextOccurrence, jan1);
  assert.equal(next.get('2027-01-02'), 1);
  assert.equal(next.get('2027-12-25'), 1);
  assert.equal(next.size, 13);
});

test('daily repeats cover every day of a full 365-day year and leap year without truncating', () => {
  const start = Temporal.PlainDate.from('2026-11-01');
  const daily = { ...base, id: 'walk', due_at: '2026-11-24T00:00:00Z', recurrence_rule: 'FREQ=DAILY' };
  const counts2027 = yearCounts([daily], 2027, nextOccurrence, start);
  assert.equal(counts2027.size, 365);
  assert.equal(counts2027.get('2027-01-01'), 1);
  assert.equal(counts2027.get('2027-12-31'), 1);
  // Leap year 2028 has 366 days.
  const counts2028 = yearCounts([daily], 2028, nextOccurrence, start);
  assert.equal(counts2028.size, 366);
  assert.equal(counts2028.get('2028-02-29'), 1);
  assert.equal(counts2028.get('2028-12-31'), 1);
  assert.equal(yearCounts([daily], 2026, nextOccurrence, start).size, 38);
  assert.equal(yearCounts([daily], 2025, nextOccurrence, start).size, 0);
});

test('yearCounts skips past repeat previews and nested subtasks whose parent is on the same day, matching Month view', () => {
  const today = Temporal.PlainDate.from('2026-12-04');
  const tasks = [
    // Overdue monthly task due Oct 25: Oct 25 real due date counts, Nov 25 past preview is skipped, Dec 25 future preview counts.
    { ...base, id: 'rent', due_at: '2026-10-25T00:00:00Z', recurrence_rule: 'FREQ=MONTHLY' },
    // Overdue daily task due Dec 1: Dec 1 real counts, Dec 2–3 past previews are skipped, Dec 4..31 (28 days) count.
    { ...base, id: 'daily', due_at: '2026-12-01T00:00:00Z', recurrence_rule: 'FREQ=DAILY' },
    // Parent + subtask on the same day count as 1 (subtask nested under parent).
    { ...base, id: 'parent', due_at: '2026-06-10T01:00:00Z', parent_task_id: null },
    { ...base, id: 'child-same-day', due_at: '2026-06-10T02:00:00Z', parent_task_id: 'parent' },
    // Subtask scheduled on a different day from its parent is listed on its own day and counts as 1.
    { ...base, id: 'child-other-day', due_at: '2026-06-12T02:00:00Z', parent_task_id: 'parent' },
  ];

  const counts = yearCounts(tasks, 2026, nextOccurrence, today);
  assert.equal(counts.get('2026-10-25'), 1);
  assert.equal(counts.get('2026-11-25'), undefined);
  assert.equal(counts.get('2026-12-01'), 1);
  assert.equal(counts.get('2026-12-02'), undefined);
  assert.equal(counts.get('2026-12-03'), undefined);
  assert.equal(counts.get('2026-12-04'), 1);
  assert.equal(counts.get('2026-12-25'), 2); // daily + rent
  assert.equal(counts.get('2026-06-10'), 1); // parent only, nested child excluded
  assert.equal(counts.get('2026-06-12'), 1); // standalone child counted
});

test('the year view retains overdue dates without stepping through a year of discarded repeats', () => {
  const today = Temporal.PlainDate.from('2026-12-30');
  const daily = { ...base, id: 'a', due_at: '2026-01-01T00:00:00Z', recurrence_rule: 'FREQ=DAILY' };
  const previous = { ...daily, id: 'b', due_at: '2025-12-31T00:00:00Z' };
  let steps = 0;
  const next: typeof nextOccurrence = (...args) => {
    steps++;
    return nextOccurrence(...args);
  };
  const past = yearCounts([daily, previous], 2025, next, today);
  assert.deepEqual([...past], [['2025-12-31', 1]]);
  assert.equal(steps, 0);
  const counts = yearCounts([daily, previous], 2026, next, today);
  assert.deepEqual([...counts].sort(), [['2026-01-01', 1], ['2026-12-30', 2], ['2026-12-31', 2]]);
  assert.ok(steps <= 8, 'advance directly to the visible preview window');
});

test('a moved repeat keeps its real date but does not preview the skipped slot', () => {
  const moved = { ...base, id: 'm', due_at: '2026-09-12T00:00:00Z', occurrence_at: '2026-12-30T00:00:00Z',
    recurrence_rule: 'FREQ=DAILY' };
  const counts = yearCounts([moved], 2026, nextOccurrence, Temporal.PlainDate.from('2026-12-29'));
  assert.deepEqual([...counts].sort(), [['2026-09-12', 1], ['2026-12-31', 1]]);
});

test('the summary names the total and the busiest month, the earliest on a tie', () => {
  const counts = new Map([['2026-02-01', 2], ['2026-02-28', 5], ['2026-07-04', 7], ['2026-12-31', 1]]);
  const months = summarizeYear(counts, 2026);
  assert.equal(months[1].levels.length, 28);
  assert.equal(months[1].levels[0], '1');
  assert.equal(months[1].levels[27], '3');
  assert.equal(months[1].total, 7);
  assert.equal(busiestMonth(months), 2);
  assert.equal(yearSummaryText(months), '예정된 일 15개 · 가장 바쁜 달 2월');
  const empty = summarizeYear(new Map(), 2026);
  assert.equal(busiestMonth(empty), null);
  assert.equal(yearSummaryText(empty), '이 해에는 예정된 일이 없습니다');
  assert.equal(summarizeYear(new Map(), 2028)[1].levels.length, 29);
});

test('month grids start on Monday by default and support Sunday-first', () => {
  assert.equal(leadingBlanks(2026, 6), 0); // 2026-06-01 is a Monday
  assert.equal(leadingBlanks(2026, 11), 6); // 2026-11-01 is a Sunday
  assert.equal(leadingBlanks(2026, 6, 'sunday'), 1);
  assert.equal(leadingBlanks(2026, 11, 'sunday'), 0);
});
