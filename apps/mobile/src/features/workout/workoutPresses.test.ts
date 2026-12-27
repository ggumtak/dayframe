import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';

import type { ExerciseGroups, ProgramDraft } from '../../../../../packages/shared/workoutProgram.ts';
import type { WorkoutPress } from '../../../modules/focus-live-notification/index.ts';
import {
  archive, type BulkUndo, changeBlocks, completeRemaining, current, type Draft, type Entry, mark, openDraft, packed, point, pointer, setCounts, skip, undoRemaining,
} from './model.ts';
import { warmupIds } from './program/live.ts';
import { saveRegularDraft, type WorkoutPair } from './program/regular.ts';
import { programLiveKey } from './program/replica.ts';
import { dropRunning, finishRunning, keepPreferred, keepRunning, readRunning, undoPreferred, unreadable } from './program/runningBooks.ts';
import { saveProgramDraft } from './program/state.ts';
import { changed, createRunning, type RunningDraft, type Screen } from './runningDraft.ts';
import { finish, history, liveKey, liveOf, routines, saveEntry, saveLive, workoutPages } from './state.ts';
import { restAlert, workoutPill } from './workoutPill.ts';
import { applyPress as apply, createPresses, sessionName, workoutSteps } from './workoutPresses.ts';

const start = Date.UTC(2026, 2, 1);
const HOUR = 3600_000, IDLE = 6 * HOUR;
type Row = [string, string, number, boolean];
const set = (seconds = 90, kg = '20', reps = '8'): Row => [kg, reps, seconds, false];
/** Exercises by group; sets are called by exercise and place: a1, a2, b1. */
function begin(...blocks: Record<string, Row[]>[]): Draft {
  const plan: Entry = { id: 'plan', start: 0, end: 0, name: '구름', blocks: blocks.map(group => Object.entries(group)) };
  const d = openDraft(plan, true, [], start);
  return { ...d, blocks: d.blocks.map(g => g.map(ex => ({ ...ex, sets: ex.sets.map((s, i) => ({ ...s, id: ex.name + (i + 1) })) }))) };
}
/** Notes for every exercise; the first `warm[name]` sets are its warm-up, those in `timed` count seconds. */
const notes = (d: Draft, warm: Record<string, number> = {}, timed: string[] = []): ExerciseGroups[] => d.blocks.flat().map(ex => {
  const n = warm[ex.name] ?? 0;
  const work = { id: 'w', kind: 'work' as const, sets: ex.sets.length - n, reps: timed.includes(ex.name) ? { seconds: 30 } : 8, targetRpe: null };
  return { id: ex.id, groups: n ? [{ id: 'u', kind: 'warmup' as const, sets: n, reps: 8, targetRpe: null }, work] : [work],
    sets: ex.sets.map((s, i) => ({ id: s.id, groupId: i < n ? 'u' : 'w', actualRpe: null })) };
});
const at = (d: Draft, warm?: ReadonlySet<string>) => current(d, warm)?.set.id;
const isDone = (d: Draft, id: string) => d.blocks.flat().flatMap(ex => ex.sets).find(s => s.id === id)?.done;
const press = (n: number, kind: WorkoutPress['kind'], key: string, when = start + n * 60_000, session = 's'): Omit<WorkoutPress, 'print'> =>
  ({ n, kind, session, key, at: when });
/** The lines Android is told, one for each open set. */
const steps = (d: Draft, meta: ExerciseGroups[] = []) => workoutSteps(d, meta, IDLE)!.split('\n').slice(1).map(row => row.split('\t'));
/** On the button that stands there now. */
const on = (d: Draft, row: ReturnType<typeof press>, meta: ExerciseGroups[] = []): WorkoutPress =>
  ({ ...row, print: (steps(d, meta).find(([id]) => id === packed(row.key))?.[3] ?? '') + (pointer(d.selected).skipped.includes(row.key) ? '*' : '') });
const applyPress = (d: Draft, row: ReturnType<typeof press>, meta: ExerciseGroups[] = []) => apply(d, on(d, row, meta), meta);
const applyPresses = (d: Draft, rows: ReturnType<typeof press>[]) => rows.reduce((next, row) => applyPress(next, row), d);
/** The draft without what the presses note in it. */
const bare = (d: Draft) => ({ ...d, selected: pointer(d.selected).at });

test('완료하기 is the check on the screen: rounds, drop sets, warm-ups, timed sets, missing numbers', () => {
  const cases: [Draft, ExerciseGroups[]][] = [
    [begin({ a: [set(60), set(0)] }, { b: [set()] }), []],
    [begin({ a: [set(10), set(20), set(30)], b: [set(40), set(50)] }, { c: [set(0, '', '')] }), []],
    [begin({ a: [set(0, '60'), set(0, '50'), set(90, '40')] }), []],
  ];
  const warm = begin({ a: [set(5), set(10), set(20)], b: [set(30), set(40)] });
  cases.push([warm, notes(warm, { a: 1 })]);
  const plank = begin({ a: [set(30, '', '45'), set(30, '', '')] });
  cases.push([plank, notes(plank, {}, ['a'])]);
  for (const [first, meta] of cases) {
    const ignore = warmupIds(meta);
    let app = first, status = first;
    for (let n = 1; at(app, ignore); n++) {
      const id = at(app, ignore)!, when = start + n * 60_000;
      app = mark(app, id, when, ignore);
      status = applyPress(status, press(n, 'done', id, when), meta);
      assert.deepEqual({ ...bare(status), undo: null }, { ...app, undo: null });
      assert.equal(pointer(status.selected).through, n);
    }
    assert.equal(at(status, ignore), undefined);
  }
  // Nothing is made up for a set without its numbers.
  const empty = applyPress(begin({ a: [set(90, '', '')] }), press(1, 'done', 'a1'));
  assert.deepEqual([empty.blocks[0][0].sets[0].reps, empty.blocks[0][0].sets[0].kg, isDone(empty, 'a1')], ['', '', true]);
});

test('건너뛰기 goes on, counts nothing, and the set comes round again after the others', () => {
  let d = begin({ a: [set(), set()] }, { b: [set()] });
  d = applyPress(d, press(1, 'skip', 'a1'));
  assert.equal(at(d), 'a2');
  assert.equal(d.rest, null);
  assert.equal(d.lastAction, start);
  assert.deepEqual(setCounts(d.blocks), { done: 0, count: 3 });
  d = applyPresses(d, [press(2, 'done', 'a2'), press(3, 'skip', 'b1')]);
  // Only skipped ones are left: the one skipped first comes first.
  assert.equal(at(d), 'a1');
  assert.deepEqual(archive(d, false, start + HOUR).blocks.map(g => g.map(([, sets]) => sets.map(s => s[3]))), [[[false, true]], [[false]]]);
  assert.ok(!JSON.stringify(archive(d, false, start + HOUR)).includes('#p'));
  d = applyPress(d, press(4, 'done', 'a1'));
  assert.equal(at(d), 'b1');
  assert.deepEqual(pointer(d.selected).skipped, ['b1']);
  // Done already: nothing to skip.
  assert.equal(at(applyPress(d, press(5, 'skip', 'a2'))), 'b1');
  // Right when it was pressed: another set was picked in the app just then, and that one stays the one to do.
  const picked = { ...begin({ a: [set(), set(), set()] }), selected: 'a3' };
  const both = applyPress(picked, press(1, 'skip', 'a1'));
  assert.deepEqual(pointer(both.selected), { at: 'a3', through: 1, skipped: ['a1'] });
  assert.equal(at(mark(both, 'a3', start)), 'a2');
});

