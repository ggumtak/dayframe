import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Habit, HabitLog, Task } from '@/lib/shared';

import { focusSuggestions } from './suggestions.ts';

const today = '2026-12-12';
const nowMs = Date.parse(today + 'T01:00:00Z'); // 10 AM Seoul
const creation = { user_id: 'u', created_at: '2026-12-01T00:00:00Z', timezone: 'Asia/Seoul' };
const task = (id: string, patch: Partial<Task> = {}): Task => ({
  id, title: id, ...creation, project_id: null, section_id: null, parent_task_id: null, notes: null,
  priority: 4, position: 1, due_at: '2026-12-11T15:00:00Z', all_day: true, recurrence_rule: null,
  recurrence_mode: 'schedule', recurrence_anchor_at: null, recurrence_local_time: null, occurrence_at: null,
  duration_minutes: null, completed_at: null, updated_at: creation.created_at, ...patch,
});
const habit = (id: string): Habit => ({
  ...creation, id, name: id, cadence: 'daily', target_count: 1, start_date: today, archived_at: null,
});
const habits = [habit('stretch'), habit('math'), habit('evening')];
const defaults: Parameters<typeof focusSuggestions>[0] = {
  tasks: [], habits, meta: { math: { after: 'stretch' }, evening: { timeOfDay: 'evening' } },
  details: new Map(habits.map(h => [h.id, { logs: [] as HabitLog[] }])),
  dayKinds: ['work', 'rest'], kindOf: () => 'rest', dayStartHour: 3, startOfWeek: 'monday',
  mitIds: [], eveningIds: [], links: {}, hour: 10, nowMs,
};

test('focus starters respect task order, time, project hierarchy and only shorten the proposed session', () => {
  const tasks = [
    task('urgent', { priority: 1, duration_minutes: 3 }), task('pinned', { duration_minutes: 90 }),
    task('active', { due_at: '2026-12-12T00:52:00Z', all_day: false }),
    task('later', { due_at: '2026-12-12T06:00:00Z', all_day: false }),
    task('next-day', { due_at: '2026-12-12T15:00:00Z' }), task('later-tonight'),
    task('closed', { completed_at: '2026-12-12T00:52:00Z' }), task('child', { parent_task_id: 'pinned' }),
    task('undated', { due_at: null }),
  ];
  const result = focusSuggestions({ ...defaults, tasks, mitIds: ['pinned'], eveningIds: ['later-tonight'] });
  assert.deepEqual(result.map(item => item.id), ['active', 'stretch', 'pinned', 'urgent']);
  assert.deepEqual(result.map(item => item.minutes), [5, 5, 5, 3]);
  assert.equal(tasks[1].duration_minutes, 90);
  assert.equal(result[2].label, '오늘의 핵심');
});

test('focus skips elapsed, future and failed-history items and honors the same manual order', () => {
  const tasks = [
    task('old', { due_at: '2026-12-12T00:30:00Z', all_day: false }), task('other'),
    task('later', { due_at: '2026-12-12T06:00:00Z', all_day: false }), task('mine'),
  ];
  const input = { ...defaults, tasks, manualOrder: ['old', 'later', 'mine', 'other'], mitIds: ['old'], habits: [] };
  assert.deepEqual(focusSuggestions(input).map(item => item.id), ['mine', 'other']);
  assert.deepEqual(focusSuggestions({ ...defaults, tasks: [task('after')], habits: [habit('stretch')],
    details: new Map([['stretch', { logs: [], logsFailed: true }]]),
    links: { after: { kind: 'habit', id: 'stretch' } },
  }), []);
});

test('focus starters wait for habit records and prerequisites then offer the next step', () => {
  const input = { ...defaults, tasks: [task('practice'), task('after')],
    links: { practice: { kind: 'habit' as const, id: 'stretch' }, after: { kind: 'task' as const, id: 'practice' } } };
  const details = new Map(input.details);
  details.set('stretch', { logs: [], logsPending: true });
  assert.deepEqual(focusSuggestions({ ...input, details }), []);
  assert.deepEqual(focusSuggestions(input).map(item => item.id), ['stretch']);
  details.set('stretch', { logs: [{
    user_id: 'u', habit_id: 'stretch', log_date: today, status: 'completed', count: 1, created_at: creation.created_at,
  }] });
  assert.deepEqual(focusSuggestions({ ...input, details }).map(item => item.id), ['practice', 'math']);
  details.set('stretch', { ...details.get('stretch')!, logsFailed: true });
  assert.equal(focusSuggestions({ ...input, details })[0]?.id, 'practice');
});

test('focus starters skip untimed counters and off-schedule habits, and respect evening groups', () => {
  const rows = [{ ...habits[0], target_count: 8 }, ...habits.slice(1)];
  const input = { ...defaults, habits: rows, meta: { math: { days: 'work' }, evening: { timeOfDay: 'evening' as const, minutes: 2 } } };
  assert.deepEqual(focusSuggestions(input), []);
  assert.deepEqual(focusSuggestions({ ...input, hour: 21 }).map(item => [item.id, item.minutes]), [['evening', 2]]);
});

test('a weekly goal met yesterday does not satisfy a task that follows a check-in today', () => {
  const weekly = { ...habit('weekly'), cadence: 'weekly' as const, start_date: '2026-12-01' };
  const log: HabitLog = {
    user_id: 'u', habit_id: weekly.id, log_date: '2026-12-11', status: 'completed', count: 1, created_at: creation.created_at,
  };
  const input = { ...defaults, habits: [weekly], tasks: [task('after')],
    links: { after: { kind: 'habit' as const, id: weekly.id } } };
  assert.deepEqual(focusSuggestions({ ...input, details: new Map([[weekly.id, { logs: [log] }]]) }), []);
  const details = new Map([[weekly.id, { logs: [log, { ...log, log_date: today }] }]]);
  assert.deepEqual(focusSuggestions({ ...input, details }).map(item => item.id), ['after']);
});
