import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Habit, HabitLog, Task } from '../../lib/shared.ts';
import { type AppliedItem, appliedPlaces, laterUndo, runLaterUndo, type UndoWorld } from './laterUndo.ts';
import type { CommandAction } from './schemas.ts';

const task = (id: string, more: Partial<Task> = {}): Task => ({
  id, user_id: 'me', created_at: '', updated_at: '1', title: id, notes: null, priority: 4, position: 0, due_at: null, all_day: false,
  timezone: 'Asia/Seoul', recurrence_rule: null, recurrence_mode: 'schedule', recurrence_anchor_at: null, recurrence_local_time: null,
  occurrence_at: null, duration_minutes: null, completed_at: null, project_id: null, section_id: null, parent_task_id: null, ...more,
});
const habit = (id: string, more: Partial<Habit> = {}): Habit => ({
  id, user_id: 'me', created_at: '', name: id, cadence: 'daily', target_count: 1, timezone: 'Asia/Seoul', start_date: '2026-01-01', archived_at: null, ...more,
});
const log = (habit_id: string, log_date: string, count = 1): HabitLog => ({ user_id: 'me', habit_id, log_date, status: 'completed', count, created_at: '' });

const empty: UndoWorld = {
  tasks: [], projects: [], tags: [], taskTags: [], kinds: new Map(), taskExtras: () => null,
  habits: [], habitLogs: () => [], habitExtras: () => null, habitSteps: () => [],
};
const world = (more: Partial<UndoWorld>): UndoWorld => ({ ...empty, ...more });
const ran: string[] = [];
const item = (kind: string, id: string, more: Partial<CommandAction> = {}): AppliedItem => ({
  action: { kind, addTags: [], ...more } as unknown as CommandAction, id, day: '2026-03-02', line: kind + ' ' + id,
  steps: [() => { ran.push(id); }],
});
/** Which changes the undo touches when `before` has become `after`. */
async function undo(before: UndoWorld, after: UndoWorld, ...items: AppliedItem[]) {
  ran.length = 0;
  const kept = laterUndo(before, items);
  assert.ok(kept);
  const { undone, left } = await runLaterUndo(after, kept);
  assert.deepEqual([...ran].sort(), undone.map(({ id }) => id).sort(), 'only what is reported as undone has run');
  return { undone: undone.map(({ id }) => id), left: left.map(({ id }) => id) };
}

test('nothing changed since: all of it is undone, newest first', async () => {
  const now = world({ tasks: [task('a'), task('b')], habits: [habit('h')] });
  assert.deepEqual(await undo(now, now, item('add_task', 'a'), item('update_task', 'b'), item('update_habit', 'h')), { undone: ['a', 'b', 'h'], left: [] });
  assert.deepEqual(ran, ['h', 'b', 'a']);
});

test('each task that changed since is left alone, the others are undone', async () => {
  const before = world({ tasks: [task('a'), task('b')] });
  for (const changed of [
    { title: '다른 제목' }, { notes: '메모' }, { priority: 1 as const }, { due_at: '2026-03-03T00:00:00Z', all_day: true }, { duration_minutes: 30 },
    { recurrence_rule: 'FREQ=DAILY' }, { project_id: 'p' }, { section_id: 's' }, { parent_task_id: 'b' },
  ]) {
    const { left } = await undo(before, world({ tasks: [task('a', changed), task('b')] }), item('add_task', 'a'));
    assert.deepEqual(left, ['a'], JSON.stringify(changed));
  }
  assert.deepEqual(await undo(before, world({ tasks: [task('a', { title: '새 제목' }), task('b')] }), item('add_task', 'a'), item('add_task', 'b')),
    { undone: ['b'], left: ['a'] });
});

test('a task finished or deleted since is not brought back or overwritten', async () => {
  assert.deepEqual(await undo(world({ tasks: [task('a')] }), empty, item('update_task', 'a')), { undone: [], left: ['a'] });
});

test('a completed task undone in the list since is left open as it is', async () => {
  assert.deepEqual(await undo(empty, world({ tasks: [task('a')] }), item('complete_task', 'a')), { undone: [], left: ['a'] });
  assert.deepEqual(await undo(empty, empty, item('complete_task', 'a')), { undone: ['a'], left: [] });
});

test('a step added below a new task keeps the task', async () => {
  const before = world({ tasks: [task('a'), task('a1', { parent_task_id: 'a' })] });
  const after = world({ tasks: [...before.tasks, task('mine', { parent_task_id: 'a1' })] });
  assert.deepEqual(await undo(before, after, item('add_task', 'a')), { undone: [], left: ['a'] });
});

test('two changes of one task are compared before either runs', async () => {
  const before = world({ tasks: [task('a', { title: '하나', priority: 1 })] });
  const kept = laterUndo(before, [item('update_task', 'a'), item('update_task', 'a')])!;
  assert.equal((await runLaterUndo(before, kept)).undone.length, 2);
});

test('reminder, 오늘의 핵심 and the kind count as changes, a kind nobody knows does not', async () => {
  const before = world({ tasks: [task('a')], taskExtras: () => [false, null], kinds: new Map([['a', 'focus']]) });
  assert.deepEqual((await undo(before, { ...before, taskExtras: () => [true, null] }, item('update_task', 'a'))).left, ['a']);
  assert.deepEqual((await undo(before, { ...before, kinds: new Map([['a', 'check']]) }, item('update_task', 'a'))).left, ['a']);
  assert.deepEqual((await undo(before, { ...before, kinds: new Map() }, item('update_task', 'a'))).undone, ['a']);
});