test('presses go by their numbers, whatever the clock said', () => {
  const first = begin({ a: [set(), set(), set()] });
  // An hour back between the two: the rest runs from now, the workout is no shorter for it.
  let d = applyPresses(first, [press(1, 'done', 'a1', start + 2 * HOUR), press(2, 'rest', String(start + 2 * HOUR)), press(3, 'done', 'a2', start + HOUR)]);
  assert.deepEqual([d.rest, d.lastAction, d.undo?.id], [{ from: 'a2', start: start + HOUR, end: start + HOUR + 90_000 }, start + 2 * HOUR, 'a2']);
  d = mark(d, 'a2', start + HOUR);
  assert.deepEqual([checked(d), d.lastAction], [[true, false, false], start + 2 * HOUR]);
  // The same in the app.
  assert.equal(mark(d, 'a2', start + HOUR).lastAction, start + 2 * HOUR);
  assert.equal(completeRemaining(d, start + HOUR)!.next.lastAction, start + 2 * HOUR);
  // Skipped and done later, both were right.
  const later = applyPresses(first, [press(1, 'skip', 'a1'), press(2, 'done', 'a2'), press(3, 'rest', String(start + 120_000)), press(4, 'done', 'a1', start)]);
  assert.deepEqual([checked(later), pointer(later.selected).skipped, at(later)], [[true, true, false], [], 'a3']);
});

test('a check taken back does not end the workout before a warm-up done since', () => {
  const first = begin({ a: [set(), set(), set()] }), warm = new Set(['a3']);
  const d = mark(mark(mark(first, 'a1', start + 1, warm), 'a2', start + 2, warm), 'a3', start + 3, warm);
  assert.deepEqual([mark(d, 'a2', start + 4, warm).lastAction, isDone(mark(d, 'a2', start + 4, warm), 'a2')], [start + 3, false]);
});

test('a skipped partner is not waited for, and picked in the app it is no longer skipped', () => {
  const first = begin({ a: [set(10), set(20)], b: [set(30), set(40)] });
  let d = applyPress(first, press(1, 'skip', 'a1'));
  assert.equal(at(d), 'b1');
  d = applyPress(d, press(2, 'done', 'b1', start + 5));
  assert.deepEqual(d.rest, { from: 'b1', start: start + 5, end: start + 5 + 30_000 });
  assert.equal(at(d), 'a2');
  // Between partners there is no rest to begin with.
  const half = applyPresses(first, [press(1, 'done', 'a1'), press(2, 'skip', 'b1')]);
  assert.equal(at(half), 'a2');
  assert.equal(half.rest, null);

  const picked = { ...d, selected: point(d.selected, 'a1') };
  assert.equal(at(picked), 'a1');
  assert.deepEqual(pointer(picked.selected), { at: 'a1', through: 2, skipped: [] });
  const done = mark(picked, 'a1', start + 9);
  assert.equal(at(done), 'a2');
  assert.equal(at(mark(done, 'a1', start + 10)), 'a1');
  // A set taken out of the workout is taken out of the list as well.
  const fewer = changeBlocks(d, [[{ ...first.blocks[0][1] }]]);
  assert.deepEqual(pointer(fewer.selected), { at: null, through: 2, skipped: [] });
});

test('taking a check back, one or all, never goes back behind a press', () => {
  let d = applyPresses(begin({ a: [set(), set()] }, { b: [set()] }), [press(1, 'skip', 'a1'), press(2, 'done', 'a2')]);
  d = mark(d, 'a2', start + HOUR);
  assert.equal(isDone(d, 'a2'), false);
  assert.deepEqual(pointer(d.selected), { at: null, through: 2, skipped: ['a1'] });
  assert.equal(applyPress(d, press(2, 'done', 'a2')), d);
  const all = completeRemaining(applyPress(d, press(3, 'skip', 'a2')))!;
  const later = applyPress(all.next, press(4, 'rest', 'x'));
  assert.equal(pointer(undoRemaining(later, all.before).selected).through, 4);
});

test('taking a check back leaves alone what was skipped since', () => {
  let d = applyPresses(begin({ a: [set(), set(), set()] }), [press(1, 'done', 'a1'), press(2, 'rest', String(start + 60_000)), press(3, 'skip', 'a2')]);
  d = mark(d, 'a1', start + HOUR);
  assert.deepEqual([at(d), pointer(d.selected).skipped], ['a1', ['a2']]);
  assert.equal(at(mark(d, 'a1', start + HOUR)), 'a3');
  // A skipped set done and taken back is a skipped one again. The set to go back to is not one skipped since.
  const again = mark(mark({ ...d, selected: point(d.selected, null) }, 'a2', start + 1), 'a2', start + 2);
  assert.deepEqual(pointer(again.selected).skipped, ['a2']);
  const named = applyPress(mark({ ...begin({ a: [set(), set(), set()] }), selected: 'a2' }, 'a1', start + 1), press(1, 'done', 'a2'));
  const back = mark(applyPress(mark(named, 'a2', start + 2), press(2, 'skip', 'a2')), 'a1', start + 3);
  assert.equal(at(back), 'a1');
});

test('a skipped set done and taken back comes round again in its old turn', () => {
  const four = begin({ a: [set(), set(), set(), set()] });
  let d = applyPresses(four, [press(1, 'skip', 'a1'), press(2, 'skip', 'a2'), press(3, 'done', 'a3'), press(4, 'done', 'a4')]);
  assert.equal(at(d), 'a1');
  for (const id of ['a2', 'a1']) {
    d = mark(mark(d, id, start + HOUR), id, start + HOUR);
    assert.deepEqual([at(d), pointer(d.selected).skipped], ['a1', ['a1', 'a2']]);
  }
  // Skipped after it was done, a set comes after all of those before.
  const one = applyPress(mark(applyPresses(four, [press(1, 'skip', 'a1'), press(2, 'skip', 'a2')]), 'a1', start + 5), press(3, 'skip', 'a3'));
  assert.deepEqual(pointer(mark(one, 'a1', start + 6).selected).skipped, ['a1', 'a2', 'a3']);
});

test('a warm-up that is done is no place to go on from: the screen and Android go to the same set', () => {
  const first = begin({ a: [set(5), set(10)], b: [set(20), set(30)] }, { c: [set()] });
  const meta = notes(first, { a: 1 }), warm = warmupIds(meta);
  // Picked by hand, then C is done, then the warm-up, then C is taken back.
  let d = mark({ ...first, selected: 'a1' }, 'c1', start + 1, warm);
  d = { ...mark({ ...d, selected: 'a1' }, 'a1', start + 2, warm), selected: 'a1' };
  assert.equal(at(d, warm), 'a2');
  assert.equal(steps(d, meta)[0][0], 'a2');
  assert.equal(at(applyPress(d, press(1, 'skip', 'a2'), meta), warm), 'b1');
});

test('a button is for its exercise, whatever its numbers by then', () => {
  const first = begin({ a: [set(90, '20', '8'), set()] });
  const change = (change: object) => ({ ...first, blocks: [[{ ...first.blocks[0][0], ...change }]] });
  const [one, two] = first.blocks[0][0].sets;
  const others: [Draft, ExerciseGroups[]][] = [[change({ name: 'Row' }), []], [first, notes(first, {}, ['a'])]];
  for (const kind of ['done', 'skip'] as const) {
    const old = on(first, press(1, kind, 'a1'));
    assert.notEqual(at(apply(first, old)), 'a1');
    for (const [d, meta] of others) {
      const after = apply(d, old, meta);
      // It is used up, and nothing else came of it.
      assert.deepEqual({ ...after, selected: null }, { ...d, selected: null });
      assert.deepEqual(pointer(after.selected), { at: null, through: 1, skipped: [] });
    }
  }
  // Only its numbers are others: the owner typed them, and the press is for those.
  for (const values of [{ kg: '22.5' }, { reps: '9' }, { kg: '', reps: '' }]) for (const sure of [true, false]) {
    const d = change({ sets: [{ ...one, ...values }, two] });
    const [set] = apply(d, on(first, press(1, 'done', 'a1')), [], sure).blocks[0][0].sets;
    assert.deepEqual([set.kg, set.reps, set.done], [values.kg ?? '20', values.reps ?? '8', true]);
    assert.equal(at(apply(d, on(first, press(1, 'skip', 'a1')), [], sure)), 'a2');
  }
  // Two that a short fingerprint could not tell apart, and a set that has become a warm-up.
  const named = (name: string, kg: string, reps: string) => begin({ [name]: [set(90, kg, reps), set()] });
  const chest = named('가슴', '40', '20'), legs = named('Leg press', '90', '2');
  legs.blocks[0][0].sets[0].id = chest.blocks[0][0].sets[0].id;
  assert.equal(setCounts(apply(legs, on(chest, press(1, 'done', '가슴1'))).blocks).done, 0);
  assert.equal(isDone(apply(first, on(first, press(1, 'done', 'a1')), notes(first, { a: 1 })), 'a1'), false);
  // One skipped since comes round again by a button of its own.
  const skipped = applyPress(first, press(1, 'skip', 'a1'));
  assert.equal(isDone(apply(skipped, on(first, press(2, 'done', 'a1'))), 'a1'), false);
  assert.equal(isDone(applyPress(skipped, press(2, 'done', 'a1')), 'a1'), true);
  // Its rest is no matter of what the button said, nor is another set.
  assert.equal(isDone(apply(change({ sets: [{ ...one, seconds: 5 }, { ...two, kg: '1' }] }), on(first, press(1, 'done', 'a1'))), 'a1'), true);
});

