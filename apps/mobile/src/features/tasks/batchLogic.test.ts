import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import type { Task } from '../../lib/shared.ts';
import {
  changesAny, deletePlan, isStartRelease, keepShown, resolveSelected, snapshotFields, START_TAP_GUARD_MS, toggleSelectAll, toggleSelected,
} from './batchUndo.ts';
import { batchGroupTargets } from './batchGroup.ts';
import { completedDeletePlan, completedDeleteMessage, completedEntryKey } from './completedEntries.ts';
import { openTree, promotedSubtaskInput, rootSiblingsIn } from './subtaskPromotion.ts';

function makeTask(id: string, extra: Partial<Task> = {}): Task {
  return {
    id, user_id: 'u', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z',
    project_id: null, section_id: null, parent_task_id: null, title: id, notes: null, priority: 4, position: 1024,
    due_at: null, all_day: false, timezone: 'Asia/Seoul', recurrence_rule: null, recurrence_mode: 'schedule',
    recurrence_anchor_at: null, recurrence_local_time: null, occurrence_at: null, duration_minutes: null,
    completed_at: null, ...extra,
  };
}

/** Descendants (including the task itself) in a tiny tree. */
function familyOf(tasks: Task[]) {
  return (id: string) => {
    const ids = new Set([id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const task of tasks) {
        if (task.parent_task_id && ids.has(task.parent_task_id) && !ids.has(task.id)) {
          ids.add(task.id);
          grew = true;
        }
      }
    }
    return ids;
  };
}

test('a priority snapshot undoes to each task’s own previous value', () => {
  const tasks = [makeTask('a', { priority: 1 }), makeTask('b', { priority: 3 })];
  const snapshot = snapshotFields(tasks, ['priority']);
  assert.deepEqual(snapshot, [{ id: 'a', patch: { priority: 1 } }, { id: 'b', patch: { priority: 3 } }]);
  assert.equal(changesAny(snapshot, { priority: 1 }), true);
  assert.equal(changesAny(snapshotFields([tasks[0]], ['priority']), { priority: 1 }), false);
});

test('a move snapshot keeps list and section and skips subtasks the move skipped', () => {
  const tasks = [
    makeTask('root', { project_id: 'p1', section_id: 's1' }),
    makeTask('sub', { parent_task_id: 'root' }),
    makeTask('loose'),
  ];
  const snapshot = snapshotFields(tasks, ['project_id', 'section_id'], (task) => !task.parent_task_id);
  assert.deepEqual(snapshot, [
    { id: 'root', patch: { project_id: 'p1', section_id: 's1' } },
    { id: 'loose', patch: { project_id: null, section_id: null } },
  ]);
  assert.equal(changesAny(snapshot, { project_id: null, section_id: null }), true);
});

test('selection toggles one id and select-all flips between all and none', () => {
  assert.deepEqual([...toggleSelected(null, 'a')], ['a']);
  assert.deepEqual([...toggleSelected(new Set(['a', 'b']), 'a')], ['b']);
  assert.deepEqual([...toggleSelectAll(new Set(['a']), ['a', 'b'])], ['a', 'b']);
  assert.deepEqual([...toggleSelectAll(new Set(['a', 'b']), ['a', 'b'])], []);
  // Something selected outside the view does not count as "all".
  assert.deepEqual([...toggleSelectAll(new Set(['x']), ['a'])], ['a']);
  assert.deepEqual([...toggleSelectAll(new Set(), [])], []);
});

test('what leaves the list leaves the selection, for good', () => {
  assert.deepEqual([...keepShown(new Set(['a', 'b']), ['b', 'c'])!], ['b']);
  assert.equal(keepShown(new Set(['a']), ['b']), null);
  assert.equal(keepShown(keepShown(new Set(['a']), []), ['a', 'b']), null);
  // Nothing left the list: the same set, so nothing draws again. Selecting nothing yet stays that.
  const all = new Set(['a']), none = new Set<string>();
  assert.equal(keepShown(all, ['b', 'a']), all);
  assert.equal(keepShown(none, ['a']), none);
  assert.equal(keepShown(null, ['a']), null);
});

test('the release of the long press that started selection does not deselect the task', () => {
  const started = { id: 'a', at: 10_000 };
  assert.equal(isStartRelease(started, 'a', 10_000 + 50), true);
  assert.equal(isStartRelease(started, 'b', 10_000 + 50), false);
  assert.equal(isStartRelease(started, 'a', 10_000 + START_TAP_GUARD_MS), false);
  assert.equal(isStartRelease(null, 'a', 10_000), false);
});