test('what the server fills in or writes another way is no change', async () => {
  const draft = task('a', { user_id: '', due_at: '2026-03-03T01:00:00Z', recurrence_rule: 'FREQ=DAILY', recurrence_local_time: '10:00', notes: null });
  const saved = task('a', { due_at: '2026-03-03T10:00:00+09:00', recurrence_rule: 'FREQ=DAILY', recurrence_local_time: '10:00:00', notes: '',
    project_id: 'p', updated_at: '2', recurrence_anchor_at: '2026-03-03T01:00:00Z', position: 1024 });
  const after = world({ tasks: [saved], projects: [{ id: 'p', name: '장보기 ' }], tags: [{ id: 't', user_id: 'me', name: '집', created_at: '' }],
    taskTags: [{ user_id: 'me', task_id: 'a', tag_id: 't' }] });
  const added = item('add_task', 'a', { list: '장보기', addTags: ['집'] });
  assert.deepEqual((await undo(world({ tasks: [draft] }), after, added)).undone, ['a']);
  // The same task moved out of that list, or with a tag of the owner's own.
  assert.deepEqual((await undo(world({ tasks: [draft] }), { ...after, tasks: [{ ...saved, project_id: null }] }, added)).left, ['a']);
  assert.deepEqual((await undo(world({ tasks: [draft] }), { ...after, tags: [{ id: 't', user_id: 'me', name: '회사', created_at: '' }] }, added)).left, ['a']);
});

test('a habit renamed, retimed, archived or deleted since is left alone', async () => {
  const before = world({ habits: [habit('h')], habitExtras: () => [{ timeOfDay: 'morning', emoji: '물' }, null] });
  for (const after of [
    { ...before, habits: [habit('h', { name: '물' })] }, { ...before, habits: [habit('h', { archived_at: '2026-03-02' })] }, { ...before, habits: [] },
    { ...before, habitExtras: () => [{ timeOfDay: 'evening', emoji: '물' }, null] }, { ...before, habitExtras: () => [{ timeOfDay: 'morning', emoji: '물' }, '08:00'] },
  ]) assert.deepEqual((await undo(before, after, item('update_habit', 'h'))).left, ['h']);
  assert.deepEqual((await undo(before, { ...before, habitExtras: () => [{ emoji: '물', timeOfDay: 'morning' }, null] }, item('update_habit', 'h'))).undone, ['h']);
});

test('a new habit with a record or a checklist by now is not deleted', async () => {
  const before = world({ habits: [habit('h')] });
  assert.deepEqual((await undo(before, { ...before, habitLogs: () => [log('h', '2026-03-02')] }, item('add_habit', 'h'))).left, ['h']);
  assert.deepEqual((await undo(before, { ...before, habitSteps: () => ['첫 단계'] }, item('add_habit', 'h'))).left, ['h']);
  assert.deepEqual((await undo(before, { ...before, habitLogs: () => undefined }, item('add_habit', 'h'))).left, ['h'], 'unread records may exist');
});

test('a habit record compares its own day only', async () => {
  const before = world({ habits: [habit('h')], habitLogs: () => [log('h', '2026-03-02')] });
  const more = { ...before, habitLogs: () => [log('h', '2026-03-03'), log('h', '2026-03-02')] };
  assert.deepEqual((await undo(before, more, item('log_habit', 'h'))).undone, ['h']);
  assert.deepEqual((await undo(before, more, item('log_habit', 'h', { date: '2026-03-03' }))).left, ['h']);
  assert.deepEqual((await undo(before, { ...before, habitLogs: () => [log('h', '2026-03-02', 3)] }, item('log_habit', 'h'))).left, ['h']);
});

test('a change that cannot be compared keeps the undo in the toast', () => {
  const now = world({ tasks: [task('a')] });
  assert.equal(laterUndo(now, [item('add_task', 'a'), item('update_setting', '')]), null);
  assert.equal(laterUndo(now, [item('add_task', 'a', { operation: {} as never })]), null);
  assert.equal(laterUndo(now, [{ ...item('add_task', 'a'), steps: [] }]), null);
  assert.equal(laterUndo(world({ habits: [habit('h')], habitLogs: () => undefined }), [item('log_habit', 'h')]), null);
  assert.equal(laterUndo(now, []), null);
});

test('a step that fails is reported', async () => {
  const now = world({ tasks: [task('a')] });
  const kept = laterUndo(now, [{ ...item('add_task', 'a'), steps: [() => { throw new Error('offline'); }] }])!;
  assert.equal((await runLaterUndo(now, kept)).failed, true);
});

test('the chat opens each open task and habit once, three at most', () => {
  const now = world({ tasks: ['a', 'b', 'c', 'd'].map((id) => task(id)), habits: [habit('old', { archived_at: '2026-01-01' })] });
  assert.deepEqual(appliedPlaces(now, [item('add_task', 'a'), item('update_task', 'a'), item('complete_task', 'gone'), item('archive_habit', 'old'),
    item('add_task', 'b'), item('add_task', 'c'), item('add_task', 'd')]).map(({ id }) => id), ['a', 'b', 'c']);
});