test('a long name is cut, never the numbers', () => {
  const d = begin({ ['가'.repeat(74)]: [set(90, '60', '12')], ['나'.repeat(20)]: [set(90, '60', '12')] });
  const [long, short] = steps(d).map(row => row[4]);
  assert.match(long, /^1세트 · 60 kg × 12회 · 가+…$/);
  assert.equal(long.length, 90);
  assert.equal(short, '1세트 · 60 kg × 12회 · ' + '나'.repeat(20));
});

test('any id a file brings back is told and noted whole', () => {
  const odd = 'a\tb\nc,d%2ce#p3:x', d = begin({ a: [set(), set(), set()] });
  d.blocks[0][0].sets[0].id = odd;
  assert.deepEqual(steps(d).map(row => row.length), [5, 5, 5]);
  const skipped = applyPress(d, press(1, 'skip', odd));
  assert.deepEqual([pointer(skipped.selected), at(skipped)], [{ at: null, through: 1, skipped: [odd] }, 'a2']);
  assert.equal(workoutSteps(skipped, [], IDLE)!.split('\n')[0].split('\t').length, 5);
  assert.equal(at({ ...d, selected: point(null, odd) }), odd);
  assert.equal(isDone(applyPress({ ...d, selected: point(null, odd) }, press(1, 'done', odd)), odd), true);
});

test('no id can be taken for the note of a skipped set', () => {
  let d = begin({ a: [set(), set()] });
  const odd = 'b#p3:x';
  d.blocks[0][0].sets.forEach((s, i) => { s.id = [odd, 'b'][i]; });
  d = applyPresses(d, [press(1, 'skip', odd), press(2, 'skip', 'b')]);
  assert.deepEqual([at(d), pointer(d.selected).skipped], [odd, [odd, 'b']]);
  d = applyPress(d, press(3, 'skip', odd));
  assert.deepEqual([at(d), pointer(d.selected)], ['b', { at: null, through: 3, skipped: ['b', odd] }]);
});

test('each press counts once: twice, late, together with a check in the app, or after a restart', () => {
  const first = begin({ a: [set(), set()] });
  const done = press(1, 'done', 'a1');
  const d = applyPress(first, done);
  assert.equal(applyPress(d, done), d);
  // Checked in the app a moment before. A press never takes a check back.
  const checked = applyPress(mark(first, 'a1', start + 1), press(1, 'done', 'a1', start + 2));
  assert.equal(isDone(checked, 'a1'), true);
  assert.equal(isDone(checked, 'a2'), false);
  assert.equal(checked.rest?.start, start + 1);
  // Saved, but the app ended before it could say so: read from the disk, the draft knows.
  const book = saveLive(new Map(), d, undefined);
  const page = workoutPages.readPage(liveKey, JSON.parse(JSON.stringify(book.get(liveKey)!.pending)));
  const again = liveOf(new Map([[liveKey, { revision: 0, pending: page }]]))!;
  assert.deepEqual(applyPress(again, done), again);
});

test('a warm-up is done by its button only while it is the set to do', () => {
  const d = { ...begin({ a: [set(5), set(10), set(20)] }), selected: 'a1' }, meta = notes(d, { a: 1 });
  const done = on(d, press(1, 'done', 'a1'), meta);
  assert.equal(isDone(apply(d, done, meta), 'a1'), true);
  assert.equal(isDone(apply({ ...d, selected: null }, done, meta), 'a1'), false);
});

test('건너뛰기 in a rest ends that rest and no other', () => {
  const d = applyPress(begin({ a: [set(90), set(0), set()] }), press(1, 'done', 'a1', start + 5));
  const over = applyPress(d, press(2, 'rest', String(start + 5)));
  assert.equal(over.rest, null);
  assert.deepEqual({ ...over, rest: d.rest, selected: d.selected }, d);
  assert.deepEqual(applyPress(d, press(2, 'rest', String(start + 4))).rest, d.rest);
  const open = applyPress(over, press(3, 'done', 'a2', start + 99));
  assert.deepEqual(open.rest, { from: 'a2', start: start + 99, end: null });
  assert.equal(applyPress(open, press(4, 'rest', String(start + 99))).rest, null);
});

test('an older app reads a workout with skipped sets, and starts it from its first open set', () => {
  const d = applyPresses(begin({ a: [set(), set()] }), [press(1, 'skip', 'a1')]);
  assert.equal(typeof d.selected, 'string');
  // Its rule for the set to do: the one named so, else the first open one.
  const sets = d.blocks.flat().flatMap(ex => ex.sets);
  assert.equal((sets.find(s => s.id === d.selected) ?? sets.find(s => !s.done))?.id, 'a1');
  const book = saveLive(new Map(), d, undefined);
  const [entry] = history(finish(book, d, false, start + HOUR));
  assert.deepEqual(entry.blocks[0][0][1].map(s => s[3]), [false, false]);
});

test('Android is told the open sets in their order, with what each will record', () => {
  const d = begin({ a: [set(10, '', ''), set(20, '60')], b: [set(30, '2.5', '')] }, { 'c\td': [set(0, '', '30')] });
  const prints = steps(d).map(row => row[3]);
  assert.deepEqual(prints.map(decodeURIComponent), ['a,회,work', 'b,회,work', 'a,회,work', 'c\td,회,work']);
  assert.equal(workoutSteps(d, notes(d, {}, ['c d']), IDLE), [
    `1\t0\t${IDLE}\t\t`, 'a1\t0.0\t10\t?\t1세트 · a', 'b1\t0.0\t30\t?\t1세트 · 2.5 kg · b', 'a2\t0.1\t20\t?\t2세트 · 60 kg × 8회 · a',
    'c%09d1\t1.0\t0\t?\t1세트 · 30회 · c d',
  ].join('\n').replace(/\?/g, () => prints.shift()!));
  const plank = begin({ a: [set(30, '', '45')] });
  assert.ok(workoutSteps(plank, notes(plank, {}, ['a']), IDLE)!.endsWith('\t1세트 · 45초 · a'));
  assert.equal(workoutSteps({ ...d, blocks: [] }, [], IDLE), `0\t0\t${IDLE}\t\t`);
  // A warm-up has no turn, and is told of only while it is the set to do.
  const warm = begin({ a: [set(5), set(10)] });
  const meta = notes(warm, { a: 1 });
  assert.deepEqual(workoutSteps(warm, meta, IDLE)!.split('\n').slice(1).map(row => row.split('\t')[0]), ['a2']);
  assert.deepEqual(workoutSteps({ ...warm, selected: 'a1' }, meta, IDLE)!.split('\n').slice(1).map(row => row.split('\t').slice(0, 2)),
    [['a1', '-'], ['a2', '0.0']]);
});

const plain = (draft: Draft, exercises = notes(draft)): ProgramDraft => ({ version: 1, date: '2026-03-01', draft, exercises });
const orb = (draft: Draft, exercises = notes(draft)): ProgramDraft => ({ ...plain({ ...draft, source: null }, exercises),
  program: { id: 'orb', day: { block: 1, week: 1, day: 1 }, expectedCursorId: 'p' } });
