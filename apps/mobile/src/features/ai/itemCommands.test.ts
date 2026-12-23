import assert from 'node:assert/strict';
import { test } from 'node:test';

import { builtinTemplates } from '../../../../../packages/shared/templates.ts';
import { itemOrder, orderChange, parseItemOperation } from './itemCommands.ts';

const task = (id: string, position: number, more: object = {}) =>
  ({ id, title: '일 ' + id, position, parent_task_id: null, project_id: 'p', section_id: null, ...more });
const order = itemOrder(
  [task('a', 1024), task('b', 2048), task('c', 3072), task('other', 10, { project_id: null }), task('in', 20, { section_id: 's' }),
    task('x', 5, { parent_task_id: 'a' }), task('y', 6, { parent_task_id: 'a' })],
  [{ id: 'p', name: '업무', position: 0 }, { id: 'q', name: '집', position: 0 }, { id: 'pin', name: '고정', position: 9 }],
  [{ id: 's', name: '진행', position: 1, project_id: 'p' }, { id: 't', name: '대기', position: 2, project_id: 'p' }, { id: 'u', name: '밖', position: 3, project_id: 'q' }],
  id => id === 'pin',
);
const mine = { id: 'mine', title: '짐 싸기', icon: 'check-square', items: ['여권'] };
const w = { tasks: [{ id: 'a', name: '일 a' }], subtasks: () => 2, order, templates: [mine],
  breakIdeas: [{ id: 'water', text: '물 한 잔' }], runLengths: [40] };
const parse = (kind: Parameters<typeof parseItemOperation>[0], id = '', fields: Record<string, unknown> = {}) =>
  parseItemOperation(kind, id, new Map(Object.entries(fields)), w);

/** The group as it reads after the change. */
const after = (change: ReturnType<typeof orderChange>, ids: string[]) => {
  const rows = [...order.reorder_tasks, ...order.reorder_lists, ...order.reorder_sections].filter(row => ids.includes(row.id));
  return rows.map(row => ({ id: row.id, position: change!.next.find(next => next.id === row.id)?.position ?? row.position }))
    .sort((one, two) => one.position - two.position).map(row => row.id).join('');
};

test('the named items come first and only they are written', () => {
  const change = orderChange(order, 'reorder_tasks', ['c', 'a'])!;
  assert.equal(after(change, ['a', 'b', 'c']), 'cab');
  assert.deepEqual(change.next.map(row => row.id), ['c', 'a']);
  assert.deepEqual(change.before, [{ id: 'c', position: 3072 }, { id: 'a', position: 1024 }]);
  assert.equal(after(orderChange(order, 'reorder_tasks', ['y', 'x']), ['x', 'y']), 'yx');
  assert.equal(after(orderChange(order, 'reorder_sections', ['t', 's']), ['s', 't']), 'ts');
  // Lists that never had an order of their own.
  assert.equal(after(orderChange(order, 'reorder_lists', ['q', 'p']), ['p', 'q']), 'qp');
});

test('an order across groups, with a stranger, a repeat, one item or no change is refused', () => {
  for (const ids of [['a', 'other'], ['a', 'in'], ['a', 'x'], ['a', 'gone'], ['gone', 'a'], ['a', 'a'], ['b'], ['a', 'b'], ['a', 'b', 'c']]) {
    assert.equal(parse('reorder_tasks', '', { ordered_ids: ids.join(',') }), null, ids.join());
  }
  assert.equal(parse('reorder_lists', '', { ordered_ids: 'p,pin' }), null);
  assert.equal(parse('reorder_sections', '', { ordered_ids: 's,u' }), null);
  assert.equal(parse('reorder_tasks', 'a', { ordered_ids: 'c,a' }), null);
  assert.equal(parse('reorder_tasks', '', { ordered_ids: 'c,a', title: '몰래' }), null);
});

test('the card shows the order that will be saved', () => {
  assert.equal(parse('reorder_tasks', '', { ordered_ids: 'c, a' })?.detail, '일 c → 일 a → 나머지 1개 그대로');
  assert.equal(parse('reorder_sections', '', { ordered_ids: 't,s' })?.detail, '대기 → 진행');
  assert.equal(parse('duplicate_task', 'a')?.detail, '하위 작업 2개 포함, 미완료 상태로 복제');
  assert.equal(parse('duplicate_task', 'gone'), null);
  assert.equal(parse('duplicate_task', 'a', { title: '다른 이름' }), null);
});

test('a template keeps what was asked and never replaces or half-saves one', () => {
  const made = parse('add_template', '', { title: ' 장보기 ', subtask: ['우유', ' 빵 '], priority: '2', duration_minutes: '30', add_tag: ['외출'] });
  assert.ok(made?.kind === 'add_template');
  assert.deepEqual(made.input, { title: '장보기', icon: 'check-square', items: ['우유', '빵'], notes: undefined, priority: 2, defaultDurationMinutes: 30, tags: ['외출'] });
  for (const bad of [{ title: '장보기' }, { subtask: ['우유'] }, { title: '짐 싸기', subtask: ['우유'] }, { title: '장보기', subtask: ['우유', ' '] },
    { title: '장보기', subtask: ['우유'], priority: '9' }, { title: '장보기', subtask: ['우유'], date: '2030-01-01' },
    { title: '장보기', subtask: Array(101).fill('우유') }, { title: '장보기', subtask: ['가'.repeat(501)] }]) {
    assert.equal(parse('add_template', '', bad), null, JSON.stringify(bad).slice(0, 80));
  }
  assert.equal(parse('delete_template', 'mine')?.title, '짐 싸기');
  assert.equal(parse('delete_template', builtinTemplates[0].id), null);
});

test('a break idea is added once, and only a listed one is deleted', () => {
  assert.deepEqual(parse('add_break_idea', '', { title: ' 창밖  보기 ' }), { kind: 'add_break_idea', text: '창밖 보기', title: '창밖 보기', detail: '' });
  for (const title of ['물  한 잔', ' ', '가'.repeat(121), 3]) assert.equal(parse('add_break_idea', '', { title }), null);
  assert.equal(parse('add_break_idea', 'water', { title: '스트레칭' }), null);
  assert.equal(parse('delete_break_idea', 'water')?.title, '물 한 잔');
  assert.equal(parse('delete_break_idea', 'gone'), null);
  assert.equal(parse('delete_break_idea', 'water', { title: '물' }), null);
});

test('a run length is added when it is new and removed when it is there, never 25', () => {
  assert.equal(parse('add_run_length', '', { duration_minutes: '90' })?.title, '1시간 30분');
  assert.equal(parse('remove_run_length', '', { duration_minutes: '40' })?.title, '40분');
  for (const minutes of ['25', '40', '0', '481', '1.5', '']) assert.equal(parse('add_run_length', '', { duration_minutes: minutes }), null);
  for (const minutes of ['25', '90']) assert.equal(parse('remove_run_length', '', { duration_minutes: minutes }), null);
});
