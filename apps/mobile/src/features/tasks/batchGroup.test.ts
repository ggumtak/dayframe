import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import type { Task } from '../../lib/shared.ts';
import {
  batchGroupTargets, batchTagCoverage, formatTasksAsChecklist, groupedChildInput, sharedDestination,
  sharedParentDefaults, shiftedPlusOneDay,
} from './batchGroup.ts';

function makeTask(id: string, extra: Partial<Task> = {}): Task {
  return {
    id, user_id: 'u', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z',
    project_id: null, section_id: null, parent_task_id: null, title: id, notes: null, priority: 4, position: 1024,
    due_at: null, all_day: false, timezone: 'Asia/Seoul', recurrence_rule: null, recurrence_mode: 'schedule',
    recurrence_anchor_at: null, recurrence_local_time: null, occurrence_at: null, duration_minutes: null,
    completed_at: null, ...extra,
  };
}

test('sharedParentDefaults inherits shared project, section, earliest due date as all-day, and highest priority', () => {
  const tasks = [
    makeTask('a', { project_id: 'work', section_id: 's1', priority: 3, due_at: '2026-12-08T05:00:00Z', all_day: false }),
    makeTask('b', { project_id: 'work', section_id: 's1', priority: 1, due_at: '2026-12-05T00:00:00+09:00', all_day: true }),
  ];
  assert.deepEqual(sharedParentDefaults(tasks), {
    project_id: 'work',
    section_id: 's1',
    due_at: '2026-12-04T15:00:00Z',
    all_day: true,
    priority: 1,
  });
});

test('sharedParentDefaults drops section when sections differ, drops project when projects differ, and handles undated tasks', () => {
  const sameProjectDiffSection = [
    makeTask('a', { project_id: 'work', section_id: 's1' }),
    makeTask('b', { project_id: 'work', section_id: 's2' }),
  ];
  assert.deepEqual(sharedParentDefaults(sameProjectDiffSection), {
    project_id: 'work', section_id: null, due_at: null, all_day: false, priority: 4,
  });

  const diffProjects = [
    makeTask('a', { project_id: 'work', section_id: 's1' }),
    makeTask('b', { project_id: 'home', section_id: 's1' }),
  ];
  assert.deepEqual(sharedParentDefaults(diffProjects), {
    project_id: null, section_id: null, due_at: null, all_day: false, priority: 4,
  });

  // Never emits a stray section_id when project_id is null.
  assert.deepEqual(sharedParentDefaults([makeTask('a', { project_id: null, section_id: 'stray' })]), {
    project_id: null, section_id: null, due_at: null, all_day: false, priority: 4,
  });

  assert.deepEqual(sharedParentDefaults([]), {
    project_id: null, section_id: null, due_at: null, all_day: false, priority: 4,
  });
});

test('groupedChildInput strips project/section and preserves task fields under parentId', () => {
  const task = makeTask('t1', {
    title: '초안 작성',
    notes: '핵심 요약 포함',
    project_id: 'work',
    section_id: 's1',
    priority: 2,
    due_at: '2026-12-06T01:00:00Z',
    all_day: false,
    recurrence_rule: 'FREQ=WEEKLY',
    recurrence_mode: 'completion',
    recurrence_local_time: '10:00:00',
    duration_minutes: 45,
  });

  assert.deepEqual(groupedChildInput(task, 'parent-99', 2048), {
    title: '초안 작성',
    notes: '핵심 요약 포함',
    priority: 2,
    timezone: 'Asia/Seoul',
    position: 2048,
    parent_task_id: 'parent-99',
    project_id: null,
    section_id: null,
    due_at: '2026-12-06T01:00:00Z',
    all_day: false,
    recurrence_rule: 'FREQ=WEEKLY',
    recurrence_mode: 'completion',
    recurrence_local_time: '10:00:00',
    duration_minutes: 45,
  });

  // Undated non-recurring task omits optional schedule fields cleanly.
  const bare = makeTask('bare', { project_id: 'work' });
  assert.deepEqual(groupedChildInput(bare, 'parent-99', 1024), {
    title: 'bare',
    notes: null,
    priority: 4,
    timezone: 'Asia/Seoul',
    position: 1024,
    parent_task_id: 'parent-99',
    project_id: null,
    section_id: null,
  });
});

test('batchGroupTargets skips subtasks whose ancestor is also selected and orders same-list existing parents first', () => {
  const a = makeTask('a', { project_id: 'work', position: 1024 });
  const a1 = makeTask('a1', { parent_task_id: 'a', position: 1024 });
  const a11 = makeTask('a11', { parent_task_id: 'a1', position: 1024 });
  const b = makeTask('b', { project_id: 'work', position: 2048 });
  const otherHome = makeTask('home-root', { project_id: 'home', position: 1024 });
  const otherWork = makeTask('work-root', { project_id: 'work', position: 3072 });
  const otherSub = makeTask('other-sub', { parent_task_id: 'work-root', position: 1024 });
  const allOpen = [a, a1, a11, b, otherHome, otherWork, otherSub];

  const result = batchGroupTargets([a, a11, b], allOpen);
  assert.deepEqual(result.roots.map((t) => t.id), ['a', 'b']);
  assert.deepEqual(result.skippedSubtasks.map((t) => t.id), ['a11']);
  // Same-list root task (`work-root`) precedes other-list root (`home-root`); subtasks and selected tasks are excluded.
  assert.deepEqual(result.existingParents.map((t) => t.id), ['work-root', 'home-root']);
});

