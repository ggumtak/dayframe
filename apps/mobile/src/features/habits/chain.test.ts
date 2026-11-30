import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canFollow, routineSteps, WAKE } from './chain.ts';

test('wake, vocabulary and meditation form one ordered routine across time groups', () => {
  const links = { words: { after: WAKE }, meditate: { after: 'words' }, water: { after: WAKE } };
  const ids = ['meditate', 'words', 'water'];
  assert.deepEqual(routineSteps(ids, ['words', 'water'], links).map(s => [s.id, s.parent]),
    [['words', undefined], ['meditate', 'words'], ['water', undefined]]);
  assert.equal(canFollow('words', 'meditate', links), false);
  assert.equal(canFollow('words', 'words', links), false);
  assert.equal(canFollow('water', 'meditate', links), true);
  assert.equal(routineSteps(['a','b'], ['a'], { a: { after: 'b' }, b: { after: 'a' } }).length, 2);
});
