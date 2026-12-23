import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Habit, HabitLog, Task } from '../../lib/shared.ts';
import { type AppliedItem, appliedPlaces, laterUndo, runLaterUndo, undoDeletes, type UndoWorld } from './laterUndo.ts';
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
  completed: [], checkedAt: () => undefined, hidden: () => false, sections: [], focus: [], tasks: [], projects: [], tags: [], taskTags: [], kinds: new Map(), taskExtras: () => null,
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
  return undoFrom(new Map(), before, after, ...items);
}
/** The same, for a change made when `were` were the open tasks. */
async function undoFrom(were: ReadonlyMap<string, Task>, before: UndoWorld, after: UndoWorld, ...items: AppliedItem[]) {
  ran.length = 0;
  const kept = laterUndo(before, items, were);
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

const done = (id: string, completed_at = '2026-03-02T05:00:00.000Z', more: Partial<Task> = {}) => task(id, { completed_at, ...more });
const open = (...tasks: Task[]) => new Map(tasks.map((row) => [row.id, row]));

test('a finished task is opened again only while it is still that completion', async () => {
  const were = open(task('a')), before = world({ completed: [done('a')] }), change = item('complete_task', 'a');
  assert.deepEqual((await undoFrom(were, before, before, change)).undone, ['a']);
  assert.deepEqual((await undoFrom(were, before, world({ completed: [done('a', '2026-03-02T05:00:00+00:00')] }), change)).undone, ['a'], 'as the server writes it');
  for (const [why, after] of [
    ['opened again', world({ tasks: [task('a')] })], ['deleted', empty], ['finished again', world({ completed: [done('a', '2026-03-02T06:00:00Z')] })],
    ['being deleted', { ...before, hidden: () => true }], ['edited', world({ completed: [done('a', undefined, { notes: '메모' })] })],
  ] as const) assert.deepEqual((await undoFrom(were, before, after, change)).left, ['a'], why);
});

test('a completion compares the steps it took along', async () => {
  const step = { parent_task_id: 'a' }, were = open(task('a'), task('a1', step)), change = item('complete_task', 'a');
  const before = world({ completed: [done('a'), done('a1', undefined, step)] });
  assert.deepEqual((await undoFrom(were, before, before, change)).undone, ['a']);
  assert.deepEqual((await undoFrom(were, before, world({ completed: [done('a')] }), change)).left, ['a'], 'its step was deleted');
});

test('a completion is known without the list of finished tasks', async () => {
  const at = '2026-03-02T05:00:00.000Z', were = open(task('a')), change = item('complete_task', 'a');
  const before = world({ completed: undefined, checkedAt: () => at });
  assert.deepEqual((await undoFrom(were, before, world({ completed: [done('a', at)] }), change)).undone, ['a']);
  assert.deepEqual((await undoFrom(were, before, empty, change)).left, ['a']);
  assert.deepEqual((await undoFrom(were, before, world({ completed: [done('a', '2026-03-02T06:00:00Z')] }), change)).left, ['a']);
  assert.equal(laterUndo(world({ completed: undefined }), [change], were), null, 'nothing to compare with');
});

test('a repeating task moved on since keeps its place', async () => {
  const daily = (due_at: string) => task('r', { recurrence_rule: 'FREQ=DAILY', due_at });
  const were = open(daily('2026-03-02T01:00:00Z')), before = world({ tasks: [daily('2026-03-03T01:00:00Z')] });
  assert.deepEqual((await undoFrom(were, before, before, item('complete_task', 'r'))).undone, ['r']);
  assert.deepEqual((await undoFrom(were, before, world({ tasks: [daily('2026-03-04T01:00:00Z')] }), item('complete_task', 'r'))).left, ['r']);
});

test('a new task with a finished step is not deleted, whatever the step was', async () => {
  const a = task('a'), a1 = task('a1', { parent_task_id: 'a' });
  const before = world({ tasks: [a, a1] }), change = item('add_task', 'a');
  assert.deepEqual((await undo(before, world({ tasks: [a], completed: [{ ...a1, completed_at: '2026-03-02T05:00:00Z' }] }), change)).left, ['a'], 'its own step');
  const other = done('b', undefined, { parent_task_id: 'a' });
  assert.deepEqual((await undo(before, { ...before, completed: [other] }, change)).left, ['a'], 'added and finished since');
  assert.deepEqual((await undo(world({ tasks: [a], completed: undefined }), world({ tasks: [a], completed: [other] }), change)).left, ['a'], 'not read before');
  assert.deepEqual((await undo(before, { ...before, completed: undefined }, change)).left, ['a'], 'finished steps are not known');
});

test('an open step under a finished step keeps the new task', async () => {
  const a = task('a'), before = world({ tasks: [a] });
  const after = world({ tasks: [a, task('b1', { parent_task_id: 'b' })], completed: [done('b', undefined, { parent_task_id: 'a' })] });
  assert.deepEqual((await undo(before, after, item('add_task', 'a'))).left, ['a']);
});

test('steps added to an older task are compared, its own steps are not the undo\'s business', async () => {
  const old = task('a'), own = task('own', { parent_task_id: 'a' }), step = task('new', { parent_task_id: 'a' });
  const were = open(old, own), before = world({ tasks: [old, own, step] }), change = item('update_task', 'a', { subtasks: ['new'] });
  assert.deepEqual((await undoFrom(were, before, world({ tasks: [old, step], completed: [done('own', undefined, { parent_task_id: 'a' })] }), change)).undone, ['a']);
  assert.deepEqual((await undoFrom(were, before, world({ tasks: [old, own], completed: [{ ...step, completed_at: '2026-03-02T05:00:00Z' }] }), change)).left, ['a']);
  assert.deepEqual((await undoFrom(were, before, { ...before, completed: [done('x', undefined, { parent_task_id: 'new' })] }, change)).left, ['a']);
  assert.equal(undoDeletes(laterUndo(before, [change], were)!), true);
});

test('a list, section or tag the undo needs may not be gone', async () => {
  const was = task('a', { project_id: 'p', section_id: 's' }), tag = { id: 't', user_id: 'me', name: '집', created_at: '' };
  const before = world({ tasks: [task('a')], projects: [{ id: 'p', name: '집안일' }], sections: [{ id: 's' }], tags: [tag] });
  const moved = item('update_task', 'a', { list: 'inbox', removeTags: ['집'] });
  assert.deepEqual((await undoFrom(open(was), before, before, moved)).undone, ['a']);
  for (const gone of [{ projects: [] }, { sections: [] }, { tags: [] }]) {
    assert.deepEqual((await undoFrom(open(was), before, { ...before, ...gone }, moved)).left, ['a'], JSON.stringify(gone));
  }
  assert.deepEqual((await undoFrom(open(was), before, { ...before, projects: [], sections: [] }, item('update_task', 'a'))).undone, ['a'], 'not moved, not needed');
});

test('a focus record keeps the new task or habit it belongs to', async () => {
  const before = world({ tasks: [task('a'), task('a1', { parent_task_id: 'a' })], habits: [habit('h')] });
  assert.deepEqual((await undo(before, { ...before, focus: [{ task_id: 'a1', habit_id: null }] }, item('add_task', 'a'))).left, ['a']);
  assert.deepEqual((await undo(before, { ...before, focus: [{ task_id: null, habit_id: 'h' }] }, item('add_habit', 'h'))).left, ['h']);
  assert.deepEqual((await undo(before, { ...before, focus: [{ task_id: 'a', habit_id: 'h' }] }, item('update_task', 'a'), item('update_habit', 'h'))).left, []);
});

test('only an addition deletes, so only that needs the server', () => {
  const now = world({ tasks: [task('a')], habits: [habit('h')] });
  const deletes = (kind: string, id: string) => undoDeletes(laterUndo(now, [item(kind, id)])!);
  assert.deepEqual([deletes('add_task', 'a'), deletes('add_habit', 'h'), deletes('update_task', 'a'), deletes('log_habit', 'h')], [true, true, false, false]);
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

test('a step that fails is not reported as undone', async () => {
  const now = world({ tasks: [task('a'), task('b')] });
  const result = await runLaterUndo(now, laterUndo(now, [{ ...item('add_task', 'a'), steps: [() => { throw new Error('offline'); }] }, item('add_task', 'b')])!);
  assert.deepEqual([result.undone, result.failed, result.left].map((items) => items.map(({ id }) => id)), [['b'], ['a'], []]);
});

test('the chat opens each open task and habit once, three at most', () => {
  const now = world({ tasks: ['a', 'b', 'c', 'd'].map((id) => task(id)), habits: [habit('old', { archived_at: '2026-01-01' })] });
  assert.deepEqual(appliedPlaces(now, [item('add_task', 'a'), item('update_task', 'a'), item('complete_task', 'gone'), item('archive_habit', 'old'),
    item('add_task', 'b'), item('add_task', 'c'), item('add_task', 'd')]).map(({ id }) => id), ['a', 'b', 'c']);
});