const empty = (): WorkoutPair => ({ workouts: new Map(), programs: new Map() });

test('the status bar gets the sets only from an app that has the buttons, and once the warm-ups are known', () => {
  const d = begin({ a: [set(5), set(10)] }), meta = notes(d, { a: 1 });
  const { workouts, programs } = saveRegularDraft(empty(), plain(d, meta));
  const pill = workoutPill({ workouts, programs }, start, true)!;
  assert.deepEqual(pill.steps!.split('\n').slice(1).map(row => row.split('\t')[0]), ['a2']);
  assert.deepEqual([pill.alertTitle, pill.alertBody], [restAlert.title, restAlert.body]);
  assert.equal(workoutPill({ workouts, programs }, start)!.steps, undefined);
  assert.equal(workoutPill({ workouts, programs: undefined }, start, true)!.steps, undefined);
  // A book that cannot be read may hold what is a warm-up, or the workout that really runs.
  assert.equal(workoutPill({ workouts, programs: null }, start, true)!.steps, undefined);
  const running = saveProgramDraft(new Map(), orb(d, meta));
  assert.equal(workoutPill({ workouts: null, programs: running }, start, true)!.steps, undefined);
  // Changed by an older app, its notes are of another workout.
  const other = saveLive(workouts, { ...d, lastAction: start + 1 }, d.id);
  assert.equal(workoutPill({ workouts: other, programs }, start, true)!.steps, undefined);
  assert.equal(workoutPill({ workouts: new Map(), programs: running }, start, true)!.steps, pill.steps);
});

/** An app with a saved workout, and Android with its presses. */
function phone(first = begin({ a: [set(), set(), set()] }), pair: WorkoutPair = { ...empty(), workouts: saveLive(new Map(), first, undefined) }) {
  const kept = readRunning(pair, first.id)!;
  let list: WorkoutPress[] = [], held: Promise<void> | undefined;
  const all = new Map<string, RunningDraft>();
  const it = {
    first, pair, broken: false, deaf: 0, wrote: 0, answered: [] as number[], during: () => {},
    press(...more: ReturnType<typeof press>[]) {
      list = [...list, ...more.map(row => on(kept.draft, { ...row, session: row.session.includes(' ') ? row.session : sessionName('me', row.session === 's' ? first.id : row.session) }, kept.exercises))];
    },
    kept: () => readRunning(it.pair, first.id)!,
    draft: () => it.kept().draft,
    left: () => list.length,
    waiting: () => list,
    /** As it is, print and all. */
    keep(row: WorkoutPress) { list = [...list, row]; },
    /** Told of a write as it begins; what that returns is called once it is on the disk. */
    writes: (): (() => void) => () => {},
    /** Holds each write up until the returned function is called. */
    hold() {
      const { promise, resolve } = Promise.withResolvers<void>();
      held = promise;
      return () => { held = undefined; resolve(); };
    },
    async change(fn: (pair: WorkoutPair) => WorkoutPair) {
      await held;
      if (it.broken) throw new Error('disk');
      it.wrote++;
      it.pair = fn(it.pair);
      it.during();
    },
    presses: createPresses({
      workoutPresses() { if (it.deaf) { it.deaf--; throw new Error('busy'); } return list; },
      workoutPressesDone(ns) { it.answered.push(...ns); list = list.filter(row => !ns.includes(row.n)); },
    }),
    /** The workout as each screen and each press gets it (runningStore.ts). */
    find(id: string) {
      const kept = readRunning(it.pair, id);
      if (!kept) return null;
      const there = all.get(id);
      there?.reread(kept);
      if (there) return there;
      const mine = it.process, made: RunningDraft = createRunning(kept, {
        async write(where, { draft, meta }) {
          const done = it.writes();
          await it.change(now => {
            if (it.process !== mine) throw new Error('gone');
            const next = keepRunning(now, where, draft, meta);
            done();
            return next;
          });
          const kept = readRunning(it.pair, id)!;
          return { draft: kept.draft, exercises: where.place === 'plain' ? [] : kept.exercises };
        },
        note: async () => {},
        presses: () => it.presses.read('me', id), answer: rows => it.presses.done(rows),
      }, () => { all.delete(id); });
      all.set(id, made);
      return made;
    },
    open: () => it.find(first.id)!,
    kepts: () => all.size,
    /** The process ends. What it was still writing is not written. */
    kill() { all.clear(); it.process++; },
    process: 0,
    /** Until nothing is being saved any more. */
    async rest() { for (const one of all.values()) await one.catchUp(); await null; },
    apply: (owner = 'me') => it.presses.apply(owner, async () => it.find),
    finish: (last = false, end = start + HOUR) => it.open().screen().end(({ draft, meta }, where) => it.change(now =>
      finishRunning(keepRunning(now, where, draft, meta), where.place, draft, Math.max(last ? 0 : end, draft.lastAction), false, false))),
    ended: () => history(it.pair.workouts).find(entry => entry.id === first.id),
  };
  return it;
}
const checked = (d: Draft) => d.blocks.flat().flatMap(ex => ex.sets.map(s => s.done));
/** A tap on a screen that shows what is there. If a press came before it, it is dropped, and made again on the new screen. */
const check = async (it: RunningDraft, id: string, when = start) => {
  for (let taps = 0; taps < 2; taps++) {
    const screen = it.screen();
    if (screen.fresh()) return screen.update(now => changed(now, mark(now.draft, id, when, now.warmups)));
    if (it.shown().closed) return;
  }
};
const turn = () => new Promise(done => { setImmediate(done); });

test('a press goes into the workout wherever that is kept: plain, with notes, in a program', async () => {
  const d = begin({ a: [set(5), set(10), set(20)] }), meta = notes(d, { a: 1 });
  for (const pair of [undefined, saveRegularDraft(empty(), plain(d, meta)), { ...empty(), programs: saveProgramDraft(new Map(), orb(d, meta)) }]) {
    const app = phone(d, pair);
    app.press(press(1, 'done', 'a2', start + 5), press(2, 'rest', String(start + 5), start + 9));
    await app.apply();
    const { draft, exercises, sure } = app.kept();
    assert.deepEqual([app.left(), isDone(draft, 'a2'), draft.rest, pointer(draft.selected).through, sure], [0, true, null, 2, true]);
    assert.equal(at(draft, warmupIds(exercises)), pair ? 'a3' : 'a1');
  }
});

test('a press is answered only once it is saved, and what cannot be saved waits', async () => {
  const app = phone();
  app.press(press(1, 'done', 'a1'), press(2, 'skip', 'a2'));
  app.broken = true;
  await app.apply();
  assert.deepEqual([app.answered, app.left(), app.open().shown().failed, checked(app.draft())], [[], 2, true, [false, false, false]]);
  app.broken = false;
  await Promise.all([app.apply(), app.apply()]);
  assert.deepEqual([app.answered, app.wrote, at(app.draft())], [[1, 2], 1, 'a3']);
  // One that comes in the middle is not left lying.
  app.during = () => { app.during = () => {}; app.press({ ...press(4, 'rest', String(start + 180_000)) }); void app.apply(); };
  app.press(press(3, 'done', 'a3'));
  await app.apply();
  await turn();
  assert.deepEqual([app.answered.at(-1), app.left(), app.draft().rest, app.kepts()], [4, 0, null, 1]);
});

test('a save answers only the presses it holds, not those that came while it was written', async () => {
  const app = phone();
  app.press(press(1, 'done', 'a1'));
  const release = app.hold(), applied = app.apply();
  await turn();
  app.press(press(2, 'done', 'a2'));
  app.open().now();
  app.during = () => { app.broken = true; };
  release();
  await applied;
  await turn();
  assert.deepEqual([app.answered, app.left(), checked(app.draft())], [[1], 1, [true, false, false]]);
});

test('a workout of which nothing can be said keeps its presses', async () => {
  const app = phone();
  app.press(press(1, 'done', 'a1'));
  await app.presses.apply('me', async () => () => undefined);
  assert.equal(app.left(), 1);
  await app.presses.apply('me', async () => () => null);
  assert.equal(app.left(), 0);
});

