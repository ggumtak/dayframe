import assert from 'node:assert/strict';
import { test } from 'node:test';

import { addedSet, applyRestToAll, carry, type Following, initialFollowing, reuseValues, type SetEdit } from './carry.ts';
import { archive, lift, openDraft, replaceExercise, type Lift } from './model.ts';
import { liveKey, liveOf, readWorkout, routinesKey, saveLive, workoutPages } from './state.ts';

const blank = (): Lift => lift();
const edit = (row: { sets: Lift[]; following?: Following }, index: number, change: SetEdit) =>
  carry(row.sets, row.following, row.sets[index].id, change);
const kg = (value: string): SetEdit => ({ field: 'kg', value });
const reps = (value: string): SetEdit => ({ field: 'reps', value });
const seconds = (value: number): SetEdit => ({ field: 'seconds', value });
const values = ({ sets }: { sets: Lift[] }) => sets.map(s => [s.kg, s.reps]);

test('successive keystrokes carry independently and a manual override only protects its own field', () => {
  const sets = Array.from({ length: 4 }, blank);
  let row = edit({ sets }, 0, kg('2'));
  assert.deepEqual(values(row), Array(4).fill(['2', '']));
  row = edit(row, 0, kg('20'));
  row = edit(row, 0, reps('1'));
  row = edit(row, 0, reps('10'));
  assert.deepEqual(values(row), Array(4).fill(['20', '10']));
  assert.deepEqual(values({ sets }), Array(4).fill(['', '']));
  const before = row;
  row = edit(row, 2, reps('8'));
  assert.equal(row.sets[0], before.sets[0]);
  assert.equal(row.sets[1], before.sets[1]);
  assert.equal(before.following?.get(sets[2].id)?.reps, true);
  const manual = row.sets[2];
  row = edit(row, 0, reps('12'));
  assert.equal(row.sets[2], manual);
  row = edit(row, 0, kg('22.5'));
  assert.deepEqual(values(row), [['22.5', '12'], ['22.5', '12'], ['22.5', '8'], ['22.5', '12']]);
});

test('clearing and a lone decimal leave followers intact, retyping the same value claims a field', () => {
  const start = edit({ sets: [blank(), blank(), blank()] }, 0, kg('20'));
  const claimed = edit(start, 1, kg('20'));
  const cleared = edit(claimed, 0, kg(''));
  assert.deepEqual(values(cleared), [['', ''], ['20', ''], ['20', '']]);
  assert.equal(cleared.sets[2], start.sets[2]);
  assert.equal(cleared.following, claimed.following);
  const point = edit(cleared, 0, kg('.'));
  assert.equal(point.sets[2], start.sets[2]);
  assert.deepEqual(values(edit(point, 0, kg('.5'))), [['.5', ''], ['20', ''], ['.5', '']]);
});

test('never changes earlier, completed or prefilled sets, even across a reorder', () => {
  const sets = [blank(), blank(), { ...blank(), done: true }, { ...blank(), kg: '0' }, blank()];
  const row = edit({ sets }, 1, kg('2'));
  for (const i of [0, 2, 3]) assert.equal(row.sets[i], sets[i]);
  assert.equal(edit(row, 2, kg('5')).sets, row.sets);
  const [a, b, c, d, e] = row.sets;
  const completed = { ...e, done: true };
  const next = edit({ ...row, sets: [a, b, completed, d, c] }, 0, kg('20'));
  assert.equal(next.sets[2], completed);
  assert.deepEqual(values(edit({ ...row, sets: [a, e, c, d, b] }, 0, kg('8'))),
    [['8', ''], ['8', ''], ['', ''], ['0', ''], ['2', '']]);
});

test('added copies follow, previous workout values and explicit rest timers (including zero) are protected', () => {
  const first = { ...blank(), kg: '20', reps: '10' };
  const copy = lift(first), prior = lift(first, ['30', '8', 45, true]);
  const saved = { ...blank(), seconds: 0 };
  const done = { ...blank(), done: true };
  const following = addedSet(addedSet(undefined, copy), prior);
  let row = edit({ sets: [first, copy, prior, saved, done], following }, 0, seconds(60));
  assert.deepEqual(row.sets.map(s => s.seconds), [60, 60, 60, 0, 90]);
  row = edit(row, 1, seconds(0));
  row = edit(row, 0, seconds(75));
  assert.deepEqual(row.sets.map(s => s.seconds), [75, 0, 75, 0, 90]);
  row = applyRestToAll(row.sets, row.following, 45);
  row = edit(row, 0, seconds(30));
  row = edit(edit(row, 0, kg('25')), 0, reps('12'));
  assert.deepEqual(row.sets.map(s => s.seconds), [30, 45, 45, 45, 90]);
  assert.deepEqual(values(row), [['25', '12'], ['25', '12'], ['30', '8'], ['25', '12'], ['', '']]);
  assert.equal(row.sets[4], done);
});

