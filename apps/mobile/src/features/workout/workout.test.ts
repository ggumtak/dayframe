import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mergeDevice, sanitizeDevice } from '../backup/device.ts';
import {
  adjust, archive, replaceExercise, changeBlocks, clocks, current, type Draft, type Entry, mark, nextRoutine, openDraft, regroup, sequence,
} from './model.ts';
import {
  createWorkoutSelector, exportWorkouts, finish, history, importWorkout, liveKey, liveOf, monthKey, orderRoutines, otherOrders, readWorkout, restoreEntry,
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

test('rotation follows the latest finish by source id, even after swaps, edits and rest days', () => {
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(id => ({ ...plan, id }));
  const plans = [a, b, c, d]; // Deliberately identical names.
  assert.equal(nextRoutine([], []), undefined);
  assert.equal(nextRoutine(plans, []), a);
  const session = openDraft(c, true, [], start);
  const old = archive(openDraft(a, true, [], start + 1), false, start + 2);
  const book = saveLive(saveEntry(new Map(), old), session, undefined);
  assert.equal(nextRoutine(plans, history(book)), b);
  assert.equal(nextRoutine(plans, history(saveLive(book, null, session.id))), b);
  const logs = history(finish(book, done(session), false, start + 3));
  const free = archive({ ...session, id: 'free', source: null }, false, start + 100);
  assert.equal(nextRoutine(plans, [free, ...logs]), d);
  const edited = archive(openDraft(logs[1], false, []), false, logs[1].end);
  assert.equal(edited.id, session.id);
  assert.equal(nextRoutine([b, { ...c, name: '새 이름' }, a], [edited]), a);
  assert.equal(nextRoutine([b, a, c], [edited]), b);
  assert.equal(nextRoutine([a, b], logs), a);
  assert.equal(nextRoutine(plans, [archive(openDraft(d, true, []), false, Date.now())]), a);
});

test('v1 notes survive live restart, sync, conflicting edits and backup without changing the 3.5.0 shapes', () => {
  const draft = openDraft(plan, false, []);
  const note = '기구 없으면 덤벨로\n비고\u2063 · 천천히';
  draft.blocks[0][0].note = note;
  const saved = archive(draft, true, 0);
  const d = done(openDraft(saved, true, [], start));
  assert.equal(d.blocks[0][0].name, '가');
  assert.equal(d.blocks[0][0].note, note);
  const book = saveLive(saveEntry(new Map(), saved), d, undefined);
  const disk = JSON.parse(JSON.stringify(book.get(liveKey)!));
  // These are the unmodified 3.5.0 validators, including the nested source.
  workoutPages.readPage(liveKey, disk.pending);
  assert.deepEqual(Object.keys(disk.pending.live.blocks[0][0]).sort(), ['id', 'name', 'sets']);
  assert.deepEqual(liveOf(new Map([[liveKey, disk]])), d);
  assert.throws(() => workoutPages.readPage(liveKey, { version: 1, live: d }));
  const finished = finish(book, d, true, start + 10);
  const backup = exportWorkouts(finished);
  assert.deepEqual(sanitizeDevice(backup), backup);
  assert.deepEqual(mergeDevice({}, backup), backup);
  const incoming = Object.entries(backup).map(([record_key, raw]) => ({ record_key, payload: JSON.parse(raw), revision: 1 }));
  const remote = workoutPages.receivePages(new Map(), incoming, new Map());
  let imported: WorkoutBook = new Map();
  for (const [key, raw] of Object.entries(backup)) imported = importWorkout(imported, key, raw);
  for (const restored of [remote, imported]) {
    assert.deepEqual(routines(restored), [saved]);
    assert.deepEqual(history(restored), history(finished));
    const [log] = history(restored);
    assert.equal(openDraft(log, false, []).blocks[0][0].note, note);
    assert.equal(openDraft(plan, true, [log]).blocks[0][0].sets[0].last?.kg, '2.5');
    assert.equal(nextRoutine([saved, { ...plan, id: 'b' }], [log])?.id, 'b');
  }
  draft.blocks[0][0].note = '다른 비고';
  const local = saveEntry(remote, archive(draft, true, 0), saved);
  const conflict = workoutPages.receivePages(local, [{ record_key: routinesKey, revision: 2,
    payload: { version: 1, rows: [{ ...saved, name: '수정' }] } }], new Map());
  assert.deepEqual(routines(conflict).map(e => openDraft(e, false, []).blocks[0][0].note), [note, '다른 비고']);
});

test('3.5.0 backup and active session need no migration and old free text stays intact', () => {
  const original = structuredClone(plan);
  original.blocks[0][0][0] = '가\n비고 · 기존 이름';
  const old = { ...original, id: 'old', start, end: start + 100 };
  const page = (entry: Entry) => JSON.stringify({ version: 1, rows: [entry] });
  const backup = { [routinesKey]: page(original), [monthKey(start)]: page(old) };
  let book: WorkoutBook = new Map();
  for (const [key, raw] of Object.entries(sanitizeDevice(backup))) book = importWorkout(book, key, raw);
  assert.deepEqual(exportWorkouts(book), backup);
  assert.deepEqual(archive(openDraft(old, false, []), false, old.end), old);
  const live = { ...openDraft(original, true, [], start), id: 'oldlive' };
  book = saveLive(book, live, undefined);
  assert.deepEqual(liveOf(book), live);
  const plans = [original, { ...plan, id: 'second' }];
  assert.equal(nextRoutine(plans, history(book)), original);
  assert.equal(nextRoutine(plans, history(finish(book, live, false, start + 200))), plans[1]);
});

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

test('typing preserves sibling identities and does not invalidate the archive selector', () => {
  const draft = begin();
  const ex = draft.blocks[0][0];
  const changed = replaceExercise(draft.blocks, { ...ex, sets: [{ ...ex.sets[0], kg: '1' }, ...ex.sets.slice(1)] });
  assert.equal(changed[1], draft.blocks[1]);
  assert.equal(changed[0][1], draft.blocks[0][1]);
  assert.equal(changed[0][0].sets[1], ex.sets[1]);
  const select = createWorkoutSelector();
  const start = saveLive(new Map(), draft, undefined);
  const next = saveLive(start, { ...draft, blocks: changed }, draft.id);
  assert.equal(select(start), start);
  assert.equal(select(next), start);
  const end = saveLive(next, null, draft.id);
  assert.equal(select(end), end);
  assert.equal(select(undefined), undefined);
});

test('active set matches the complete interleaved order for uneven rounds and manual selections', () => {
  let d = begin();
  for (let i = 0; i < 6; i++) {
    const todo = sequence(d.blocks).filter(row => !row.set.done);
    assert.equal(current({ ...d, selected: null })?.set, todo[0].set);
    const pick = todo[todo.length - 1];
    assert.equal(current({ ...d, selected: pick.set.id })?.set, pick.set);
    d = done(d);
  }
  assert.equal(current(d), undefined);
});
