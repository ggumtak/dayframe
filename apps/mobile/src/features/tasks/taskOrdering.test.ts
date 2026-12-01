import assert from 'node:assert/strict';
import { test } from 'node:test';

import { positionsFor } from './taskOrdering.ts';

const at = (id: string, position: number) => ({ id, position });

/** Applies the patch and returns ids in position order. */
function apply(list: { id: string; position: number }[], patch: { id: string; position: number }[]) {
  const next = new Map(list.map((task) => [task.id, task.position]));
  for (const item of patch) next.set(item.id, item.position);
  return [...next.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id);
}

test('a move between two spaced neighbours touches only the moved task', () => {
  const list = [at('a', 1024), at('b', 2048), at('c', 3072)];
  const ordered = [list[0], list[2], list[1]];
  const patch = positionsFor(ordered, list[2]);
  assert.deepEqual(patch, [{ id: 'c', position: 1536 }]);
  assert.deepEqual(apply(list, patch), ['a', 'c', 'b']);
});

test('moving to either end extends past the neighbour', () => {
  const list = [at('a', 1024), at('b', 2048), at('c', 3072)];
  assert.deepEqual(positionsFor([list[2], list[0], list[1]], list[2]), [{ id: 'c', position: 0 }]);
  assert.deepEqual(positionsFor([list[1], list[2], list[0]], list[0]), [{ id: 'a', position: 4096 }]);
});

test('neighbours with no room between them renumber the whole list', () => {
  const list = [at('a', 1), at('b', 2), at('c', 3)];
  const ordered = [list[0], list[2], list[1]];
  const patch = positionsFor(ordered, list[2]);
  assert.deepEqual(apply(list, patch), ['a', 'c', 'b']);
  assert.ok(patch.length > 1);
});

test('duplicate positions among the others renumber too', () => {
  const list = [at('a', 0), at('b', 0), at('c', 0)];
  const patch = positionsFor([list[2], list[0], list[1]], list[2]);
  assert.deepEqual(apply(list, patch), ['c', 'a', 'b']);
});

test('a single task needs no change', () => {
  assert.deepEqual(positionsFor([at('a', 1024)], { id: 'a' }), []);
});
