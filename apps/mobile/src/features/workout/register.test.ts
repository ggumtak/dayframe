import assert from 'node:assert/strict';
import { test } from 'node:test';

import { acceptPreferences, joinPreference, preferencePatch, splitPreference } from '../settings/preferenceFields.ts';
import { addedSet } from './carry.ts';
import { changeBlocks, clocks, current, type Entry, lift, mark, openDraft } from './model.ts';
import { previousSet } from './previous.ts';
import { firstRest, knownPlans, newExercise, parseRest, planOf, readNewExercise, restOf } from './register.ts';

type Sets = Entry['blocks'][number][number][1];
const sets = (n: number, rest: number, done = false, kg = ''): Sets => Array.from({ length: n }, () => [kg, kg && '8', rest, done]);
const entry = (id: string, name: string, rows: Sets, start = 0): Entry => ({ id, name: id, start, end: start && start + 1, blocks: [[[name, rows]]] });

test('a missing or damaged default rest is 90 seconds, and only whole seconds of up to a day are read', () => {
  assert.equal(parseRest('120'), 120);
  assert.equal(parseRest('0'), 0);
  for (const bad of [null, '', 'abc', '-5', '1.5', '99999', '{"rest":120}', '1e3', ' 90']) assert.equal(parseRest(bad), firstRest, String(bad));
});

test('the default rest syncs as one account field, which an older app leaves alone', () => {
  const key = 'dayframe-workout-rest', fresh = { values: {}, pending: {}, revisions: {}, migrating: false };
  const values = splitPreference(key, '120');
  assert.deepEqual(values, { df1_workout_rest: '120' });
  const cloud = preferencePatch({ ...fresh, values, pending: values }, {}, 'aaaaaaaa');
  assert.equal(joinPreference(key, acceptPreferences(fresh, cloud, {}).values), '120');
  assert.deepEqual(preferencePatch(fresh, cloud, 'bbbbbbbb'), {});
});

test('a new exercise starts with three sets and the default rest', () => {
  assert.deepEqual(planOf({ name: 'Row' }, new Map(), 75), { sets: 3, rest: 75 });
  assert.deepEqual(planOf({ name: 'Row', sets: 5, rest: '0' }, new Map(), 75), { sets: 5, rest: 0 });
  assert.deepEqual(planOf({ name: 'Row', rest: '' }, new Map(), 75), { sets: 3, rest: 75 });
});

test('a known one brings the sets and rest it was last done with, else the ones it is planned with', () => {
  const logs = [entry('skipped', 'Row', sets(7, 10), 30), entry('new', 'Row\n비고\u2063 · slow', sets(4, 120, true), 20), entry('old', 'Row', sets(2, 60, true), 10)];
  const { known, names } = knownPlans(logs, [entry('a', 'Row', sets(5, 45)), entry('b', 'Calf raise', sets(6, 40))]);
  const plan = (name: string) => planOf({ name }, known, 90);
  const last = logs[1].blocks[0][0][1];
  assert.deepEqual(plan('row'), { sets: 4, rest: 120, last });
  assert.deepEqual(plan('calfraise'), { sets: 6, rest: 40 });
  assert.deepEqual(planOf({ name: 'Row', sets: 1 }, known, 90), { sets: 1, rest: 120, last });
  assert.deepEqual([...names], ['Row', 'Calf raise']);
});

test('several sets get the same numbers as one set and 세트 추가 did', () => {
  const last: Sets = [['20', '8', 60, true], ['25', '6', 60, true], ['30', '5', 60, false]];
  for (const history of [undefined, last]) {
    const { exercise, following } = newExercise(' Row ', { sets: 4, rest: 75, last: history });
    let expected = [lift({ kg: '', reps: '', seconds: 75 }, previousSet(history, 0))];
    let auto = addedSet(undefined, expected[0]);
    for (let i = 1; i < 4; i++) {
      const set = lift(expected[i - 1], previousSet(history, i));
      expected = [...expected, set];
      auto = addedSet(auto, set);
    }
    assert.equal(exercise.name, 'Row');
    assert.deepEqual(exercise.sets.map(s => ({ ...s, id: '' })), expected.map(s => ({ ...s, id: '' })));
    assert.deepEqual([...following.values()], [...auto.values()]);
    assert.equal(new Set(exercise.sets.map(s => s.id)).size, 4);
    assert.ok(exercise.sets.every(s => !s.done));
  }
});

test('adding while resting leaves the rest, its end and the set being done alone', () => {
  const started = openDraft(entry('a', 'Row', sets(3, 90)), true, [], 1000);
  const resting = mark(started, started.blocks[0][0].sets[0].id, 2000);
  const { exercise } = newExercise('Curl', { sets: 3, rest: 300 });
  const next = changeBlocks(resting, [...resting.blocks, [exercise]]);
  assert.deepEqual(next.rest, resting.rest);
  assert.deepEqual(clocks(next, 5000), clocks(resting, 5000));
  assert.equal(current(next)!.set, current(resting)!.set);
  assert.deepEqual(next.undo, resting.undo);
});

test('a half-typed exercise is read back, and damaged numbers fall back instead of hiding the name', () => {
  assert.deepEqual(readNewExercise({ name: 'Ro', sets: 5, rest: '75' }), { name: 'Ro', sets: 5, rest: '75' });
  for (const bad of [undefined, null, 'Ro', {}, { name: 3 }, { name: '  ', sets: 0 }]) assert.equal(readNewExercise(bad), undefined);
  for (const edit of [{ name: '', sets: 4 }, { name: '', rest: '0' }]) assert.deepEqual(readNewExercise(edit), edit);
  assert.deepEqual(readNewExercise({ name: 'Ro', sets: 0, rest: '-1', more: 1 }), { name: 'Ro' });
  assert.deepEqual(readNewExercise({ name: 'Ro', sets: 2.5, rest: 90 }), { name: 'Ro' });
});

test('a skipped first set does not supply the rest, including when the first work rest is zero', () => {
  const row = entry('row', 'Row', [['', '', 30, false], ['20', '8', 0, true], ['25', '6', 120, true]], 10);
  assert.equal(knownPlans([row], []).known.get('row')?.rest, 0);
});

test('rest reads as one number, or a range when the sets differ', () => {
  assert.equal(restOf([{ seconds: 90 }, { seconds: 90 }]), '90초');
  assert.equal(restOf([{ seconds: 90 }, { seconds: 60 }]), '60–90초');
});