test('batchGroupTargets excludes a subtask’s current parent when that parent is already the sole parent', () => {
  const p1 = makeTask('p1', { project_id: 'work' });
  const p2 = makeTask('p2', { project_id: 'work' });
  const sub = makeTask('sub', { parent_task_id: 'p1' });
  const result = batchGroupTargets([sub], [p1, p2, sub]);
  assert.deepEqual(result.roots.map((t) => t.id), ['sub']);
  assert.deepEqual(result.skippedSubtasks, []);
  assert.deepEqual(result.existingParents.map((t) => t.id), ['p2']);
});

test('formatTasksAsChecklist formats tasks, indented notes, and subtasks without duplicating selected children', () => {
  const t1 = makeTask('t1', { title: '발표 준비', notes: '슬라이드 점검\n리허설' });
  const t1SubOpen = makeTask('t1-sub1', { parent_task_id: 't1', title: '자료 수집' });
  const t1SubDone = makeTask('t1-sub2', { parent_task_id: 't1', title: '개요 작성', completed_at: '2026-12-04T00:00:00Z' });
  const t2 = makeTask('t2', { title: '메일 회신' });

  // Without child maps: selected child nests under selected parent automatically.
  assert.equal(
    formatTasksAsChecklist([t1, t1SubOpen, t2]),
    [
      '- [ ] 발표 준비',
      '  슬라이드 점검',
      '  리허설',
      '  - [ ] 자료 수집',
      '- [ ] 메일 회신',
    ].join('\n'),
  );

  // With open & completed child maps: includes both and still never duplicates t1SubOpen.
  const openMap = new Map([['t1', [t1SubOpen]]]);
  const doneMap = new Map([['t1', [t1SubDone]]]);
  assert.equal(
    formatTasksAsChecklist([t1, t1SubOpen, t2], openMap, doneMap),
    [
      '- [ ] 발표 준비',
      '  슬라이드 점검',
      '  리허설',
      '  - [ ] 자료 수집',
      '  - [x] 개요 작성',
      '- [ ] 메일 회신',
    ].join('\n'),
  );

  assert.equal(formatTasksAsChecklist([]), '');
});

test('shiftedPlusOneDay shifts dated tasks by +1 day and sets undated tasks to tomorrow', () => {
  const today = Temporal.PlainDate.from('2026-12-05');
  assert.equal(shiftedPlusOneDay(makeTask('dated', { due_at: '2026-12-08T01:00:00Z' }), today).toString(), '2026-12-09');
  assert.equal(shiftedPlusOneDay(makeTask('overdue', { due_at: '2026-12-03T00:00:00+09:00' }), today).toString(), '2026-12-04');
  assert.equal(shiftedPlusOneDay(makeTask('undated', { due_at: null }), today).toString(), '2026-12-06');
});

test('sharedDestination detects identical inbox, project, or section and returns null on mixed lists', () => {
  assert.deepEqual(sharedDestination([makeTask('a'), makeTask('b')]), { projectId: null, sectionId: null });
  assert.deepEqual(
    sharedDestination([makeTask('a', { project_id: 'p1', section_id: 's1' }), makeTask('b', { project_id: 'p1', section_id: 's1' })]),
    { projectId: 'p1', sectionId: 's1' },
  );
  assert.equal(
    sharedDestination([makeTask('a', { project_id: 'p1', section_id: 's1' }), makeTask('b', { project_id: 'p1', section_id: null })]),
    null,
  );
  assert.equal(sharedDestination([]), null);
});

test('batchTagCoverage distinguishes all, some, and none and returns missing task IDs', () => {
  const links = [
    { task_id: 'a', tag_id: 'tag1' },
    { task_id: 'b', tag_id: 'tag1' },
    { task_id: 'a', tag_id: 'tag2' },
  ];
  assert.deepEqual(batchTagCoverage(['a', 'b'], links, 'tag1'), { state: 'all', attachedCount: 2, missingIds: [] });
  assert.deepEqual(batchTagCoverage(['a', 'b'], links, 'tag2'), { state: 'some', attachedCount: 1, missingIds: ['b'] });
  assert.deepEqual(batchTagCoverage(['a', 'b'], links, 'tag3'), { state: 'none', attachedCount: 0, missingIds: ['a', 'b'] });
  assert.deepEqual(batchTagCoverage([], links, 'tag1'), { state: 'none', attachedCount: 0, missingIds: [] });
});
