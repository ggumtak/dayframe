import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type Field, nextField, pressKey, recordTarget, validNumber } from './keypad.ts';
import { completeRemaining, current, type Entry, mark, openDraft, undoRemaining } from './model.ts';
import { liveKey, saveLive, workoutPages } from './state.ts';

function type(field: Field, keys: string[], initial = '') {
  let value = initial, selection = { start: 0, end: initial.length };
  for (const key of keys) {
    const next = pressKey(field, value, key, selection);
    if (!next) continue;
    value = next.value;
    selection = { start: next.cursor, end: next.cursor };
  }
  return value;
}

test('digits, 00 and backspace replace the selection and respect the caret', () => {
  assert.equal(type('kg', ['3', '7', '.', '5'], '35'), '37.5');
  assert.equal(type('reps', ['1', '00', 'backspace']), '10');
  assert.equal(type('seconds', ['6', '0'], '60'), '60');
  assert.equal(type('kg', ['backspace', 'backspace'], '35'), '');
  assert.deepEqual(pressKey('kg', '12.5', '00', { start: 1, end: 2 }), { value: '100.5', cursor: 3 });
  assert.deepEqual(pressKey('reps', '1234', 'backspace', { start: 1, end: 3 }), { value: '14', cursor: 1 });
  assert.deepEqual(pressKey('kg', '12', 'backspace', { start: 1, end: 1 }), { value: '2', cursor: 0 });
});

test('only kg takes a single decimal, only rest has the v1 86400 limit', () => {
  assert.equal(type('kg', ['.', '2', '.', '5']), '.25');
  assert.equal(type('reps', ['.', '8', '.', '00']), '800');
  assert.equal(type('seconds', ['8', '6', '4', '00', '1']), '86400');
  assert.equal(type('seconds', ['8', '6', '4', '0', '1']), '8640');
  assert.equal(type('seconds', ['0', '.', 'bad']), '0');
  assert.equal(validNumber('seconds', '86401'), false);
  assert.equal(validNumber('kg', '1.2.3'), false);
  assert.equal(validNumber('reps', '9'.repeat(5000)), true);
});

const plan: Entry = { id: 'a', name: '운동', start: 0, end: 0, blocks: [
  [['벤치', [['', '', 30, false], ['', '', 40, false], ['', '', 50, false]]],
    ['로우', [['', '', 60, false], ['', '', 70, false]]]],
  [['풀업', [['', '', 0, false]]]],
] };

test('next goes kg → reps → next unfinished member, round and block, never wraps or records', () => {
  const { blocks } = openDraft(plan, true, []);
  const [a, b, c] = blocks[0][0].sets, [d, e] = blocks[0][1].sets, [f] = blocks[1][0].sets;
  b.done = true;
  const order = [a, d, e, c, f];
  for (const [i, set] of order.entries()) {
    assert.deepEqual(nextField(blocks, { id: set.id, field: 'kg' }), { id: set.id, field: 'reps' });
    assert.deepEqual(nextField(blocks, { id: set.id, field: 'reps' }),
      i + 1 < order.length ? { id: order[i + 1].id, field: 'kg' } : undefined);
    assert.equal(set.done, false);
  }
  assert.equal(nextField(blocks, { id: d.id, field: 'reps' }, true)?.id, b.id);
  assert.equal(nextField(blocks, { id: '', field: 'seconds' }), undefined);
  assert.equal(nextField([], { id: 'missing', field: 'kg' }), undefined);
});

