import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type Entry, exerciseInfo, exerciseLabel, mark, openDraft } from './model.ts';
import { finishIssues } from './review.ts';
import { finish, history, liveOf, routines, saveEntry, saveLive } from './state.ts';

const plan: Entry = { name: '밤 산책', id: 'night', start: 0, end: 0, blocks: [
  [[exerciseLabel('노을 묶기', '점선부터'), [['', '0', 45, false], ['8', '6', 45, false], ['10', '', 60, false]]],
    ['은별 모으기', [['', '', 60, false], ['12', '9', 70, false]]]],
  [['은별 모으기', [['0', '0', 0, false]]]],
] };

test('review counts checked omissions separately, honors zero and bodyweight, and follows the first superset round', () => {
  const d = openDraft(plan, true, [], 100);
  const [[a, b], [c]] = d.blocks;
  a.sets[0].done = a.sets[2].done = b.sets[0].done = true;
  const copy = structuredClone(d);
  assert.deepEqual(finishIssues(d.blocks), [
    { name: b.name, exerciseId: b.id, missing: 1, unfinished: 1, first: { id: b.sets[0].id, index: 0, done: true } },
    { name: a.name, exerciseId: a.id, missing: 1, unfinished: 1, first: { id: a.sets[1].id, index: 1, done: false } },
    { name: c.name, exerciseId: c.id, missing: 0, unfinished: 1, first: { id: c.sets[0].id, index: 0, done: false } },
  ]);
  assert.deepEqual(d, copy);
  for (const ex of d.blocks.flat()) for (const row of ex.sets) {
    row.done = true;
    row.reps ||= '0';
  }
  assert.deepEqual(finishIssues(d.blocks), []);
  assert.deepEqual(finishIssues([]), []);
});

test('save as-is preserves unchecked inputs, blank checked reps and memos locally without updating the routine', () => {
  const initial = openDraft(plan, true, [], 100);
  const d = mark(initial, initial.blocks[0][1].sets[0].id, 200);
  d.blocks[0][1].memo = '은빛부터 모았다.';
  const book = saveLive(saveEntry(new Map(), plan), d, undefined);
  const resumed = liveOf(book)!;
  assert.equal(finishIssues(resumed.blocks).length, 3);
  const saved = finish(book, resumed, false, 300);
  assert.deepEqual(routines(saved), [plan]);
  assert.equal(liveOf(saved), null);
  const [log] = history(saved);
  assert.equal(exerciseInfo(log.blocks[0][1][0]).memo, d.blocks[0][1].memo);
  assert.deepEqual(log.blocks[0][1][1], [['', '', 60, true], ['12', '9', 70, false]]);
  assert.deepEqual(finishIssues(openDraft(log, false, []).blocks).map(i => [i.name, i.missing, i.unfinished]),
    finishIssues(d.blocks).map(i => [i.name, i.missing, i.unfinished]));
});
