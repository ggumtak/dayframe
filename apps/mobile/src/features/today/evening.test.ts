import assert from 'node:assert/strict';
import { test } from 'node:test';

import { eveningFrom, eveningLast, eveningTasks } from './evening.ts';

const task = (id: string) => ({ kind: 'task' as const, key: id, task: { id } });
const habit = (id: string) => ({ kind: 'habit' as const, key: 'habit:' + id, habit: { id } });
const keys = (rows: { key: string }[]) => rows.map((row) => row.key);
const none = new Map<string, string>();

test('a follower of an evening task belongs to the evening, its parent does not', () => {
  const rows = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  const links = { c: { kind: 'task' as const, id: 'b' }, b: { kind: 'task' as const, id: 'a' } };
  assert.deepEqual(eveningTasks(rows, links, ({ id }) => id === 'b'), ['b', 'c']);
  assert.deepEqual(eveningTasks(rows, links, () => false), []);
});

test('a follower of an evening habit belongs to the evening whatever its own time', () => {
  const rows = ['a', 'b', 'c'].map((id) => ({ id }));
  const links = { a: { kind: 'habit' as const, id: 'h' }, b: { kind: 'task' as const, id: 'a' }, c: { kind: 'habit' as const, id: 'm' } };
  const late = eveningTasks(rows, links, () => false, (id) => id === 'h');
  assert.deepEqual(late, ['a', 'b']);
  // So the habit, once moved to the end, still stands before what waits for it.
  assert.deepEqual(keys(eveningLast([habit('h'), task('a'), task('b'), task('c')], new Set(late), new Map([['h', 'evening']]))),
    ['c', 'habit:h', 'a', 'b']);
});

test('links that point at each other or at a hidden task end', () => {
  const rows = ['a', 'b', 'c'].map((id) => ({ id }));
  const links = { a: { kind: 'task' as const, id: 'b' }, b: { kind: 'task' as const, id: 'a' }, c: { kind: 'task' as const, id: 'gone' } };
  assert.deepEqual(eveningTasks(rows, links, ({ id }) => id === 'c'), ['c']);
});

test('evening tasks and habits go last and nothing else moves', () => {
  const groups = new Map([['h', 'evening'], ['m', 'morning']]);
  const rows = [task('late'), task('a'), habit('h'), habit('m'), task('b')];
  assert.deepEqual(keys(eveningLast(rows, new Set(['late']), groups)), ['a', 'habit:m', 'b', 'late', 'habit:h']);
  const plain = [task('a'), task('b')];
  assert.equal(eveningLast(plain, new Set(), none), plain);
});

test('the heading stands above the first row of the evening', () => {
  assert.equal(eveningFrom([task('a'), task('x'), task('y')], new Set(['x', 'y']), none), 'x');
  assert.equal(eveningFrom([task('a')], new Set(), none), null);
  assert.equal(eveningFrom([], new Set(), none), null);
  assert.equal(eveningFrom([task('x')], new Set(['x']), none), 'x');
});

test('no heading while evening rows stand among the others, except the one moved to the top on purpose', () => {
  const rows = [task('x'), task('a'), task('y')];
  assert.equal(eveningFrom(rows, new Set(['x', 'y']), none), null);
  assert.equal(eveningFrom(rows, new Set(['x', 'y']), none, 'x'), 'y');
  // Only evening rows are left: all of them are the evening.
  assert.equal(eveningFrom([task('x'), task('y')], new Set(['x', 'y']), none, 'x'), 'x');
});
