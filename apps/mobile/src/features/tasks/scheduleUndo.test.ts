import assert from 'node:assert/strict';
import { test } from 'node:test';

import { scheduleUndo } from './scheduleUndo.ts';

const oneOff = {
  due_at: '2026-11-30T00:00:00Z', all_day: true, recurrence_rule: null, recurrence_mode: 'schedule' as const,
  recurrence_local_time: null, occurrence_at: null,
};
const weekly = {
  due_at: '2026-11-30T01:00:00Z', all_day: false, recurrence_rule: 'FREQ=WEEKLY;BYDAY=MO', recurrence_mode: 'schedule' as const,
  recurrence_local_time: '10:00:00', occurrence_at: '2026-11-30T01:00:00Z',
};

test('a one-off task gets every schedule field back', () => {
  const moved = { ...oneOff, due_at: '2026-12-02T00:00:00Z' };
  assert.deepEqual(scheduleUndo(oneOff, moved), {
    patch: {
      due_at: oneOff.due_at, all_day: true, recurrence_rule: null, recurrence_mode: 'schedule', recurrence_local_time: null,
    },
  });
});

test('a repeating task moved only for this occurrence goes back with preserve_recurrence', () => {
  const moved = { ...weekly, due_at: '2026-12-02T01:00:00Z', occurrence_at: '2026-12-02T01:00:00Z' };
  assert.deepEqual(scheduleUndo(weekly, moved), {
    patch: { due_at: weekly.due_at, expected_due_at: moved.due_at, preserve_recurrence: true },
    occurrenceAt: weekly.occurrence_at,
  });
});

test('a repeating task whose series changed (new time, cleared repeat) gets its whole repeat back', () => {
  const retimed = { ...weekly, due_at: '2026-12-02T05:00:00Z', recurrence_local_time: '14:00:00' };
  const undoRetime = scheduleUndo(weekly, retimed);
  assert.equal(undoRetime.patch.preserve_recurrence, undefined);
  assert.equal(undoRetime.patch.recurrence_rule, weekly.recurrence_rule);
  assert.equal(undoRetime.patch.recurrence_local_time, '10:00:00');

  const cleared = { ...weekly, due_at: null, recurrence_rule: null, recurrence_local_time: null };
  assert.equal(scheduleUndo(weekly, cleared).patch.recurrence_rule, weekly.recurrence_rule);
});

test('a task gone from the open list still gets a full patch', () => {
  assert.equal(scheduleUndo(weekly, undefined).patch.recurrence_rule, weekly.recurrence_rule);
});
