import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Habit } from '@/lib/shared';

import { mergeDevice, sanitizeDevice } from '../backup/device.ts';
import { mergeRecord, pack, unpack } from '../sync/records.ts';
import { parseDailyFocus, toggleMit } from '../tasks/mit.ts';
import { priorityShortcut, taskA11yLabel } from '../tasks/priority.ts';
import { groupByPriority, partitionDailyFocus } from '../tasks/todayList.ts';
import { arrangeTodayEntries, habitKey, priorityEntries } from '../tasks/todayOrder.ts';
import { habitFoldSize, habitPriority, priorityHabits } from './priority.ts';
import { habitRemaining } from './remaining.ts';

const date = '2026-12-17';
const habits: Habit[] = ['a', 'b', 'c', 'd'].map(id => ({
  id, name: id, user_id: 'u', created_at: date, start_date: date, archived_at: null,
  timezone: 'Asia/Seoul', cadence: 'daily', target_count: 1,
}));
const meta = { a: { priority: 2 }, b: { priority: 4 }, c: { priority: 1 }, d: { priority: 2 } };

test('only supported numeric priorities get a mark. Priority never changes the daily goal', () => {
  assert.equal(habitPriority(), 4);
  for (const value of [undefined, null, '1', 0, 1.5, 5, true, {}, NaN]) {
    assert.equal(habitPriority({ priority: value }), 4);
  }
  for (const priority of [1, 2, 3, 4] as const) {
    assert.equal(habitPriority({ priority }), priority);
    const schedule = { weekdays: [4], priority };
    assert.equal(habitRemaining(habits[0], schedule, [], date, 'work', ['work'], 'monday'), true);
    assert.equal(habitRemaining(habits[0], schedule, [{
      habit_id: 'a', user_id: 'u', log_date: date, status: 'completed', count: 1, created_at: date,
    }], date, 'work', ['work'], 'monday'), false);
  }
  assert.equal(taskA11yLabel('독서', habitPriority(meta.c)), '우선순위 높음, 독서');
  assert.equal(taskA11yLabel('독서', habitPriority()), '독서');
  const event = { key: '2', shift: true, ctrl: false, alt: false, meta: false, editing: false, repeat: false, modal: false };
  assert.equal(priorityShortcut(event), 2);
  assert.equal(priorityShortcut({ ...event, alt: true }), null);
});

test('automatic card order is stable, a hidden link keeps the chain together, and manual order wins', () => {
  assert.equal(priorityHabits(habits, {}), habits);
  assert.equal(priorityHabits(habits, meta, true), habits);
  assert.deepEqual(priorityHabits(habits, meta).map(h => h.id), ['c', 'a', 'd', 'b']);
  const chain = { ...meta, bridge: { after: 'b' }, c: { priority: 1, after: 'bridge' } };
  assert.deepEqual(priorityHabits(habits, chain).map(h => h.id), ['b', 'c', 'a', 'd']);
  assert.deepEqual(groupByPriority([], [], habits, chain)[0].habits?.map(h => h.id), ['b', 'c']);
  assert.equal(habitFoldSize([{ priority: 4 }, { priority: 3 }, { priority: 1 }, { priority: 2 }], 2), 3);
  assert.equal(habitFoldSize([{ priority: 1 }, { priority: 1 }, { priority: 1 }], 2), 3);
});

test('priority sort merges tasks and habits while retaining pinned, evening, linked and manual placement', () => {
  const tasks = [{ id: 'pin', priority: 4 }, { id: 'mid', priority: 2 }, { id: 'late', priority: 1 }, { id: 'linked', priority: 4 }];
  const config = { mitIds: ['pin'], eveningIds: ['late'], links: { linked: { kind: 'habit' as const, id: 'c' } }, manualIds: null };
  const rows = arrangeTodayEntries(tasks, priorityHabits(habits, meta), null, config.links);
  assert.equal(priorityEntries(rows, {}, config), rows);
  assert.deepEqual(priorityEntries(rows, meta, config).map(row => row.key),
    ['pin', 'habit:c', 'linked', 'mid', 'habit:a', 'habit:d', 'habit:b', 'late']);
  const manualIds = ['habit:b', 'mid', 'habit:c'];
  const manual = arrangeTodayEntries(tasks, habits, manualIds);
  assert.equal(priorityEntries(manual, meta, { ...config, manualIds }), manual);
  const groups = groupByPriority([], [], habits, meta);
  assert.deepEqual(groups.map(group => [group.key, group.habits?.map(h => h.id)]),
    [['prio-1', ['c']], ['prio-2', ['a', 'd']], ['prio-4', ['b']]]);
});

test('legacy metadata patches, record sync and backup keep priority and weekdays', () => {
  const key = 'dayframe-habit-meta-v1';
  const base = { a: { priority: 2, emoji: '💧' } };
  const legacy = JSON.parse(JSON.stringify(base));
  legacy.a = { ...legacy.a, weekdays: [1, 2, 3, 4, 5] };
  const raw = pack(key, unpack(key, JSON.stringify(legacy)))!;
  assert.deepEqual(JSON.parse(raw), legacy);
  assert.deepEqual(mergeRecord(key, base, legacy, { a: { ...base.a, priority: 1 } }),
    { a: { ...legacy.a, priority: 1 } });
  const backup = sanitizeDevice({ [key]: raw });
  assert.deepEqual(JSON.parse(mergeDevice({}, backup)[key]), legacy);
  assert.deepEqual(JSON.parse(sanitizeDevice({ [key]: JSON.stringify({ a: { priority: 8, emoji: '💧' } }) })[key]),
    { a: { emoji: '💧' } });
});

test('old task-only Top 3 keeps a habit key invisible but still consumes a slot', () => {
  const state = parseDailyFocus(JSON.stringify({ date, mitIds: ['t1', 't2', habitKey('c')] }));
  assert.equal(toggleMit(state, date, 't3').full, true);
  assert.deepEqual(partitionDailyFocus([], [], state.mitIds, []).mitTasks, []);
});