test('resolveSelected drops tasks that are gone', () => {
  const byId = new Map([['a', makeTask('a')], ['c', makeTask('c')]]);
  assert.deepEqual(resolveSelected(new Set(['a', 'b', 'c']), byId).map((task) => task.id), ['a', 'c']);
});

test('a batch delete removes each tree once and hides everything under it', () => {
  const tasks = [
    makeTask('a'), makeTask('a1', { parent_task_id: 'a' }), makeTask('a11', { parent_task_id: 'a1' }),
    makeTask('b'), makeTask('b1', { parent_task_id: 'b' }),
  ];
  const plan = deletePlan([tasks[0], tasks[2], tasks[4]], familyOf(tasks));
  // a11 is under a (two levels down), so it goes with a; b1 is selected alone.
  assert.deepEqual(plan.rootIds, ['a', 'b1']);
  assert.deepEqual(new Set(plan.hiddenIds), new Set(['a', 'a1', 'a11', 'b1']));
});

test('promoting a subtask keeps its fields and takes the parent’s list, placed last', () => {
  const parent = makeTask('parent', { project_id: 'work', section_id: 'week' });
  const sub = makeTask('sub', {
    parent_task_id: 'parent', priority: 2, notes: '메모', due_at: '2026-12-02T01:00:00Z', all_day: false,
    duration_minutes: 30, recurrence_rule: 'FREQ=WEEKLY', recurrence_mode: 'completion', recurrence_local_time: '10:00:00',
  });
  const siblings = rootSiblingsIn([parent, sub, makeTask('other', { project_id: 'work', position: 5000 })], 'work');
  assert.deepEqual(siblings.map((task) => task.id), ['parent', 'other']);
  const input = promotedSubtaskInput(sub, parent, siblings);
  assert.deepEqual(input, {
    title: 'sub', notes: '메모', priority: 2, timezone: 'Asia/Seoul', position: 5000 + 1024,
    project_id: 'work', section_id: 'week',
    due_at: '2026-12-02T01:00:00Z', all_day: false,
    recurrence_rule: 'FREQ=WEEKLY', recurrence_mode: 'completion', recurrence_local_time: '10:00:00',
    duration_minutes: 30,
  });
  assert.equal('parent_task_id' in input, false);
});

test('promoting under a parent in 미분류, or whose parent is gone, lands in 미분류 without a section', () => {
  const sub = makeTask('sub', { parent_task_id: 'parent' });
  assert.deepEqual(
    { ...promotedSubtaskInput(sub, makeTask('parent'), []) },
    { title: 'sub', notes: null, priority: 4, timezone: 'Asia/Seoul', position: 1024, project_id: null, section_id: null },
  );
  assert.equal(promotedSubtaskInput(sub, undefined, []).project_id, null);
  // A section without a list cannot exist; it is dropped.
  assert.equal(promotedSubtaskInput(sub, { project_id: null, section_id: 'stray' }, []).section_id, null);
});

test('deleting completed entries hides one-off trees and dismisses repeat occurrences', () => {
  const tasks = [makeTask('done'), makeTask('done-sub', { parent_task_id: 'done' }), makeTask('repeat', { recurrence_rule: 'FREQ=DAILY' })];
  const plan = completedDeletePlan([
    { task: tasks[0], completedAt: '2026-12-01T01:00:00Z', isRecurring: false },
    { task: tasks[0], completedAt: '2026-12-01T01:00:00Z', isRecurring: false },
    { task: tasks[2], completedAt: '2026-11-30T01:00:00Z', isRecurring: true },
  ], familyOf(tasks));
  assert.deepEqual(plan.rootIds, ['done']);
  assert.deepEqual(new Set(plan.hiddenIds), new Set(['done', 'done-sub']));
  assert.deepEqual(plan.dismissKeys, ['repeat|2026-11-30T01:00:00Z']);
  assert.equal(completedEntryKey('repeat', '2026-11-30T01:00:00Z'), plan.dismissKeys[0]);
  assert.equal(completedDeleteMessage(1), '완료 기록을 삭제했어요.');
  assert.equal(completedDeleteMessage(3), '완료 기록 3개를 삭제했어요.');
});

