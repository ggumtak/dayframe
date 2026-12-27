import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ExerciseGroups } from '../../../../../packages/shared/workoutProgram.ts';
import { nextUnweighted, unweighted } from './bodyweight.ts';
import { type Draft, type Entry, openDraft } from './model.ts';
import { finish, history, liveOf, routines, saveEntry, saveLive } from './state.ts';

const plan: Entry = { name: '밤 산책', id: 'night', start: 0, end: 0, blocks: [
  [['노을 묶기', [['', '8', 45, false], ['', '8', 45, false], ['', '8', 45, false]]]],
  [['은별 모으기', [['', '12', 60, false], ['', '12', 60, false]]]],
] };
const log = (id: string, at: number, first: string, second: string): Entry => ({ id: id + '/routine/night', name: plan.name, start: at, end: at + 10,
  blocks: [[['노을 묶기', [[first, '8', 45, true], [first, '8', 45, true]]]], [['은별 모으기', [[second, '12', 60, true], [second, '12', 60, true]]]]] });
const all = (d: Draft) => { for (const s of d.blocks.flat().flatMap(ex => ex.sets)) s.done = true; return d; };
const names = (d: Draft, meta: ExerciseGroups[] = [], confirmed?: Set<string>) =>
  unweighted(d.blocks, meta, confirmed).map(row => [row.name, row.missing, row.first.index]);

test('asks about finished sets without a weight, and an empty routine target is no answer', () => {
  const d = openDraft(plan, true, [], 100);
  assert.deepEqual(names(d), []);
  d.blocks[0][0].sets[1].done = true;
  const before = structuredClone(d);
  assert.deepEqual(names(d), [['노을 묶기', 1, 1]]);
  assert.deepEqual(names(all(d)), [['노을 묶기', 3, 0], ['은별 모으기', 2, 0]]);
  assert.deepEqual(before.blocks[0][0].sets[1].kg, '');
});

test('is silent for an exercise that was body weight last time, and asks when a weight was dropped', () => {
  const d = all(openDraft(plan, true, [log('a', 10, '', '15')], 100));
  // The routine starts from its own blanks, or from last time. The question is about what is blank now.
  for (const s of d.blocks.flat().flatMap(ex => ex.sets)) s.kg = '';
  // The third set was not done last time and goes by the ones before it.
  assert.equal(d.blocks[0][0].sets[2].last, null);
  assert.deepEqual(names(d), [['은별 모으기', 2, 0]]);
  d.blocks[1][0].sets[0].kg = '0';
  assert.deepEqual(names(d), [['은별 모으기', 1, 1]]);
});

test('never asks about a warm-up or a set measured in seconds', () => {
  const d = all(openDraft(plan, true, [], 100));
  const [a, b] = d.blocks.flat();
  const meta: ExerciseGroups[] = [
    { id: a.id, groups: [{ id: 'w', kind: 'warmup', sets: 1, reps: 8, targetRpe: null }, { id: 'x', kind: 'work', sets: 2, reps: 8, targetRpe: null }],
      sets: a.sets.map((s, i) => ({ id: s.id, groupId: i ? 'x' : 'w', actualRpe: null })) },
    { id: b.id, groups: [{ id: 't', kind: 'work', sets: 2, reps: { seconds: 30 }, targetRpe: null }],
      sets: b.sets.map(s => ({ id: s.id, groupId: 't', actualRpe: null })) },
  ] as ExerciseGroups[];
  assert.deepEqual(names(d, meta), [['노을 묶기', 2, 1]]);
});

test('one answer covers every listed set, and a set finished later is asked about on its own', () => {
  const d = openDraft(plan, true, [], 100);
  d.blocks[0][0].sets[0].done = d.blocks[1][0].sets[0].done = true;
  const confirmed = new Set(unweighted(d.blocks, []).flatMap(row => row.ids));
  assert.equal(confirmed.size, 2);
  assert.deepEqual(names(d, [], confirmed), []);
  d.blocks[0][0].sets[1].done = true;
  assert.deepEqual(names(d, [], confirmed), [['노을 묶기', 1, 1]]);
});

test('다음 goes through the blank finished sets of one exercise only', () => {
  const d = all(openDraft(plan, true, [], 100));
  const [a, b] = d.blocks.flat();
  a.sets[1].kg = '20';
  assert.equal(nextUnweighted(d.blocks, [], a.sets[0].id), a.sets[2].id);
  assert.equal(nextUnweighted(d.blocks, [], a.sets[2].id), undefined);
  assert.equal(nextUnweighted(d.blocks, [], b.sets[0].id, new Set([b.sets[1].id])), undefined);
  assert.equal(nextUnweighted(d.blocks, [], 'gone'), undefined);
});

test('an unanswered question changes nothing that is saved, in every way to finish', () => {
  for (const update of [false, true]) for (const end of [150, 300]) {
    const past = log('a', 10, '15', '15');
    const d = openDraft(plan, true, [past], 100);
    for (const s of d.blocks.flat().flatMap(ex => ex.sets)) Object.assign(s, { kg: '', done: true });
    let book = saveLive(saveEntry(saveEntry(new Map(), plan), past), d, undefined);
    // The app is killed over the sheet: the workout is still there, and so is the question.
    const resumed = liveOf(new Map(JSON.parse(JSON.stringify([...book]))))!;
    assert.equal(unweighted(resumed.blocks, []).length, 2);
    book = finish(book, resumed, update, end);
    assert.equal(liveOf(book), null);
    const [saved, earlier] = history(book);
    assert.equal(saved.end, end);
    assert.deepEqual(saved.blocks[0][0][1], [['', '8', 45, true], ['', '8', 45, true], ['', '8', 45, true]]);
    assert.deepEqual(earlier, past);
    assert.equal(routines(book).length, 1);
    // What was saved as 맨몸 is not asked about next time.
    assert.deepEqual(names(all(openDraft(plan, true, history(book), 400))), []);
  }
});