test('a press for a workout that is over is dropped, those for the next one are not', async () => {
  const app = phone();
  app.press(press(1, 'done', 'a1', start, 'gone'), press(2, 'done', 'a1'), press(3, 'done', 'a2'));
  await app.apply();
  assert.deepEqual([app.answered, checked(app.draft()), app.left()], [[1, 2, 3], [true, true, false], 0]);
});

test('a press waits for the account it was made in', async () => {
  const app = phone();
  app.press(press(1, 'done', 'a1', start, 'her ' + app.first.id), press(2, 'done', 'a1'));
  await app.apply();
  assert.deepEqual([app.answered, app.left(), app.presses.read('me'), app.presses.read('her').length], [[2], 1, [], 1]);
  await app.finish();
  assert.equal(app.left(), 1);
  await app.apply('her');
  assert.equal(app.left(), 0);
});

test('a check and a press while a save is still going on are both saved', async () => {
  const app = phone();
  app.press(press(1, 'done', 'a1'));
  let release = app.hold();
  const applied = app.apply();
  await turn();
  void check(app.open(), 'a2');
  release();
  await applied;
  await turn();
  assert.deepEqual([app.answered, checked(app.draft())], [[1], [true, true, false]]);
  const it = app.open();
  app.press(press(2, 'skip', 'a3'));
  await app.apply();
  // Changes made while a save goes on are one save after it.
  release = app.hold();
  const wrote = app.wrote;
  void check(it, 'a3');
  await turn();
  void check(it, 'a1');
  void check(it, 'a2');
  release();
  await it.catchUp();
  assert.deepEqual([checked(app.draft()), app.wrote - wrote], [[false, false, true], 2]);
  // Asked while the last save still goes on, it saves nothing twice.
  release = app.hold();
  void check(it, 'a1');
  await turn();
  it.now();
  release();
  await it.catchUp();
  assert.equal(app.wrote - wrote, 3);
  // A memo or tip that could not be kept says so until the next save.
  it.screen().fail();
  await it.catchUp();
  assert.deepEqual([it.shown().failed, app.wrote - wrote], [false, 4]);
});

test('the first letter counts in an editor that was made after the last letter of another', async () => {
  const app = phone(), memo = () => app.draft().blocks[0][0].memo, it = app.open(), id = app.first.blocks[0][0].id;
  const type = (screen: Screen, text: string) => screen.memos.update(id, text, () => {});
  const before = it.screen();
  type(before, 'A');
  app.press(press(1, 'done', 'a1'));
  await app.apply();
  const after = it.screen();
  app.press(press(2, 'rest', String(start)));
  it.now();
  assert.equal(after.stale(), true);
  type(after, 'AB');
  await it.catchUp();
  assert.equal(memo(), 'AB');
  // The one before it knows nothing of that.
  type(before, 'AC');
  await it.catchUp();
  assert.equal(memo(), 'AB');
});

test('what could not be saved outlives its screen, and is saved with the next change', async () => {
  const app = phone();
  app.broken = true;
  await check(app.open(), 'a1').catch(() => {});
  assert.deepEqual([app.open().shown().failed, checked(app.open().shown().draft)], [true, [true, false, false]]);
  app.broken = false;
  await app.open().catchUp();
  assert.deepEqual([checked(app.draft()), app.open().clean()], [[true, false, false], true]);
});

test('a workout ends with all that was pressed, and only that is answered', async () => {
  for (const last of [false, true]) {
    const app = phone();
    void check(app.open(), 'a1');
    app.press(press(1, 'done', 'a2', start + 5 * HOUR));
    const release = app.hold(), finishing = app.finish(last, start + 6 * HOUR);
    await turn();
    assert.equal(app.open().screen().fresh(), false);
    release();
    // One more, after the last look: the workout is over.
    app.during = () => { if (app.ended()) app.press(press(2, 'done', 'a3')); };
    await finishing;
    assert.deepEqual([app.ended()!.blocks[0][0][1].map(s => s[3]), app.ended()!.end], [[true, true, false], last ? start + 5 * HOUR : start + 6 * HOUR]);
    assert.deepEqual([app.answered, app.left()], [[1], 1]);
    await app.apply();
    assert.deepEqual([app.answered, app.kepts()], [[1, 2], 0]);
  }
});

test('while Android cannot say what was pressed, or the disk fails, the workout runs on', async () => {
  const app = phone();
  app.press(press(1, 'done', 'a1'));
  app.deaf = 2;
  await assert.rejects(app.finish());
  app.broken = true;
  await assert.rejects(app.finish());
  assert.deepEqual([app.answered, app.ended(), app.open().shown().ending, app.open().shown().failed], [[], undefined, false, true]);
  app.broken = false;
  app.deaf = 1;
  await app.finish();
  assert.deepEqual([app.answered, app.ended()!.blocks[0][0][1].map(s => s[3])], [[1], [true, false, false]]);
  const other = phone();
  other.deaf = 2;
  const discard = () => other.open().screen().end((_now, where) => other.change(pair => dropRunning(pair, where.place, other.first.id)));
  await assert.rejects(discard());
  assert.equal(other.draft().id, other.first.id);
  await discard();
  assert.equal(liveOf(other.pair.workouts), null);
});

test('while the book of its notes has not been read a workout is not touched', async () => {
  const d = begin({ a: [set(5), set(10, '20', '30'), set(20)] }), meta = notes(d, { a: 1 }, ['a']);
  for (const programs of [null, undefined]) {
    const app = phone(d, saveRegularDraft(empty(), plain(d, meta))), { pair } = app;
    app.press(press(1, 'done', 'a2'), press(2, 'done', 'a3'));
    app.pair = { ...pair, programs: programs! };
    const it = app.open();
    await app.apply();
    await check(it, 'a2');
    assert.equal(it.screen().fresh(), false);
    assert.deepEqual([app.left(), app.wrote, app.kept().locked, it.shown().closed, it.shown().draft], [2, 0, true, 'notes', d]);
    // Its screen stays open, and has them once they can be read again.
    app.pair = pair;
    await app.apply();
    assert.deepEqual([app.left(), checked(app.draft()), it.shown().noted, it.shown().closed], [0, [false, true, true], true, '']);
  }
});

test('with its notes damaged for good a workout goes on without them, takes the presses that fit, and leaves them alone', async () => {
  const d = { ...begin({ a: [set(5), set(10, '20', '30'), set(20), set()] }), selected: 'a1' }, meta = notes(d, { a: 1 }, ['a']);
  const newer = new Map([[programLiveKey, { revision: 0, pending: '{"version":2}' }]]);
  for (const programs of [unreadable, newer]) {
    const app = phone(d, saveRegularDraft(empty(), plain(d, meta)));
    app.pair = { ...app.pair, programs };
    // The second and the third are sets of another exercise now.
    app.press(press(1, 'done', 'a1'));
    app.keep({ ...press(2, 'done', 'a2', start, sessionName('me', d.id)), print: 'b,회,work' });
    app.keep({ ...press(3, 'skip', 'a3', start, sessionName('me', d.id)), print: 'b,회,work' });
    app.keep({ ...press(4, 'done', 'gone', start, sessionName('me', d.id)), print: 'a,회,work' });
    const it = app.open();
    assert.deepEqual([it.now().closed, checked(it.shown().draft)], ['', [true, false, false, false]]);
    await check(it, 'a4');
    assert.deepEqual([app.left(), pointer(app.draft().selected).skipped, checked(app.draft())], [0, [], [true, false, false, true]]);
    // The status bar has its clock and its alert, and no buttons.
    const pill = workoutPill(app.pair, start, true)!;
    assert.deepEqual([pill.session, pill.restStart, !!pill.alertTitle, 'steps' in pill], [d.id, app.draft().rest!.start, true, false]);
    app.press(press(5, 'done', 'a3'));
    await app.finish();
    assert.deepEqual([app.ended()!.blocks[0][0][1].map(s => s[3]), liveOf(app.pair.workouts), app.left()], [[true, false, true, true], null, 0]);
    // The next one starts, is left, and nothing of it reaches that book.
    const next = { ...d, id: 'next' };
    app.pair = { ...app.pair, workouts: saveLive(app.pair.workouts, next, undefined) };
    await check(app.find('next')!, 'a1');
    assert.deepEqual(checked(liveOf(app.pair.workouts)!), [true, false, false, false]);
    await app.find('next')!.screen().end((_now, where) => app.change(now => dropRunning(now, where.place, 'next')));
    assert.deepEqual([liveOf(app.pair.workouts), app.pair.programs === programs], [null, true]);
  }
});

