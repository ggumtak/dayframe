import assert from 'node:assert/strict';
import { test } from 'node:test';

import { nextShares, shareIds } from './shared.ts';

const text = (id: string, length: number) => ({ id, text: id.repeat(length) });
const none = new Set<string>();

test('opens with what fits together, and leaves the rest waiting', () => {
  assert.deepEqual(nextShares([], null, none), []);
  assert.deepEqual(nextShares([text('a', 2), text('b', 1)], null, none), ['a', 'b']);
  assert.deepEqual(nextShares([text('a', 15_000), text('b', 6_000), text('c', 1)], null, none), ['a']);
  // One text too long still goes: the screen cuts it and says so.
  assert.deepEqual(nextShares([text('a', 900_000), text('b', 1)], null, none), ['a']);
});

test('the open screen gets the next ones only when it has taken the last', () => {
  assert.deepEqual(nextShares([text('a', 1), text('b', 1)], ['a'], new Set(['a'])), []);
  assert.deepEqual(nextShares([text('b', 1)], ['a'], new Set(['a'])), ['b']);
  assert.deepEqual(nextShares([text('b', 1)], [], none), ['b']);
});

test('leaving the screen without taking a text does not bring it straight back, but another text opens it', () => {
  const sent = new Set(['a']);
  assert.deepEqual(nextShares([text('a', 1)], null, sent), []);
  assert.deepEqual(nextShares([text('a', 1), text('b', 1)], null, sent), ['b']);
  // The app was left and opened again.
  assert.deepEqual(nextShares([text('a', 1)], null, none), ['a']);
});

test('reads its own address back', () => {
  assert.deepEqual(shareIds(undefined), []);
  assert.deepEqual(shareIds(''), []);
  assert.deepEqual(shareIds('a,b'), ['a', 'b']);
  assert.deepEqual(shareIds(['a', 'b']), ['a', 'b']);
});
