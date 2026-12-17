import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mergeDevice, sanitizeDevice } from '../backup/device.ts';
import {
  adjust, archive, changeBlocks, clocks, current, type Draft, type Entry, mark, openDraft, regroup, sequence,
} from './model.ts';
import {
  exportWorkouts, finish, history, importWorkout, liveKey, liveOf, monthKey, orderRoutines, otherOrders, readWorkout, restoreEntry,
  routines, routinesKey, saveEntry, saveLive, type WorkoutBook, workoutPages,
} from './state.ts';

const start = Date.UTC(2026, 2, 1);
const plan: Entry = { id: 'plan', start: 0, end: 0, name: '구름', blocks: [
  [['가', [['2.5', '10', 10, false], ['3', '9', 12, false], ['', '8', 15, false]]],
    ['나', [['', '7', 20, false], ['5', '5', 30, false]]]],
  [['다', [['', '3', 0, false]]]],
] };
const begin = () => openDraft(plan, true, [], start);
const done = (d: Draft, at = start) => mark(d, current(d)!.set.id, at);

test('uneven rounds advance through partners, rest on the actual last member and allow undo and out of order', () => {
  let d = begin();
  const steps: string[] = [];
  const rests: (number | null | undefined)[] = [];
  while (current(d)) {
    const spot = current(d)!;
    steps.push(spot.exercise.name + spot.round);
    d = done(d);
    rests.push(clocks(d, start).rest?.planned);
  }
  assert.deepEqual(steps, ['가0', '나0', '가1', '나1', '가2', '다0']);
  assert.deepEqual(rests, [undefined, 20, undefined, 30, 15, null]);
  d = mark(d, d.undo!.id, start + 1000);
  assert.equal(current(d)?.exercise.name, '다');
  assert.equal(clocks(d, start + 1000).rest?.left, 14);
  d = begin();
  d = done({ ...d, selected: d.blocks[0][1].sets[1].id });
  assert.equal(current(d)?.round, 1);
  assert.equal(current(d)?.member, 0);
  assert.equal(d.rest, null);
  d = done(d);
  assert.equal(clocks(d, start).rest?.left, 12);
  assert.equal(current(d)?.round, 0);
});

test('zero-target rest counts up across restart without a deadline until +15, including after a round', () => {
  const first = begin();
  first.blocks[0][1].sets[0].seconds = 0;
  const partner = done(first);
  assert.equal(partner.rest, null);
  const round = done(partner);
  const single = done(changeBlocks(begin(), [first.blocks[1]]));
  for (const draft of [round, single]) {
    const page = saveLive(new Map(), draft, undefined).get(liveKey)!.pending;
    const saved = workoutPages.readPage(liveKey, JSON.parse(JSON.stringify(page)));
    assert.ok('live' in saved && saved.live?.rest);
    const now = start + 117000;
    assert.equal(saved.live.rest.end, null);
    assert.deepEqual(clocks(saved.live, now).rest, { elapsed: 117, planned: null, left: null });
    const rest = adjust(saved.live.rest, 15, now);
    assert.equal(rest.end, now + 15000);
    assert.deepEqual(clocks({ ...draft, rest }, now).rest, { elapsed: 117, planned: 132, left: 15 });
  }
  const next = done(round, start + 120000);
  assert.equal(next.rest, null);
  assert.deepEqual(mark(next, next.undo!.id).rest, round.rest);
});

test('regrouping, reordering sets, members and groups keep incomplete decimals and checks by identity', () => {
  let d = done(begin());
  const [[a, b], [c]] = d.blocks;
  a.sets[1].kg = '27.';
  const selected = a.sets[1].id;
  d = changeBlocks({ ...d, selected }, [[c], [b, { ...a, sets: [...a.sets].reverse() }]]);
  d = changeBlocks(d, regroup(d.blocks, c.id, b.id));
  assert.equal(d.blocks[0].length, 3);
  assert.equal(current(d)?.set.kg, '27.');
  assert.equal(sequence(d.blocks).find(s => s.set.id === a.sets[0].id)?.set.done, true);
  assert.deepEqual(regroup(d.blocks, c.id).map(g => g.length), [2, 1]);
  assert.equal(changeBlocks(d, [[c]]).selected, null);
});

test('all clocks are absolute after restart, screen off, wall clock jumps, overtime and overnight', () => {
  const d = done(done(begin()), start + 90000);
  const page = JSON.parse(JSON.stringify(saveLive(new Map(), d, undefined).get(liveKey)));
  const restored = liveOf(new Map([[liveKey, page]]))!;
  assert.deepEqual(d, restored);
  assert.deepEqual(clocks(restored, start + 95000), { total: 95, stale: false, rest: { elapsed: 5, planned: 20, left: 15 } });
  assert.deepEqual(clocks(d, start + 117000).rest, { elapsed: 27, planned: 20, left: 0 });
  assert.equal(clocks(d, start - 2000).total, 0);
  assert.equal(clocks(d, start - 2000).rest?.elapsed, 0);
  assert.equal(clocks(d, start + 86400000).stale, true);
  assert.equal(adjust(d.rest!, 15, start + 117000)?.end, start + 132000);
  assert.equal(adjust(d.rest!, -15, start)?.end, start + 95000);
  assert.equal(done(d).rest, null);
});