test('a workout an older app has changed goes on without its notes, and takes only presses for the same exercise', async () => {
  const d = begin({ a: [set(5), set(10, '20', '30'), set(20)] }), meta = notes(d, { a: 1 }, ['a']);
  const app = phone(d, saveRegularDraft(empty(), plain(d, meta)));
  app.press(press(1, 'done', 'a2'), press(2, 'done', 'a3'));
  const [[ex]] = d.blocks, [first, second, third] = ex.sets;
  // Other numbers, and another exercise for the last set.
  const other = { ...d, lastAction: start + 1, blocks: [[{ ...ex, sets: [first, { ...second, kg: '1' }] }, { ...ex, id: 'b', name: 'b', sets: [third] }]] };
  app.pair = { ...app.pair, workouts: saveLive(app.pair.workouts, other, d.id) };
  assert.deepEqual([app.kept().sure, app.kept().locked], [false, false]);
  await app.apply();
  assert.deepEqual([app.left(), checked(app.draft())], [0, [false, true, false]]);
  await app.finish();
  assert.deepEqual(app.ended()!.blocks[0].map(ex => ex[1].map(s => s[3])), [[false, true], [false]]);
});

test('a press on the numbers of before counts for those typed since, and its rest goes on', async () => {
  for (const programs of [false, true]) for (const kind of ['done', 'skip'] as const) {
    const d = begin({ a: [set(60), set(90)] }), meta = notes(d);
    const app = phone(d, programs ? { ...empty(), programs: saveProgramDraft(new Map(), orb(d, meta)) } : saveRegularDraft(empty(), plain(d, meta)));
    // Its write takes a while. Android shows the number of before until then, and starts the rest.
    const release = app.hold(), saved = app.open().screen().update(v => changed(v, { ...v.draft, blocks: v.draft.blocks.map(g => g.map(ex =>
      ({ ...ex, sets: ex.sets.map(s => s.id === 'a1' ? { ...s, kg: '25' } : s) }))) }));
    app.press(press(1, kind, 'a1'));
    const applied = app.apply();
    release();
    await Promise.all([saved, applied]);
    const [one] = app.draft().blocks[0][0].sets;
    assert.deepEqual([one.kg, one.done, app.left(), at(app.draft())], ['25', kind === 'done', 0, 'a2']);
    assert.deepEqual(app.draft().rest, kind === 'done' ? { start: start + 60_000, end: start + 120_000, from: 'a1' } : null);
  }
});

test('it is closed only as long as the last answer is missing', async () => {
  const app = phone(), it = app.open();
  app.press(press(1, 'done', 'a1'));
  app.deaf = 2;
  await check(it, 'a2');
  assert.deepEqual([it.shown().closed, checked(it.shown().draft), app.wrote], ['presses', [false, false, false], 0]);
  // Asked twice each time, and the second answer counts.
  await turn();
  app.deaf = 1;
  await check(it, 'a2');
  assert.deepEqual([it.shown().closed, checked(it.shown().draft), app.answered], ['', [true, true, false], [1]]);
  // Closed or open again, it is no change: no screen is made anew for it.
  await turn();
  const screen = it.screen();
  app.deaf = 2;
  assert.equal(it.now().closed, 'presses');
  assert.equal(it.now().closed, '');
  assert.equal(screen.stale(), false);
});

/**
 * The rule in full, against a model that knows nothing but the order things happened in: whatever is pressed, done on
 * either of two screens, not readable, not written or cut off in between, each press that was right counts once. All taps
 * on a screen count, also several before it is drawn again, until something else changes the workout: then none does. An app that ends before it has saved forgets what was
 * done in it, never what was pressed.
 */
