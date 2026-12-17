import assert from 'node:assert/strict';
import test from 'node:test';

import { canCueTask, listCue } from './listCue.ts';

type Options = Parameters<typeof listCue>[1];
const habit = (id: string) => ({ kind: 'habit' as const, key: 'habit:' + id,
  habit: { id, target_count: 1, cadence: 'daily' as const, timezone: 'Asia/Seoul' } });
const task = (id: string, due_at: string | null = null) => ({
  kind: 'task' as const, key: id, task: { id, all_day: !due_at, due_at },
});
const date = '2026-12-13';
const now = new Date(2026, 11, 13, 14, 15).getTime();
const idle = { active: false, id: '', phase: '' as const, pausedAt: 0 };
const run = { ...idle, active: true, id: 'b' };
const options = (override: Partial<Options> = {}): Options => ({
  manual: true, now, run: idle, preferred: { id: 'task', label: '지금' },
  chain: new Map(), evening: new Set(), startOfWeek: 'monday',
  statuses: new Map([['a', 'open'], ['b', 'open'], ['c', 'open']]),
  groups: new Map(), dates: new Map([['Asia/Seoul', date]]),
  details: new Map(['a', 'b', 'c'].map(id => [id, { logs: [] }])),
  meta: { a: { after: 'wake' }, b: { after: 'a' }, c: { after: 'b' } }, ...override,
});
const rows = [habit('a'), habit('b'), habit('c'), task('task')];

test('a past meeting is never chosen even as a fallback, pin or manual first row', () => {
  const past = task('task', new Date(now - 30 * 60_000).toISOString());
  for (const manual of [true, false]) {
    assert.equal(listCue([past], options({ manual })), null);
    assert.equal(listCue([past, habit('a')], options({ manual }))?.id, 'a');
  }
});

test('a future pin stays in its place without eclipsing an available step', () => {
  const pinned = task('task', new Date(now + 60_000).toISOString());
  const state = options({ manual: false });
  const items = [pinned, habit('a')];
  assert.equal(listCue(items, state)?.id, 'a');
  assert.equal(canCueTask(pinned.task, state), false);
  assert.equal(listCue(items, { ...state, now: now + 60_000 })?.id, 'task');
  assert.deepEqual(items.map(item => item.key), ['task', 'habit:a']);
  assert.equal(canCueTask(task('task', 'invalid').task, state), false);
});

test('manual check-ins advance in place and Undo restores the same cue', () => {
  const statuses: Map<string, 'open' | 'done' | 'excused'> = new Map([['a', 'open'], ['b', 'open'], ['c', 'open']]);
  const state = options({ statuses });
  const custom = [rows[2], rows[1], rows[0], rows[3]];
  assert.equal(listCue(custom, state)?.id, 'a');
  statuses.set('a', 'done');
  assert.equal(listCue(custom, state)?.id, 'b');
  statuses.set('b', 'excused');
  assert.equal(listCue(custom, state)?.id, 'c');
  statuses.set('c', 'done');
  assert.equal(listCue(custom, state)?.id, 'task');
  statuses.set('c', 'open');
  assert.equal(listCue(custom, state)?.id, 'c');
  assert.deepEqual(custom.map(row => row.key), ['habit:c', 'habit:b', 'habit:a', 'task']);
  assert.equal(listCue([rows[3], rows[0]], options())?.id, 'task');
  assert.equal(listCue(rows, options({ manual: false }))?.id, 'task');
});

test('a running step owns the cue until pause, rest, completion or a missing row', () => {
  const statuses = options().statuses;
  const state = options({ run, statuses: new Map([...statuses, ['a', 'done']]) });
  assert.deepEqual(listCue(rows, state), { kind: 'habit', id: 'b', label: '진행 중' });
  assert.equal(listCue(rows, options({ run })), null); // still waiting for a
  for (const next of [{ ...run, pausedAt: 1 }, { ...run, phase: 'rest' as const }, { ...run, id: '__break__:1' }, { ...run, id: 'a' }]) {
    assert.equal(listCue(rows, { ...state, run: next }), null);
  }
  assert.equal(listCue([rows[3]], state), null);
  assert.equal(listCue([], state), null);
});

test('no actionable cue on an unmet link, a future time, a loop, missing records or a met weekly goal', () => {
  const evening = options({ groups: new Map([['a', 'evening']]), evening: new Set(['task']) });
  assert.equal(listCue(rows, evening), null);
  assert.equal(listCue([task('task', new Date(now + 60_000).toISOString())], options()), null);
  assert.equal(listCue([task('task')], options({ chain: new Map([['task', 'waiting']]) })), null);
  assert.equal(listCue([habit('a')], options({ meta: { a: { after: 'z' }, z: { after: 'a' } } })), null);
  assert.equal(listCue([habit('c')], options({ statuses: new Map([['a', 'open'], ['b', 'excused'], ['c', 'open']]) })), null);
  assert.equal(listCue([habit('a')], options({ details: new Map([['a', { logs: [], logsPending: true }]]) })), null);
  const item = habit('a');
  const weekly = { ...item, habit: { ...item.habit, cadence: 'weekly' as const } };
  const log = { habit_id: 'a', user_id: 'self-check', log_date: '2026-12-11', count: 1, status: 'completed' as const, created_at: date };
  assert.equal(listCue([weekly], options({ details: new Map([['a', { logs: [log] }]]) })), null);
});