test('모두 affects only remaining sets in this exercise, starts one rest and undoes as a group', () => {
  const initial = openDraft(plan, true, [], 100);
  const ex = initial.blocks[0][0];
  const one = mark(initial, ex.sets[0].id, 200);
  const draft = { ...one, selected: ex.sets[1].id, rest: { from: ex.sets[0].id, start: 200, end: 30200 } };
  const { next, before } = completeRemaining(draft, 300)!;
  assert.equal(before.ids.size, 2);
  assert.equal(next.blocks[0][0].sets[0], draft.blocks[0][0].sets[0]);
  assert.ok(next.blocks[0][0].sets.every(s => s.done));
  assert.equal(next.blocks[0][1], draft.blocks[0][1]);
  assert.equal(next.blocks[1], draft.blocks[1]);
  assert.equal(current(next)?.exercise, draft.blocks[0][1]);
  assert.deepEqual(next.rest, { from: ex.sets[2].id, start: 300, end: 50300 });
  const disk = saveLive(new Map(), next, undefined).get(liveKey)!;
  workoutPages.readPage(liveKey, JSON.parse(JSON.stringify(disk.pending)));
  assert.deepEqual(undoRemaining(next, before), draft);
});

test('모두 waits for an unfinished partner and supports all done, zero rest and empty workouts', () => {
  const d = openDraft(plan, true, [], 100);
  d.selected = d.blocks[0][1].sets[0].id;
  const row = completeRemaining(d, 200)!;
  assert.equal(row.next.rest, null);
  const bench = completeRemaining(row.next, 300)!;
  const last = completeRemaining(bench.next, 400)!;
  assert.equal(last.next.rest?.end, null);
  assert.equal(current(last.next), undefined);
  assert.equal(completeRemaining(last.next), undefined);
  assert.deepEqual(undoRemaining(last.next, last.before), bench.next);
  assert.equal(completeRemaining(openDraft(null, true, [])), undefined);
});

test('the last field of an open set records it, exactly like its box: rest, next set, supersets', () => {
  const d = openDraft(plan, true, [], 100);
  const [a, b] = d.blocks[0][0].sets, [p] = d.blocks[0][1].sets;
  for (const set of [a, b, p]) set.reps = '8';
  assert.equal(recordTarget(d.blocks, { id: a.id, field: 'kg' }), undefined);
  assert.deepEqual(recordTarget(d.blocks, { id: a.id, field: 'reps' }), { id: a.id, ready: true });
  // The partner of the round comes first, without a rest. The round's last set starts the rest and the next round.
  const one = mark(d, a.id, 200);
  assert.equal(one.rest, null);
  assert.equal(current(one)?.set.id, p.id);
  const two = mark(one, p.id, 300);
  assert.deepEqual(two.rest, { from: p.id, start: 300, end: 60300 });
  assert.equal(current(two)?.set.id, b.id);
  // A recorded set keeps 다음, so the key can never untick it.
  assert.equal(recordTarget(two.blocks, { id: a.id, field: 'reps' }), undefined);
  assert.equal(recordTarget(d.blocks, { id: 'gone', field: 'reps' }), undefined);
  assert.equal(recordTarget(d.blocks, { id: '', field: 'seconds' }), undefined);
});

test('an empty count or a lone decimal point does not record, a bodyweight or timed set does', () => {
  const { blocks } = openDraft(plan, true, []);
  const [set] = blocks[1][0].sets;
  const ready = (kg: string, reps: string) => {
    Object.assign(set, { kg, reps });
    return recordTarget(blocks, { id: set.id, field: 'reps' })?.ready;
  };
  assert.equal(ready('40', ''), false);
  assert.equal(ready('.', '8'), false);
  assert.equal(ready('', '12'), true);
  assert.equal(ready('', '45'), true);
  assert.equal(ready('2.', '8'), true);
  assert.equal(ready('.5', '0'), true);
});

test('a warm-up recorded from the pad starts no rest and hands over to the working sets', () => {
  const d = openDraft(plan, true, [], 100);
  const [warm, work] = d.blocks[0][0].sets;
  warm.reps = '10';
  d.selected = warm.id;
  assert.deepEqual(recordTarget(d.blocks, { id: warm.id, field: 'reps' }), { id: warm.id, ready: true });
  const next = mark(d, warm.id, 200, new Set([warm.id]));
  assert.equal(next.rest, null);
  assert.equal(next.selected, null);
  assert.equal(current(next, new Set([warm.id]))?.set.id, work.id);
});