test('any course of presses and things done in the app gives the record of doing them one after the other', async () => {
  type Did = { press?: WorkoutPress; id: string; what: 'done' | 'skip' | 'rest' | 'check' | 'choose' | 'kg' | 'digit' | 'all' | 'undo' | 'memo'; text?: string; when: number; loose?: boolean };
  type Told = { kg: string; done: number; skipped: boolean };
  const COURSES = Number(process.env.COURSES ?? 10_000);
  let seed = 11;
  const random = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const typed = (kg: string, digit: string) => (kg + digit).slice(-4);
  /** What is so once all of `did` was done in turn. */
  function model(first: Draft, did: Did[]) {
    const sets = new Map(first.blocks.flat().flatMap(ex => ex.sets.map(s => [s.id, { kg: s.kg, done: 0, skipped: false } as Told])));
    const memos = new Map(first.blocks.flat().map(ex => [ex.name, '']));
    /** The set done last. Taken back, a skipped one is skipped again. */
    let last: { set: Told; skipped: boolean } | undefined;
    /** Those of 모두 완료, for its 되돌리기. */
    let all: { was: [Told, Told][]; last: typeof last } | undefined;
    const done = (set: Told, when: number) => { last = { set, skipped: set.skipped }; Object.assign(set, { done: when, skipped: false }); };
    for (const { press, id, what, text, when, loose } of did) {
      const set = sets.get(id)!;
      if (press) {
        if (what === 'rest') continue;
        const name = first.blocks.flat().find(ex => ex.sets.some(s => s.id === id))?.name;
        const print = [name, '회', 'work'].join(',') + (set.skipped ? '*' : '');
        if (set.done || (loose ? !press.print.startsWith(name + ',') : press.print !== print)) continue;
        if (what === 'skip') set.skipped = true;
        else done(set, when);
      } else if (what === 'memo') memos.set(id, text!);
      else if (what === 'kg') set.kg = text!;
      else if (what === 'digit') set.kg = typed(set.kg, text!);
      else if (what === 'choose') { if (!set.done) set.skipped = false; }
      else if (what === 'all') {
        const open = [...sets].filter(([key, s]) => key.startsWith(id[0]) && !s.done).map(([, s]) => s);
        all = { was: open.map(s => [s, { ...s }]), last };
        for (const s of open) Object.assign(s, { done: when, skipped: false });
        last = undefined;
      } else if (what === 'undo') {
        for (const [s, { done, skipped }] of all!.was) Object.assign(s, { done, skipped });
        last = all!.last;
      } else if (!set.done) done(set, when);
      else {
        Object.assign(set, { done: 0, skipped: last?.set === set && last.skipped });
        if (last?.set === set) last = undefined;
      }
    }
    return { sets, memos };
  }
  /**
   * An editor of the workout: what it made of its own accord (the open keypad, what 되돌리기 is for), and its handlers of
   * the last render and of one before it. `saw`, `through`: the newest there was as it was drawn or changed it, by the
   * test's own count. `taps`: those since it was drawn.
   */
  type Editor = { made: number; screen: Screen; frozen: boolean; saw: number; through: number; taps: number; pad?: string; bulk?: BulkUndo; now: Screen; old: Screen };
  const seen = { presses: 0, closed: 0, kills: 0, broken: 0, unread: 0, damaged: 0, stale: 0, taken: 0, dropped: 0, returned: 0, renewed: 0, undone: 0, digits: 0, together: 0, memos: 0, lateMemos: 0, others: 0 };
  for (let course = 0; course < COURSES; course++) {
    const names = ['a', 'b', 'c'].slice(0, 1 + random(3)), groups: Record<string, Row[]>[] = [];
    for (const name of names) {
      const rows = Array.from({ length: 1 + random(3) }, () => set([0, 30, 90][random(3)]));
      if (groups.length && random(2)) groups.at(-1)![name] = rows;
      else groups.push({ [name]: rows });
    }
    const first = begin(...groups), ids = first.blocks.flat().flatMap(ex => ex.sets.map(s => s.id));
    const meta = notes(first), noted = !!random(2);
    const app = phone(first, noted ? saveRegularDraft(empty(), plain(first, meta)) : undefined);
    let did: Did[] = [], saved = 0, n = 0, now = start, version = 0;
    /** The book of its notes: not read this time, or damaged, in which case it stays as it is. */
    let hidden: WorkoutPair['programs'] | undefined, notesAre = 'read' as 'read' | 'unread' | 'damaged';
    const turnTo = (now: typeof notesAre) => {
      if (notesAre === 'read') hidden = app.pair.programs;
      else if (notesAre === 'damaged') assert.equal(app.pair.programs, unreadable);
      app.pair = { ...app.pair, programs: now === 'read' ? hidden! : now === 'unread' ? undefined! : unreadable };
      if (notesAre !== now) version++;
      notesAre = now;
      app.open();
      // Without its notes a press need only fit the name.
      for (const row of did.slice(saved)) if (row.press) row.loose = !app.kept().sure;
    };
    /** How much of `did` each write holds. */
    app.writes = () => { const all = did, count = did.length; return () => { if (all === did) saved = count; }; };
    const through = () => pointer(app.open().shown().draft.selected).through;
    let editors: Editor[] = [];
    /** Which editor typed each memo last, and when that was, in the order of all letters and all editors made. */
    const writers = new Map<string, { screen: Screen; at: number }>();
    let order = 0;
    function draw(ed: Editor) {
      if (ed.screen.stale()) {
        Object.assign(ed, { made: ++order, screen: app.open().screen(), pad: undefined, bulk: undefined });
        seen.renewed++;
      }
      Object.assign(ed, { saw: version, through: through(), old: ed.now });
      ed.now = ed.screen;
      ed.taps = 0;
      if (!random(3)) ed.old = ed.now;
    }
    const show = (at: number) => {
      if (editors[at]) return editors[at];
      const screen = app.open().screen();
      app.open().now();
      editors[at] = { made: ++order, screen, frozen: false, saw: 0, through: 0, taps: 0, now: screen, old: screen };
      draw(editors[at]);
      return editors[at];
    };
    const say = () => {
      const { sets, memos } = model(first, did);
      return [...sets].map(([id, s]) => id + ' ' + s.kg + ' ' + (s.done ? 'x' : s.skipped ? '-' : 'o')).concat([...memos].map(row => row.join(' '))).join('\n');
    };
    const is = (d: Draft) => {
      const { skipped } = pointer(d.selected);
      return d.blocks.flat().flatMap(ex => ex.sets.map(s => s.id + ' ' + s.kg + ' ' + (s.done ? 'x' : skipped.includes(s.id) ? '-' : 'o')))
        .concat(d.blocks.flat().map(ex => ex.name + ' ' + (ex.memo ?? ''))).join('\n');
    };
    const label = () => 'course ' + course + '\n' + JSON.stringify(did);
    /** What Android shows: what was saved last, or what stood a moment before, with its own presses. */
    let shown = first;
    for (let i = 4 + random(16); i > 0; i--) {
      now += random(9) ? random(40_000) : -random(2 * HOUR);
      if (random(4)) shown = app.draft(); else seen.stale++;
      const kind = random(16), id = ids[random(ids.length)];
      if (kind < 5) {
        const d = app.waiting().reduce((next, row) => apply(next, row, noted ? meta : []), shown);
        const set = current(d)?.set.id;
        const what = d.rest && (d.rest.end === null || d.rest.end > now) && random(3) ? 'rest' as const : random(3) ? 'done' as const : 'skip' as const;
        if (what !== 'rest' && !set) continue;
        const row = on(d, press(++n, what, what === 'rest' ? String(d.rest!.start) : set!, now, sessionName('me', first.id)), noted ? meta : []);
        app.keep(row);
        did.push({ press: row, id: row.key, what, when: now, loose: !app.kept().sure });
        seen.presses++;
        // Heard at once, or late.
        if (random(2)) void app.apply();
      } else if (kind < 11) {
        const ed = show(random(2)), from = random(4) ? ed.now : ed.old;
        const mine = from === ed.screen, what = mine && ed.bulk && random(2) ? 'undo' as const : (['check', 'check', 'choose', 'digit', 'digit', 'all', 'all'] as const)[random(7)];
        if (what === 'digit' && !ed.pad) {
          // Opened while it is on the screen. That changes nothing.
          if (mine) ed.pad = id;
          continue;
        }
        const newest = mine && ed.saw === version && ed.through === n;
        if (!random(5)) app.deaf = 2;
        const took = from.fresh(), { closed } = from.shown();
        app.deaf = 0;
        assert.equal(took, newest && !closed, label());
        if (closed) seen.closed++;
        else seen[took ? 'taken' : 'dropped']++;
        if (!took) continue;
        // On the workout as it is by now, whatever was drawn.
        const { draft: d } = from.shown(), real = d.blocks.flat().flatMap(ex => ex.sets).find(s => s.id === id)!, active = current(d)?.exercise.name;
        if ((what === 'choose' && real.done) || (what === 'all' && !active)) continue;
        const act = (next: Draft, row: Omit<Did, 'when'>, bulk?: BulkUndo) => {
          did.push({ ...row, when: now });
          void from.update(v => changed(v, next));
          ed.saw = ++version;
          if (ed.taps++) seen.together++;
          ed.bulk = bulk;
        };
        if (what === 'check') act(mark(d, id, now), { id, what });
        else if (what === 'choose') act({ ...d, selected: point(d.selected, id) }, { id, what }, ed.bulk);
        else if (what === 'all') {
          const result = completeRemaining(d, now)!;
          act(result.next, { id: active!, what }, result.before);
        } else if (what === 'undo') {
          act(undoRemaining(d, ed.bulk!), { id, what });
          seen.undone++;
        } else {
          const digit = String(1 + i % 9);
          act({ ...d, blocks: d.blocks.map(g => g.map(ex => ({ ...ex, sets: ex.sets.map(s => s.id === ed.pad ? { ...s, kg: typed(s.kg, digit) } : s) }))) },
            { id: ed.pad!, what, text: digit }, ed.bulk);
          seen.digits++;
        }
      } else if (kind === 11) {
        const ed = show(random(2));
        ed.frozen = !ed.frozen;
        if (!ed.frozen) {
          app.open().now();
          const { screen } = ed, same = ed.saw === version && ed.through === n;
          if (!screen.shown().closed) assert.equal(screen.stale(), !same, label());
          if (same) seen.returned++;
        }
      } else if (kind === 12) {
        app.broken = !random(3);
        if (app.broken) seen.broken++;
        if (random(2)) {
          app.kill();
          editors = [];
          writers.clear();
          seen.kills++;
          // Unsaved, what was done in the app is gone. What was pressed is not.
          did = [...did.slice(0, saved), ...did.slice(saved).filter(row => row.press)];
          turnTo(noted ? (['read', 'unread', 'damaged'] as const)[random(3)] : 'read');
          if (notesAre !== 'read') seen[notesAre]++;
        }
      } else if (kind === 13) {
        if (notesAre === 'unread') turnTo('read');
        await app.apply();
      } else if (kind === 14) {
        // A letter counts wherever it is typed, unless that memo has been typed somewhere else since this editor was made.
        const ed = show(random(2)), { screen } = ed, name = names[random(names.length)], text = 'm' + i;
        const newest = ed.saw === version && ed.through === through(), last = writers.get(name);
        if (app.open().shown().closed) continue;
        screen.memos.update(first.blocks.flat().find(ex => ex.name === name)!.id, text, () => {});
        if (!newest) seen.lateMemos++;
        if (!newest && last && last.screen !== screen && last.at > ed.made) continue;
        writers.set(name, { screen, at: ++order });
        did.push({ id: name, what: 'memo', text, when: now });
        version++;
        if (newest) ed.saw = version;
        seen.memos++;
      } else {
        // From another phone, or taken back in another place.
        await app.rest();
        if (random(3) || app.broken || notesAre !== 'read' || app.left() || !app.open().clean()) continue;
        const { draft, exercises, ...where } = app.kept();
        const text = String(100 + i), memo = !!random(2), name = memo ? id[0] : id;
        const next = { ...draft, blocks: draft.blocks.map(g => g.map(ex => memo ? { ...ex, ...ex.name === name && { memo: text } } :
          { ...ex, sets: ex.sets.map(s => s.id === id ? { ...s, kg: text } : s) })) };
        app.pair = keepRunning(app.pair, where, next, exercises);
        did.push({ id: name, what: memo ? 'memo' : 'kg', text, when: now });
        saved = did.length;
        version++;
        // Nothing to be written for that.
        assert.ok(app.open().clean(), label());
        seen.others++;
      }
      for (const ed of editors) if (ed && !ed.frozen && random(3)) draw(ed);
      if (random(3)) await app.rest();
    }
    app.broken = false;
    if (notesAre === 'unread') turnTo('read');
    await null;
    await app.apply();
    await app.rest();
    await app.open().catchUp();
    await app.rest();
    assert.equal(is(app.draft()), say(), label());
    assert.equal(app.left(), 0, label());
    // One more on the way to the end, which is asked for at a time of its own.
    const last = !random(3), d = app.draft(), more = current(d)?.set.id;
    now += random(5000);
    if (more && random(2)) {
      const row = on(d, press(++n, 'done', more, now, sessionName('me', first.id)), noted ? meta : []);
      app.keep(row);
      did.push({ press: row, id: more, what: 'done', when: now, loose: !app.kept().sure });
    }
    const sets = [...model(first, did).sets.values()], latest = Math.max(0, ...sets.map(s => s.done));
    if (!sets.some(s => s.done)) continue;
    await app.finish(last, now);
    const entry = app.ended()!;
    assert.deepEqual(entry.blocks.flat().flatMap(([, rows]) => rows.map(s => [s[0], s[3]])), sets.map(s => [s.kg, !!s.done]), label());
    assert.ok(entry.end >= Math.max(latest, last ? 0 : now), label());
    assert.deepEqual([app.left(), liveOf(app.pair.workouts), app.kepts()], [0, null, 0], label());
    assert.equal(app.pair.programs === unreadable, notesAre === 'damaged', label());
  }
  assert.ok(Object.values(seen).every(count => count > COURSES / 50), JSON.stringify(seen));
});

