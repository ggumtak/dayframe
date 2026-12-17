import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import { placementClock, placementFits, prerequisiteMet, redistributionDate } from './placement.ts';

const seoul = 'Asia/Seoul';
const date = Temporal.PlainDate.from('2026-12-17');
const tomorrow = date.add({ days: 1 });

test('01:10 with a 04:00 start never assigns 01:30 on the previous calendar date', () => {
  const now = Temporal.Instant.from('2026-12-18T01:10:00+09:00');
  assert.equal(placementClock(date, seoul, 4, now), null);
  assert.equal(placementClock(tomorrow, seoul, 0, now), 70);
  assert.ok(!placementFits(date, 90, 30, seoul, 4, now));
  assert.ok(!placementFits(tomorrow, 90, 30, seoul, 4, now));
  assert.ok(placementFits(tomorrow, 240, 30, seoul, 4, now));
});

test('a proposal expires at commit time, respects the task zone and fits entirely before midnight', () => {
  const before = Temporal.Instant.from('2026-12-17T23:29:50+09:00');
  assert.ok(placementFits(date, 1410, 30, seoul, 4, before));
  assert.ok(!placementFits(date, 1410, 31, seoul, 4, before));
  assert.ok(!placementFits(date, 1410, 30, seoul, 4, before.add({ seconds: 11 })));
  assert.ok(!placementFits(date, 1410, 30, 'Pacific/Auckland', 4, before));
  assert.ok(!placementFits(date, 1440, 0, seoul, 0, before));
  assert.ok(!placementFits(Temporal.PlainDate.from('2027-03-14'), 150, 25, 'America/New_York', 0, before));
});

test('automatic overdue redistribution checks the actual preserved clock and never silently changes a time', () => {
  const now = Temporal.Instant.from('2026-12-17T13:00:00+09:00');
  const late = { timezone: seoul, due_at: '2026-12-16T10:00:00+09:00', duration_minutes: 20,
    all_day: false, recurrence_rule: null, recurrence_local_time: null };
  assert.ok(redistributionDate(late, date, 4, now)?.equals(tomorrow));
  assert.ok(redistributionDate({ ...late, all_day: true }, date, 4, now)?.equals(date));
  const repeat = { ...late, recurrence_rule: 'FREQ=DAILY', recurrence_local_time: '14:15:00' };
  assert.ok(redistributionDate(repeat, date, 4, now)?.equals(date));
  for (const time of ['01:00:00', '23:50:00']) {
    assert.equal(redistributionDate({ ...repeat, recurrence_local_time: time }, date, 4, now), null);
  }
  assert.equal(redistributionDate(late, date, 4, now.add({ hours: 24 })), null);
});

test('automatic movement waits for unfinished tasks and habits, including unknown reads', () => {
  const task = { kind: 'task' as const, id: 'p' }, habit = { kind: 'habit' as const, id: 'h' };
  const unknown = () => undefined;
  assert.ok(prerequisiteMet(undefined, unknown, unknown));
  assert.ok(!prerequisiteMet(task, unknown, unknown));
  assert.ok(!prerequisiteMet(task, id => id === 'p', unknown));
  assert.ok(prerequisiteMet(task, () => false, unknown));
  assert.ok(!prerequisiteMet(habit, unknown, unknown));
  assert.ok(!prerequisiteMet(habit, unknown, () => 'open'));
  for (const status of ['excused', 'done', 'off'] as const) assert.ok(prerequisiteMet(habit, unknown, () => status));
});
