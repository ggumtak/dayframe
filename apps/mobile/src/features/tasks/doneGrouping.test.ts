import assert from 'node:assert/strict';
import test from 'node:test';

import type { Task } from '../../lib/shared/types.ts';

import { type DoneTodayLike, groupDoneToday, subtasksCompletedWithParent } from './doneGrouping.ts';

function makeDone(
  id: string,
  title: string,
  overrides: Partial<Task> = {},
  completedAt = '2026-11-30T07:34:00.000Z',
): DoneTodayLike {
  const task: Task = {
    id,
    user_id: 'u1',
    project_id: null,
    section_id: null,
    parent_task_id: null,
    title,
    notes: null,
    priority: 4,
    position: 1024,
    due_at: null,
    all_day: false,
    timezone: 'Asia/Seoul',
    recurrence_rule: null,
    recurrence_mode: 'schedule',
    recurrence_anchor_at: null,
    recurrence_local_time: null,
    occurrence_at: null,
    duration_minutes: null,
    completed_at: completedAt,
    created_at: '2026-11-30T01:00:00.000Z',
    updated_at: completedAt,
    ...overrides,
  };
  return {
    completion: { task, completed_at: completedAt, occurrence_due_at: null },
    undoable: true,
  };
}

test('groupDoneToday collapses completed subtasks under their completed parent into one row', () => {
  const items = [
    makeDone('sub-2', '호빵 2인분', { parent_task_id: 'p1', position: 2048 }),
    makeDone('sub-1', '배추김치 2인분', { parent_task_id: 'p1', position: 1024 }),
    makeDone('p1', '밥 싸주기', { position: 1024 }),
    makeDone('solo', '명상하기', { position: 2048 }, '2026-11-30T06:00:00.000Z'),
  ];

  const grouped = groupDoneToday(items);
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].item.completion.task.id, 'p1');
  assert.deepEqual(grouped[0].subtasks.map((s) => s.completion.task.id), ['sub-1', 'sub-2']);
  assert.equal(grouped[1].item.completion.task.id, 'solo');
  assert.equal(grouped[1].subtasks.length, 0);
});

test('groupDoneToday keeps standalone completed subtasks when parent is still open', () => {
  const items = [
    makeDone('sub-open-parent', '장보기', { parent_task_id: 'still-open' }),
  ];

  const grouped = groupDoneToday(items);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].item.completion.task.id, 'sub-open-parent');
});

test('subtasksCompletedWithParent selects only subtasks finished alongside the parent', () => {
  const parent = makeDone('p1', '밥 싸주기', {}, '2026-11-30T07:34:00.000Z');
  const withParent = makeDone('s1', '호빵 2인분', { parent_task_id: 'p1' }, '2026-11-30T07:34:01.000Z');
  const muchEarlier = makeDone('s2', '배추김치', { parent_task_id: 'p1' }, '2026-11-30T05:00:00.000Z');
  const [group] = groupDoneToday([withParent, parent, muchEarlier]);

  const together = subtasksCompletedWithParent(group);
  assert.deepEqual(together.map((s) => s.completion.task.id), ['s1']);
});
