import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import { calendarDotLabel, calendarDots, taskDayDots } from './calendarDots.ts';
import type { Task } from './shared.ts';

test('weekly and monthly marks distinguish density, overdue dates and repeat previews', () => {
  assert.deepEqual(calendarDots(), []);
  assert.equal(calendarDotLabel(), '');
  assert.deepEqual(calendarDots({ real: 1 }), ['real']);
  assert.deepEqual(calendarDots({ real: 1, preview: 3 }), ['real', 'preview']);
  assert.deepEqual(calendarDots({ real: 3, preview: 1 }), ['real', 'real']);
  assert.deepEqual(calendarDots({ preview: 3 }), ['preview', 'preview']);
  assert.deepEqual(calendarDots({ real: 2, overdue: true }), ['overdue']);
  assert.deepEqual(calendarDots({ real: 4, overdue: true }), ['overdue', 'overdue']);
  assert.equal(calendarDotLabel({ real: 2, overdue: true }), ', 기한 지난 일정 2개');
  assert.equal(calendarDotLabel({ real: 1, preview: 3 }), ', 일정 1개, 반복 예정 3개');
});

test('a real due day counts once, previews stay in the future and dated children do not spawn previews', () => {
  const day = Temporal.PlainDate.from('2026-12-31');
  const task = {
    id: 'daily', timezone: 'Asia/Seoul', due_at: '2026-12-29T15:00:00Z', all_day: true, recurrence_rule: 'FREQ=DAILY',
  } as Task;
  const dots = taskDayDots([
    task, { ...task, id: 'child', parent_task_id: task.id, due_at: '2026-12-31T15:00:00Z' },
    { ...task, id: 'upcoming', due_at: '2027-01-01T15:00:00Z' },
  ], day.subtract({ days: 1 }), day.add({ days: 3 }), day, (_rule, _tz, _anchor, after) => after.add({ hours: 24 }).toString());
  assert.equal(dots.size, 4);
  assert.deepEqual(dots.get('2026-12-30'), { real: 1, overdue: true });
  assert.equal(dots.has('2026-12-31'), false);
  assert.deepEqual(dots.get('2027-01-01'), { real: 1, preview: 1 });
  assert.deepEqual(dots.get('2027-01-02'), { real: 1, preview: 1 });
  assert.deepEqual(dots.get('2027-01-03'), { preview: 2 });
});