test('last completed values prefill, bodyweight survives, unchecked slots fall back to targets', () => {
  const last = archive(done(begin()), false, start + 1000);
  last.blocks[0][0][1][0] = ['', '11', 90, true];
  const d = openDraft(plan, true, [last], start + 2000);
  const sets = d.blocks[0][0].sets;
  assert.deepEqual(sets[0].last, { kg: '', reps: '11' });
  assert.equal(sets[0].kg, '');
  assert.equal(sets[0].seconds, 10);
  assert.equal(sets[1].kg, '3');
  assert.equal(sets[1].last, null);
});

test('finish atomically clears only this draft and updates targets only when asked, history is editable', () => {
  const d = done(begin());
  d.blocks[0][0].sets[0].kg = '7.5';
  const book = saveLive(saveEntry(new Map(), plan), d, undefined);
  assert.deepEqual(Object.keys(exportWorkouts(book)), [routinesKey]);
  assert.deepEqual(routines(finish(book, d, false, start)), [plan]);
  const next = finish(book, d, true, start);
  assert.equal(liveOf(next), null);
  assert.throws(() => finish(next, d, true, start));
  const [log] = history(next);
  assert.deepEqual(log.blocks[0][0][1][0], ['7.5', '10', 10, true]);
  assert.deepEqual(routines(next)[0].blocks[0][0][1][0], ['7.5', '10', 10, false]);
  const correction = { ...log, name: '바람' };
  assert.deepEqual(history(saveEntry(next, correction, log)), [correction]);
  const deleted = saveEntry(next, null, log);
  assert.deepEqual(history(deleted), []);
  assert.deepEqual(history(restoreEntry(deleted, log)), [log]);
  assert.deepEqual(mergeDevice(exportWorkouts(deleted), exportWorkouts(next)), {});
  assert.deepEqual(sanitizeDevice(exportWorkouts(next)), exportWorkouts(next));
  assert.throws(() => readWorkout(routinesKey, { version: 2, rows: [] }));
  assert.throws(() => readWorkout(routinesKey, { version: 1, rows: [{ ...plan, extra: true }] }));
});

test('four years at five sessions per week stay monthly, small, and untouched outside the edited month', () => {
  let book: WorkoutBook = new Map();
  const blocks = Array(5).fill(plan.blocks[0]);
  for (let i = 0; i < 52 * 4 * 7; i++) {
    if (i % 7 > 4) continue;
    const time = start + i * 86400000;
    book = saveEntry(book, { ...plan, id: 'session' + i, start: time, end: time + 3600000, blocks });
  }
  assert.equal(history(book).length, 1040);
  assert.equal(book.size, 48);
  const dump = exportWorkouts(book);
  let restored: WorkoutBook = new Map();
  for (const [key, raw] of Object.entries(dump)) {
    assert.ok(Buffer.byteLength(raw) < 32000);
    restored = importWorkout(restored, key, raw);
  }
  assert.equal(history(restored).length, 1040);
  const [first] = history(restored);
  const after = saveEntry(restored, null, first);
  assert.deepEqual([...after.keys()].filter(k => after.get(k) !== restored.get(k)), [monthKey(first.start)]);
});

test('two offline edits preserve both versions, independent additions and delete versus edit', () => {
  const receive = (b: WorkoutBook, rows: Entry[], revision: number) => workoutPages.receivePages(b,
    [{ record_key: routinesKey, revision, payload: { version: 1, rows } }], new Map());
  const original = receive(new Map(), [plan], 1);
  const phone = { ...plan, name: '햇살' };
  const tablet = { ...plan, name: '별' };
  const local = saveEntry(saveEntry(original, phone, plan), { ...plan, id: 'another' });
  const merged = receive(local, [tablet], 2);
  assert.deepEqual(routines(merged).map(e => e.name), ['별', '구름', '햇살 · 보관본']);
  assert.equal(routines(receive(saveEntry(original, null, plan), [tablet], 2))[0].name, '별 · 보관본');
  assert.equal(routines(saveEntry(merged, phone, plan)).length, 4);
});

test('simultaneous routine moves preserve a selectable alternate order, including in a backup', () => {
  const a = plan, b = { ...plan, id: 'b' }, c = { ...plan, id: 'c' };
  const receive = (book: WorkoutBook, rows: Entry[], revision: number) => workoutPages.receivePages(book,
    [{ record_key: routinesKey, revision, payload: { version: 1, rows } }], new Map());
  const original = receive(new Map(), [a, b, c], 1);
  const merged = receive(orderRoutines(original, [c, a, b]), [b, a, c], 2);
  assert.deepEqual(routines(merged), [b, a, c]);
  const restored = importWorkout(new Map(), routinesKey, exportWorkouts(merged)[routinesKey]);
  assert.deepEqual(otherOrders(restored), [[c, a, b]]);
  assert.deepEqual(routines(orderRoutines(restored, otherOrders(restored)[0], true)), [c, a, b]);
});