test('if Android falls silent on the way to the end, the workout is closed, not unsaved', async () => {
  const app = phone(), it = app.open();
  const ended = app.finish();
  app.deaf = 2;
  await assert.rejects(ended);
  assert.deepEqual([it.shown().closed, it.shown().failed, it.shown().ending, app.wrote], ['presses', false, false, 0]);
});

test('it ends at the time it was asked for, never before its last set', async () => {
  const app = phone();
  void check(app.open(), 'a1', start + HOUR);
  void check(app.open(), 'a2', start + 2 * HOUR);
  await check(app.open(), 'a2', start + 2 * HOUR);
  await app.finish(true);
  assert.equal(app.ended()!.end, start + HOUR);
});

test('a routine changed for good during a workout stays so when the workout is saved again, and can be undone', () => {
  const plan: Entry = { id: 'plan', start: 0, end: 0, name: '구름', blocks: [[['a', [['20', '8', 90, false]]]]] };
  const next: Entry = { ...plan, blocks: [[['b', [['20', '8', 90, false]]]]] };
  const d = openDraft(plan, true, [], start);
  const pair: WorkoutPair = { ...empty(), workouts: saveLive(saveEntry(new Map(), plan), d, undefined) };
  for (const where of [{ place: 'plain', date: '' }, { place: 'noted', date: '2026-03-01' }] as const) {
    const about = where.place === 'noted' ? notes(d) : [];
    const saved = keepPreferred(keepRunning(pair, where, d, about), where, d, about, () => next);
    // The copy in memory still names the routine as it was.
    const later = keepRunning(saved.pair, where, mark(d, d.blocks[0][0].sets[0].id, start + 5), about);
    assert.deepEqual([liveOf(later.workouts)!.source, routines(later.workouts)], [next, [next]]);
    const back = undoPreferred(later, where.place, saved.undo!);
    assert.deepEqual([liveOf(back.workouts)!.source, routines(back.workouts), checked(liveOf(back.workouts)!)], [plan, [plan], [true]]);
  }
});

test('an installed app without the buttons is left alone', async () => {
  const never = () => assert.fail('nothing to save');
  for (const native of [null, {}, { workoutPresses: () => [press(1, 'done', 'a1', 1, 's s')] }]) {
    const presses = createPresses(native as Parameters<typeof createPresses>[0]);
    assert.deepEqual(presses.read('s'), []);
    await presses.apply('s', never);
    presses.done([]);
  }
});

/**
 * Android goes on by itself by the same rules (WorkoutSteps.kt). Both are held to one file: here it is written, by many
 * workouts and presses, there it is read. After a change of the rules: UPDATE_PRESSES=1 node --test (this file).
 */
test('the workouts Android tries its own rules on are those of this app', () => {
  let seed = 7;
  const random = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const lines: string[] = [];
  for (let round = 0; round < 70; round++) {
    const names = ['a', 'b', 'c', 'd', 'e'].slice(0, 1 + random(5));
    const groups: Record<string, Row[]>[] = [];
    for (const name of names) {
      const rows = Array.from({ length: 1 + random(3) }, () => set([0, 20, 45][random(3)], '', ''));
      if (groups.length && random(2)) groups.at(-1)![name] = rows;
      else groups.push({ [name]: rows });
    }
    let d = begin(...groups);
    const meta = notes(d, random(3) ? {} : { a: 1 }), warm = warmupIds(meta);
    if (warm.size && random(2)) d = { ...d, selected: 'a1' };
    // Taking a check back can lead to a warm-up that is done meanwhile.
    if (warm.size && !random(3)) d = { ...mark(d, 'a1', start, warm), selected: 'a1' };
    let now = start;
    const state = () => {
      const steps = workoutSteps(d, meta, IDLE)!.split('\n').map(row => row.split('\t'));
      return [at(d, warm) ?? '', d.rest?.start ?? 0, d.rest?.end ?? 0, d.lastAction + IDLE, steps[0].slice(1).join('/'),
        steps.slice(1).map(row => row[0]).join(',')].join('|');
    };
    lines.push('W', ...workoutSteps(d, meta, IDLE)!.split('\n').map(row => 'S' + row), 'E' + state());
    for (let n = 1; n <= 12; n++) {
      now += 1 + random(30_000);
      const ids = d.blocks.flat().flatMap(ex => ex.sets.map(s => s.id)).filter(row => !warm.has(row));
      // Mostly the set to do, sometimes any other, as from an older notification.
      const id = random(6) ? at(d, warm) ?? ids[0] ?? 'none' : ids[random(ids.length)] ?? 'none';
      const kind = (['done', 'done', 'skip', 'skip', 'rest'] as const)[random(5)];
      const row = press(random(9) ? n : Math.max(1, n - 1), kind, kind === 'rest' ? String((d.rest?.start ?? 0) + (random(4) ? 0 : 1)) : id,
        random(8) ? now : now - 40_000);
      const print = random(10) ? on(d, row, meta).print : 'old';
      d = apply(d, { ...row, print }, meta);
      lines.push('P' + [row.n, row.kind, row.session, row.key, print, row.at].join('\t'), 'E' + state());
    }
  }
  const file = new URL('../../../modules/focus-live-notification/android/src/test/resources/workout-presses.txt', import.meta.url);
  const text = lines.join('\n') + '\n';
  if (process.env.UPDATE_PRESSES) writeFileSync(file, text);
  assert.equal(readFileSync(file, 'utf8').replaceAll('\r\n', '\n'), text);
  assert.equal(skip(begin({ a: [set()] }), 'a1').selected, '#p0:a1');
});
