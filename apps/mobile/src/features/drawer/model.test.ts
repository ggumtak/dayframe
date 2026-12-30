import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Project, Tag, Task } from '../../lib/shared';
import type { SavedFilter } from '../tasks/savedFiltersLogic.ts';

import { activeDrawerKey, drawerSections, formatTagQuery, listCounts, openRoots, orderProjects } from './model.ts';

const zone = 'Asia/Seoul';

let next = 0;
function task(patch: Partial<Task> = {}): Task {
  next += 1;
  return {
    id: 't' + next, user_id: 'u', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z',
    project_id: null, section_id: null, parent_task_id: null, title: 'task ' + next, notes: null, priority: 4,
    position: next * 1024, due_at: null, all_day: false, timezone: zone, recurrence_rule: null, recurrence_mode: 'schedule',
    recurrence_anchor_at: null, recurrence_local_time: null, occurrence_at: null, duration_minutes: null, completed_at: null,
    ...patch,
  } as Task;
}
const project = (id: string, name: string, position: number) => ({ id, name, position, user_id: 'u', created_at: '', updated_at: '' }) as unknown as Project;
const tag = (id: string, name: string) => ({ id, name, user_id: 'u', created_at: '', updated_at: '' }) as unknown as Tag;
const filter = (id: string, name: string, icon = '') => ({
  id, name, icon, query: '', quickFilters: [], includeCompleted: false, pinned: false,
}) as SavedFilter;

test('lists follow 목록: pinned first, then position, then name', () => {
  const projects = [project('b', '개인', 2048), project('a', '업무', 1024), project('c', '건강', 2048), project('d', '독서', 4096)];
  const ordered = orderProjects(projects, { d: { pinned: true } }).map((item) => item.id);
  assert.deepEqual(ordered, ['d', 'a', 'b', 'c']);
});

test('a subtask counts as a root only once its parent is no longer open', () => {
  const parent = task();
  const child = task({ parent_task_id: parent.id });
  const orphan = task({ parent_task_id: 'gone' });
  assert.deepEqual(openRoots([parent, child, orphan]).map((item) => item.id), [parent.id, orphan.id]);
});

test('counts come from the same open roots the 목록 chips count', () => {
  const work = project('w', '업무', 1024);
  const parent = task({ project_id: 'w' });
  const tasks = [parent, task({ project_id: 'w', parent_task_id: parent.id }), task({ project_id: 'w' }), task(), task()];
  const counts = listCounts(openRoots(tasks));
  assert.equal(counts.get('w'), 2);
  assert.equal(counts.get(null), 2);

  const sections = drawerSections({
    tasks, projects: [work], projectMeta: { w: { color: 'sage', icon: 'briefcase' } }, tags: [], savedFilters: [],
  });
  assert.deepEqual(sections.lists.slice(0, 2).map((item) => [item.label, item.count]), [['전체', 4], ['미분류', 2]]);
  assert.deepEqual(sections.lists.slice(2), [{
    key: 'list:w', label: '업무', icon: 'briefcase', color: 'sage', count: 2, target: { kind: 'scope', scope: 'w' },
  }]);
});

test('a screen in the tab bar has no row, and one whose tab is hidden has', () => {
  const rows = (hiddenTabs?: string[]) => drawerSections({ tasks: [], projects: [], projectMeta: {}, tags: [], savedFilters: [], hiddenTabs })
    .more.map((item) => item.label);
  assert.deepEqual(rows(), ['우선순위표', '완료한 일']);
  assert.deepEqual(rows(['inbox']), ['우선순위표', '완료한 일']);
  assert.deepEqual(rows(['upcoming']), ['앞으로 7일', '우선순위표', '완료한 일']);
});

test('tags are sorted by name and open a tag search; saved filters open their 목록 view', () => {
  const sections = drawerSections({
    tasks: [], projects: [], projectMeta: {}, tags: [tag('2', '집중'), tag('1', '건강')],
    savedFilters: [filter('f1', '이번 주 중요', 'star'), filter('f2', '미룬 일')],
  });
  assert.deepEqual(sections.tags.map((item) => [item.label, item.target]), [
    ['건강', { kind: 'tag', name: '건강' }],
    ['집중', { kind: 'tag', name: '집중' }],
  ]);
  assert.deepEqual(sections.filters.map((item) => [item.icon, item.target]), [
    ['star', { kind: 'scope', scope: 'view:f1' }],
    ['filter', { kind: 'scope', scope: 'view:f2' }],
  ]);
});

test('the row for the screen in front is marked', () => {
  assert.equal(activeDrawerKey('index', null, 'list'), null);
  assert.equal(activeDrawerKey('index', null, 'matrix'), 'matrix');
  assert.equal(activeDrawerKey('upcoming', 'w', null), 'upcoming');
  assert.equal(activeDrawerKey('completed', 'w', null), 'completed');
  assert.equal(activeDrawerKey('inbox', null, null), 'inbox');
  assert.equal(activeDrawerKey('inbox', 'all', null), 'all');
  assert.equal(activeDrawerKey('inbox', 'w', null), 'list:w');
  assert.equal(activeDrawerKey('inbox', 'view:f1', null), 'filter:f1');
  assert.equal(activeDrawerKey('habits', 'w', null), null);
  assert.equal(activeDrawerKey(undefined, null, null), null);

  // Deleted project or saved filter scope falls back to 미분류, matching 목록's effectiveScope.
  const known = { projectIds: new Set(['w']), filterIds: new Set(['f1']) };
  assert.equal(activeDrawerKey('inbox', 'w', null, known), 'list:w');
  assert.equal(activeDrawerKey('inbox', 'deleted-list', null, known), 'inbox');
  assert.equal(activeDrawerKey('inbox', 'view:f1', null, known), 'filter:f1');
  assert.equal(activeDrawerKey('inbox', 'view:deleted-filter', null, known), 'inbox');
  // While projects are still loading (projectIds omitted), keep the stored list key without flickering.
  assert.equal(activeDrawerKey('inbox', 'w', null, { filterIds: new Set() }), 'list:w');
});

test('formatTagQuery quotes tag names with spaces or punctuation so search parses them as one tag token', () => {
  assert.equal(formatTagQuery('건강'), '@건강');
  assert.equal(formatTagQuery('work-1'), '@work-1');
  assert.equal(formatTagQuery('deep work'), '@"deep work"');
  assert.equal(formatTagQuery('Q1/목표'), '@"Q1/목표"');
  assert.equal(formatTagQuery('할 일 (중요)'), '@"할 일 (중요)"');
  assert.equal(formatTagQuery('a,b'), '@"a,b"');
  assert.equal(formatTagQuery('  '), '');
});
