import assert from 'node:assert/strict';
import { test } from 'node:test';

import { afterParents, canFollowTask, chainStatuses, followersOf, taskDescendantIds, type TaskLinks } from './taskChain.ts';

const links: TaskLinks = {
  japanese: { kind: 'habit', id: 'meditate' },
  review: { kind: 'task', id: 'japanese' },
  walk: { kind: 'task', id: 'gone' },
};

test('a linked task waits while what it follows is open and is ready once that is done', () => {
  const open = new Set(['meditate', 'japanese']);
  const statuses = chainStatuses(['japanese', 'review', 'walk', 'free'], links, (link) => open.has(link.id));
  assert.deepEqual([...statuses], [['japanese', 'waiting'], ['review', 'waiting'], ['walk', 'ready']]);
  open.delete('meditate');
  assert.equal(chainStatuses(['japanese'], links, (link) => open.has(link.id)).get('japanese'), 'ready');
});

test('a task cannot follow one that already waits on it', () => {
  assert.equal(canFollowTask('japanese', 'review', links), false);
  assert.equal(canFollowTask('japanese', 'japanese', links), false);
  assert.equal(canFollowTask('free', 'review', links), true);
});

test('a follower sits right after its task, and a list without followers is returned untouched', () => {
  const rows = ['review', 'free', 'japanese', 'walk'].map((id) => ({ id }));
  assert.deepEqual(afterParents(rows, links).map((row) => row.id), ['free', 'japanese', 'review', 'walk']);
  const plain = [{ id: 'free' }, { id: 'walk' }];
  assert.equal(afterParents(plain, links), plain);
  // A loop written by two devices at once must not swallow rows.
  const loop: TaskLinks = { a: { kind: 'task', id: 'b' }, b: { kind: 'task', id: 'a' } };
  assert.deepEqual(afterParents([{ id: 'a' }, { id: 'b' }], loop).map((row) => row.id).sort(), ['a', 'b']);
});

test('followers are found for a task or a habit', () => {
  assert.deepEqual(followersOf('meditate', ['review', 'japanese'], links), ['japanese']);
  assert.deepEqual(followersOf('japanese', ['review', 'japanese'], links), ['review']);
});

test('taskDescendantIds collects nested task followers depth-first and ignores loops', () => {
  const chain: TaskLinks = {
    b: { kind: 'task', id: 'a' },
    c: { kind: 'task', id: 'b' },
    d: { kind: 'task', id: 'a' },
    h: { kind: 'habit', id: 'a' },
  };
  assert.deepEqual(taskDescendantIds('a', chain), ['b', 'c', 'd']);
  const loop: TaskLinks = { a: { kind: 'task', id: 'b' }, b: { kind: 'task', id: 'a' }, c: { kind: 'task', id: 'b' } };
  assert.deepEqual(taskDescendantIds('a', loop), ['b', 'c']);
});