test('an open subtask under a finished one is copied with its nearest open ancestor, not lost with the original', () => {
  const top = makeTask('top'), sub = makeTask('sub', { parent_task_id: 'top' }), low = makeTask('low', { parent_task_id: 'done2' });
  const lowest = makeTask('lowest', { parent_task_id: 'low' }), stray = makeTask('stray', { parent_task_id: 'closed' });
  const done = [makeTask('done1', { parent_task_id: 'sub' }), makeTask('done2', { parent_task_id: 'done1' }), makeTask('closed')];
  const open = [top, sub, low, lowest, stray];
  const tree = openTree(open, done)!;
  assert.deepEqual([...familyOf(tree)('sub')].sort(), ['low', 'lowest', 'sub']);
  assert.equal(tree.find(task => task.id === 'low')!.parent_task_id, 'sub');
  assert.equal(tree.find(task => task.id === 'stray')!.parent_task_id, 'closed');
  assert.equal(low.parent_task_id, 'done2');
  // Finished on another device: the open list is newer than the finished one.
  assert.equal(openTree(open, done.slice(0, 1)), null);
  // Not known yet whether the finished parent belongs to a copied task: nothing is copied or deleted.
  assert.equal(openTree(open, undefined), null);
  assert.deepEqual(openTree([top, sub], undefined), [top, sub]);
  const loop = [makeTask('a', { parent_task_id: 'x' })];
  assert.deepEqual(openTree(loop, [makeTask('x', { parent_task_id: 'y' }), makeTask('y', { parent_task_id: 'x' })]), loop);
});

test('a selected task below a finished one counts as part of the selected task above it', () => {
  const sub = makeTask('sub', { parent_task_id: 'top' }), low = makeTask('low', { parent_task_id: 'done' });
  const { roots, skippedSubtasks } = batchGroupTargets([sub, low], [makeTask('top'), sub, low], [makeTask('done', { parent_task_id: 'sub' })]);
  assert.deepEqual([roots, skippedSubtasks], [[sub], [low]]);
});

test('every copy that replaces its original names it, and takes the note of its own', async () => {
  const read = async (file: string) => (await readFile(new URL(file, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const ask = await read('../../app/assistant/ask.tsx');
  const start = ask.indexOf("action.kind === 'promote_subtask' && action.taskId) {");
  const promote = ask.slice(start, ask.indexOf("action.kind === 'reschedule_overdue'", start));
  for (const [text, copies] of [[promote, 2], [await read('SubtaskMenu.tsx'), 2], [await read('BatchBar.tsx'), 4]] as const) {
    const named = [...text.matchAll(/\bcopyOf(?:: [\w.]+)?, notesOf: ([\w.]+)[, ]/g)];
    assert.equal(named.length, copies);
    // The kind read for a copy is that of its original too.
    assert.deepEqual(named.map(match => match[1]), [...text.matchAll(/taskKind: kindOf\(([\w.]+)\), tagNames[^\n]*copyOf/g)].map(match => match[1]));
  }
  // Changed earlier in the same answer: the copies are made from the lists of now, not from those the answer began with.
  assert.doesNotMatch(promote, /liveTaskById|liveTagNamesByTaskId|overridesRef/);
});

test('a copy is silent only when its original was', async () => {
  const read = (file: string) => readFile(new URL(file, import.meta.url), 'utf8');
  const [ask, menu, bar, deletes, tasks] = await Promise.all(
    ['../../app/assistant/ask.tsx', 'SubtaskMenu.tsx', 'BatchBar.tsx', 'pendingDeletes.ts', '../../data/tasks.ts'].map(read));
  for (const [text, places] of [[ask, 1], [menu, 1], [bar, 2]] as const) {
    // Each copy gets exactly what its original has, or nothing.
    assert.equal([...text.matchAll(/const ownReminder = \w+(?:\.tasks)?\[oldId\];\s+if \(ownReminder !== undefined\) \{\s+setTaskReminder\(newId, ownReminder\);/g)].length, places);
    assert.deepEqual([...text.matchAll(/setTaskReminder\(newId, (\w+)\)/g)].map(match => match[1]).filter(value => value !== 'ownReminder' && value !== 'null'), []);
  }
  // Two alerts for one to-do are better than none, so nothing later turns one off either.
  assert.deepEqual([...deletes.matchAll(/setTaskReminder\(([^)]*)\)/g)].map(match => match[1]), ['id, null']);
  assert.doesNotMatch(tasks, /setTaskReminder/);
});
