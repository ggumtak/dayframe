import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canFollow, routineSteps, shownLinks, WAKE } from './chain.ts';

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

test('shownLinks passes over habits not shown today, so a chain is not cut by a habit of another day', () => {
  const links = {
    water: { after: WAKE }, commute: { after: 'water' }, anki: { after: 'commute' },
    offRoot: { after: WAKE }, afterOff: { after: 'offRoot' }, loopA: { after: 'loopB' }, loopB: { after: 'loopA' }, lone: {},
    dangling: { after: 'gone' },
  };
  // A rest day: commute (work days only), offRoot and loopB are not shown.
  const shown = ['water', 'anki', 'afterOff', 'loopA', 'lone', 'dangling'];
  const view = shownLinks(shown, links);
  assert.deepEqual(view, {
    water: { after: WAKE }, anki: { after: 'water' }, afterOff: { after: WAKE }, loopA: {}, lone: {}, dangling: {},
  });
  // Every shown habit of the 기상 루틴 is reached from its roots.
  const roots = shown.filter((id) => view[id].after === WAKE);
  assert.deepEqual(routineSteps(shown, roots, view).map((step) => step.id), ['water', 'anki', 'afterOff']);
  // Both habits of a loop shown: they still link to each other (routineSteps and the editor deal with loops).
  assert.deepEqual(shownLinks(['loopA', 'loopB'], links), { loopA: { after: 'loopB' }, loopB: { after: 'loopA' } });
});