test('same-name superset partners and other blocks retain identity, v1 reload forgets following', () => {
  const d = openDraft(null, true, []);
  const ex = { id: 'a', name: '구름 펴기', sets: [blank(), blank()] };
  const partner = { ...ex, id: 'b', sets: [blank(), blank()] };
  d.blocks = [[ex, partner], [{ ...ex, id: 'c', sets: [blank()] }]];
  const { sets } = edit(ex, 0, kg('20'));
  const blocks = replaceExercise(d.blocks, { ...ex, sets });
  assert.equal(blocks[0][1], partner);
  assert.equal(blocks[1], d.blocks[1]);
  assert.equal(partner.sets[1].kg, '');
  const live = { ...d, blocks };
  const book = saveLive(new Map(), live, undefined);
  const disk = JSON.parse(JSON.stringify(book.get(liveKey)));
  workoutPages.readPage(liveKey, disk.pending);
  const restored = liveOf(new Map([[liveKey, disk]]))!;
  assert.deepEqual(values(edit(restored.blocks[0][0], 0, kg('30'))), [['30', ''], ['20', '']]);
  readWorkout(routinesKey, { version: 1, rows: [archive(live, true, 0)] });
});

test('tapping previous values claims both fields, carries independently and leaves completed sets alone', () => {
  const done = { ...blank(), done: true };
  const first = edit({ sets: [blank(), blank(), blank(), blank(), done] }, 0, kg('10'));
  const row = edit(first, 2, reps('7'));
  const prior = { kg: '20', reps: '10' };
  const filled = reuseValues(row.sets, row.following, row.sets[1].id, prior);
  assert.deepEqual(values(filled), [['10', ''], ['20', '10'], ['20', '7'], ['20', '10'], ['', '']]);
  const next = edit(edit(filled, 0, kg('30')), 0, reps('12'));
  assert.deepEqual(values(next), [['30', '12'], ['20', '10'], ['30', '7'], ['30', '12'], ['', '']]);
  const body = reuseValues(next.sets, next.following, next.sets[1].id, { kg: '', reps: '8' });
  assert.deepEqual(values(body), [['30', '12'], ['', '8'], ['30', '7'], ['30', '8'], ['', '']]);
  assert.equal(reuseValues(body.sets, body.following, done.id, prior).sets, body.sets);
});

test('missing targets and long exercises are safe', () => {
  assert.deepEqual(carry([], undefined, 'missing', kg('1')).sets, []);
  const sets = Array.from({ length: 100_000 }, (_, i) => ({ ...blank(), id: String(i) }));
  assert.equal(carry(sets, undefined, 'missing', kg('1')).sets, sets);
  assert.equal(edit({ sets }, 0, reps('0')).sets.at(-1)?.reps, '0');
});

test('live history and target prefills are muted but protected until claimed independently', () => {
  const draft = openDraft({ id: 'sky', name: '밤하늘', start: 0, end: 0,
    blocks: [[['새벽별', [['', '', 60, false], ['12', '8', 60, false]]]]] }, true, []);
  const ex = draft.blocks[0][0];
  const second = ex.sets[1];
  second.last = { kg: '20', reps: '' };
  second.kg = '20';
  const following = initialFollowing(draft, true).get(ex.id);
  assert.deepEqual(following?.get(second.id), { kg: 'prefill', reps: 'prefill' });
  const first = edit({ sets: ex.sets, following }, 0, kg('25'));
  assert.equal(first.sets[1], second);
  const claimed = edit(first, 1, kg('20'));
  assert.deepEqual(claimed.following?.get(second.id), { kg: false, reps: 'prefill' });
  assert.equal(initialFollowing(draft, false).size, 0);
});
