import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import type { NextOccurrence } from '../../lib/occurrences.ts';
import type { Task } from '../../lib/shared.ts';
import { dayLoad, planDays, unscheduledIds } from './planningDays.ts';

const task = (id: string, fields: Partial<Task> = {}): Task => ({
  id, user_id: 'u', project_id: null, section_id: null, parent_task_id: null,
  title: id, notes: null, priority: 4, position: 0, due_at: null, all_day: false,
  timezone: 'Asia/Seoul', recurrence_rule: null, recurrence_mode: 'schedule',
  recurrence_anchor_at: null, recurrence_local_time: null, occurrence_at: null,
  duration_minutes: null, completed_at: null, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
  ...fields,
});

test('date queue respects priority and existing order within a priority without changing the source', () => {
  const tasks = [
    task('a'), task('b', { priority: 2 }), task('c', { priority: 2 }), task('d', { priority: 1 }),
    task('dated', { due_at: '2026-12-12T00:00:00Z' }), task('repeat', { recurrence_rule: 'FREQ=DAILY' }),
    task('done', { completed_at: '2026-12-11T12:34:56Z' }),
  ];
  assert.deepEqual(unscheduledIds(tasks), ['d', 'b', 'c', 'a']);
  assert.equal(tasks[0].id, 'a');
  assert.deepEqual(unscheduledIds([]), []);
});

const nextDay: NextOccurrence = (_rule, _zone, _anchor, previous) => previous.add({ hours: 24 }).toString();
const first = Temporal.PlainDate.from('2026-12-30');
const last = first.add({ days: 6 });

test('calendar rows and planning estimates agree across years, repeats, and time zones', () => {
  const tasks = [
    task('parent', { due_at: '2026-12-31T15:01:00Z', duration_minutes: 40 }),
    task('child', { due_at: '2027-01-01T00:00:00Z', parent_task_id: 'parent', duration_minutes: 20 }),
    task('other', { due_at: '2026-12-31T15:01:00Z', timezone: 'America/New_York' }),
    task('repeat', { due_at: '2026-12-30T02:00:00Z', recurrence_rule: 'FREQ=DAILY', duration_minutes: 15 }),
    task('no date'), task('later', { due_at: '2027-01-06T01:00:00Z' }),
  ];
  const days = planDays(tasks, first, last, '2027-01-01', nextDay);
  assert.deepEqual(dayLoad(days.get('2026-12-30')), { count: 1, minutes: 15, previews: 0, unknown: 0 });
  assert.deepEqual(dayLoad(days.get('2026-12-31')), { count: 1, minutes: 0, previews: 0, unknown: 1 });
  assert.deepEqual(dayLoad(days.get('2027-01-01')), { count: 2, minutes: 55, previews: 1, unknown: 0 });
  assert.deepEqual(dayLoad(days.get('2027-01-02')), { count: 1, minutes: 15, previews: 1, unknown: 0 });
  assert.deepEqual(dayLoad(days.get('2027-01-06')), { count: 0, minutes: 0, previews: 0, unknown: 0 });
});

test('partial estimates remain distinguishable from full estimates and rows keep calendar order', () => {
  const due_at = '2026-12-30T00:00:00Z';
  const days = planDays([task('b', { due_at, duration_minutes: 30 }), task('a', { due_at })],
    first, last, '2026-12-30', nextDay, (a, b) => a.id.localeCompare(b.id));
  const entries = days.get('2026-12-30');
  assert.deepEqual(entries?.real.map(t => t.id), ['a', 'b']);
  assert.deepEqual(dayLoad(entries), { count: 2, minutes: 30, previews: 0, unknown: 1 });
});
